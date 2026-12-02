import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, desc, eq } from 'drizzle-orm';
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
  applyFaPlan,
  type FaSyncContext,
  type FaSyncTrigger,
  fetchBcBioAssets,
  fetchBcDeprBooks,
  finishFaSyncLog,
  loadAnimals,
  loadProfiles,
  startFaSyncLog,
} from './bc-fa-sync.engine';
import { type FaSyncPlan, planFaSync } from './bc-fa-sync.planner';

type Db = MySql2Database<typeof schema>;

/**
 * Business Central bio-asset FAs (NavfarmBioAssets) ↔ NAVFarm costing profiles and breeding animals.
 *
 * preview(): read BC and NAVFarm, match and reconcile — writes nothing.
 * sync():    the same, then stores the parent-FA link on each matched profile (item_master.extension_config.bcFa) and
 *            logs the run (integration_sync_log, entity FA). It never changes costing settings, animals or values:
 *            differences and unmatched records are reported for Finance / the BC developer to resolve.
 */
@Injectable()
export class BcFaSyncService {
  private readonly logger = new Logger(BcFaSyncService.name);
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
    return { enabled: this.config.enabled, environment: this.config.environment, companyName: this.config.companyName, ...this.config.fa };
  }

  private async build(tenantId: string) {
    this.tokens.assertConfigured();
    const companyId = await this.vendors.resolveCompanyId(this.db);
    const assets = await fetchBcBioAssets(this.client, this.config);
    const children = assets.filter((a) => !a.Parent && a.Parent_FA_No);
    const deprBooks = await fetchBcDeprBooks(this.client, this.config, children.map((a) => a.No));
    const profiles = await loadProfiles(this.db, tenantId, companyId);
    const animals = await loadAnimals(this.db, tenantId, companyId);
    const plan = planFaSync(assets, profiles, animals, deprBooks, { bookValueTolerance: this.config.fa.bookValueTolerance });
    return { companyId, profiles, plan };
  }

  async preview(tenantId: string) {
    const { plan } = await this.build(tenantId);
    return { status: 'PREVIEW', ...plan };
  }

  async sync(tenantId: string, trigger: FaSyncTrigger, userId?: string | null) {
    if (this.running.has(tenantId)) throw new ConflictException('A fixed-asset sync is already running for this tenant.');
    this.running.add(tenantId);
    try {
      this.tokens.assertConfigured();
      const companyId = await this.vendors.resolveCompanyId(this.db);
      const ctx: FaSyncContext = { tenantId, companyId, userId, trigger };
      const logId = await startFaSyncLog(this.db, ctx);
      let plan: FaSyncPlan | null = null;
      let linksWritten = 0;
      let status: 'SUCCESS' | 'PARTIAL' | 'FAILED' = 'FAILED';
      let error: string | null = null;
      try {
        const built = await this.build(tenantId);
        plan = built.plan;
        linksWritten = await withTenantTransaction(this.cls, () => applyFaPlan(this.db, built.plan, built.profiles));
        const problems = plan.counts.parentsUnmatched + plan.counts.childrenUnmatched + plan.counts.bookValueMismatches + plan.counts.parentsWithDifferences + plan.issues.length;
        status = problems ? 'PARTIAL' : 'SUCCESS';
      } catch (e) {
        error = e instanceof BcApiError ? `${e.message} ${e.hint}` : (e as Error).message;
        this.logger.warn(`Fixed-asset sync failed for tenant ${tenantId}: ${error}`);
      }
      await finishFaSyncLog(this.db, logId, { status, plan, linksWritten, error });
      await this.audit.log({
        tenantId,
        companyId,
        userId: userId ?? undefined,
        action: 'BC_FA_SYNC',
        entityName: 'integration_sync_log',
        entityId: logId,
        newValues: { trigger, status, counts: plan?.counts, linksWritten, error },
      });
      return { logId, status, linksWritten, error, ...(plan ?? {}) };
    } finally {
      this.running.delete(tenantId);
    }
  }

  async recentRuns(tenantId: string, limit = 20) {
    const l = schema.integrationSyncLog;
    return this.db
      .select()
      .from(l)
      .where(and(eq(l.tenant_id, tenantId), eq(l.entity, 'FA')))
      .orderBy(desc(l.started_at))
      .limit(Math.min(100, Math.max(1, limit)));
  }

  /** Hourly, off unless BC_FA_SYNC_SCHEDULE_ENABLED=true. */
  @Cron(CronExpression.EVERY_HOUR, { name: 'bc-fa-sync' })
  async tick(): Promise<void> {
    if (!this.config.enabled || !this.config.fa.scheduleEnabled) return;
    const code = this.config.navfarmTenantCode;
    if (!code) return this.logger.warn('Scheduled fixed-asset sync skipped: BC_NAVFARM_TENANT_CODE is not set.');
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
        const r = await this.sync(tenant.tenant_id, 'SCHEDULED', null);
        this.logger.log(`Scheduled fixed-asset sync: ${r.status}`);
      });
    } catch (e) {
      this.logger.warn(`Scheduled fixed-asset sync failed: ${(e as Error).message}`);
    }
  }
}
