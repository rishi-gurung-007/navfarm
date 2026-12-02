import { Module } from '@nestjs/common';
import { UomModule } from '../master-data/uom/uom.module';
import { LOGISTICS_CONTROLLERS } from './logistics-master.controller';
import { LogisticsMasterService } from './logistics-master.service';
import { LogisticsTripController } from './logistics-trip.controller';
import { LogisticsTripService } from './logistics-trip.service';
import { RoadDistanceController } from './road-distance.controller';
import { RoadDistanceService } from './road-distance.service';
import { MaintenanceChecksService } from './maintenance-checks.service';
import { WorkOrderController } from './work-order.controller';
import { WorkOrderService } from './work-order.service';

/** Logistics (NAVFarm TDD: Logistics Module). Phase 1: the masters a trip is planned from. Phase 2: trips. Phase 5: work orders. */
@Module({
  imports: [UomModule],
  controllers: [...LOGISTICS_CONTROLLERS, RoadDistanceController, LogisticsTripController, WorkOrderController],
  providers: [LogisticsMasterService, RoadDistanceService, LogisticsTripService, MaintenanceChecksService, WorkOrderService],
  exports: [LogisticsMasterService, LogisticsTripService, MaintenanceChecksService, WorkOrderService],
})
export class LogisticsModule {}
