import { Module } from '@nestjs/common';
import { LogisticsModule } from './logistics.module';
import { LogisticsAlertController } from './logistics-alert.controller';
import { LogisticsAlertService } from './logistics-alert.service';
import { LogisticsAlertSchedulerService } from './logistics-alert-scheduler.service';

/**
 * Logistics Phase 6: the six logistics alerts. Only app.module imports this, as LogisticsCostModule: LogisticsModule is
 * imported by StockTransfer, so adding to it risks the module cycle through stock transfer.
 */
@Module({
  imports: [LogisticsModule],
  controllers: [LogisticsAlertController],
  providers: [LogisticsAlertService, LogisticsAlertSchedulerService],
  exports: [LogisticsAlertService],
})
export class LogisticsAlertModule {}
