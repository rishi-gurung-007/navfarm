import { Module } from '@nestjs/common';
import { ExpenseModule } from '../finance/expense/expense.module';
import { ApprovalModule } from '../production/approval/approval.module';
import { LogisticsModule } from './logistics.module';
import { LogisticsCostController, LogisticsVoucherController } from './logistics-cost.controller';
import { LogisticsCostService } from './logistics-cost.service';
import { LogisticsRateApprovalController } from './logistics-rate-approval.controller';
import { LogisticsRateApprovalService } from './logistics-rate-approval.service';
import { LogisticsVoucherApprovalService } from './logistics-voucher-approval.service';

/**
 * Logistics Phase 4: approvals, trip costs and close. Only app.module imports this: LogisticsModule is imported by
 * StockTransfer, which ApprovalModule reaches, so putting these there would make a module cycle.
 */
@Module({
  imports: [LogisticsModule, ApprovalModule, ExpenseModule],
  controllers: [LogisticsRateApprovalController, LogisticsCostController, LogisticsVoucherController],
  providers: [LogisticsRateApprovalService, LogisticsCostService, LogisticsVoucherApprovalService],
})
export class LogisticsCostModule {}
