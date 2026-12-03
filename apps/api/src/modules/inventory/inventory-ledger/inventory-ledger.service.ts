import { withTenantTransaction } from '../../../common/tenant-transaction';
import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { NumberSeriesService } from '../../system/number-series/number-series.service';
import { MySql2Database } from 'drizzle-orm/mysql2';
import {
  eq,
  and,
  or,
  isNull,
  gte,
  lte,
  lt,
  inArray,
  notInArray,
  asc,
  desc,
  sql,
  isNotNull,
  ne,
  like,
  getTableColumns,
  SQL,
} from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../core/database/schema';
import {
  LedgerExportRow,
  LEDGER_EXPORT_MAX_ROWS,
} from './inventory-ledger-export';
import { alias } from 'drizzle-orm/mysql-core';
import { loadPostingContext } from '../../piggery/animal/animal-posting-context';
import { parityLabel } from '../../piggery/animal/animal-parity-expense';
import {
  QueryInventoryLedgerDto,
  QueryStockBalanceDto,
  QueryAvailableLotsDto,
  QueryAvailableSerialsDto,
} from './dto/inventory-ledger.dto';
import { parseSerials } from './serial-utils';
import { lotBalances, lotCostLayers, serialsInStock } from './lot-balance';
import {
  costingMethodOf,
  explainCosting,
  type ExplainBookReceipt,
} from './costing-explanation';
import {
  farmScope,
  locationOnFarm,
  locationReferenceScopeConditions,
  restrictedScopeConditions,
} from '../../../common/farm-scope';
import { mysqlTimestampFromEpoch } from '../../../common/mysql-utc-instant';
import { assertPostingPeriodOpen } from '../../../common/period-close';
import {
  assertInventoryMovement,
  INFORMATIONAL_ENTRY_TYPES,
} from './inventory-ledger.types';

interface WritePositiveEntryParams {
  tenantId: string;
  companyId: string;
  itemId: string;
  documentType: string;
  documentNo: string;
  documentLineId?: string;
  postingDate: string;
  externalReferenceNo?: string;
  transactionType: string;
  entryType?: string;
  /** The G/L Mapping transaction type to post under when it is not the transaction type (a bio-asset batch's output or harvest). */
  glMappingType?: string;
  quantity: number;
  uom: string;
  rate?: number;
  /** Overrides quantity × rate (a transfer receipt closing its shipment line). */
  amount?: number;
  lotNo?: string;
  serialNo?: string;
  expiryDate?: string;
  batchNo?: string;
  warehouseId?: string;
  locationId?: string;
  userId?: string;
}

/** inventory_ledger.amount is decimal(18,4): round where the arithmetic must match what is stored. */
function roundAmount(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

interface WriteNegativeEntryParams {
  tenantId: string;
  companyId: string;
  itemId: string;
  documentType: string;
  documentNo: string;
  documentLineId?: string;
  postingDate: string;
  externalReferenceNo?: string;
  transactionType: string;
  entryType?: string;
  /** The G/L Mapping transaction type to post under when it is not the transaction type (a bio-asset batch's feed: premature capitalises, mature expenses). */
  glMappingType?: string;
  quantity: number; // positive number — the amount being consumed/shipped/written off
  uom: string;
  lotNo?: string;
  /**
   * Stock issued from several lots in one entry: the entry carries the whole quantity and one ledger line
   * per lot says where it physically came out. Mutually exclusive with `lotNo` (a single lot, named on the entry).
   */
  lots?: Array<{ lotNo: string; quantity: number }>;
  serialNo?: string;
  /**
   * Draw this entry from one named receipt instead of the oldest receipts at the location. For a write-off
   * that belongs to a specific receipt — a DOA found on arrival comes out of the very receipt that brought
   * it in, at that receipt's cost. Fails if that receipt does not hold the quantity.
   */
  sourceLedgerId?: string;
  /**
   * Cost the draw from the receipts that carry `lotNo` at the location instead of the item's oldest receipts. For stock
   * whose every lot has its own cost (a semen lot: the boar's costs over his period): a transfer of the lot carries the
   * lot's cost and lowers the lot's own receipt. Where those receipts no longer hold the quantity (an older draw costed
   * them away) the draw falls back to the ordinary order.
   */
  costFromLot?: boolean;
  batchNo?: string;
  warehouseId?: string;
  locationId?: string;
  userId?: string;
}

/** A silo or store's signed stock of one item and unit, summed (Feed Forecast Plan R). */
export interface FeedStockRow {
  warehouse_id: string;
  item_id: string;
  item_code: string;
  uom: string;
  qty: number;
}

/** The same, for one posting date. */
export interface FeedStockMovement extends FeedStockRow {
  posting_date: string;
  /** Optional document evidence used by the forecast's expected-incoming view. */
  reference_id?: string;
  reference_no?: string;
  expected_date?: string;
  related_reference_no?: string;
}

/** Immutable item/quantity/cost evidence captured for a physical silo count. */
export interface SiloStockEvidence {
  warehouse_id: string;
  item_id: string;
  item_code: string;
  uom: string;
  system_qty_kg: number;
  unit_cost_base: number | null;
}

/** Money is kept to 4 decimal places, the scale of the amount columns. */
const roundMoney = (value: number) => Number(value.toFixed(4));

/**
 * Shared posting engine for the Inventory Ledger — the append-only movement
 * log every document type (GRN, Transfer Order, Stock
 * Adjustment) writes to. Ledger rows are never updated, only inserted.
 */
@Injectable()
export class InventoryLedgerService {
  constructor(
    private readonly cls: ClsService,
    private readonly numberSeriesService: NumberSeriesService,
  ) {}

  /**
   * The readable application code (APP-00001) from the company's Item Application series. A company with none gets
   * one made the first time it is needed. A series that is missing or blocked is reported, not covered with a
   * self-derived number or a random one: those could not be told from the series' own, and would be issued twice.
   */
  private async generateApplicationNo(
    tenantId: string,
    companyId?: string | null,
    executor?: MySql2Database<typeof schema>,
  ): Promise<string> {
    const db = executor || this.db;
    const seriesCode = await this.numberSeriesService.seriesCodeForDocument(
      tenantId,
      companyId,
      {
        seriesCode: 'ITEM_APPLICATION',
        seriesName: 'Item Application Series',
        documentType: 'APPLICATION',
        prefix: 'APP',
        separator: '-',
        seqLength: 5,
      },
      async () =>
        (
          await db
            .select({ no: schema.inventoryApplication.application_no })
            .from(schema.inventoryApplication)
            .where(
              and(
                eq(schema.inventoryApplication.tenant_id, tenantId),
                ...(companyId
                  ? [eq(schema.inventoryApplication.company_id, companyId)]
                  : []),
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

  private get db(): MySql2Database<typeof schema> {
    const tenantDb = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!tenantDb) {
      throw new Error('Tenant database connection context not established.');
    }
    return tenantDb;
  }

  /** Reverse an issue at its original cost and restore exactly the layers it drew.
   * The positive reversal is not a new FIFO layer: the old layers regain stock.
   * external_reference_no links the reversal to the original ledger UUID.
   */
  async reverseIssue(ledgerId: string, tenantId: string, userId?: string) {
    return withTenantTransaction(this.cls, async () => {
      const [original] = await this.db
        .select()
        .from(schema.inventoryLedger)
        .where(
          and(
            eq(schema.inventoryLedger.ledger_id, ledgerId),
            eq(schema.inventoryLedger.tenant_id, tenantId),
          ),
        )
        .for('update');
      if (
        !original ||
        original.entry_type !== 'NEGATIVE' ||
        original.reversal_of_ledger_id
      )
        throw new BadRequestException(
          'Only an existing issue can be reversed here.',
        );
      // r32: the reversal posts a new entry dated like the issue, so a closed Reporting Period refuses it too.
      await assertPostingPeriodOpen(this.db, {
        tenantId,
        companyId: original.company_id,
        postingDate: original.posting_date,
      });
      const [reversed] = await this.db
        .select()
        .from(schema.inventoryLedger)
        .where(eq(schema.inventoryLedger.reversal_of_ledger_id, ledgerId))
        .limit(1);
      if (reversed)
        throw new BadRequestException('This issue has already been reversed.');
      const applications = await this.db
        .select()
        .from(schema.inventoryApplication)
        .where(eq(schema.inventoryApplication.outbound_ledger_id, ledgerId));
      const appliedQty = applications.reduce(
        (sum, a) => sum + Number(a.applied_qty),
        0,
      );
      if (Math.abs(appliedQty + Number(original.quantity)) > 0.0001)
        throw new BadRequestException(
          'The issue has incomplete FIFO applications; review before reversing.',
        );
      const reversalId = randomUUID();
      // No explicit created_at here — every other ledger write (writePositiveEntry,
      // writeNegativeEntry, allocateAndCostOutbound) leaves it to inventory_ledger.created_at's
      // own DEFAULT (local server time). This insert used to compute
      // `new Date().toISOString()...`, which is UTC, so a same-day reversal could
      // sort *before* the entry it reverses once the server's local offset was
      // applied to every other row's timestamp. Letting the column default apply
      // keeps every write on the same clock.
      //
      // `...original` is destructured to drop its own created_at first — spreading
      // the original row as-is would otherwise carry the *original entry's*
      // timestamp onto the reversal (the row being spread already has a real
      // value, so `undefined` never comes into it), which is wrong in a different
      // way: the reversal would appear to have been written back when the
      // original was, not now.
      // entry_no is dropped for the same reason: the reversal is a new entry and the trigger numbers it.
      const {
        created_at: _originalCreatedAt,
        entry_no: _originalEntryNo,
        ...originalForReversal
      } = original;
      await this.db.insert(schema.inventoryLedger).values({
        ...originalForReversal,
        ledger_id: reversalId,
        entry_type: 'POSITIVE',
        quantity: (-Number(original.quantity)).toString(),
        amount: (-Number(original.amount)).toString(),
        remaining_quantity: '0',
        external_reference_no: ledgerId,
        reversal_of_ledger_id: ledgerId,
        created_by: userId || null,
      });
      for (const application of applications) {
        await this.db
          .update(schema.inventoryLedger)
          .set({
            remaining_quantity: sql`${schema.inventoryLedger.remaining_quantity} + ${application.applied_qty}`,
          })
          .where(
            eq(schema.inventoryLedger.ledger_id, application.inbound_ledger_id),
          );
        const {
          created_at: _appCreatedAt,
          inbound_entry_no: _inNo,
          outbound_entry_no: _outNo,
          ...applicationForReversal
        } = application;
        const revAppNo = await this.generateApplicationNo(
          original.tenant_id,
          original.company_id,
          this.db,
        );
        await this.db.insert(schema.inventoryApplication).values({
          ...applicationForReversal,
          application_id: randomUUID(),
          application_no: revAppNo,
          outbound_ledger_id: reversalId,
          applied_qty: (-Number(application.applied_qty)).toString(),
          applied_cost_amount: (-Number(
            application.applied_cost_amount,
          )).toString(),
          created_by: userId || null,
        });
      }
      // The lots the issue took stock from get that stock back: opposite lines.
      const lines = await this.db
        .select()
        .from(schema.inventoryLedgerLine)
        .where(eq(schema.inventoryLedgerLine.ledger_id, ledgerId));
      if (lines.length) {
        await this.db.insert(schema.inventoryLedgerLine).values(
          lines.map((line) => ({
            tenant_id: line.tenant_id,
            company_id: line.company_id,
            ledger_id: reversalId,
            line_no: line.line_no,
            item_id: line.item_id,
            warehouse_id: line.warehouse_id,
            lot_no: line.lot_no,
            serial_no: line.serial_no,
            quantity: (-Number(line.quantity)).toString(),
            expiry_date: line.expiry_date,
          })),
        );
      }
      return this.loadLedgerEntry(reversalId);
    });
  }

  /**
   * Reverses an inbound entry that nothing has drawn on yet — a batch's output entering stock, posted in error or
   * to be posted again corrected. The entry's layer is closed (remaining quantity 0) and an outbound REVERSAL
   * entry for the same item, lot and location is written, so the lot and location balances net to zero. It
   * refuses once any of the stock has been used or moved: that stock is no longer ours to take back, and the
   * correction is then a stock adjustment, not a reversal. external_reference_no links it to the original.
   */
  async reverseReceipt(ledgerId: string, tenantId: string, userId?: string) {
    return withTenantTransaction(this.cls, async () => {
      const [original] = await this.db
        .select()
        .from(schema.inventoryLedger)
        .where(
          and(
            eq(schema.inventoryLedger.ledger_id, ledgerId),
            eq(schema.inventoryLedger.tenant_id, tenantId),
          ),
        )
        .for('update');
      if (
        !original ||
        original.entry_type !== 'POSITIVE' ||
        original.reversal_of_ledger_id
      ) {
        throw new BadRequestException(
          'Only an existing inbound entry can be reversed here.',
        );
      }
      const [reversed] = await this.db
        .select()
        .from(schema.inventoryLedger)
        .where(eq(schema.inventoryLedger.reversal_of_ledger_id, ledgerId))
        .limit(1);
      if (reversed)
        throw new BadRequestException('This entry has already been reversed.');
      if (
        Math.abs(
          Number(original.remaining_quantity ?? 0) - Number(original.quantity),
        ) > 0.0001
      ) {
        throw new BadRequestException(
          `Some of the ${original.item_code} received on ${original.document_no} has already been used or moved, so it cannot be taken back.`,
        );
      }
      const reversalId = randomUUID();
      const {
        created_at: _createdAt,
        entry_no: _entryNo,
        ...originalForReversal
      } = original;
      await this.db.insert(schema.inventoryLedger).values({
        ...originalForReversal,
        ledger_id: reversalId,
        entry_type: 'NEGATIVE',
        quantity: (-Number(original.quantity)).toString(),
        amount: (-Number(original.amount)).toString(),
        remaining_quantity: null,
        external_reference_no: ledgerId,
        reversal_of_ledger_id: ledgerId,
        created_by: userId || null,
      });
      await this.db
        .update(schema.inventoryLedger)
        .set({ remaining_quantity: '0' })
        .where(eq(schema.inventoryLedger.ledger_id, ledgerId));
      return this.loadLedgerEntry(reversalId);
    });
  }

  /**
   * item_master.is_lot_tracked/is_serial_tracked (TDD row 11's three-way
   * choice: LOT, SERIAL, or neither) says whether a movement of this item
   * must carry that identity. Shared by every ledger write — receipt, issue,
   * and both legs of a transfer — so a lot/serial-tracked item can't post
   * anywhere without one, the same way goods_receipt_line already required it
   * in practice even though nothing enforced it.
   */
  private assertTracking(
    item: typeof schema.itemMaster.$inferSelect,
    lotNo?: string,
    serialNo?: string,
    lots?: unknown[],
  ) {
    if (item.is_lot_tracked && !lotNo && !(lots && lots.length)) {
      throw new BadRequestException(
        `Item '${item.item_code}' is lot-tracked — a Lot No. is required.`,
      );
    }
    if (item.is_serial_tracked && !serialNo) {
      throw new BadRequestException(
        `Item '${item.item_code}' is serial-tracked — a Serial No. is required.`,
      );
    }
  }

  /**
   * Writes one inbound row (a receipt, an output, a positive variance, or a transfer's receiving leg). It becomes a
   * cost layer: `remaining_quantity` starts at the full quantity and later issues draw it down. The cost is not worked
   * out here — the caller supplies the rate (a GRN's price, a shipment's carried cost, a batch output's valuation) or
   * an overriding amount. Refused for a closed reporting period, an unknown item, a missing lot or serial on a
   * tracked item, or a transaction type that does not go with the entry type. The G/L journal is posted separately.
   */
  async writePositiveEntry(params: WritePositiveEntryParams) {
    assertInventoryMovement(
      params.transactionType,
      params.entryType || 'POSITIVE',
    );
    // r32: a closed Reporting Period blocks every posting dated in it (one shared guard).
    await assertPostingPeriodOpen(this.db, {
      tenantId: params.tenantId,
      companyId: params.companyId,
      postingDate: params.postingDate,
    });
    const [item] = await this.db
      .select()
      .from(schema.itemMaster)
      .where(eq(schema.itemMaster.item_id, params.itemId))
      .limit(1);

    if (!item) {
      throw new BadRequestException(
        `Item with ID '${params.itemId}' not found.`,
      );
    }
    this.assertTracking(item, params.lotNo, params.serialNo);

    const rate = params.rate ?? 0;
    const ledgerId = randomUUID();

    await this.db.insert(schema.inventoryLedger).values({
      ledger_id: ledgerId,
      tenant_id: params.tenantId,
      company_id: params.companyId,
      item_id: params.itemId,
      item_code: item.item_code,
      item_description: item.item_name,
      document_type: params.documentType,
      document_no: params.documentNo,
      document_line_id: params.documentLineId || null,
      posting_date: params.postingDate,
      external_reference_no: params.externalReferenceNo || null,
      entry_type: params.entryType || 'POSITIVE',
      transaction_type: params.transactionType,
      gl_mapping_type: params.glMappingType || null,
      quantity: params.quantity.toString(),
      remaining_quantity: params.quantity.toString(),
      uom: params.uom,
      uom_conversion_factor: item.uom_conversion_factor,
      rate: rate.toString(),
      amount: (params.amount ?? params.quantity * rate).toString(),
      lot_no: params.lotNo || null,
      serial_no: params.serialNo || null,
      expiry_date: params.expiryDate || null,
      batch_no: params.batchNo || null,
      location_id: params.locationId || null,
      warehouse_id: params.warehouseId || null,
      nob_id: item.nob_id,
      lob_id: item.lob_id,
      category_id: item.category_id,
      created_by: params.userId || null,
    });

    return this.loadLedgerEntry(ledgerId);
  }

  /**
   * Costs and draws an outbound quantity. Two separate things happen:
   *
   *   COST — which receipts the quantity is applied to, and at what price, follows the ITEM'S COSTING METHOD,
   *   never the lot or serial picked: FIFO draws the oldest receipts at the location first at their own price;
   *   AVERAGE prices the draw at the average of what is left; STANDARD at the item's standard cost. Each draw
   *   is recorded as an application against the receipt it used, which is the "consumed entry" the ledger
   *   shows, and lowers that receipt's remaining quantity.
   *
   *   IDENTITY — which lots or serials the stock physically leaves is the user's choice, checked against what
   *   each lot or serial holds (lot-balance.ts) and recorded on the entry (one lot) or on its ledger lines
   *   (several). It does not move cost: a lot picked for its expiry can be costed from an older receipt.
   *
   *   The exceptions are stock whose every lot has its own cost (a semen lot): `sourceLedgerId` names the receipt,
   *   or `costFromLot` restricts the draw to the receipts carrying the lot (lotCostLayers).
   *
   * Called inside the outbound row's own transaction. Receipt layers at the location are locked first, so two
   * concurrent consumptions queue instead of both reading the same remaining quantity. Returns the entry's
   * total cost and the location the stock actually came from.
   */
  async allocateAndCostOutbound(
    params: {
      tenantId: string;
      companyId: string;
      itemId: string;
      outboundLedgerId: string;
      quantity: number;
      lotNo?: string;
      lots?: Array<{ lotNo: string; quantity: number }>;
      serialNo?: string;
      // Draw only from this receipt (see WriteNegativeEntryParams.sourceLedgerId) instead of oldest-first.
      sourceLedgerId?: string;
      // Draw from the receipts carrying lotNo first (see WriteNegativeEntryParams.costFromLot).
      costFromLot?: boolean;
      applicationDate: string;
      userId?: string;
      // Batch consumption draws from a company-wide pool and never sets this
      // (see batch.service.ts) — left undefined there preserves that existing
      // behavior. Every warehouse-based document (GRN, Transfer Order,
      // Stock Adjustment) always supplies it, which scopes the draw to
      // layers actually received into that warehouse instead of drawing down
      // whichever warehouse happens to hold the oldest layer tenant-wide.
      warehouseId?: string;
    },
    executor: MySql2Database<typeof schema> = this.db,
  ): Promise<{
    totalCost: number;
    averageRate: number;
    appliedWarehouseId?: string;
    lotExpiry?: Map<string, string | null>;
  }> {
    // A zero/negative quantity would make the loop below no-op immediately
    // (remainingToConsume <= 0 on the first check) and the insufficient-stock
    // guard after it never fires either (0/negative is never > 0) — silently
    // skipping the draw instead of rejecting the request.
    if (params.quantity <= 0) {
      throw new BadRequestException(
        `Consumption quantity must be positive (got ${params.quantity}).`,
      );
    }
    const serials = parseSerials(params.serialNo);
    const lotsToIssue =
      params.lots ??
      (params.lotNo
        ? [{ lotNo: params.lotNo, quantity: params.quantity }]
        : []);
    if (
      params.lots &&
      Math.abs(
        params.lots.reduce((n, l) => n + l.quantity, 0) - params.quantity,
      ) > 0.0001
    ) {
      throw new BadRequestException(
        `The lots add up to ${params.lots.reduce((n, l) => n + l.quantity, 0)} but the quantity is ${params.quantity}; they must match.`,
      );
    }
    if (serials.length > 0) {
      if (new Set(serials).size !== serials.length) {
        throw new BadRequestException(
          `A serial number is listed twice: ${serials.filter((x, i) => serials.indexOf(x) !== i).join(', ')}.`,
        );
      }
      if (Math.abs(params.quantity - serials.length) > 0.0001) {
        throw new BadRequestException(
          `${serials.length} serial number(s) selected but the quantity is ${params.quantity}; they must match.`,
        );
      }
    }

    const [item] = await executor
      .select({
        valuation_method: schema.itemMaster.valuation_method,
        standard_cost: schema.itemMaster.standard_cost,
      })
      .from(schema.itemMaster)
      .where(eq(schema.itemMaster.item_id, params.itemId))
      .limit(1);

    // Serials are issued from where they are: the requested location when it holds them all, otherwise the
    // one location that does. The cost layers below are then that location's.
    let warehouseId = params.warehouseId;
    if (serials.length > 0) {
      warehouseId = await this.locateSerials(params, serials, executor);
    }

    const layerConditions = [
      eq(schema.inventoryLedger.tenant_id, params.tenantId),
      eq(schema.inventoryLedger.company_id, params.companyId),
      eq(schema.inventoryLedger.item_id, params.itemId),
      inArray(schema.inventoryLedger.entry_type, ['POSITIVE', 'TRANSFER']),
    ];
    if (warehouseId)
      layerConditions.push(
        eq(schema.inventoryLedger.warehouse_id, warehouseId),
      );
    if (params.sourceLedgerId)
      layerConditions.push(
        eq(schema.inventoryLedger.ledger_id, params.sourceLedgerId),
      );
    // A receipt is usable only from its posting date: an issue dated 12 Oct cannot draw a GRN or transfer
    // receipt posted 20 Oct. A named source receipt is the exception - the caller chose that exact layer.
    else
      layerConditions.push(
        lte(schema.inventoryLedger.posting_date, params.applicationDate),
      );
    // Oldest first: posting date, then Entry No. - created_at is only second-precise, so two receipts
    // posted together tied on it and the newer one could be drawn first.
    const lockedLayers = await executor
      .select()
      .from(schema.inventoryLedger)
      .where(and(...layerConditions))
      .orderBy(
        asc(schema.inventoryLedger.posting_date),
        asc(schema.inventoryLedger.entry_no),
      )
      .for('update');
    const availableLayers = params.costFromLot
      ? lotCostLayers(lockedLayers, params.lotNo, params.quantity)
      : lockedLayers;

    // Lots: what each holds, now that the layers are locked and no other posting can move it.
    let lotExpiry: Map<string, string | null> | undefined;
    if (lotsToIssue.length > 0) {
      const held = await lotBalances(executor, {
        tenantId: params.tenantId,
        companyId: params.companyId,
        itemId: params.itemId,
        warehouseId,
        lotNos: lotsToIssue.map((l) => l.lotNo),
        excludeLedgerId: params.outboundLedgerId,
      });
      lotExpiry = new Map(held.map((h) => [h.lot_no, h.expiry_date]));
      for (const lot of lotsToIssue) {
        const have = held.find((h) => h.lot_no === lot.lotNo)?.quantity ?? 0;
        if (have + 0.0001 < lot.quantity) {
          throw new BadRequestException(
            await this.shortageMessage(
              {
                ...params,
                quantity: lot.quantity,
                lotNo: lot.lotNo,
                warehouseId,
              },
              Math.max(0, have),
              lot.quantity - Math.max(0, have),
              executor,
            ),
          );
        }
      }
    }

    // What the item's costing method prices each unit at.
    const method = String(item?.valuation_method ?? 'FIFO').toUpperCase();
    const standard =
      item?.standard_cost != null ? Number(item.standard_cost) : null;
    let fixedRate: number | null = null; // FIFO (and anything else): each receipt at its own price
    if (method === 'STANDARD' && standard != null) fixedRate = standard;
    else if (method === 'AVG' || method === 'AVERAGE') {
      // Moving average: the book value of the stock over its book quantity, from the signed ledger, so a
      // draw never shifts the average. With no book quantity left (stock never costed) fall back to the receipts' own prices.
      const book = await this.bookBalance(executor, {
        tenantId: params.tenantId,
        companyId: params.companyId,
        itemId: params.itemId,
        warehouseId,
        excludeLedgerId: params.outboundLedgerId,
      });
      fixedRate = book.quantity > 0.00005 ? book.value / book.quantity : null;
    }

    let remainingToConsume = params.quantity;
    let totalCost = 0;
    const draws: Array<{
      layer: (typeof availableLayers)[number];
      qty: number;
      cost: number;
    }> = [];
    for (const layer of availableLayers) {
      if (remainingToConsume <= 0) break;
      const layerRemaining = Number(layer.remaining_quantity || 0);
      if (layerRemaining <= 0) continue;
      const drawQty = Math.min(layerRemaining, remainingToConsume);
      const cost =
        fixedRate == null
          ? await this.layerDrawCost(layer, drawQty, layerRemaining, executor)
          : roundMoney(drawQty * fixedRate);
      draws.push({ layer, qty: drawQty, cost });
      remainingToConsume -= drawQty;
    }
    if (remainingToConsume > 0.00005) {
      throw new BadRequestException(
        await this.shortageMessage(
          { ...params, warehouseId },
          params.quantity - remainingToConsume,
          remainingToConsume,
          executor,
        ),
      );
    }
    if (fixedRate != null && draws.length > 0) {
      // Per-draw rounding must not move the entry's total off quantity x rate.
      const exact = roundMoney(params.quantity * fixedRate);
      const drift = roundMoney(exact - draws.reduce((n, d) => n + d.cost, 0));
      draws[draws.length - 1].cost = roundMoney(
        draws[draws.length - 1].cost + drift,
      );
    }
    for (const { layer, qty, cost } of draws) {
      await executor.insert(schema.inventoryApplication).values({
        application_id: randomUUID(),
        application_no: await this.generateApplicationNo(
          params.tenantId,
          params.companyId,
          executor,
        ),
        tenant_id: params.tenantId,
        company_id: params.companyId,
        item_id: params.itemId,
        inbound_ledger_id: layer.ledger_id,
        outbound_ledger_id: params.outboundLedgerId,
        applied_qty: qty.toString(),
        applied_cost_amount: cost.toString(),
        application_date: params.applicationDate,
        created_by: params.userId || null,
      });
      await executor
        .update(schema.inventoryLedger)
        .set({
          remaining_quantity: (
            Number(layer.remaining_quantity || 0) - qty
          ).toString(),
        })
        .where(eq(schema.inventoryLedger.ledger_id, layer.ledger_id));
      totalCost = roundMoney(totalCost + cost);
    }

    return {
      totalCost,
      averageRate: params.quantity > 0 ? totalCost / params.quantity : 0,
      appliedWarehouseId:
        draws[0]?.layer.warehouse_id || warehouseId || undefined,
      lotExpiry,
    };
  }

  /**
   * What the ledger says the item is worth: Σ signed quantity and Σ signed amount of its stock movements
   * (receipts, issues, transfers, reversals). The moving-average cost is value / quantity.
   * excludeLedgerId leaves out the issue being priced, whose own row is already inserted.
   */
  private async bookBalance(
    executor: MySql2Database<typeof schema>,
    filter: {
      tenantId: string;
      companyId: string;
      itemId: string;
      warehouseId?: string;
      excludeLedgerId?: string;
    },
  ): Promise<{ quantity: number; value: number }> {
    const conditions = [
      eq(schema.inventoryLedger.tenant_id, filter.tenantId),
      eq(schema.inventoryLedger.company_id, filter.companyId),
      eq(schema.inventoryLedger.item_id, filter.itemId),
      inArray(schema.inventoryLedger.entry_type, [
        'POSITIVE',
        'NEGATIVE',
        'TRANSFER',
      ]),
    ];
    if (filter.warehouseId)
      conditions.push(
        eq(schema.inventoryLedger.warehouse_id, filter.warehouseId),
      );
    if (filter.excludeLedgerId)
      conditions.push(
        ne(schema.inventoryLedger.ledger_id, filter.excludeLedgerId),
      );
    const [row] = await executor
      .select({
        quantity: sql<string>`COALESCE(SUM(${schema.inventoryLedger.quantity}), 0)`,
        value: sql<string>`COALESCE(SUM(${schema.inventoryLedger.amount}), 0)`,
      })
      .from(schema.inventoryLedger)
      .where(and(...conditions));
    return {
      quantity: Number(row?.quantity ?? 0),
      value: Number(row?.value ?? 0),
    };
  }

  /**
   * The location serial-tracked stock leaves from: the requested one if it holds every serial asked for,
   * otherwise the single location that does. A serial that is not in stock anywhere (never received, or
   * already issued) is refused, naming it.
   */
  private async locateSerials(
    params: {
      tenantId: string;
      companyId: string;
      itemId: string;
      warehouseId?: string;
      outboundLedgerId: string;
    },
    serials: string[],
    executor: MySql2Database<typeof schema>,
  ): Promise<string | undefined> {
    const serialsOnHand = await serialsInStock(executor, {
      tenantId: params.tenantId,
      companyId: params.companyId,
      itemId: params.itemId,
      excludeLedgerId: params.outboundLedgerId,
    });
    const warehouseBySerial = new Map(
      serialsOnHand.map((x) => [x.serial_no, x.warehouse_id]),
    );
    const missing = serials.filter((sn) => !warehouseBySerial.has(sn));
    if (missing.length) {
      throw new BadRequestException(
        `Serial number(s) ${missing.join(', ')} cannot be issued: not in stock — never received, or already consumed.`,
      );
    }
    const holdingLocations = new Set(
      serials.map((sn) => warehouseBySerial.get(sn) ?? null),
    );
    if (
      params.warehouseId &&
      holdingLocations.size === 1 &&
      holdingLocations.has(params.warehouseId)
    )
      return params.warehouseId;
    if (holdingLocations.size === 1)
      return [...holdingLocations][0] ?? params.warehouseId;
    throw new BadRequestException(
      `The serial numbers picked are held at different locations — pick serials from one location.`,
    );
  }

  /**
   * "Insufficient stock" that says what, where and how much — the item, the lot if one was named, the
   * location, what was there and what was needed. Looking those up is best effort: the refusal itself
   * must never fail because a name could not be read.
   */
  private async shortageMessage(
    params: {
      tenantId?: string;
      companyId?: string;
      itemId: string;
      quantity: number;
      lotNo?: string;
      warehouseId?: string;
      applicationDate?: string;
    },
    available: number,
    short: number,
    executor: MySql2Database<typeof schema>,
  ): Promise<string> {
    let itemLabel = `item '${params.itemId}'`;
    let locationNote = '';
    try {
      const [row] = await executor
        .select({
          code: schema.itemMaster.item_code,
          name: schema.itemMaster.item_name,
        })
        .from(schema.itemMaster)
        .where(eq(schema.itemMaster.item_id, params.itemId))
        .limit(1);
      if (row) itemLabel = `${row.code} — ${row.name}`;
      if (params.warehouseId) {
        const [wh] = await executor
          .select({ code: schema.locationMaster.location_code })
          .from(schema.locationMaster)
          .where(eq(schema.locationMaster.location_id, params.warehouseId))
          .limit(1);
        if (wh) locationNote = ` at ${wh.code}`;
      }
    } catch {
      // keep the ids
    }
    const lotNote = params.lotNo ? ` (lot ${params.lotNo})` : '';
    // Stock received under a later posting date is not usable yet - say so, or the shortage looks like a bug.
    let receivedLaterQty = 0;
    if (params.applicationDate && params.tenantId && params.companyId) {
      try {
        const conditions = [
          eq(schema.inventoryLedger.tenant_id, params.tenantId),
          eq(schema.inventoryLedger.company_id, params.companyId),
          eq(schema.inventoryLedger.item_id, params.itemId),
          inArray(schema.inventoryLedger.entry_type, ['POSITIVE', 'TRANSFER']),
          sql`${schema.inventoryLedger.posting_date} > ${params.applicationDate}`,
        ];
        if (params.warehouseId)
          conditions.push(
            eq(schema.inventoryLedger.warehouse_id, params.warehouseId),
          );
        // A shortage of one lot is helped only by later receipts of that lot: other lots' stock would overstate it.
        if (params.lotNo)
          conditions.push(eq(schema.inventoryLedger.lot_no, params.lotNo));
        const [row] = await executor
          .select({
            receivedLaterQty: sql<string>`COALESCE(SUM(${schema.inventoryLedger.remaining_quantity}), 0)`,
          })
          .from(schema.inventoryLedger)
          .where(and(...conditions));
        const laterQty = Number(row?.receivedLaterQty);
        receivedLaterQty = Number.isFinite(laterQty) ? laterQty : 0;
      } catch {
        // best effort
      }
    }
    const notUsableYetNote =
      receivedLaterQty > 0.00005
        ? ` ${roundMoney(receivedLaterQty)} more is received but dated after ${params.applicationDate}, so it cannot be used yet.`
        : '';
    return `Insufficient stock of ${itemLabel}${lotNote}${locationNote}: ${roundMoney(available)} available, ${params.quantity} needed — short by ${roundMoney(short)}.${notUsableYetNote} Receive more stock or lower the quantity.`;
  }

  /**
   * What drawing `drawQty` from a layer costs. A draw that uses the layer up takes the value the layer
   * has left instead of qty x rate: rate is rounded to 6 places, and charging each draw separately
   * would leave a few paise stranded on the receipt (3 units for 10.00 consumed 1+1+1 = 9.9999).
   * Reversals post negative applications, so the sum below already nets them out.
   */
  private async layerDrawCost(
    layer: typeof schema.inventoryLedger.$inferSelect,
    drawQty: number,
    layerRemaining: number,
    executor: MySql2Database<typeof schema>,
  ): Promise<number> {
    const layerRate = Number(layer.rate || 0);
    let drawCost = roundMoney(drawQty * layerRate);
    if (drawQty >= layerRemaining) {
      const layerValue =
        layer.amount != null
          ? Number(layer.amount)
          : roundMoney(Number(layer.quantity) * layerRate);
      const [{ applied }] = await executor
        .select({
          applied: sql<string>`COALESCE(SUM(${schema.inventoryApplication.applied_cost_amount}), 0)`,
        })
        .from(schema.inventoryApplication)
        .where(
          eq(schema.inventoryApplication.inbound_ledger_id, layer.ledger_id),
        );
      const remainingValue = roundMoney(layerValue - Number(applied));
      if (remainingValue >= 0) drawCost = remainingValue;
    }
    return drawCost;
  }

  /**
   * Writes one outbound row (a consumption, a shipment, a negative variance, a sale) and costs it in the same
   * transaction: the row is inserted first, then `allocateAndCostOutbound` draws the stock layers, records what each
   * draw cost, and the row's rate and amount are filled in from that. Quantity is given as a positive number and
   * stored negative. Same refusals as `writePositiveEntry`, plus insufficient stock. The G/L journal is posted separately.
   */
  async writeNegativeEntry(params: WriteNegativeEntryParams) {
    assertInventoryMovement(
      params.transactionType,
      params.entryType || 'NEGATIVE',
    );
    if (params.quantity <= 0) {
      throw new BadRequestException(
        `Outbound quantity must be positive (got ${params.quantity}).`,
      );
    }
    await assertPostingPeriodOpen(this.db, {
      tenantId: params.tenantId,
      companyId: params.companyId,
      postingDate: params.postingDate,
    });

    const [item] = await this.db
      .select()
      .from(schema.itemMaster)
      .where(eq(schema.itemMaster.item_id, params.itemId))
      .limit(1);

    if (!item) {
      throw new BadRequestException(
        `Item with ID '${params.itemId}' not found.`,
      );
    }
    this.assertTracking(item, params.lotNo, params.serialNo, params.lots);
    if (params.lots && params.lotNo) {
      throw new BadRequestException(
        'Name either one lot on the entry or several lots as lines, not both.',
      );
    }

    const ledgerId = randomUUID();

    await this.db.transaction(async (tx) => {
      // Insert first so allocateAndCostOutbound has an outbound_ledger_id to attach applications to.
      await tx.insert(schema.inventoryLedger).values({
        ledger_id: ledgerId,
        tenant_id: params.tenantId,
        company_id: params.companyId,
        item_id: params.itemId,
        item_code: item.item_code,
        item_description: item.item_name,
        document_type: params.documentType,
        document_no: params.documentNo,
        document_line_id: params.documentLineId || null,
        posting_date: params.postingDate,
        external_reference_no: params.externalReferenceNo || null,
        entry_type: params.entryType || 'NEGATIVE',
        transaction_type: params.transactionType,
        gl_mapping_type: params.glMappingType || null,
        quantity: (-Math.abs(params.quantity)).toString(),
        lot_no: params.lotNo || null,
        serial_no: params.serialNo || null,
        uom: params.uom,
        uom_conversion_factor: item.uom_conversion_factor,
        batch_no: params.batchNo || null,
        location_id: params.locationId || null,
        warehouse_id: params.warehouseId || null,
        nob_id: item.nob_id,
        lob_id: item.lob_id,
        category_id: item.category_id,
        created_by: params.userId || null,
      });

      const { totalCost, averageRate, appliedWarehouseId, lotExpiry } =
        await this.allocateAndCostOutbound(
          {
            tenantId: params.tenantId,
            companyId: params.companyId,
            itemId: params.itemId,
            outboundLedgerId: ledgerId,
            quantity: params.quantity,
            lotNo: params.lotNo,
            lots: params.lots,
            serialNo: params.serialNo,
            sourceLedgerId: params.sourceLedgerId,
            costFromLot: params.costFromLot,
            applicationDate: params.postingDate,
            userId: params.userId,
            warehouseId: params.warehouseId,
          },
          tx,
        );

      const finalWarehouseId = appliedWarehouseId || params.warehouseId || null;
      // Several lots: one line per lot says where the stock physically came out; the cost lives on the
      // entry's applications. A single lot is named on the entry itself.
      if (params.lots?.length) {
        await tx.insert(schema.inventoryLedgerLine).values(
          params.lots.map((lot, i) => ({
            tenant_id: params.tenantId,
            company_id: params.companyId,
            ledger_id: ledgerId,
            line_no: i + 1,
            item_id: params.itemId,
            warehouse_id: finalWarehouseId,
            lot_no: lot.lotNo,
            quantity: (-Math.abs(lot.quantity)).toString(),
            expiry_date: lotExpiry?.get(lot.lotNo) ?? null,
          })),
        );
      }
      await tx
        .update(schema.inventoryLedger)
        .set({
          rate: averageRate.toString(),
          amount: (-totalCost).toString(),
          ...(finalWarehouseId ? { warehouse_id: finalWarehouseId } : {}),
        })
        .where(eq(schema.inventoryLedger.ledger_id, ledgerId));
    });

    return this.loadLedgerEntry(ledgerId);
  }

  /**
   * Part E Task 4: the shipment event's one ledger leg. Stock leaves the source
   * now and reaches the destination only when it is received (1 Oct spec
   * "Transfer execution"; 3 Oct spec Part B, cp. 46 "posts received KG once").
   */
  async writeTransferShipment(params: {
    tenantId: string;
    companyId: string;
    itemId: string;
    documentNo: string;
    documentLineId: string;
    postingDate: string;
    quantity: number;
    uom: string;
    fromWarehouseId: string;
    lotNo?: string;
    serialNo?: string;
    /** Cost the shipment from the lot's own receipts (see WriteNegativeEntryParams.costFromLot). */
    costFromLot?: boolean;
    userId?: string;
  }) {
    return this.writeNegativeEntry({
      tenantId: params.tenantId,
      companyId: params.companyId,
      itemId: params.itemId,
      documentType: 'STOCK_TRANSFER',
      documentNo: params.documentNo,
      documentLineId: params.documentLineId,
      postingDate: params.postingDate,
      transactionType: 'TRANSFER_SHIPMENT',
      quantity: params.quantity,
      uom: params.uom,
      lotNo: params.lotNo,
      serialNo: params.serialNo,
      costFromLot: params.costFromLot,
      warehouseId: params.fromWarehouseId,
      userId: params.userId,
    });
  }

  /** The unit cost the shipment carried out of the source, so the receipt values the stock the same. */
  async transferShipmentRate(params: {
    tenantId: string;
    shipmentNo: string;
    lineId: string;
  }): Promise<number> {
    const [row] = await this.db
      .select({
        amount: sql<string>`COALESCE(SUM(${schema.inventoryLedger.amount}), 0)`,
        qty: sql<string>`COALESCE(SUM(${schema.inventoryLedger.quantity}), 0)`,
      })
      .from(schema.inventoryLedger)
      .where(
        and(
          eq(schema.inventoryLedger.tenant_id, params.tenantId),
          eq(schema.inventoryLedger.document_type, 'STOCK_TRANSFER'),
          eq(schema.inventoryLedger.document_no, params.shipmentNo),
          eq(schema.inventoryLedger.document_line_id, params.lineId),
          eq(schema.inventoryLedger.transaction_type, 'TRANSFER_SHIPMENT'),
        ),
      );
    const qty = Math.abs(Number(row?.qty ?? 0));
    if (!(qty > 0))
      throw new BadRequestException(
        `Shipment ${params.shipmentNo} has no posted ledger entry for this line.`,
      );
    return Math.abs(Number(row?.amount ?? 0)) / qty;
  }

  /**
   * What a shipment line still holds in In Transit: |Σ its TRANSFER_SHIPMENT
   * amount| less the TRANSFER_RECEIPT amounts of the receipts already posted
   * against it. The receipt that closes the line takes exactly this, so
   * 10.0000 shipped as 3 units and received 1+1+1 lands 3.3333 + 3.3333 +
   * 3.3334 and 1040 nets to zero (Part E Task 4, fix round 1).
   */
  async transferShipmentRemainingValue(params: {
    tenantId: string;
    shipmentNo: string;
    lineId: string;
    receiptNos: string[];
  }): Promise<number> {
    const sumAmount = (documentNos: string[], transactionType: string) =>
      this.db
        .select({
          amount: sql<string>`COALESCE(SUM(${schema.inventoryLedger.amount}), 0)`,
        })
        .from(schema.inventoryLedger)
        .where(
          and(
            eq(schema.inventoryLedger.tenant_id, params.tenantId),
            eq(schema.inventoryLedger.document_type, 'STOCK_TRANSFER'),
            inArray(schema.inventoryLedger.document_no, documentNos),
            eq(schema.inventoryLedger.document_line_id, params.lineId),
            eq(schema.inventoryLedger.transaction_type, transactionType),
          ),
        );
    const [shipped] = await sumAmount([params.shipmentNo], 'TRANSFER_SHIPMENT');
    const received =
      params.receiptNos.length > 0
        ? (await sumAmount(params.receiptNos, 'TRANSFER_RECEIPT'))[0]
        : undefined;
    const remaining = roundAmount(
      Math.abs(Number(shipped?.amount ?? 0)) -
        Math.abs(Number(received?.amount ?? 0)),
    );
    // The closing receipt writes this into a POSITIVE row, which must never
    // carry a negative amount (Part E Task 4b). Within ±0.0005 of zero is
    // four-place rounding and closes at 0; further below, the receipts have
    // already taken more value than the shipment carried — a data
    // inconsistency to stop on, not to write.
    if (remaining < 0) {
      if (remaining >= -0.0005) return 0;
      throw new ConflictException(
        `Shipment ${params.shipmentNo} has already been received for ${(-remaining).toFixed(4)} more than it carried on this line ` +
          '(data inconsistency); the closing receipt was not posted.',
      );
    }
    return remaining === 0 ? 0 : remaining; // never -0 into the amount column
  }

  /**
   * The receipt event's one ledger leg: into the destination, at the
   * shipment's rate. The amount is quantity × rate rounded to the column's
   * four places, unless the caller passes the closing amount.
   */
  async writeTransferReceipt(params: {
    tenantId: string;
    companyId: string;
    itemId: string;
    documentNo: string;
    documentLineId: string;
    postingDate: string;
    quantity: number;
    uom: string;
    toWarehouseId: string;
    rate: number;
    amount?: number;
    lotNo?: string;
    serialNo?: string;
    userId?: string;
  }) {
    return this.writePositiveEntry({
      tenantId: params.tenantId,
      companyId: params.companyId,
      itemId: params.itemId,
      documentType: 'STOCK_TRANSFER',
      documentNo: params.documentNo,
      documentLineId: params.documentLineId,
      postingDate: params.postingDate,
      transactionType: 'TRANSFER_RECEIPT',
      quantity: params.quantity,
      uom: params.uom,
      rate: params.rate,
      amount: params.amount ?? roundAmount(params.quantity * params.rate),
      lotNo: params.lotNo,
      serialNo: params.serialNo,
      warehouseId: params.toWarehouseId,
      userId: params.userId,
    });
  }

  /** Ledger rows on the active farm. Batch issues carry no warehouse, so they reach their farm through the batch. */
  private farmConditions(): SQL[] {
    const scope = farmScope(this.cls);
    const conditions: SQL[] = [];
    if (scope.farmId) {
      conditions.push(
        or(
          locationOnFarm(schema.inventoryLedger.warehouse_id, scope.farmId),
          and(
            isNull(schema.inventoryLedger.warehouse_id),
            sql`EXISTS (SELECT 1 FROM batch_header b WHERE b.batch_no = ${schema.inventoryLedger.batch_no} AND b.company_id = ${schema.inventoryLedger.company_id} AND b.farm_id = ${scope.farmId})`,
          ),
        )!,
      );
    }
    conditions.push(
      ...restrictedScopeConditions(scope, {
        companyId: schema.inventoryLedger.company_id,
        lobId: schema.inventoryLedger.lob_id,
      }),
    );
    return conditions;
  }

  /** Internal post-write read-back. The writer already authorized its source document; HTTP farm scope belongs only on public reads. */
  private async loadLedgerEntry(ledgerId: string) {
    const [entry] = await this.db
      .select()
      .from(schema.inventoryLedger)
      .where(eq(schema.inventoryLedger.ledger_id, ledgerId))
      .limit(1);
    return entry;
  }

  /** One ledger row by id, or undefined — only if it is inside the user's farm scope. */
  async findOne(ledgerId: string) {
    const [entry] = await this.db
      .select()
      .from(schema.inventoryLedger)
      .where(
        and(
          eq(schema.inventoryLedger.ledger_id, ledgerId),
          ...this.farmConditions(),
        ),
      )
      .limit(1);
    return entry;
  }

  /**
   * One ledger row with what its detail screen shows: the warehouse, the cost applications linking it to the
   * receipts or issues it is matched with, and — for an issue — the costing explanation, or — for a receipt —
   * the lot movements that took stock from it. Null when the row is not found or is outside the user's farm scope.
   */
  async findOneWithDetails(ledgerId: string, tenantId?: string) {
    const conditions: any[] = [
      eq(schema.inventoryLedger.ledger_id, ledgerId),
      ...this.farmConditions(),
    ];
    if (tenantId)
      conditions.push(eq(schema.inventoryLedger.tenant_id, tenantId));

    const [entry] = await this.db
      .select()
      .from(schema.inventoryLedger)
      .where(and(...conditions))
      .limit(1);

    if (!entry) return null;

    let warehouse: any = null;
    if (entry.warehouse_id) {
      const [wh] = await this.db
        .select()
        .from(schema.locationMaster)
        .where(eq(schema.locationMaster.location_id, entry.warehouse_id))
        .limit(1);
      warehouse = wh || null;
    }

    let applications: any[] = [];
    const isInbound =
      entry.entry_type === 'POSITIVE' ||
      (entry.entry_type === 'TRANSFER' && Number(entry.quantity) > 0);

    if (isInbound) {
      applications = await this.db
        .select({
          application_id: schema.inventoryApplication.application_id,
          application_no: schema.inventoryApplication.application_no,
          applied_qty: schema.inventoryApplication.applied_qty,
          applied_cost_amount: schema.inventoryApplication.applied_cost_amount,
          application_date: schema.inventoryApplication.application_date,
          created_at: schema.inventoryApplication.created_at,
          inbound_ledger_id: schema.inventoryApplication.inbound_ledger_id,
          outbound_ledger_id: schema.inventoryApplication.outbound_ledger_id,
          inbound_entry_no: schema.inventoryApplication.inbound_entry_no,
          outbound_entry_no: schema.inventoryApplication.outbound_entry_no,
          document_no: schema.inventoryLedger.document_no,
          document_type: schema.inventoryLedger.document_type,
          transaction_type: schema.inventoryLedger.transaction_type,
          lot_no: schema.inventoryLedger.lot_no,
          serial_no: schema.inventoryLedger.serial_no,
          rate: schema.inventoryLedger.rate,
          unit_cost: sql<string>`ROUND(CAST(${schema.inventoryApplication.applied_cost_amount} AS DECIMAL(18,4)) / NULLIF(CAST(${schema.inventoryApplication.applied_qty} AS DECIMAL(18,4)), 0), 4)`,
        })
        .from(schema.inventoryApplication)
        .leftJoin(
          schema.inventoryLedger,
          eq(
            schema.inventoryApplication.outbound_ledger_id,
            schema.inventoryLedger.ledger_id,
          ),
        )
        .where(eq(schema.inventoryApplication.inbound_ledger_id, ledgerId))
        .orderBy(
          asc(schema.inventoryApplication.application_date),
          asc(schema.inventoryApplication.created_at),
        );
    } else {
      applications = await this.db
        .select({
          application_id: schema.inventoryApplication.application_id,
          application_no: schema.inventoryApplication.application_no,
          applied_qty: schema.inventoryApplication.applied_qty,
          applied_cost_amount: schema.inventoryApplication.applied_cost_amount,
          application_date: schema.inventoryApplication.application_date,
          created_at: schema.inventoryApplication.created_at,
          inbound_ledger_id: schema.inventoryApplication.inbound_ledger_id,
          outbound_ledger_id: schema.inventoryApplication.outbound_ledger_id,
          inbound_entry_no: schema.inventoryApplication.inbound_entry_no,
          outbound_entry_no: schema.inventoryApplication.outbound_entry_no,
          document_no: schema.inventoryLedger.document_no,
          document_type: schema.inventoryLedger.document_type,
          transaction_type: schema.inventoryLedger.transaction_type,
          lot_no: schema.inventoryLedger.lot_no,
          serial_no: schema.inventoryLedger.serial_no,
          rate: schema.inventoryLedger.rate,
          inbound_posting_date: schema.inventoryLedger.posting_date,
          unit_cost: sql<string>`ROUND(CAST(${schema.inventoryApplication.applied_cost_amount} AS DECIMAL(18,4)) / NULLIF(CAST(${schema.inventoryApplication.applied_qty} AS DECIMAL(18,4)), 0), 4)`,
        })
        .from(schema.inventoryApplication)
        .leftJoin(
          schema.inventoryLedger,
          eq(
            schema.inventoryApplication.inbound_ledger_id,
            schema.inventoryLedger.ledger_id,
          ),
        )
        .where(eq(schema.inventoryApplication.outbound_ledger_id, ledgerId))
        .orderBy(
          asc(schema.inventoryApplication.application_date),
          asc(schema.inventoryApplication.created_at),
        );
    }

    // Which lots the stock physically left (or came into): the entry's own lines when it issued from several
    // lots, otherwise the one lot named on the entry.
    const lineRows = await this.db
      .select()
      .from(schema.inventoryLedgerLine)
      .where(eq(schema.inventoryLedgerLine.ledger_id, ledgerId))
      .orderBy(asc(schema.inventoryLedgerLine.line_no));
    const lots = lineRows.length
      ? lineRows.map((l) => ({
          line_no: l.line_no,
          lot_no: l.lot_no,
          serial_no: l.serial_no,
          quantity: Math.abs(Number(l.quantity)),
          expiry_date: l.expiry_date,
        }))
      : entry.lot_no || entry.serial_no
        ? [
            {
              line_no: 1,
              lot_no: entry.lot_no,
              serial_no: entry.serial_no,
              quantity: Math.abs(Number(entry.quantity)),
              expiry_date: entry.expiry_date,
            },
          ]
        : [];

    // Which animals took the stock, and each one's share of the quantity and the cost, with her parity and stage on the entry's date.
    const animalRows = await this.db
      .select({
        animal_id: schema.batchTransaction.animal_id,
        animal_code: schema.animalRegister.animal_code,
        quantity: schema.batchTransaction.quantity,
        amount: schema.batchTransaction.amount,
      })
      .from(schema.batchTransaction)
      .leftJoin(
        schema.animalRegister,
        eq(schema.animalRegister.animal_id, schema.batchTransaction.animal_id),
      )
      .where(eq(schema.batchTransaction.ledger_id, ledgerId));
    const animalIds = animalRows
      .map((a) => a.animal_id)
      .filter((id): id is string => !!id);
    const context = animalIds.length
      ? await loadPostingContext(
          this.db,
          animalIds,
          new Date().toISOString().slice(0, 10),
        )
      : null;
    const animals = animalRows.map((a) => {
      const tag = context?.tag(a.animal_id, entry.posting_date);
      return {
        ...a,
        parity: parityLabel(tag?.parity_number),
        stage: tag?.stage_name ?? null,
      };
    });

    // The QC inspection that released this stock (goods receipt, transfer receipt or semen collection of a QC-required item).
    const qcCols = {
      inspection_id: schema.qcInspection.inspection_id,
      inspection_no: schema.qcInspection.inspection_no,
      status: schema.qcInspection.status,
      result: schema.qcInspection.result,
    };
    let [qc] = await this.db
      .select(qcCols)
      .from(schema.qcInspection)
      .where(eq(schema.qcInspection.ledger_entry_id, ledgerId))
      .limit(1);
    if (!qc && entry.lot_no && entry.item_id && isInbound) {
      [qc] = await this.db
        .select(qcCols)
        .from(schema.qcInspection)
        .where(
          and(
            eq(schema.qcInspection.item_id, entry.item_id),
            eq(schema.qcInspection.lot_no, entry.lot_no),
          ),
        )
        .limit(1);
    }

    return {
      ...entry,
      warehouse,
      qc_inspection: qc ?? null,
      lots,
      costing:
        !isInbound && applications.length > 0
          ? await this.costingExplanation(entry, applications)
          : null,
      lot_issues: isInbound ? await this.lotMovements(entry) : [],
      animals: animals.filter((a) => a.animal_id),
      applications,
    };
  }

  /**
   * The working behind an issue's cost, for the "Show calculation" panel: FIFO lists each receipt drawn at
   * its own rate; Average adds the stock book as it stood before the entry (every earlier movement of the
   * item at the location, by Entry No.) and the average taken from it; Standard names the standard cost.
   */
  private async costingExplanation(
    entry: typeof schema.inventoryLedger.$inferSelect,
    applications: any[],
  ) {
    const [item] = await this.db
      .select({
        valuation_method: schema.itemMaster.valuation_method,
        standard_cost: schema.itemMaster.standard_cost,
      })
      .from(schema.itemMaster)
      .where(eq(schema.itemMaster.item_id, entry.item_id!))
      .limit(1);
    const method = costingMethodOf(item?.valuation_method);

    let book: Parameters<typeof explainCosting>[0]['book'];
    if (method === 'AVG') {
      const before = [
        eq(schema.inventoryLedger.tenant_id, entry.tenant_id),
        eq(schema.inventoryLedger.company_id, entry.company_id),
        eq(schema.inventoryLedger.item_id, entry.item_id!),
        inArray(schema.inventoryLedger.entry_type, [
          'POSITIVE',
          'NEGATIVE',
          'TRANSFER',
        ]),
        lt(schema.inventoryLedger.entry_no, entry.entry_no!),
      ];
      if (entry.warehouse_id)
        before.push(
          eq(schema.inventoryLedger.warehouse_id, entry.warehouse_id),
        );
      const quantityColumn = schema.inventoryLedger.quantity;
      const amountColumn = schema.inventoryLedger.amount;
      const [sums] = await this.db
        .select({
          receiptsQuantity: sql<string>`COALESCE(SUM(CASE WHEN ${quantityColumn} > 0 THEN ${quantityColumn} ELSE 0 END), 0)`,
          receiptsValue: sql<string>`COALESCE(SUM(CASE WHEN ${quantityColumn} > 0 THEN ${amountColumn} ELSE 0 END), 0)`,
          issuedQuantity: sql<string>`COALESCE(SUM(CASE WHEN ${quantityColumn} < 0 THEN -${quantityColumn} ELSE 0 END), 0)`,
          issuedValue: sql<string>`COALESCE(SUM(CASE WHEN ${quantityColumn} < 0 THEN -${amountColumn} ELSE 0 END), 0)`,
        })
        .from(schema.inventoryLedger)
        .where(and(...before));
      const receiptRows = await this.db
        .select({
          entry_no: schema.inventoryLedger.entry_no,
          document_no: schema.inventoryLedger.document_no,
          posting_date: schema.inventoryLedger.posting_date,
          transaction_type: schema.inventoryLedger.transaction_type,
          reversal_of_ledger_id: schema.inventoryLedger.reversal_of_ledger_id,
          quantity: schema.inventoryLedger.quantity,
          rate: schema.inventoryLedger.rate,
          amount: schema.inventoryLedger.amount,
        })
        .from(schema.inventoryLedger)
        .where(and(...before, sql`${quantityColumn} > 0`))
        .orderBy(asc(schema.inventoryLedger.entry_no))
        .limit(50);
      const receipts: ExplainBookReceipt[] = receiptRows.map((r) => ({
        entry_no: r.entry_no,
        document_no: r.document_no,
        posting_date: r.posting_date
          ? String(r.posting_date).slice(0, 10)
          : null,
        transaction_type: r.transaction_type,
        is_reversal: r.reversal_of_ledger_id != null,
        quantity: Number(r.quantity),
        rate: Number(r.rate ?? 0),
        amount: Number(r.amount ?? 0),
      }));
      book = {
        receipts,
        receiptsQuantity: Number(sums?.receiptsQuantity ?? 0),
        receiptsValue: Number(sums?.receiptsValue ?? 0),
        issuedQuantity: Number(sums?.issuedQuantity ?? 0),
        issuedValue: Number(sums?.issuedValue ?? 0),
      };
    }

    return explainCosting({
      method,
      quantity: Math.abs(Number(entry.quantity)),
      totalCost: applications.reduce(
        (n, x) => n + Number(x.applied_cost_amount || 0),
        0,
      ),
      standardCost:
        item?.standard_cost != null ? Number(item.standard_cost) : null,
      draws: applications.map((x) => ({
        inbound_entry_no: x.inbound_entry_no,
        document_no: x.document_no,
        posting_date: x.inbound_posting_date
          ? String(x.inbound_posting_date).slice(0, 10)
          : null,
        lot_no: x.lot_no,
        receipt_rate: Number(x.rate ?? 0),
        quantity: Number(x.applied_qty),
        amount: Number(x.applied_cost_amount),
      })),
      book,
    });
  }

  /**
   * For a receipt of a lot or of serials: every entry that physically took stock out of (or, on a reversal,
   * put it back into) that lot or those serials. This is the physical trail; `applications` is the cost trail
   * (which receipt layer each issue was priced from) and the two need not agree.
   */
  private async lotMovements(
    entry: typeof schema.inventoryLedger.$inferSelect,
  ) {
    if (!entry.lot_no && !entry.serial_no) return [];
    const mine = new Set(parseSerials(entry.serial_no));
    const scope = [
      eq(schema.inventoryLedger.tenant_id, entry.tenant_id),
      eq(schema.inventoryLedger.company_id, entry.company_id),
      eq(schema.inventoryLedger.item_id, entry.item_id!),
      ne(schema.inventoryLedger.ledger_id, entry.ledger_id),
    ];
    const columns = {
      ledger_id: schema.inventoryLedger.ledger_id,
      entry_no: schema.inventoryLedger.entry_no,
      document_type: schema.inventoryLedger.document_type,
      document_no: schema.inventoryLedger.document_no,
      transaction_type: schema.inventoryLedger.transaction_type,
      posting_date: schema.inventoryLedger.posting_date,
      amount: schema.inventoryLedger.amount,
      warehouse_code: schema.locationMaster.location_code,
    };
    const onEntry = await this.db
      .select({
        ...columns,
        quantity: schema.inventoryLedger.quantity,
        lot_no: schema.inventoryLedger.lot_no,
        serial_no: schema.inventoryLedger.serial_no,
      })
      .from(schema.inventoryLedger)
      .leftJoin(
        schema.locationMaster,
        eq(
          schema.inventoryLedger.warehouse_id,
          schema.locationMaster.location_id,
        ),
      )
      .where(
        and(
          ...scope,
          or(
            lt(schema.inventoryLedger.quantity, '0'),
            isNotNull(schema.inventoryLedger.reversal_of_ledger_id),
          )!,
          entry.lot_no
            ? eq(schema.inventoryLedger.lot_no, entry.lot_no)
            : isNotNull(schema.inventoryLedger.serial_no),
        ),
      );
    const onLines = await this.db
      .select({
        ...columns,
        quantity: schema.inventoryLedgerLine.quantity,
        lot_no: schema.inventoryLedgerLine.lot_no,
        serial_no: schema.inventoryLedgerLine.serial_no,
      })
      .from(schema.inventoryLedgerLine)
      .innerJoin(
        schema.inventoryLedger,
        eq(
          schema.inventoryLedgerLine.ledger_id,
          schema.inventoryLedger.ledger_id,
        ),
      )
      .leftJoin(
        schema.locationMaster,
        eq(
          schema.inventoryLedger.warehouse_id,
          schema.locationMaster.location_id,
        ),
      )
      .where(
        and(
          ...scope,
          entry.lot_no
            ? eq(schema.inventoryLedgerLine.lot_no, entry.lot_no)
            : isNotNull(schema.inventoryLedgerLine.serial_no),
        ),
      );
    return [...onEntry, ...onLines]
      .map((r) => {
        if (entry.lot_no) return { ...r, quantity: Number(r.quantity) };
        // Serials: only the ones this receipt brought in, signed like the entry that moved them.
        const matched = parseSerials(r.serial_no).filter((x) => mine.has(x));
        return {
          ...r,
          serial_no: matched.join(', '),
          quantity: (Number(r.quantity) < 0 ? -1 : 1) * matched.length,
        };
      })
      .filter((r) => entry.lot_no || r.quantity !== 0)
      .sort((a, b) => Number(a.entry_no) - Number(b.entry_no));
  }

  /**
   * Complete purchase & consumption ledger history for an item.
   * Feeds the Stock Balance drill-down card with all inbound receipts (and remaining FIFO layers)
   * alongside all outbound consumptions and their exact linked application entries.
   */
  async getItemLedgerHistory(
    itemId: string,
    companyId: string,
    tenantId: string,
  ) {
    const [item] = await this.db
      .select()
      .from(schema.itemMaster)
      .where(
        and(
          eq(schema.itemMaster.item_id, itemId),
          eq(schema.itemMaster.tenant_id, tenantId),
        ),
      )
      .limit(1);

    if (!item) {
      throw new NotFoundException(`Item '${itemId}' not found.`);
    }

    const ledgerConditions: any[] = [
      eq(schema.inventoryLedger.tenant_id, tenantId),
      eq(schema.inventoryLedger.company_id, companyId),
      eq(schema.inventoryLedger.item_id, itemId),
      // The day's observations and overheads are recorded in this ledger too (TDD "Transaction Ledger Structure",
      // row 11) but move no stock; an item's stock card shows its stock movements only (audit H4).
      notInArray(schema.inventoryLedger.entry_type, INFORMATIONAL_ENTRY_TYPES),
      ...this.farmConditions(),
    ];

    const entries = await this.db
      .select({
        ledger_id: schema.inventoryLedger.ledger_id,
        entry_no: schema.inventoryLedger.entry_no,
        document_no: schema.inventoryLedger.document_no,
        document_type: schema.inventoryLedger.document_type,
        transaction_type: schema.inventoryLedger.transaction_type,
        entry_type: schema.inventoryLedger.entry_type,
        posting_date: schema.inventoryLedger.posting_date,
        quantity: schema.inventoryLedger.quantity,
        remaining_quantity: schema.inventoryLedger.remaining_quantity,
        uom: schema.inventoryLedger.uom,
        rate: schema.inventoryLedger.rate,
        amount: schema.inventoryLedger.amount,
        lot_no: schema.inventoryLedger.lot_no,
        serial_no: schema.inventoryLedger.serial_no,
        batch_no: schema.inventoryLedger.batch_no,
        warehouse_id: schema.inventoryLedger.warehouse_id,
        warehouse_code: schema.locationMaster.location_code,
        warehouse_name: schema.locationMaster.location_name,
        external_reference_no: schema.inventoryLedger.external_reference_no,
        created_at: schema.inventoryLedger.created_at,
      })
      .from(schema.inventoryLedger)
      .leftJoin(
        schema.locationMaster,
        eq(
          schema.inventoryLedger.warehouse_id,
          schema.locationMaster.location_id,
        ),
      )
      .where(and(...ledgerConditions))
      .orderBy(
        desc(schema.inventoryLedger.posting_date),
        desc(schema.inventoryLedger.created_at),
      );

    const applications = await this.db
      .select({
        application_id: schema.inventoryApplication.application_id,
        application_no: schema.inventoryApplication.application_no,
        inbound_ledger_id: schema.inventoryApplication.inbound_ledger_id,
        outbound_ledger_id: schema.inventoryApplication.outbound_ledger_id,
        inbound_entry_no: schema.inventoryApplication.inbound_entry_no,
        outbound_entry_no: schema.inventoryApplication.outbound_entry_no,
        applied_qty: schema.inventoryApplication.applied_qty,
        applied_cost_amount: schema.inventoryApplication.applied_cost_amount,
        application_date: schema.inventoryApplication.application_date,
        inbound_document_no: schema.inventoryLedger.document_no,
        inbound_document_type: schema.inventoryLedger.document_type,
        inbound_rate: schema.inventoryLedger.rate,
        inbound_lot_no: schema.inventoryLedger.lot_no,
        inbound_serial_no: schema.inventoryLedger.serial_no,
        unit_cost: sql<string>`ROUND(CAST(${schema.inventoryApplication.applied_cost_amount} AS DECIMAL(18,4)) / NULLIF(CAST(${schema.inventoryApplication.applied_qty} AS DECIMAL(18,4)), 0), 4)`,
      })
      .from(schema.inventoryApplication)
      .leftJoin(
        schema.inventoryLedger,
        eq(
          schema.inventoryApplication.inbound_ledger_id,
          schema.inventoryLedger.ledger_id,
        ),
      )
      .where(
        and(
          eq(schema.inventoryApplication.tenant_id, tenantId),
          eq(schema.inventoryApplication.company_id, companyId),
          eq(schema.inventoryApplication.item_id, itemId),
        ),
      )
      .orderBy(
        desc(schema.inventoryApplication.application_date),
        desc(schema.inventoryApplication.created_at),
      );

    const inboundEntries = entries
      .filter((e) => Number(e.quantity) > 0)
      .map((e) => {
        const apps = applications.filter(
          (a) => a.inbound_ledger_id === e.ledger_id,
        );
        const qtyNum = Number(e.quantity);
        const remNum = Number(e.remaining_quantity ?? qtyNum);
        const consumedQty = Math.max(0, qtyNum - remNum);
        return {
          ...e,
          consumed_qty: consumedQty,
          applications: apps,
        };
      });

    const outboundEntries = entries
      .filter((e) => Number(e.quantity) < 0)
      .map((e) => {
        const apps = applications.filter(
          (a) => a.outbound_ledger_id === e.ledger_id,
        );
        return {
          ...e,
          // What the entry cost in total: the sum of what it drew from each source entry.
          applied_cost_total: apps.reduce(
            (sum, a) => sum + Number(a.applied_cost_amount || 0),
            0,
          ),
          applications: apps,
        };
      });

    const totalOnHand = inboundEntries.reduce(
      (sum, e) => sum + Number(e.remaining_quantity || 0),
      0,
    );
    // FIFO values what is left receipt by receipt; Average values the book (Σ signed amounts), since
    // its issues are priced at the running average rather than at the receipt they drew from.
    const averaged = ['AVG', 'AVERAGE'].includes(
      String(item.valuation_method || '').toUpperCase(),
    );
    const totalValuation = averaged
      ? entries
          .filter((e) =>
            ['POSITIVE', 'NEGATIVE', 'TRANSFER'].includes(String(e.entry_type)),
          )
          .reduce((sum, e) => sum + Number(e.amount || 0), 0)
      : inboundEntries.reduce(
          (sum, e) =>
            sum + Number(e.remaining_quantity || 0) * Number(e.rate || 0),
          0,
        );

    return {
      item: {
        item_id: item.item_id,
        item_code: item.item_code,
        item_name: item.item_name,
        uom_primary: item.uom_primary,
        valuation_method: item.valuation_method || 'FIFO',
        reorder_level:
          item.reorder_level != null ? Number(item.reorder_level) : null,
        min_stock_level:
          item.min_stock_level != null ? Number(item.min_stock_level) : null,
        max_stock_level:
          item.max_stock_level != null ? Number(item.max_stock_level) : null,
      },
      summary: {
        total_on_hand: totalOnHand,
        total_valuation: totalValuation,
        inbound_count: inboundEntries.length,
        outbound_count: outboundEntries.length,
      },
      inbound_entries: inboundEntries,
      outbound_entries: outboundEntries,
    };
  }

  /** One page of the Inventory Ledger list, newest first, with the same filters the export uses. */
  async findAll(query: QueryInventoryLedgerDto, tenantId: string) {
    const conditions = this.listConditions(query, tenantId);
    const limit = query.limit || 50;
    const offset = query.offset || 0;

    const rows = await this.db
      .select({
        ...getTableColumns(schema.inventoryLedger),
        // How many lots the entry issued from, when it names them as lines rather than on the entry itself.
        // The outer column is written out with its table: in a single-table select Drizzle drops the table
        // prefix from columns inside a raw SQL field, which left `ledger_id = ledger_id` comparing the line
        // table with itself and gave every entry the total count of lot lines.
        lot_lines:
          sql<number>`(select count(*) from ${schema.inventoryLedgerLine} ill where ill.ledger_id = ${sql.raw('`inventory_ledger`.`ledger_id`')})`.mapWith(
            Number,
          ),
      })
      .from(schema.inventoryLedger)
      .where(and(...conditions))
      .orderBy(...this.listOrder(query))
      .limit(limit)
      .offset(offset);
    return this.withAnimalParity(rows);
  }

  /**
   * Each entry with the parity and stage of the animals that took it, on its posting date (`parity`, `stage`): the value when they all share it,
   * 'Mixed' when a feed issue fed animals at different parities or stages, null when no animal took it (a receipt, a transfer) or none has one
   * (parity is a sow's). The parity rule is in piggery/animal/animal-parity-expense.ts.
   */
  private async withAnimalParity<
    R extends { ledger_id: string; posting_date: unknown },
  >(
    rows: R[],
  ): Promise<Array<R & { parity: string | null; stage: string | null }>> {
    if (rows.length === 0) return [];
    const animalsOf = new Map<string, string[]>();
    const ledgerIds = [...new Set(rows.map((r) => r.ledger_id))];
    for (let i = 0; i < ledgerIds.length; i += 1000) {
      const links = await this.db
        .selectDistinct({
          ledger_id: schema.batchTransaction.ledger_id,
          animal_id: schema.batchTransaction.animal_id,
        })
        .from(schema.batchTransaction)
        .where(
          and(
            inArray(
              schema.batchTransaction.ledger_id,
              ledgerIds.slice(i, i + 1000),
            ),
            isNotNull(schema.batchTransaction.animal_id),
          ),
        );
      for (const l of links) {
        if (!l.ledger_id || !l.animal_id) continue;
        animalsOf.set(l.ledger_id, [
          ...(animalsOf.get(l.ledger_id) ?? []),
          l.animal_id,
        ]);
      }
    }
    const animalIds = [...new Set([...animalsOf.values()].flat())];
    if (animalIds.length === 0)
      return rows.map((r) => ({ ...r, parity: null, stage: null }));
    const context = await loadPostingContext(
      this.db,
      animalIds,
      new Date().toISOString().slice(0, 10),
    );
    return rows.map((r) => ({
      ...r,
      ...context.shared(animalsOf.get(r.ledger_id) ?? [], r.posting_date),
    }));
  }

  /**
   * Every ledger row matching the list filters (not one page), with the item
   * category and the location codes and names the screen shows, for the Excel
   * and CSV export. Capped so a runaway filter cannot exhaust the server; the
   * caller is told when the cap cut the result short.
   */
  async findAllForExport(
    query: QueryInventoryLedgerDto,
    tenantId: string,
  ): Promise<{ rows: LedgerExportRow[]; truncated: boolean }> {
    const conditions = this.listConditions(query, tenantId);
    // locationMaster refers to itself (parent_location_id), which defeats alias()'s own typing.
    const warehouse = alias(
      schema.locationMaster as any,
      'wh',
    ) as unknown as typeof schema.locationMaster;
    const batchLocation = alias(
      schema.locationMaster as any,
      'bl',
    ) as unknown as typeof schema.locationMaster;

    const rows = await this.db
      .select({
        ledger_id: schema.inventoryLedger.ledger_id,
        entry_no: schema.inventoryLedger.entry_no,
        posting_date: schema.inventoryLedger.posting_date,
        document_type: schema.inventoryLedger.document_type,
        document_no: schema.inventoryLedger.document_no,
        external_reference_no: schema.inventoryLedger.external_reference_no,
        entry_type: schema.inventoryLedger.entry_type,
        transaction_type: schema.inventoryLedger.transaction_type,
        item_code: schema.inventoryLedger.item_code,
        item_description: schema.inventoryLedger.item_description,
        category_code: schema.itemCategoryMaster.category_code,
        category_name: schema.itemCategoryMaster.category_name,
        quantity: schema.inventoryLedger.quantity,
        remaining_quantity: schema.inventoryLedger.remaining_quantity,
        uom: schema.inventoryLedger.uom,
        uom_conversion_factor: schema.inventoryLedger.uom_conversion_factor,
        alternate_quantity: schema.inventoryLedger.alternate_quantity,
        rate: schema.inventoryLedger.rate,
        amount: schema.inventoryLedger.amount,
        lot_no: schema.inventoryLedger.lot_no,
        serial_no: schema.inventoryLedger.serial_no,
        expiry_date: schema.inventoryLedger.expiry_date,
        batch_no: schema.inventoryLedger.batch_no,
        warehouse_code: warehouse.location_code,
        warehouse_name: warehouse.location_name,
        location_code: batchLocation.location_code,
        location_name: batchLocation.location_name,
        // The person, not their user id: the file is read by people. A user no longer on the
        // register keeps the id rather than a blank, so the row still says someone posted it.
        created_by: sql<
          string | null
        >`COALESCE(${schema.userMaster.full_name}, ${schema.inventoryLedger.created_by})`,
        created_at: schema.inventoryLedger.created_at,
      })
      .from(schema.inventoryLedger)
      .leftJoin(
        schema.userMaster,
        eq(schema.inventoryLedger.created_by, schema.userMaster.user_id),
      )
      .leftJoin(
        schema.itemCategoryMaster,
        eq(
          schema.inventoryLedger.category_id,
          schema.itemCategoryMaster.category_id,
        ),
      )
      .leftJoin(
        warehouse,
        eq(schema.inventoryLedger.warehouse_id, warehouse.location_id),
      )
      .leftJoin(
        batchLocation,
        eq(schema.inventoryLedger.location_id, batchLocation.location_id),
      )
      .where(and(...conditions))
      .orderBy(...this.listOrder(query))
      .limit(LEDGER_EXPORT_MAX_ROWS + 1);

    const truncated = rows.length > LEDGER_EXPORT_MAX_ROWS;
    return {
      rows: (await this.withAnimalParity(
        truncated ? rows.slice(0, LEDGER_EXPORT_MAX_ROWS) : rows,
      )) as LedgerExportRow[],
      truncated,
    };
  }

  /** Newest first: by posting date when asked, otherwise by entry number (the order rows were written). */
  private listOrder(query: QueryInventoryLedgerDto) {
    return query.sortBy === 'posting_date'
      ? [
          desc(schema.inventoryLedger.posting_date),
          desc(schema.inventoryLedger.entry_no),
        ]
      : [desc(schema.inventoryLedger.entry_no)];
  }

  /** The list filters, shared by the paged list and the export so the file always matches the screen. */
  private listConditions(
    query: QueryInventoryLedgerDto,
    tenantId: string,
  ): any[] {
    const conditions: any[] = [
      eq(schema.inventoryLedger.tenant_id, tenantId),
      ...this.farmConditions(),
    ];

    if (query.companyId)
      conditions.push(eq(schema.inventoryLedger.company_id, query.companyId));
    if (query.itemId)
      conditions.push(eq(schema.inventoryLedger.item_id, query.itemId));
    if (query.entryNo)
      conditions.push(eq(schema.inventoryLedger.entry_no, query.entryNo));
    if (query.locationId)
      conditions.push(eq(schema.inventoryLedger.location_id, query.locationId));
    if (query.warehouseId)
      conditions.push(
        eq(schema.inventoryLedger.warehouse_id, query.warehouseId),
      );
    if (query.entryType)
      conditions.push(eq(schema.inventoryLedger.entry_type, query.entryType));
    if (query.transactionType)
      conditions.push(
        eq(schema.inventoryLedger.transaction_type, query.transactionType),
      );
    if (query.documentType)
      conditions.push(
        eq(schema.inventoryLedger.document_type, query.documentType),
      );
    if (query.documentNo) {
      conditions.push(
        or(
          like(schema.inventoryLedger.document_no, `%${query.documentNo}%`),
          like(schema.inventoryLedger.batch_no, `%${query.documentNo}%`),
        )!,
      );
    }
    if (query.dateFrom)
      conditions.push(gte(schema.inventoryLedger.posting_date, query.dateFrom));
    if (query.dateTo)
      conditions.push(lte(schema.inventoryLedger.posting_date, query.dateTo));

    return conditions;
  }

  /**
   * Current on-hand quantity per item/warehouse — the FIFO-layer view: each
   * POSITIVE ledger entry (receipt/output/transfer-in) is a layer, and
   * remaining_quantity already tracks what hasn't been consumed off it yet
   * (see writeNegativeEntry's allocateAndCostOutbound). Summing remaining_quantity across
   * an item's layers is exactly its current stock; no separate running
   * balance is maintained anywhere else, so this is computed on read.
   */
  async getStockBalance(query: QueryStockBalanceDto, tenantId: string) {
    // The tenant, the company and the user's farm scope apply to both reads below.
    const tenantCompanyConditions: any[] = [
      eq(schema.inventoryLedger.tenant_id, tenantId),
      eq(schema.inventoryLedger.company_id, query.companyId),
    ];
    const farmScopeConditions = this.farmConditions();
    // On-hand stock is the open receipt layers: inbound rows that still have a remaining quantity.
    const openLayerConditions: any[] = [
      inArray(schema.inventoryLedger.entry_type, ['POSITIVE', 'TRANSFER']),
      isNotNull(schema.inventoryLedger.remaining_quantity),
    ];
    // The screen's own filters, also shared by both reads.
    const filterConditions: any[] = [];
    if (query.warehouseId)
      filterConditions.push(
        eq(schema.inventoryLedger.warehouse_id, query.warehouseId),
      );
    if (query.itemId)
      filterConditions.push(eq(schema.inventoryLedger.item_id, query.itemId));
    if (query.nobId)
      filterConditions.push(eq(schema.itemMaster.nob_id, query.nobId));
    if (query.lobId)
      filterConditions.push(eq(schema.itemMaster.lob_id, query.lobId));
    if (query.asOfDate)
      filterConditions.push(
        lte(schema.inventoryLedger.posting_date, query.asOfDate),
      );
    const conditions: any[] = [
      ...tenantCompanyConditions,
      ...openLayerConditions,
      ...farmScopeConditions,
      ...filterConditions,
    ];

    const rows = await this.db
      .select({
        item_id: schema.inventoryLedger.item_id,
        item_code: schema.inventoryLedger.item_code,
        item_description: schema.inventoryLedger.item_description,
        uom: schema.inventoryLedger.uom,
        warehouse_id: schema.inventoryLedger.warehouse_id,
        warehouse_code: schema.locationMaster.location_code,
        warehouse_name: schema.locationMaster.location_name,
        reorder_level: schema.itemMaster.reorder_level,
        min_stock_level: schema.itemMaster.min_stock_level,
        max_stock_level: schema.itemMaster.max_stock_level,
        on_hand_qty: sql<string>`COALESCE(SUM(${schema.inventoryLedger.remaining_quantity}), 0)`,
        on_hand_value: sql<string>`COALESCE(SUM(${schema.inventoryLedger.remaining_quantity} * ${schema.inventoryLedger.rate}), 0)`,
      })
      .from(schema.inventoryLedger)
      .leftJoin(
        schema.locationMaster,
        eq(
          schema.inventoryLedger.warehouse_id,
          schema.locationMaster.location_id,
        ),
      )
      .innerJoin(
        schema.itemMaster,
        eq(schema.inventoryLedger.item_id, schema.itemMaster.item_id),
      )
      .where(and(...conditions))
      .groupBy(
        schema.inventoryLedger.item_id,
        schema.inventoryLedger.item_code,
        schema.inventoryLedger.item_description,
        schema.inventoryLedger.uom,
        schema.inventoryLedger.warehouse_id,
        schema.locationMaster.location_code,
        schema.locationMaster.location_name,
        schema.itemMaster.reorder_level,
        schema.itemMaster.min_stock_level,
        schema.itemMaster.max_stock_level,
      );

    // Average-costed items are worth their book value (Σ signed amounts), not their receipts' prices:
    // issues are priced at the running average, so what is left is no longer receipt-by-receipt.
    // Same scope and filters, but every stock movement counts (not only the open layers), and only average-costed items.
    const bookConditions: any[] = [
      ...tenantCompanyConditions,
      ...farmScopeConditions,
      ...filterConditions,
      inArray(schema.inventoryLedger.entry_type, [
        'POSITIVE',
        'NEGATIVE',
        'TRANSFER',
      ]),
      inArray(schema.itemMaster.valuation_method, ['AVG', 'AVERAGE']),
    ];
    const bookRows = await this.db
      .select({
        item_id: schema.inventoryLedger.item_id,
        warehouse_id: schema.inventoryLedger.warehouse_id,
        value: sql<string>`COALESCE(SUM(${schema.inventoryLedger.amount}), 0)`,
      })
      .from(schema.inventoryLedger)
      .innerJoin(
        schema.itemMaster,
        eq(schema.inventoryLedger.item_id, schema.itemMaster.item_id),
      )
      .where(and(...bookConditions))
      .groupBy(
        schema.inventoryLedger.item_id,
        schema.inventoryLedger.warehouse_id,
      );
    const bookValue = new Map(
      bookRows.map((b) => [`${b.item_id}|${b.warehouse_id}`, Number(b.value)]),
    );

    const balances = rows
      .map((r) => ({
        ...r,
        item_id: r.item_id!,
        on_hand_qty: Number(r.on_hand_qty),
        on_hand_value:
          bookValue.get(`${r.item_id}|${r.warehouse_id}`) ??
          Number(r.on_hand_value),
        reorder_level: r.reorder_level != null ? Number(r.reorder_level) : null,
        min_stock_level:
          r.min_stock_level != null ? Number(r.min_stock_level) : null,
        max_stock_level:
          r.max_stock_level != null ? Number(r.max_stock_level) : null,
      }))
      .filter((r) => r.on_hand_qty > 0.0001)
      .sort((a, b) => a.item_code.localeCompare(b.item_code));

    if (query.belowReorderOnly) {
      return balances.filter(
        (r) => r.reorder_level != null && r.on_hand_qty <= r.reorder_level,
      );
    }
    return balances;
  }

  /**
   * Feed Forecast (Plan R, spec D19, open question Q6): feed stock of the given
   * silos and stores *as of a date*. getStockBalance reads FIFO remaining
   * quantities, which have no date; the signed quantities do, and their sum is
   * the same number (checked on nf_devco, 26 Sep: every silo and store
   * agreed) — only POSITIVE and NEGATIVE entries move stock. `opening` is
   * everything posted before `stockDate`; `movements` is every posted
   * movement from `stockDate` to `horizonTo` that is not feeding — daily entry
   * posts its feed as document_type BATCH (and its reversal copies that type),
   * the only feeding there is: feeding from the stock date on is exactly what
   * the forecast projects, and counting both would take it twice. A Goods
   * Issue (transaction_type CONSUMPTION) is not feeding — feed issued out of a
   * silo or store by hand is an outflow the projection knows nothing of — so
   * it counts, signed, and its REVERSAL (same document_type, positive) nets it
   * back out on the same terms (fix round 1, Ruling M7). Farm-scoped like
   * every read here.
   */
  async getFeedStockAsOf(
    params: {
      companyId: string;
      warehouseIds: string[];
      stockDate: string;
      horizonTo: string;
    },
    tenantId: string,
  ): Promise<{ opening: FeedStockRow[]; movements: FeedStockMovement[] }> {
    if (!params.warehouseIds.length) return { opening: [], movements: [] };
    const L = schema.inventoryLedger;
    const base = [
      eq(L.tenant_id, tenantId),
      eq(L.company_id, params.companyId),
      isNotNull(L.item_id),
      inArray(L.warehouse_id, params.warehouseIds),
      inArray(L.entry_type, ['POSITIVE', 'NEGATIVE', 'TRANSFER']),
      ...this.farmConditions(),
    ];
    const qty = sql<string>`COALESCE(SUM(${L.quantity}), 0)`;
    const itemCode = sql<string>`MAX(${L.item_code})`;
    const opening = await this.db
      .select({
        warehouse_id: L.warehouse_id,
        item_id: L.item_id,
        item_code: itemCode,
        uom: L.uom,
        qty,
      })
      .from(L)
      .where(and(...base, lt(L.posting_date, params.stockDate)))
      .groupBy(L.warehouse_id, L.item_id, L.uom);
    const movements = await this.db
      .select({
        warehouse_id: L.warehouse_id,
        item_id: L.item_id,
        item_code: itemCode,
        uom: L.uom,
        posting_date: L.posting_date,
        qty,
      })
      .from(L)
      .where(
        and(
          ...base,
          gte(L.posting_date, params.stockDate),
          lte(L.posting_date, params.horizonTo),
          ne(L.document_type, 'BATCH'),
        ),
      )
      .groupBy(L.warehouse_id, L.item_id, L.uom, L.posting_date);
    return {
      opening: opening
        .filter((r) => r.warehouse_id && r.item_id)
        .map((r) => ({
          warehouse_id: r.warehouse_id!,
          item_id: r.item_id!,
          item_code: r.item_code,
          uom: r.uom,
          qty: Number(r.qty),
        })),
      movements: movements
        .filter((r) => r.warehouse_id && r.item_id)
        .map((r) => ({
          warehouse_id: r.warehouse_id!,
          item_id: r.item_id!,
          item_code: r.item_code,
          uom: r.uom,
          posting_date: r.posting_date,
          qty: Number(r.qty),
        })),
    };
  }

  /**
   * Exact ledger evidence visible when a physical count was taken. Unlike the
   * daily forecast read, this also applies created_at so a later back-dated
   * posting cannot rewrite what the counter could have known at countedAt.
   * Cost is available only when every contributing movement has an amount.
   */
  async getSiloStockEvidenceAsOf(
    params: {
      companyId: string;
      siloIds: string[];
      postingDate: string;
      countedAtEpochSeconds: number;
    },
    tenantId: string,
  ): Promise<SiloStockEvidence[]> {
    if (!params.siloIds.length) return [];
    const L = schema.inventoryLedger;
    const rows = await this.db
      .select({
        warehouse_id: L.warehouse_id,
        item_id: L.item_id,
        item_code: sql<string>`MAX(${L.item_code})`,
        uom: L.uom,
        system_qty_kg: sql<string>`COALESCE(SUM(${L.quantity}), 0)`,
        base_value: sql<string | null>`SUM(${L.amount})`,
        valued_entries: sql<number>`COUNT(${L.amount})`,
        costed_entries: sql<number>`SUM(CASE WHEN ${L.rate} IS NOT NULL AND ${L.rate} > 0 THEN 1 ELSE 0 END)`,
        total_entries: sql<number>`COUNT(*)`,
      })
      .from(L)
      .where(
        and(
          eq(L.tenant_id, tenantId),
          eq(L.company_id, params.companyId),
          inArray(L.warehouse_id, params.siloIds),
          // TRANSFER rows are stock too: a Transfer Order receipt brings feed into the silo (and a shipment takes it out
          // of its source), as every other balance in this service counts them.
          inArray(L.entry_type, ['POSITIVE', 'NEGATIVE', 'TRANSFER']),
          lte(L.posting_date, params.postingDate),
          lte(
            L.created_at,
            mysqlTimestampFromEpoch(params.countedAtEpochSeconds),
          ),
          ...this.farmConditions(),
        ),
      )
      .groupBy(L.warehouse_id, L.item_id, L.uom);

    return rows
      .filter(
        (row): row is typeof row & { warehouse_id: string; item_id: string } =>
          Boolean(row.warehouse_id && row.item_id),
      )
      .map((row) => {
        if (row.uom.trim().toUpperCase() !== 'KG') {
          throw new BadRequestException(
            `Physical feed counts require ledger evidence in KG; item '${row.item_code}' has '${row.uom}'. Record an approved UOM conversion in the posting path before counting it.`,
          );
        }
        const quantity = Number(row.system_qty_kg);
        const completeCost =
          Number(row.valued_entries) === Number(row.total_entries) &&
          Number(row.costed_entries) === Number(row.total_entries) &&
          row.base_value !== null &&
          Math.abs(quantity) > 0.000001;
        return {
          warehouse_id: row.warehouse_id!,
          item_id: row.item_id,
          item_code: row.item_code,
          uom: 'KG',
          system_qty_kg: quantity,
          unit_cost_base: completeCost
            ? Number(row.base_value) / quantity
            : null,
        };
      });
  }

  /**
   * The lots of an item that hold stock, for the lot picker on an issue. Usable lots come first — earliest expiry,
   * then oldest receipt — with the first one suggested, and expired lots last.
   */
  async getAvailableLots(query: QueryAvailableLotsDto, tenantId: string) {
    const itemId = query.itemId || query.item_id;
    if (!itemId) {
      throw new BadRequestException('itemId is required.');
    }
    const warehouseId = query.warehouseId || query.warehouse_id;
    const companyId = query.companyId || query.company_id;

    const scope = farmScope(this.cls);
    // What each lot holds — read off the lots themselves, not off any receipt's remaining quantity (that
    // belongs to costing). Farm scope applies to the entries and to the lines alike.
    const balances = await lotBalances(this.db, {
      tenantId,
      itemId,
      companyId,
      warehouseId,
      scopeConditions: (cols) => [
        ...locationReferenceScopeConditions(scope, cols.warehouse_id),
        ...restrictedScopeConditions(scope, { companyId: cols.company_id }),
      ],
    });

    const today = new Date().toISOString().slice(0, 10);
    const lots = balances
      .filter((r) => r.quantity > 0.0001)
      .map((r) => ({
        lot_no: r.lot_no,
        remaining_quantity: r.quantity,
        expiry_date: r.expiry_date,
        posting_date: r.receipt_date,
        expired: !!r.expiry_date && String(r.expiry_date).slice(0, 10) < today,
      }))
      // Usable lots first — earliest expiry, then oldest receipt — and expired lots last, so the
      // first row is the lot to suggest.
      .sort((a, b) => {
        if (a.expired !== b.expired) return a.expired ? 1 : -1;
        if (a.expiry_date && b.expiry_date) {
          const expDiff =
            new Date(a.expiry_date).getTime() -
            new Date(b.expiry_date).getTime();
          if (expDiff !== 0) return expDiff;
        } else if (a.expiry_date && !b.expiry_date) {
          return -1;
        } else if (!a.expiry_date && b.expiry_date) {
          return 1;
        }
        return (
          new Date(a.posting_date).getTime() -
          new Date(b.posting_date).getTime()
        );
      });
    const suggestedIndex = lots.findIndex((l) => !l.expired);
    return lots.map((l, i) => ({ ...l, suggested: i === suggestedIndex }));
  }

  /**
   * The serial numbers of an item that are in stock, for the serial picker on an issue. Each carries its expiry —
   * worked out from the item's shelf life when the receipt gave none — and its receipt date.
   */
  async getAvailableSerials(query: QueryAvailableSerialsDto, tenantId: string) {
    const itemId = query.itemId || query.item_id;
    if (!itemId) {
      throw new BadRequestException('itemId is required.');
    }
    const warehouseId = query.warehouseId || query.warehouse_id;
    const companyId = query.companyId || query.company_id;

    const scope = farmScope(this.cls);
    const [item] = await this.db
      .select({ shelf_life_days: schema.itemMaster.shelf_life_days })
      .from(schema.itemMaster)
      .where(eq(schema.itemMaster.item_id, itemId))
      .limit(1);
    // The serials in stock: counted in by the entries that carry them and out by the entries that issue
    // them — not read off any receipt's remaining quantity (that belongs to costing).
    const inStock = await serialsInStock(this.db, {
      tenantId,
      itemId,
      companyId,
      warehouseId,
      scopeConditions: (cols) => [
        ...locationReferenceScopeConditions(scope, cols.warehouse_id),
        ...restrictedScopeConditions(scope, { companyId: cols.company_id }),
      ],
    });
    return inStock
      .map((r) => {
        let effectiveExpiry = r.expiry_date;
        if (
          !effectiveExpiry &&
          r.receipt_date &&
          r.receipt_date !== '9999-12-31'
        ) {
          const days = item?.shelf_life_days
            ? Number(item.shelf_life_days)
            : 365;
          const d = new Date(r.receipt_date);
          d.setDate(d.getDate() + days);
          effectiveExpiry = d.toISOString().slice(0, 10);
        }
        return {
          serial_no: r.serial_no,
          remaining_quantity: 1,
          expiry_date: effectiveExpiry,
          posting_date: r.receipt_date,
          warehouse_id: r.warehouse_id,
        };
      })
      .sort((a, b) =>
        a.posting_date < b.posting_date
          ? -1
          : a.posting_date > b.posting_date
            ? 1
            : 0,
      );
  }
}
