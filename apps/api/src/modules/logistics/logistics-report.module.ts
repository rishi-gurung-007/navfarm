import { Module } from '@nestjs/common';
import { LogisticsModule } from './logistics.module';
import { LogisticsReportController } from './logistics-report.controller';
import { LogisticsReportService } from './logistics-report.service';

/** Logistics Phase 7 reports. Only app.module imports this, as LogisticsAlertModule (module cycle through stock transfer). */
@Module({
  imports: [LogisticsModule],
  controllers: [LogisticsReportController],
  providers: [LogisticsReportService],
})
export class LogisticsReportModule {}
