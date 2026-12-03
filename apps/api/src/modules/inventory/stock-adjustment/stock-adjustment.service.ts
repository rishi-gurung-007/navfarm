import { withTenantTransaction } from '../../../common/tenant-transaction';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { eq, and, like, isNull, count, sql, inArray } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../core/database/schema';
import {
  assertCompanyInScope,
  farmScope,
  locationReferenceScopeConditions,
  assertLocationOnActiveFarm,
  restrictedScopeConditions,
} from '../../../common/farm-scope';
import {
  CreateStockAdjustmentDto,
  UpdateStockAdjustmentDto,
  QueryStockAdjustmentDto,
} from './dto/stock-adjustment.dto';
import { AuditLogService } from '../../system/audit-log/audit-log.service';
import { InventoryLedgerService } from '../inventory-ledger/inventory-ledger.service';
import { GlPostingService } from '../../finance/journal/gl-posting.service';
import { FeedAlertService } from '../feed-alert/feed-alert.service';
import { NumberSeriesService } from '../../system/number-series/number-series.service';

const toMysqlTimestamp = (date: Date = new Date()) => {
  return date.toISOString().slice(0, 19).replace('T', ' ');
};

@Injectable()
export class StockAdjustmentService {
  constructor(
    private readonly cls: ClsService,
    private readonly auditService: AuditLogService,
    private readonly ledgerService: InventoryLedgerService,
    private readonly glPostingService: GlPostingService,
    private readonly numberSeriesService: NumberSeriesService,
    @Optional() private readonly feedAlerts?: FeedAlertService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const tenantDb = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!tenantDb) {
      throw new Error('Tenant database connection context not established.');
    }
    return tenantDb;
  }

  /**
   * The readable adjustment number (ADJ-000001), from the company's Stock Adjustment series: the one configured on
   * the Number Series master, else a built-in default made the first time an adjustment is saved and carrying on
   * after the highest number the company already holds. `executor` must be the active transaction when called from
   * inside one (see `create()`), so the number is given back if the save fails.
   */
  private async generateAdjustmentNo(
    tenantId: string,
    companyId: string,
    executor: MySql2Database<typeof schema> = this.db,
  ): Promise<string> {
    const seriesCode = await this.numberSeriesService.seriesCodeForDocument(
      tenantId,
      companyId,
      {
        seriesCode: 'STOCK_ADJUSTMENT',
        seriesName: 'Stock Adjustment Number',
        documentType: 'STOCK_ADJUSTMENT',
        prefix: 'ADJ',
        separator: '-',
        seqLength: 6,
      },
      async () =>
        (
          await this.db
            .select({ no: schema.stockAdjustment.adjustment_no })
            .from(schema.stockAdjustment)
            .where(
              and(
                eq(schema.stockAdjustment.tenant_id, tenantId),
                eq(schema.stockAdjustment.company_id, companyId),
              ),
            )
        ).map((r) => r.no),
    );
    return this.numberSeriesService.generateNext(
      seriesCode,
      tenantId,
      companyId,
      executor,
    );
  }

  /**
   * Creates a DRAFT Stock Adjustment for a warehouse on the user's farm. Stock changes only when it is posted.
   */
  async create(
    dto: CreateStockAdjustmentDto,
    tenantId: string,
    userPayload?: any,
  ) {
    assertCompanyInScope(farmScope(this.cls), dto.company_id);
    await assertLocationOnActiveFarm(
      this.db,
      farmScope(this.cls),
      dto.warehouse_id,
      'Location',
    );
    return withTenantTransaction(this.cls, async () => {
      const adjustmentId = randomUUID();
      const adjustmentNo = await this.db.transaction(async (tx) => {
        const newAdjustmentNo = await this.generateAdjustmentNo(
          tenantId,
          dto.company_id,
          tx,
        );
        await tx.insert(schema.stockAdjustment).values({
          adjustment_id: adjustmentId,
          tenant_id: tenantId,
          company_id: dto.company_id,
          adjustment_no: newAdjustmentNo,
          posting_date: dto.posting_date,
          warehouse_id: dto.warehouse_id,
          reason: dto.reason || null,
          remarks: dto.remarks || null,
          status: 'DRAFT',
          created_by: userPayload?.userId || null,
          updated_by: userPayload?.userId || null,
        });
        return newAdjustmentNo;
      });

      await this.insertLines(adjustmentId, dto.lines, tenantId);

      await this.auditService.log({
        tenantId,
        companyId: dto.company_id,
        userId: userPayload?.userId,
        action: 'CREATE',
        entityName: 'stock_adjustment',
        entityId: adjustmentId,
        newValues: { adjustment_no: adjustmentNo, ...dto },
      });

      return this.findOne(adjustmentId);
    });
  }

  /**
   * Inserts a draft's lines. Biological assets are refused. A lot-tracked line adding stock takes its lot number from
   * the item's series when none is given; one removing stock must name the lot. Serial-tracked items work the same way.
   */
  private async insertLines(
    adjustmentId: string,
    lines: CreateStockAdjustmentDto['lines'],
    tenantId: string,
  ) {
    if (!lines || lines.length === 0) return;

    const itemIds = [...new Set(lines.map((l) => l.item_id))];
    const items = await this.db
      .select()
      .from(schema.itemMaster)
      .where(inArray(schema.itemMaster.item_id, itemIds));
    const itemMap = new Map(items.map((i) => [i.item_id, i]));
    // Biological assets are not stock (Rishi, 14 Oct): there is nothing in stock to adjust.
    const bioAssetItem = items.find((i) => i.is_biological_asset);
    if (bioAssetItem) {
      throw new BadRequestException(
        `${bioAssetItem.item_code} — ${bioAssetItem.item_name} is a biological asset. Biological assets are not held in stock, so they cannot be on a stock adjustment; animals are registered from their GRN in the Animal Register.`,
      );
    }

    const values: Array<typeof schema.stockAdjustmentLine.$inferInsert> = [];

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex];
      const item = itemMap.get(line.item_id);
      let lotNo = line.lot_no || null;
      let serialNo = line.serial_no || null;
      const quantityChange = Number(line.quantity);

      if (item?.is_lot_tracked) {
        if (quantityChange < 0) {
          if (!lotNo) {
            throw new BadRequestException(
              `Lot number is required for negative adjustment of lot-tracked item "${item.item_code} — ${item.item_name}".`,
            );
          }
        } else if (quantityChange > 0) {
          if (!lotNo) {
            if (item.tracking_series_id) {
              const generatedNumber =
                await this.numberSeriesService.generateNextNumberById(
                  item.tracking_series_id,
                  tenantId,
                );
              lotNo = generatedNumber.next_number;
            } else {
              throw new BadRequestException(
                `Lot number is required for positive adjustment of lot-tracked item "${item.item_code} — ${item.item_name}".`,
              );
            }
          }
        }
      }

      if (item?.is_serial_tracked) {
        if (quantityChange < 0) {
          if (!serialNo) {
            throw new BadRequestException(
              `Serial number is required for negative adjustment of serial-tracked item "${item.item_code} — ${item.item_name}".`,
            );
          }
        } else if (quantityChange > 0) {
          if (!serialNo) {
            if (item.tracking_series_id) {
              const generatedNumber =
                await this.numberSeriesService.generateNextNumberById(
                  item.tracking_series_id,
                  tenantId,
                );
              serialNo = generatedNumber.next_number;
            } else {
              throw new BadRequestException(
                `Serial number is required for positive adjustment of serial-tracked item "${item.item_code} — ${item.item_name}".`,
              );
            }
          }
        }
      }

      values.push({
        line_id: randomUUID(),
        adjustment_id: adjustmentId,
        line_no: lineIndex + 1,
        item_id: line.item_id,
        quantity: line.quantity.toString(),
        uom: line.uom,
        rate: line.rate?.toString() || null,
        lot_no: lotNo,
        serial_no: serialNo,
        remarks: line.remarks || null,
      });
    }

    await this.db.insert(schema.stockAdjustmentLine).values(values);
  }

  /**
   * One adjustment with its lines, if its warehouse and company are inside the user's scope; NotFound otherwise.
   */
  async findOne(id: string) {
    const scope = farmScope(this.cls);
    const conditions = [
      eq(schema.stockAdjustment.adjustment_id, id),
      isNull(schema.stockAdjustment.deleted_at),
    ];
    conditions.push(
      ...locationReferenceScopeConditions(
        scope,
        schema.stockAdjustment.warehouse_id,
      ),
    );
    conditions.push(
      ...restrictedScopeConditions(scope, {
        companyId: schema.stockAdjustment.company_id,
      }),
    );

    const [adjustment] = await this.db
      .select()
      .from(schema.stockAdjustment)
      .where(and(...conditions))
      .limit(1);

    if (!adjustment) {
      throw new NotFoundException(
        `Stock Adjustment with ID '${id}' not found.`,
      );
    }

    const lines = await this.db
      .select()
      .from(schema.stockAdjustmentLine)
      .where(eq(schema.stockAdjustmentLine.adjustment_id, id));

    return { ...adjustment, lines };
  }

  /**
   * A page of adjustments in the user's scope, filtered by company, status, warehouse and number.
   */
  async findAll(query: QueryStockAdjustmentDto, tenantId: string) {
    const conditions: any[] = [
      eq(schema.stockAdjustment.tenant_id, tenantId),
      isNull(schema.stockAdjustment.deleted_at),
    ];

    const scope = farmScope(this.cls);
    conditions.push(
      ...locationReferenceScopeConditions(
        scope,
        schema.stockAdjustment.warehouse_id,
      ),
    );
    conditions.push(
      ...restrictedScopeConditions(scope, {
        companyId: schema.stockAdjustment.company_id,
      }),
    );

    if (query.companyId)
      conditions.push(eq(schema.stockAdjustment.company_id, query.companyId));
    if (query.status)
      conditions.push(eq(schema.stockAdjustment.status, query.status));
    if (query.warehouseId)
      conditions.push(
        eq(schema.stockAdjustment.warehouse_id, query.warehouseId),
      );
    if (query.search)
      conditions.push(
        like(schema.stockAdjustment.adjustment_no, `%${query.search}%`),
      );

    const limit = query.limit || 50;
    const offset = query.offset || 0;

    return this.db
      .select()
      .from(schema.stockAdjustment)
      .where(and(...conditions))
      .limit(limit)
      .offset(offset);
  }

  /**
   * Refuses a change to an adjustment that is no longer DRAFT.
   */
  private assertDraft(adjustment: { status: string }) {
    if (adjustment.status !== 'DRAFT') {
      throw new BadRequestException(
        `Stock Adjustment cannot be modified — it is already ${adjustment.status}.`,
      );
    }
  }

  /**
   * Edits a DRAFT adjustment's header; when lines are sent, they replace the existing lines.
   */
  async update(
    id: string,
    dto: UpdateStockAdjustmentDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const adjustment = await this.findOne(id);
    this.assertDraft(adjustment);
    if (dto.warehouse_id !== undefined) {
      await assertLocationOnActiveFarm(
        this.db,
        farmScope(this.cls),
        dto.warehouse_id,
        'Location',
      );
    }

    const updates: any = {
      updated_by: userPayload?.userId || null,
      updated_at: toMysqlTimestamp(),
    };
    if (dto.warehouse_id !== undefined) updates.warehouse_id = dto.warehouse_id;
    if (dto.posting_date !== undefined) updates.posting_date = dto.posting_date;
    if (dto.reason !== undefined) updates.reason = dto.reason;
    if (dto.remarks !== undefined) updates.remarks = dto.remarks;

    await this.db
      .update(schema.stockAdjustment)
      .set(updates)
      .where(eq(schema.stockAdjustment.adjustment_id, id));

    if (dto.lines) {
      await this.db
        .delete(schema.stockAdjustmentLine)
        .where(eq(schema.stockAdjustmentLine.adjustment_id, id));
      await this.insertLines(id, dto.lines, tenantId);
    }

    await this.auditService.log({
      tenantId,
      companyId: adjustment.company_id,
      userId: userPayload?.userId,
      action: 'UPDATE',
      entityName: 'stock_adjustment',
      entityId: id,
      oldValues: adjustment,
      newValues: updates,
    });

    return this.findOne(id);
  }

  /**
   * Cancels (soft-deletes) a DRAFT adjustment and records it in the audit log.
   */
  async remove(id: string, tenantId: string, userPayload?: any) {
    const adjustment = await this.findOne(id);
    this.assertDraft(adjustment);
    const deletedTime = toMysqlTimestamp();

    await this.db
      .update(schema.stockAdjustment)
      .set({
        status: 'CANCELLED',
        deleted_at: deletedTime as any,
        updated_by: userPayload?.userId || null,
      })
      .where(eq(schema.stockAdjustment.adjustment_id, id));

    await this.auditService.log({
      tenantId,
      companyId: adjustment.company_id,
      userId: userPayload?.userId,
      action: 'DELETE',
      entityName: 'stock_adjustment',
      entityId: id,
      oldValues: adjustment,
      newValues: { status: 'CANCELLED', deleted_at: deletedTime },
    });

    return {
      success: true,
      message: `Stock Adjustment '${adjustment.adjustment_no}' has been cancelled.`,
    };
  }

  /**
   * Posts an adjustment: claims the DRAFT to POSTED change first so it cannot post twice, then writes a ledger row per line —
   * VARIANCE_POSITIVE for added stock, VARIANCE_NEGATIVE for removed — each with its journal.
   */
  async post(id: string, tenantId: string, userPayload?: any) {
    const posted = await withTenantTransaction(this.cls, async () => {
      const adjustment = await this.findOne(id);
      this.assertDraft(adjustment);

      if (!adjustment.lines || adjustment.lines.length === 0) {
        throw new BadRequestException(
          'Cannot post a Stock Adjustment with no lines.',
        );
      }

      // Claim the DRAFT -> POSTED transition atomically before writing any
      // ledger/GL entries — see goods-receipt.service.ts's post() for the full
      // rationale (closes both the double-post race and the "retry after a
      // partial failure duplicates the successful lines" hole).
      const [claim] = await this.db
        .update(schema.stockAdjustment)
        .set({
          status: 'POSTED',
          posted_at: sql`CURRENT_TIMESTAMP`, // The database's clock, as created_at is: a UTC string bound here is read as IST and lands 5½ hours early.
          posted_by: userPayload?.userId || null,
          updated_by: userPayload?.userId || null,
        })
        .where(
          and(
            eq(schema.stockAdjustment.adjustment_id, id),
            eq(schema.stockAdjustment.status, 'DRAFT'),
          ),
        );

      if (claim.affectedRows === 0) {
        throw new BadRequestException(
          'Stock Adjustment cannot be posted — it was already posted by another request.',
        );
      }

      for (const line of adjustment.lines) {
        const quantity = Number(line.quantity);
        if (quantity > 0) {
          const ledgerEntry = await this.ledgerService.writePositiveEntry({
            tenantId,
            companyId: adjustment.company_id,
            itemId: line.item_id,
            documentType: 'STOCK_ADJUSTMENT',
            documentNo: adjustment.adjustment_no,
            documentLineId: line.line_id,
            postingDate: adjustment.posting_date,
            transactionType: 'VARIANCE_POSITIVE',
            quantity,
            uom: line.uom,
            rate: line.rate ? Number(line.rate) : 0,
            lotNo: line.lot_no || undefined,
            serialNo: line.serial_no || undefined,
            warehouseId: adjustment.warehouse_id,
            userId: userPayload?.userId,
          });
          await this.glPostingService.postInventoryLedgerEntry(
            ledgerEntry,
            userPayload?.userId,
          );
        } else if (quantity < 0) {
          const ledgerEntry = await this.ledgerService.writeNegativeEntry({
            tenantId,
            companyId: adjustment.company_id,
            itemId: line.item_id,
            documentType: 'STOCK_ADJUSTMENT',
            documentNo: adjustment.adjustment_no,
            documentLineId: line.line_id,
            postingDate: adjustment.posting_date,
            transactionType: 'VARIANCE_NEGATIVE',
            quantity: Math.abs(quantity),
            uom: line.uom,
            lotNo: line.lot_no || undefined,
            serialNo: line.serial_no || undefined,
            warehouseId: adjustment.warehouse_id,
            userId: userPayload?.userId,
          });
          await this.glPostingService.postInventoryLedgerEntry(
            ledgerEntry,
            userPayload?.userId,
          );
        }
      }

      await this.auditService.log({
        tenantId,
        companyId: adjustment.company_id,
        userId: userPayload?.userId,
        action: 'POST',
        entityName: 'stock_adjustment',
        entityId: id,
        newValues: { status: 'POSTED' },
      });

      return this.findOne(id);
    });
    // Ruling M6: once per posting, after the transaction above has committed,
    // and never able to fail it — an adjustment can take a silo below its low level.
    await this.feedAlerts?.evaluateLevelsSafely(
      [posted.warehouse_id],
      tenantId,
    );
    return posted;
  }
}
