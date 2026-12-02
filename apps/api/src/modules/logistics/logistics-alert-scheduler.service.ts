import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { eq } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import * as masterSchema from '../../core/database/master-schema';
import { MASTER_CONNECTION } from '../../core/database/database.tokens';
import { ConnectionManagerService } from '../../core/database/connection-manager.service';
import { LogisticsAlertService } from './logistics-alert.service';

/**
 * Logistics Phase 6: every 15 minutes, for every active tenant, brings the six logistics alerts up to date for each
 * company that has an active rule of those events (or an ACTIVE logistics alert to close). Mirrors the feed scheduler.
 * The timer is OFF unless LOGISTICS_ALERTS_ENABLED=true.
 */
@Injectable()
export class LogisticsAlertSchedulerService {
  private readonly logger = new Logger(LogisticsAlertSchedulerService.name);
  private ticking = false;
  private readonly warned = new Set<string>();

  constructor(
    private readonly cls: ClsService,
    @Inject(MASTER_CONNECTION) private readonly masterDb: MySql2Database<typeof masterSchema>,
    private readonly connections: ConnectionManagerService,
    private readonly alerts: LogisticsAlertService,
  ) {}

  /** A tenant that is not yet migrated would fail every 15 minutes: say so once per process. */
  private warnOnce(key: string, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.logger.warn(message);
  }

  /** The flag is read here, at call time: a decorator option would be read at module load, before .env is in process.env. */
  @Cron('0 */15 * * * *', { name: 'logistics-alert-scheduler' })
  async tick(nowMs: number = Date.now()): Promise<void> {
    if (process.env.LOGISTICS_ALERTS_ENABLED !== 'true') return;
    if (this.ticking) return; // a slow tick is still running; the next one picks up what is due
    this.ticking = true;
    try {
      const tenants = await this.masterDb.select().from(masterSchema.tenantMaster).where(eq(masterSchema.tenantMaster.is_active, true));
      for (const tenant of tenants) {
        try {
          const tenantDb = await this.connections.getTenantConnection(tenant);
          await this.cls.run(async () => {
            this.cls.set('tenantId', tenant.tenant_id);
            this.cls.set('tenantDb', tenantDb);
            const companyIds = await this.alerts.companiesWithRules(tenant.tenant_id);
            for (const companyId of companyIds) {
              try {
                await this.alerts.evaluateCompany(companyId, tenant.tenant_id, nowMs);
              } catch (error) {
                this.warnOnce(`company:${tenant.tenant_code}:${companyId}`, `Logistics alerts skipped company ${companyId} of tenant ${tenant.tenant_code}: ${(error as Error).message}`);
              }
            }
          });
        } catch (error) {
          this.warnOnce(`tenant:${tenant.tenant_code}`, `Logistics alerts skipped tenant ${tenant.tenant_code}: ${(error as Error).message}`);
        }
      }
    } finally {
      this.ticking = false;
    }
  }
}
