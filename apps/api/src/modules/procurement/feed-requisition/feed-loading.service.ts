import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import { randomUUID } from 'node:crypto';
import * as schema from '../../../core/database/schema';
import { FeedAlertService } from '../../inventory/feed-alert/feed-alert.service';
import { MillCapacityService } from '../../inventory/feed-forecast/mill-capacity.service';
import { withTenantTransaction } from '../../../common/tenant-transaction';
import { activeBinAssignments } from './feed-bin-assignments.query';
import { resolveLoadingBinId } from './feed-requisition-transfer.rules';
import type {
  DispatchFeedLoadingSheetDto,
  FeedLoadingSheetCompartmentDto,
  UpdateFeedLoadingSheetDto,
} from './dto/feed-requisition.dto';

import {
  loadingSheetNo,
  openPartPerLine,
  outstandingKg,
  restProblem,
  type LoadingPart,
} from './feed-rest.rules';
export { loadingSheetNo };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type User = { userId?: string; userType?: string };

@Injectable()
export class FeedLoadingService {
  constructor(
    private readonly cls: ClsService,
    @Optional() private readonly feedAlerts?: FeedAlertService,
    @Optional() private readonly millCapacity?: MillCapacityService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const db = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!db)
      throw new Error('Tenant database connection context not established.');
    return db;
  }

  async createForConsolidation(
    consolidationId: string,
    tenantId: string,
    user: User,
  ) {
    const existing = await this.db
      .select({ id: schema.feedLoadingSheet.loading_sheet_id })
      .from(schema.feedLoadingSheet)
      .where(
        and(
          eq(schema.feedLoadingSheet.tenant_id, tenantId),
          eq(schema.feedLoadingSheet.consolidation_id, consolidationId),
        ),
      )
      .limit(1);
    if (existing.length) return { created: 0, existing: true };
    const [consolidation] = await this.db
      .select({
        no: schema.feedConsolidation.consolidation_no,
        companyId: schema.feedConsolidation.company_id,
      })
      .from(schema.feedConsolidation)
      .where(
        and(
          eq(schema.feedConsolidation.consolidation_id, consolidationId),
          eq(schema.feedConsolidation.tenant_id, tenantId),
        ),
      )
      .limit(1);
    if (!consolidation)
      throw new NotFoundException('Feed consolidation not found.');
    const lines = await this.db
      .select()
      .from(schema.feedConsolidationLine)
      .where(
        eq(schema.feedConsolidationLine.consolidation_id, consolidationId),
      );
    if (!lines.length) return { created: 0, existing: false };
    const itemIds = [...new Set(lines.map((line) => line.item_id))];
    const assignments = await activeBinAssignments(
      this.db,
      consolidation.companyId,
      lines.map((line) => line.production_date),
      itemIds,
      tenantId,
    );
    // Row 60: Loading Sheet No. is LOAD-<Req No>-<Line No>, the requisition
    // line's own number. One sheet per consolidation line, and a requisition
    // line is consolidated once, so the number is unique. Sheets numbered
    // before this rule (LOAD-000001) keep their numbers.
    const requisitionLines = await this.db
      .select({
        line_id: schema.requisitionLine.line_id,
        line_seq: schema.requisitionLine.line_seq,
        req_no: schema.requisition.req_no,
      })
      .from(schema.requisitionLine)
      .innerJoin(
        schema.requisition,
        eq(
          schema.requisition.requisition_id,
          schema.requisitionLine.requisition_id,
        ),
      )
      .where(
        inArray(
          schema.requisitionLine.line_id,
          lines.map((line) => line.requisition_line_id),
        ),
      );
    const requisitionLineById = new Map(
      requisitionLines.map((line) => [line.line_id, line]),
    );
    await this.db.insert(schema.feedLoadingSheet).values(
      lines.map((line) => {
        const binId = resolveLoadingBinId(
          { itemId: line.item_id, productionDate: line.production_date },
          assignments,
        );
        const source = requisitionLineById.get(line.requisition_line_id);
        if (!source)
          throw new NotFoundException(
            'Requisition line for the consolidation line was not found.',
          );
        return {
          loading_sheet_id: randomUUID(),
          loading_sheet_no: loadingSheetNo(source.req_no, source.line_seq),
          tenant_id: tenantId,
          company_id: consolidation.companyId,
          consolidation_id: consolidationId,
          consolidation_line_id: line.consolidation_line_id,
          requisition_id: line.requisition_id,
          requisition_line_id: line.requisition_line_id,
          farm_id: line.farm_id,
          destination_silo_id: line.destination_silo_id,
          item_id: line.item_id,
          mill_loading_bin_id: binId,
          requested_qty_kg: line.requested_qty_kg,
          mill_approved_qty_kg: line.mill_approved_qty_kg,
          scheduled_qty_kg: line.mill_approved_qty_kg,
          requested_delivery_date: line.requested_delivery_date,
          production_date: line.production_date,
          status: 'DRAFT',
        };
      }),
    );
    return { created: lines.length, existing: false };
  }

  async list(tenantId: string, consolidationId?: string) {
    const conditions = [eq(schema.feedLoadingSheet.tenant_id, tenantId)];
    if (consolidationId)
      conditions.push(
        eq(schema.feedLoadingSheet.consolidation_id, consolidationId),
      );
    const rows = await this.db
      .select()
      .from(schema.feedLoadingSheet)
      .where(and(...conditions))
      .orderBy(desc(schema.feedLoadingSheet.created_at));
    return this.decorate(rows);
  }

  async update(
    id: string,
    dto: UpdateFeedLoadingSheetDto,
    tenantId: string,
    user: User,
  ) {
    const [sheet] = await this.db
      .select()
      .from(schema.feedLoadingSheet)
      .where(
        and(
          eq(schema.feedLoadingSheet.loading_sheet_id, id),
          eq(schema.feedLoadingSheet.tenant_id, tenantId),
        ),
      )
      .limit(1);
    if (!sheet)
      throw new NotFoundException('Loading instruction sheet not found.');
    if (sheet.status !== 'DRAFT' && sheet.status !== 'LOADED')
      throw new ConflictException('Only draft loading sheets may be edited.');
    if (dto.compartments !== undefined) {
      await this.replaceCompartments(sheet, dto.compartments, tenantId);
      return this.findOne(id, tenantId);
    }
    const kg =
      dto.kgLoaded ??
      (sheet.kg_loaded == null ? null : Number(sheet.kg_loaded));
    if (
      dto.kgLoaded !== undefined &&
      (!Number.isFinite(dto.kgLoaded) || dto.kgLoaded < 0)
    )
      throw new BadRequestException('KG loaded must be a non-negative number.');
    if (
      dto.kgLoaded !== undefined &&
      dto.kgLoaded > Number(sheet.scheduled_qty_kg)
    )
      throw new ConflictException(
        'KG loaded cannot exceed the mill-approved allocation.',
      );
    if (dto.compartmentNo?.trim()) {
      const conflict = await this.db
        .select({
          id: schema.feedLoadingSheet.loading_sheet_id,
          loadingSheetNo: schema.feedLoadingSheet.loading_sheet_no,
          itemId: schema.feedLoadingSheet.item_id,
          itemCode: schema.itemMaster.item_code,
          itemName: schema.itemMaster.item_name,
          consolidationNo: schema.feedConsolidation.consolidation_no,
          productionDate: schema.feedLoadingSheet.production_date,
        })
        .from(schema.feedLoadingSheet)
        .innerJoin(
          schema.itemMaster,
          eq(schema.itemMaster.item_id, schema.feedLoadingSheet.item_id),
        )
        .innerJoin(
          schema.feedConsolidation,
          eq(
            schema.feedConsolidation.consolidation_id,
            schema.feedLoadingSheet.consolidation_id,
          ),
        )
        .where(
          and(
            eq(schema.feedLoadingSheet.tenant_id, tenantId),
            eq(
              schema.feedLoadingSheet.compartment_no,
              dto.compartmentNo.trim(),
            ),
            eq(schema.feedLoadingSheet.production_date, sheet.production_date!),
            inArray(schema.feedLoadingSheet.status, ['LOADED', 'DISPATCHED']),
            sql`${schema.feedLoadingSheet.loading_sheet_id} <> ${id}`,
          ),
        )
        .limit(1);
      if (conflict.length && conflict[0].itemId !== sheet.item_id) {
        const other = conflict[0];
        throw new ConflictException(
          `Compartment ${dto.compartmentNo.trim()} on production date ${other.productionDate ?? sheet.production_date ?? 'not set'} is already assigned to ${other.itemCode} (${other.itemName}) in loading sheet ${other.loadingSheetNo} / consolidation ${other.consolidationNo}. Choose a different compartment or production date.`,
        );
      }
    }
    if (kg != null && sheet.mill_loading_bin_id) {
      const [bin] = await this.db
        .select({ capacity: schema.locationMaster.bin_capacity_kg })
        .from(schema.locationMaster)
        .where(eq(schema.locationMaster.location_id, sheet.mill_loading_bin_id))
        .limit(1);
      if (bin?.capacity != null && kg > Number(bin.capacity))
        throw new ConflictException(
          'KG loaded exceeds the configured loading BIN capacity.',
        );
    }
    const status = dto.compartmentNo?.trim() && kg != null ? 'LOADED' : 'DRAFT';
    const loadedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
    await this.db
      .update(schema.feedLoadingSheet)
      .set({
        compartment_no: dto.compartmentNo?.trim() || sheet.compartment_no,
        kg_loaded: kg == null ? null : String(kg),
        loaded_by:
          dto.loadedBy?.trim() || sheet.loaded_by || user.userId || null,
        loaded_at: status === 'LOADED' ? loadedAt : sheet.loaded_at,
        status,
      })
      .where(eq(schema.feedLoadingSheet.loading_sheet_id, id));
    return this.findOne(id, tenantId);
  }

  async dispatch(
    id: string,
    tenantId: string,
    dto: DispatchFeedLoadingSheetDto = {},
  ) {
    const [sheet] = await this.db
      .select()
      .from(schema.feedLoadingSheet)
      .where(
        and(
          eq(schema.feedLoadingSheet.loading_sheet_id, id),
          eq(schema.feedLoadingSheet.tenant_id, tenantId),
        ),
      )
      .limit(1);
    if (!sheet)
      throw new NotFoundException('Loading instruction sheet not found.');
    if (sheet.status === 'DISPATCHED') return this.findOne(id, tenantId);
    if (
      sheet.status !== 'LOADED' ||
      !sheet.compartment_no ||
      sheet.kg_loaded == null
    )
      throw new ConflictException(
        'Compartment number and KG loaded are required before dispatch.',
      );
    if (!sheet.shipment_id) {
      throw new ConflictException(
        `Dispatch is blocked for ${sheet.loading_sheet_no}: post the shared Stock Transfer shipment for the released requisition first, then return here to dispatch this loading sheet.`,
      );
    }
    // Row 76 (11 Oct): the optional typed estimated arrival, stored as 'YYYY-MM-DD HH:mm:00' and shown as dd/mm/yy HH:mm.
    const eta = dto.estimatedArrivalAt?.trim()
      ? dto.estimatedArrivalAt.trim().replace('T', ' ').slice(0, 16)
      : null;
    await this.db
      .update(schema.feedLoadingSheet)
      .set({
        status: 'DISPATCHED',
        ...(eta ? { estimated_arrival_at: `${eta}:00` } : {}),
      })
      .where(eq(schema.feedLoadingSheet.loading_sheet_id, id));
    const dispatched = await this.findOne(id, tenantId);
    // W4G1 (Req. rows 74–76): tell the destination farm what left the mill — diet, KG and compartment.
    const kg = Number(dispatched.kg_loaded).toLocaleString('en-US', {
      maximumFractionDigits: 2,
    });
    await this.feedAlerts?.raiseEventSafely(
      { farmId: sheet.farm_id, companyId: sheet.company_id, tenantId },
      {
        eventType: 'MILL_DISPATCH',
        subjectType: 'LOADING_SHEET',
        subjectId: id,
        itemId: sheet.item_id,
        observedValue: Number(dispatched.kg_loaded),
        title: `Feed dispatched: ${sheet.loading_sheet_no}`,
        message:
          `Loading sheet ${sheet.loading_sheet_no} has left the mill for ${dispatched.farm_code ?? 'your farm'}: diet ${dispatched.diet_no ?? dispatched.item_code ?? ''}${dispatched.item_name ? ` (${dispatched.item_name})` : ''}, ${kg} KG, compartment ${sheet.compartment_no}.${eta ? ` ETA ${eta.slice(8, 10)}/${eta.slice(5, 7)}/${eta.slice(2, 4)} ${eta.slice(11, 16)}.` : ''}`.replace(
            /\s+/g,
            ' ',
          ),
      },
    );
    return dispatched;
  }

  /**
   * A shipment goes, line by line, on each shipped line's open loading sheet part: the lowest-numbered one not yet dispatched.
   * Before 26 Nov every open sheet of the requisition took it; with parts, only the part being loaded now on each line does.
   */
  async linkShipment(
    requisitionId: string,
    shipmentId: string,
    shipmentNo: string,
    tenantId: string,
    requisitionLineIds: string[],
  ) {
    if (!requisitionLineIds.length) return;
    const S = schema.feedLoadingSheet;
    const open = await this.db
      .select({
        loading_sheet_id: S.loading_sheet_id,
        requisition_line_id: S.requisition_line_id,
        part_no: S.part_no,
        status: S.status,
      })
      .from(S)
      .where(
        and(
          eq(S.tenant_id, tenantId),
          eq(S.requisition_id, requisitionId),
          inArray(S.requisition_line_id, requisitionLineIds),
          inArray(S.status, ['LOADED', 'DRAFT']),
        ),
      );
    const sheetOfLine = openPartPerLine(open ?? []);
    if (!sheetOfLine.size) return;
    await this.db
      .update(S)
      .set({ shipment_id: shipmentId, shipment_no: shipmentNo })
      .where(inArray(S.loading_sheet_id, [...sheetOfLine.values()]));
  }

  /**
   * A feed shipment needs a loading sheet to go out on, for every line it ships. Once every sheet of a line has been dispatched,
   * what is still owed on it is first scheduled as the next part (scheduleRest); a line with no sheets yet is not held up here.
   */
  async assertCanShip(
    requisitionId: string,
    tenantId: string,
    requisitionLineIds: string[],
  ) {
    if (!requisitionLineIds.length) return;
    const S = schema.feedLoadingSheet;
    const sheets = await this.db
      .select({
        status: S.status,
        loading_sheet_no: S.loading_sheet_no,
        requisition_line_id: S.requisition_line_id,
        req_no: schema.requisition.req_no,
      })
      .from(S)
      .innerJoin(
        schema.requisition,
        eq(schema.requisition.requisition_id, S.requisition_id),
      )
      .where(
        and(
          eq(S.tenant_id, tenantId),
          eq(S.requisition_id, requisitionId),
          inArray(S.requisition_line_id, requisitionLineIds),
        ),
      );
    for (const lineId of requisitionLineIds) {
      const ofLine = (sheets ?? []).filter((s) => s.requisition_line_id === lineId);
      if (!ofLine.length) continue;
      if (ofLine.some((s) => s.status === 'DRAFT' || s.status === 'LOADED')) continue;
      const last = ofLine[ofLine.length - 1];
      throw new ConflictException(
        `Every loading sheet for ${last.req_no} on this line (latest ${last.loading_sheet_no}) has been dispatched. Send the rest from the Loading screen first.`,
      );
    }
  }

  /**
   * Send the rest (plan 2026-11-26-feed-send-rest-later): what the mill still owes on a consolidation line becomes its next
   * loading sheet part, produced on `productionDate` from that day's BIN for the diet, within that day's Mill Capacity. It goes
   * out on the requisition's existing transfer, as a further shipment.
   */
  async scheduleRest(
    loadingSheetId: string,
    dto: { productionDate: string },
    tenantId: string,
    _user: User,
  ) {
    // One transaction, so the row locks below hold until the part is written: two Send the rest calls on a line, or a Close
    // (short) racing one, wait for each other instead of each acting on what it read.
    const id = await withTenantTransaction(this.cls, () => this.writeRestPart(loadingSheetId, dto, tenantId));
    return this.findOne(id, tenantId);
  }

  private async writeRestPart(
    loadingSheetId: string,
    dto: { productionDate: string },
    tenantId: string,
  ): Promise<string> {
    const S = schema.feedLoadingSheet;
    const [sheet] = await this.db
      .select()
      .from(S)
      .where(and(eq(S.loading_sheet_id, loadingSheetId), eq(S.tenant_id, tenantId)))
      .limit(1)
      .for('update');
    if (!sheet) throw new NotFoundException('Loading instruction sheet not found.');
    const rows = await this.db
      .select()
      .from(S)
      .where(
        and(
          eq(S.tenant_id, tenantId),
          eq(S.consolidation_line_id, sheet.consolidation_line_id),
        ),
      )
      .orderBy(asc(S.part_no))
      .for('update');
    const first = rows.find((row) => row.part_no === 1) ?? sheet;
    const parts: LoadingPart[] = rows.map((row) => ({
      part_no: row.part_no,
      loading_sheet_no: row.loading_sheet_no,
      status: row.status,
      scheduled_qty_kg: Number(row.scheduled_qty_kg),
      kg_loaded: row.kg_loaded == null ? null : Number(row.kg_loaded),
      shipment_id: row.shipment_id,
    }));
    const [requisition] = await this.db
      .select({
        req_no: schema.requisition.req_no,
        line_seq: schema.requisitionLine.line_seq,
        qty_shipped: schema.requisitionLine.qty_shipped,
        document_status: schema.requisition.document_status,
        short_closed_at: schema.requisition.short_closed_at,
      })
      .from(schema.requisitionLine)
      .innerJoin(
        schema.requisition,
        eq(schema.requisition.requisition_id, schema.requisitionLine.requisition_id),
      )
      .where(eq(schema.requisitionLine.line_id, sheet.requisition_line_id))
      .limit(1)
      .for('update');
    if (!requisition) throw new NotFoundException('Requisition line for the loading sheet was not found.');
    const owed = outstandingKg(Number(first.mill_approved_qty_kg), parts, Number(requisition.qty_shipped ?? 0));
    const problem = restProblem({
      documentStatus: requisition.document_status,
      shortClosed: !!requisition.short_closed_at,
      outstandingKg: owed,
      parts,
      productionDate: dto.productionDate,
      latestPartDate: rows
        .filter((row) => row.status !== 'CANCELLED' && row.production_date)
        .map((row) => String(row.production_date).slice(0, 10))
        .reduce((latest, d) => (d > latest ? d : latest), ''),
    });
    if (problem) throw new ConflictException(problem);

    const [item] = await this.db
      .select({ item_code: schema.itemMaster.item_code })
      .from(schema.itemMaster)
      .where(eq(schema.itemMaster.item_id, sheet.item_id))
      .limit(1);
    const itemCode = item?.item_code ?? sheet.item_id;
    const assignments = await activeBinAssignments(
      this.db,
      sheet.company_id,
      [dto.productionDate],
      [sheet.item_id],
      tenantId,
    );
    const binId = resolveLoadingBinId(
      { itemId: sheet.item_id, productionDate: dto.productionDate },
      assignments,
    );
    if (!binId)
      throw new BadRequestException(
        `${itemCode} has no active mill BIN assignment on ${dto.productionDate}.`,
      );
    await this.millCapacity?.assertConsolidationWithinCapacity(
      tenantId,
      sheet.company_id,
      [
        {
          productionDate: dto.productionDate,
          itemId: sheet.item_id,
          itemCode,
          millApprovedKg: owed,
        },
      ],
    );

    const partNo = Math.max(...parts.map((p) => p.part_no)) + 1;
    const id = randomUUID();
    await this.db.insert(S).values({
      loading_sheet_id: id,
      loading_sheet_no: loadingSheetNo(requisition.req_no, requisition.line_seq, partNo),
      part_no: partNo,
      tenant_id: tenantId,
      company_id: sheet.company_id,
      consolidation_id: sheet.consolidation_id,
      consolidation_line_id: sheet.consolidation_line_id,
      requisition_id: sheet.requisition_id,
      requisition_line_id: sheet.requisition_line_id,
      farm_id: sheet.farm_id,
      destination_silo_id: sheet.destination_silo_id,
      item_id: sheet.item_id,
      mill_loading_bin_id: binId,
      requested_qty_kg: String(owed),
      mill_approved_qty_kg: String(owed),
      scheduled_qty_kg: String(owed),
      requested_delivery_date: sheet.requested_delivery_date,
      production_date: dto.productionDate,
      compartment_no: null,
      kg_loaded: null,
      shipment_id: null,
      shipment_no: null,
      status: 'DRAFT',
    });
    return id;
  }

  async markReceivedForRequisition(requisitionId: string, tenantId: string) {
    await this.db
      .update(schema.feedLoadingSheet)
      .set({ status: 'RECEIVED' })
      .where(
        and(
          eq(schema.feedLoadingSheet.tenant_id, tenantId),
          eq(schema.feedLoadingSheet.requisition_id, requisitionId),
          eq(schema.feedLoadingSheet.status, 'DISPATCHED'),
        ),
      );
  }

  async findOne(id: string, tenantId: string) {
    const [sheet] = await this.db
      .select()
      .from(schema.feedLoadingSheet)
      .where(
        and(
          eq(schema.feedLoadingSheet.loading_sheet_id, id),
          eq(schema.feedLoadingSheet.tenant_id, tenantId),
        ),
      )
      .limit(1);
    if (!sheet)
      throw new NotFoundException('Loading instruction sheet not found.');
    return (await this.decorate([sheet]))[0];
  }

  private async decorate(
    rows: Array<typeof schema.feedLoadingSheet.$inferSelect>,
  ) {
    if (!rows.length) return [];
    const locationIds = [
      ...new Set(
        rows.flatMap((row) =>
          [
            row.farm_id,
            row.destination_silo_id,
            row.mill_loading_bin_id,
          ].filter((id): id is string => !!id),
        ),
      ),
    ];
    const locations = locationIds.length
      ? await this.db
          .select({
            id: schema.locationMaster.location_id,
            code: schema.locationMaster.location_code,
            name: schema.locationMaster.location_name,
          })
          .from(schema.locationMaster)
          .where(inArray(schema.locationMaster.location_id, locationIds))
      : [];
    const locationById = new Map(
      locations.map((location) => [location.id, location]),
    );
    const itemIds = [...new Set(rows.map((row) => row.item_id))];
    const items = await this.db
      .select({
        id: schema.itemMaster.item_id,
        code: schema.itemMaster.item_code,
        name: schema.itemMaster.item_name,
        diet_no: schema.itemMaster.diet_no,
      })
      .from(schema.itemMaster)
      .where(inArray(schema.itemMaster.item_id, itemIds));
    const itemById = new Map(items.map((item) => [item.id, item]));
    const reqIds = [...new Set(rows.map((row) => row.requisition_id))];
    const requisitions = await this.db
      .select({
        id: schema.requisition.requisition_id,
        no: schema.requisition.req_no,
        document_status: schema.requisition.document_status,
        short_closed_at: schema.requisition.short_closed_at,
      })
      .from(schema.requisition)
      .where(inArray(schema.requisition.requisition_id, reqIds));
    const reqById = new Map(requisitions.map((req) => [req.id, req]));
    const lineIds = [...new Set(rows.map((row) => row.consolidation_line_id))];
    const consolidationLines = lineIds.length
      ? await this.db
          .select({
            id: schema.feedConsolidationLine.consolidation_line_id,
            adjustmentReason: schema.feedConsolidationLine.adjustment_reason,
          })
          .from(schema.feedConsolidationLine)
          .where(
            inArray(
              schema.feedConsolidationLine.consolidation_line_id,
              lineIds,
            ),
          )
      : [];
    const consolidationLineById = new Map(
      consolidationLines.map((line) => [line.id, line]),
    );
    // Row 72: Loaded By is the mill staff name. The column holds either the
    // name the mill typed or, for sheets saved before that, the user's id.
    const sheetIds = rows.map((row) => row.loading_sheet_id);
    const compartments = sheetIds.length
      ? await this.db
          .select()
          .from(schema.feedLoadingSheetCompartment)
          .where(
            inArray(
              schema.feedLoadingSheetCompartment.loading_sheet_id,
              sheetIds,
            ),
          )
      : [];
    const loaderIds = [
      ...new Set(
        [
          ...rows.map((row) => row.loaded_by),
          ...compartments.map((row) => row.loaded_by),
        ].filter((id): id is string => !!id && UUID.test(id)),
      ),
    ];
    const users = loaderIds.length
      ? await this.db
          .select({
            id: schema.userMaster.user_id,
            name: schema.userMaster.full_name,
          })
          .from(schema.userMaster)
          .where(inArray(schema.userMaster.user_id, loaderIds))
      : [];
    const userById = new Map(users.map((user) => [user.id, user.name]));
    const transfers = await transfersByRequisitionLine(
      this.db,
      rows.map((row) => row.requisition_line_id),
    );
    // Req r75/r76: the MILL_DISPATCH alert raised at dispatch is the dispatch notification; read it by its subject.
    const alerts = await this.db
      .select({
        subject_id: schema.feedAlert.subject_id,
        message: schema.feedAlert.message,
        raised_at: schema.feedAlert.raised_at,
      })
      .from(schema.feedAlert)
      .where(
        and(
          eq(schema.feedAlert.event_type, 'MILL_DISPATCH'),
          eq(schema.feedAlert.subject_type, 'LOADING_SHEET'),
          inArray(schema.feedAlert.tenant_id, [
            ...new Set(rows.map((row) => row.tenant_id)),
          ]),
          inArray(schema.feedAlert.company_id, [
            ...new Set(rows.map((row) => row.company_id)),
          ]),
          inArray(schema.feedAlert.subject_id, sheetIds),
        ),
      )
      .orderBy(desc(schema.feedAlert.raised_at));
    const alertBySheet = new Map<
      string,
      { message: string; raised_at: string }
    >();
    for (const alert of alerts)
      if (!alertBySheet.has(alert.subject_id))
        alertBySheet.set(alert.subject_id, alert);
    const compartmentsBySheet = new Map<string, typeof compartments>();
    for (const compartment of compartments) {
      const current =
        compartmentsBySheet.get(compartment.loading_sheet_id) ?? [];
      current.push(compartment);
      compartmentsBySheet.set(compartment.loading_sheet_id, current);
    }
    // Every part of each line, so each sheet can say what the mill still owes on its line (Send the rest).
    const allParts = await this.db
      .select({
        consolidation_line_id: schema.feedLoadingSheet.consolidation_line_id,
        part_no: schema.feedLoadingSheet.part_no,
        loading_sheet_no: schema.feedLoadingSheet.loading_sheet_no,
        status: schema.feedLoadingSheet.status,
        scheduled_qty_kg: schema.feedLoadingSheet.scheduled_qty_kg,
        kg_loaded: schema.feedLoadingSheet.kg_loaded,
        mill_approved_qty_kg: schema.feedLoadingSheet.mill_approved_qty_kg,
        shipment_id: schema.feedLoadingSheet.shipment_id,
        requisition_line_id: schema.feedLoadingSheet.requisition_line_id,
      })
      .from(schema.feedLoadingSheet)
      .where(
        and(
          eq(schema.feedLoadingSheet.tenant_id, rows[0].tenant_id),
          inArray(schema.feedLoadingSheet.consolidation_line_id, lineIds),
        ),
      );
    // What each requisition line's shipments carried: what was sent counts from here, not from kg typed as loaded.
    const requisitionLineIds = [...new Set(rows.map((row) => row.requisition_line_id))];
    const shippedRows = requisitionLineIds.length
      ? await this.db
          .select({ line_id: schema.requisitionLine.line_id, qty_shipped: schema.requisitionLine.qty_shipped })
          .from(schema.requisitionLine)
          .where(inArray(schema.requisitionLine.line_id, requisitionLineIds))
      : [];
    const shippedByRequisitionLine = new Map((shippedRows ?? []).map((r) => [r.line_id, Number(r.qty_shipped ?? 0)]));
    const owedByLine = new Map<string, number>();
    for (const lineId of lineIds) {
      const read = (allParts ?? []).filter((p) => p.consolidation_line_id === lineId);
      const parts = read.length ? read : rows.filter((row) => row.consolidation_line_id === lineId);
      const first = parts.find((p) => p.part_no === 1) ?? parts[0];
      owedByLine.set(
        lineId,
        outstandingKg(
          Number(first.mill_approved_qty_kg),
          parts.map((p) => ({
            part_no: p.part_no,
            loading_sheet_no: p.loading_sheet_no,
            status: p.status,
            scheduled_qty_kg: Number(p.scheduled_qty_kg),
            kg_loaded: p.kg_loaded == null ? null : Number(p.kg_loaded),
            shipment_id: p.shipment_id,
          })),
          shippedByRequisitionLine.get(first.requisition_line_id) ?? 0,
        ),
      );
    }
    return rows.map(({ loaded_by, ...row }) => {
      const location = (id: string | null) =>
        id ? locationById.get(id) : undefined;
      const item = itemById.get(row.item_id);
      const transfer = transfers.get(row.requisition_line_id);
      const detail = (compartmentsBySheet.get(row.loading_sheet_id) ?? []).sort(
        (a, b) => a.line_no - b.line_no,
      );
      const totalLoaded = detail.length
        ? detail
            .reduce(
              (total, compartment) => total + Number(compartment.kg_loaded),
              0,
            )
            .toFixed(4)
        : row.kg_loaded;
      return {
        ...row,
        kg_loaded: totalLoaded,
        compartments: detail.map((compartment) => ({
          ...compartment,
          loaded_by_name: !compartment.loaded_by
            ? null
            : UUID.test(compartment.loaded_by)
              ? (userById.get(compartment.loaded_by) ?? null)
              : compartment.loaded_by,
        })),
        adjustment_reason:
          consolidationLineById.get(row.consolidation_line_id)
            ?.adjustmentReason ?? null,
        requisition_no: reqById.get(row.requisition_id)?.no ?? null,
        farm_code: location(row.farm_id)?.code ?? null,
        farm_name: location(row.farm_id)?.name ?? null,
        destination_silo_code: location(row.destination_silo_id)?.code ?? null,
        destination_silo_name: location(row.destination_silo_id)?.name ?? null,
        item_code: item?.code ?? null,
        item_name: item?.name ?? null,
        diet_no: item?.diet_no ?? null,
        mill_loading_bin_code: location(row.mill_loading_bin_id)?.code ?? null,
        mill_loading_bin_name: location(row.mill_loading_bin_id)?.name ?? null,
        loaded_by_name: !loaded_by
          ? null
          : UUID.test(loaded_by)
            ? (userById.get(loaded_by) ?? null)
            : loaded_by,
        transfer_id: transfer?.transfer_id ?? null,
        transfer_no: transfer?.transfer_no ?? null,
        truck_no: transfer?.vehicle_no ?? null,
        dispatch_notification_status: alertBySheet.has(row.loading_sheet_id)
          ? 'SENT'
          : 'NOT_SENT',
        dispatch_notification_message:
          alertBySheet.get(row.loading_sheet_id)?.message ?? null,
        dispatch_notification_at:
          alertBySheet.get(row.loading_sheet_id)?.raised_at ?? null,
        part_no: row.part_no ?? 1,
        // A closed requisition (all received, or closed short) owes nothing more, whatever its parts loaded.
        outstanding_kg:
          reqById.get(row.requisition_id)?.short_closed_at ||
          reqById.get(row.requisition_id)?.document_status === 'RECEIVED'
            ? 0
            : (owedByLine.get(row.consolidation_line_id) ?? 0),
      };
    });
  }

  private async replaceCompartments(
    sheet: typeof schema.feedLoadingSheet.$inferSelect,
    input: FeedLoadingSheetCompartmentDto[],
    tenantId: string,
  ) {
    const lines = input.map((line, index) => ({
      ...line,
      compartmentNo: line.compartmentNo.trim(),
      loadedBy: line.loadedBy?.trim() || null,
      loadedAt: line.loadedAt?.trim()
        ? line.loadedAt.trim().replace('T', ' ').slice(0, 19)
        : null,
      lineNo: (index + 1) * 10000,
    }));
    if (lines.some((line) => !line.compartmentNo))
      throw new BadRequestException(
        'Every loading compartment needs a compartment number.',
      );
    if (new Set(lines.map((line) => line.compartmentNo)).size !== lines.length)
      throw new ConflictException(
        'A loading sheet cannot repeat a compartment number.',
      );
    const total = lines.reduce((sum, line) => sum + line.kgLoaded, 0);
    if (!Number.isFinite(total) || total > Number(sheet.scheduled_qty_kg))
      throw new ConflictException(
        'Total KG loaded cannot exceed the mill-approved allocation.',
      );
    if (
      lines.some(
        (line) => !Number.isFinite(line.kgLoaded) || line.kgLoaded <= 0,
      )
    )
      throw new BadRequestException(
        'Each loading compartment must have positive KG loaded.',
      );
    const existing = await this.db
      .select({ id: schema.feedLoadingSheetCompartment.compartment_id })
      .from(schema.feedLoadingSheetCompartment)
      .where(
        eq(
          schema.feedLoadingSheetCompartment.loading_sheet_id,
          sheet.loading_sheet_id,
        ),
      );
    if (existing.length)
      await this.db
        .delete(schema.feedLoadingSheetCompartment)
        .where(
          eq(
            schema.feedLoadingSheetCompartment.loading_sheet_id,
            sheet.loading_sheet_id,
          ),
        );
    if (lines.length)
      await this.db.insert(schema.feedLoadingSheetCompartment).values(
        lines.map((line) => ({
          compartment_id: line.compartmentId ?? randomUUID(),
          loading_sheet_id: sheet.loading_sheet_id,
          line_no: line.lineNo,
          compartment_no: line.compartmentNo,
          kg_loaded: String(line.kgLoaded),
          loaded_by: line.loadedBy,
          loaded_at: line.loadedAt,
        })),
      );
    const loadedAt =
      lines
        .map((line) => line.loadedAt)
        .filter(Boolean)
        .sort()
        .at(-1) ?? null;
    await this.db
      .update(schema.feedLoadingSheet)
      .set({
        compartment_no:
          lines.map((line) => line.compartmentNo).join(', ') || null,
        kg_loaded: lines.length ? total.toFixed(4) : null,
        loaded_by: lines[0]?.loadedBy ?? null,
        loaded_at: loadedAt,
        status: lines.length ? 'LOADED' : 'DRAFT',
      })
      .where(
        and(
          eq(schema.feedLoadingSheet.loading_sheet_id, sheet.loading_sheet_id),
          eq(schema.feedLoadingSheet.tenant_id, tenantId),
        ),
      );
  }
}

/** The shared Stock Transfer that carries each requisition line (one per line, created at Release). */
export async function transfersByRequisitionLine(
  db: MySql2Database<typeof schema>,
  requisitionLineIds: string[],
) {
  const ids = [...new Set(requisitionLineIds)];
  const rows = ids.length
    ? await db
        .select({
          requisition_line_id: schema.stockTransferLine.requisition_line_id,
          transfer_id: schema.stockTransfer.transfer_id,
          transfer_no: schema.stockTransfer.transfer_no,
          vehicle_no: schema.stockTransfer.vehicle_no,
        })
        .from(schema.stockTransferLine)
        .innerJoin(
          schema.stockTransfer,
          eq(
            schema.stockTransfer.transfer_id,
            schema.stockTransferLine.transfer_id,
          ),
        )
        .where(
          and(
            inArray(schema.stockTransferLine.requisition_line_id, ids),
            isNull(schema.stockTransfer.deleted_at),
          ),
        )
    : [];
  const byLine = new Map<
    string,
    { transfer_id: string; transfer_no: string; vehicle_no: string | null }
  >();
  for (const row of rows)
    if (row.requisition_line_id && !byLine.has(row.requisition_line_id))
      byLine.set(row.requisition_line_id, {
        transfer_id: row.transfer_id,
        transfer_no: row.transfer_no,
        vehicle_no: row.vehicle_no ?? null,
      });
  return byLine;
}
