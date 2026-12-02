import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../../core/database/schema';
import * as masterSchema from '../../../../core/database/master-schema';
import { MASTER_CONNECTION } from '../../../../core/database/database.tokens';
import { ConnectionManagerService } from '../../../../core/database/connection-manager.service';
import { withTenantTransaction } from '../../../../common/tenant-transaction';
import { AuditLogService } from '../../../system/audit-log/audit-log.service';
import { BUSINESS_CENTRAL_CONFIG, type BusinessCentralConfig } from '../business-central.config';
import { BcApiError } from '../bc-errors';
import { BcODataClient } from '../bc-odata.client';
import { BcTokenService } from '../bc-token.service';
import { BcVendorSyncService } from '../vendor-sync/bc-vendor-sync.service';
import {
  applyItemPlan,
  fetchBcItems,
  fetchBcItemCards,
  fetchBcItemUoms,
  finishItemSyncLog,
  type ItemSyncContext,
  type ItemSyncResult,
  type ItemSyncTrigger,
  loadExistingItems,
  loadValidItemTypes,
  startItemSyncLog,
  writeItemResultsToBc,
} from './bc-item-sync.engine';
import { type ItemAction, planItemSync } from './bc-item-sync.planner';

type Db = MySql2Database<typeof schema>;

/** What the preview/sync endpoints return: the plan without raw BC payloads. */
export function summariseItemResult(result: ItemSyncResult) {
  const strip = (a: ItemAction) => {
    switch (a.type) {
      case 'CREATE':
        return { type: a.type, itemNo: a.itemNo, name: a.item.item_name, itemType: a.item.item_type, uom: a.item.uom_primary, warnings: a.warnings };
      case 'UPDATE':
        return { type: a.type, itemNo: a.itemNo, name: a.item.item_name, linkExisting: a.linkExisting, restore: a.restore, changes: a.changes, warnings: a.warnings };
      case 'UNCHANGED':
        return { type: a.type, itemNo: a.itemNo };
      case 'DEACTIVATE':
        return { type: a.type, itemNo: a.itemNo, reason: a.reason };
      case 'FAILED':
        return { type: a.type, itemNo: a.itemNo, reason: a.reason };
    }
  };
  return {
    logId: result.logId,
    status: result.status,
    scope: result.scope,
    fetched: result.plan.fetched,
    counts: result.plan.counts,
    blockedReason: result.plan.blockedReason,
    writtenBack: result.writtenBack,
    writeBackErrors: result.writeBackErrors,
    error: result.error,
    actions: result.plan.actions.filter((a) => a.type !== 'UNCHANGED').map(strip),
  };
}

/**
 * Business Central items (NavfarmItems, "NavFarm Sync" ticked) → NAVFarm Item master. Same shape as the vendor sync:
 * preview() reads only; sync() applies the plan in one tenant transaction, logs it in integration_sync_log (entity
 * ITEM), and — when enabled — writes the outcome back onto each BC item; tick() runs hourly when enabled.
 */
@Injectable()
export class BcItemSyncService {
  private readonly logger = new Logger(BcItemSyncService.name);
  private readonly running = new Set<string>();

  constructor(
    @Inject(BUSINESS_CENTRAL_CONFIG) private readonly config: BusinessCentralConfig,
    private readonly client: BcODataClient,
    private readonly tokens: BcTokenService,
    private readonly cls: ClsService,
    private readonly audit: AuditLogService,
    private readonly connections: ConnectionManagerService,
    private readonly vendors: BcVendorSyncService,
    @Inject(MASTER_CONNECTION) private readonly masterDb: MySql2Database<typeof masterSchema>,
  ) {}

  private get db(): Db {
    const db = this.cls.get<Db>('tenantDb');
    if (!db) throw new Error('Tenant database connection context not established.');
    return db;
  }

  settings() {
    const c = this.config.item;
    return {
      enabled: this.config.enabled,
      environment: this.config.environment,
      companyName: this.config.companyName,
      service: c.service,
      uomService: c.uomService,
      scope: c.scope,
      masterSource: c.masterSource,
      scheduleEnabled: c.scheduleEnabled,
      writeBack: c.writeBack,
      typeMap: c.typeMap,
      defaultType: c.defaultType,
    };
  }

  /** Reads BC and the item master and plans — writes nothing anywhere. */
  async plan(tenantId: string) {
    this.tokens.assertConfigured();
    const companyId = await this.vendors.resolveCompanyId(this.db);
    const bcItems = await fetchBcItems(this.client, this.config);
    const units = await fetchBcItemUoms(this.client, this.config, bcItems.map((i) => i.No));
    const cards = await fetchBcItemCards(this.client, this.config, bcItems.map((i) => i.No));
    const existing = await loadExistingItems(this.db, tenantId, companyId);
    const validTypes = await loadValidItemTypes(this.db, tenantId, companyId);
    const plan = planItemSync(bcItems, existing, { ...this.config.item, validTypes, units, cards });
    return { companyId, bcItems, existing, plan };
  }

  async preview(tenantId: string) {
    const { plan } = await this.plan(tenantId);
    return summariseItemResult({ logId: null, status: 'PREVIEW', scope: this.config.item.scope, plan, writtenBack: 0, writeBackErrors: [], error: null });
  }

  async sync(tenantId: string, trigger: ItemSyncTrigger, userId?: string | null) {
    this.tokens.assertConfigured();
    if (this.running.has(tenantId)) throw new ConflictException('An item sync is already running for this tenant.');
    this.running.add(tenantId);
    try {
      const companyId = await this.vendors.resolveCompanyId(this.db);
      const ctx: ItemSyncContext = { tenantId, companyId, userId, trigger };
      const logId = await startItemSyncLog(this.db, ctx);
      const result: ItemSyncResult = {
        logId,
        status: 'FAILED',
        scope: this.config.item.scope,
        plan: { fetched: 0, actions: [], counts: { create: 0, update: 0, unchanged: 0, deactivate: 0, failed: 0 }, blockedReason: null },
        writtenBack: 0,
        writeBackErrors: [],
        error: null,
      };
      try {
        const { bcItems, existing, plan } = await this.plan(tenantId);
        result.plan = plan;
        if (plan.blockedReason) {
          result.error = plan.blockedReason;
        } else {
          await withTenantTransaction(this.cls, () => applyItemPlan(this.db, plan, existing, ctx));
          result.status = plan.counts.failed ? 'PARTIAL' : 'SUCCESS';
          if (this.config.item.writeBack) {
            const wb = await writeItemResultsToBc(this.client, this.config, plan, bcItems);
            result.writtenBack = wb.written;
            result.writeBackErrors = wb.errors;
            if (wb.errors.length && result.status === 'SUCCESS') result.status = 'PARTIAL';
          }
        }
      } catch (error) {
        result.status = 'FAILED';
        result.error = error instanceof BcApiError ? `${error.message} ${error.hint}` : (error as Error).message;
        this.logger.warn(`Item sync failed for tenant ${tenantId}: ${result.error}`);
      }
      await finishItemSyncLog(this.db, logId, result);
      await this.audit.log({
        tenantId,
        companyId,
        userId: userId ?? undefined,
        action: 'BC_ITEM_SYNC',
        entityName: 'integration_sync_log',
        entityId: logId,
        newValues: { trigger, status: result.status, scope: result.scope, counts: result.plan.counts, error: result.error },
      });
      return summariseItemResult(result);
    } finally {
      this.running.delete(tenantId);
    }
  }

  /** Sync only when no successful item sync ran in the last `maxAgeMinutes` (age computed by MySQL). */
  async refreshIfStale(tenantId: string, maxAgeMinutes = 15, userId?: string | null) {
    this.tokens.assertConfigured();
    const l = schema.integrationSyncLog;
    const [last] = await this.db
      .select({ finishedAt: l.finished_at, ageMinutes: sql<number>`timestampdiff(minute, ${l.finished_at}, now())` })
      .from(l)
      .where(and(eq(l.tenant_id, tenantId), eq(l.entity, 'ITEM'), inArray(l.status, ['SUCCESS', 'PARTIAL'])))
      .orderBy(desc(l.finished_at))
      .limit(1);
    if (last && Number(last.ageMinutes) < maxAgeMinutes) return { refreshed: false, lastSyncedAt: last.finishedAt, ageMinutes: Number(last.ageMinutes) };
    if (this.running.has(tenantId)) return { refreshed: false, lastSyncedAt: last?.finishedAt ?? null, running: true };
    return { refreshed: true, result: await this.sync(tenantId, 'AUTO', userId ?? null) };
  }

  async recentRuns(tenantId: string, limit = 20) {
    const l = schema.integrationSyncLog;
    return this.db
      .select()
      .from(l)
      .where(and(eq(l.tenant_id, tenantId), eq(l.entity, 'ITEM')))
      .orderBy(desc(l.started_at))
      .limit(Math.min(100, Math.max(1, limit)));
  }

  /** Hourly, off unless BC_ITEM_SYNC_SCHEDULE_ENABLED=true (read at call time, like the feed scheduler). */
  @Cron(CronExpression.EVERY_HOUR, { name: 'bc-item-sync' })
  async tick(): Promise<void> {
    if (!this.config.enabled || !this.config.item.scheduleEnabled) return;
    const code = this.config.navfarmTenantCode;
    if (!code) return this.logger.warn('Scheduled item sync skipped: BC_NAVFARM_TENANT_CODE is not set.');
    try {
      const [tenant] = await this.masterDb
        .select()
        .from(masterSchema.tenantMaster)
        .where(and(eq(masterSchema.tenantMaster.tenant_code, code), eq(masterSchema.tenantMaster.is_active, true)))
        .limit(1);
      if (!tenant) throw new BadRequestException(`Tenant ${code} (BC_NAVFARM_TENANT_CODE) not found or inactive.`);
      const tenantDb = await this.connections.getTenantConnection(tenant as any);
      await this.cls.run(async () => {
        this.cls.set('tenantId', tenant.tenant_id);
        this.cls.set('tenantDb', tenantDb);
        const result = await this.sync(tenant.tenant_id, 'SCHEDULED', null);
        this.logger.log(`Scheduled item sync: ${result.status} — ${JSON.stringify(result.counts)}`);
      });
    } catch (error) {
      this.logger.warn(`Scheduled item sync failed: ${(error as Error).message}`);
    }
  }
}
