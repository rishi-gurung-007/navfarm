import 'reflect-metadata';
import { REQUIRE_PERMISSION_KEY } from '../../common/decorators/require-permission.decorator';
import { FARM_SCOPED_KEY } from '../../common/farm-scope';
import { LogisticsReportController } from './logistics-report.controller';

describe('LogisticsReportController', () => {
  it('is farm-scoped', () => {
    expect(
      Reflect.getMetadata(FARM_SCOPED_KEY, LogisticsReportController),
    ).toBe(true);
  });

  it('guards document-expiry with its own REPORTS key', () => {
    const handler = LogisticsReportController.prototype.documentExpiry;
    expect(Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler)).toEqual({
      moduleCode: 'REPORTS',
      resource: 'LOGISTICS_DOCUMENT_EXPIRY',
      action: 'view',
    });
  });

  it('guards maintenance-due with its own REPORTS key', () => {
    const handler = LogisticsReportController.prototype.maintenanceDue;
    expect(Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler)).toEqual({
      moduleCode: 'REPORTS',
      resource: 'LOGISTICS_MAINTENANCE_DUE',
      action: 'view',
    });
  });

  it('guards trip-register with its own REPORTS key', () => {
    const handler = LogisticsReportController.prototype.tripRegister;
    expect(Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler)).toEqual({
      moduleCode: 'REPORTS',
      resource: 'LOGISTICS_TRIP_REGISTER',
      action: 'view',
    });
  });

  it('guards estimate-vs-actual with its own REPORTS key', () => {
    const handler = LogisticsReportController.prototype.estimateVsActual;
    expect(Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler)).toEqual({
      moduleCode: 'REPORTS',
      resource: 'LOGISTICS_ESTIMATE_VS_ACTUAL',
      action: 'view',
    });
  });

  it('guards cost-per-farm with its own REPORTS key', () => {
    const handler = (LogisticsReportController.prototype as any).costPerFarm;
    expect(handler).toBeDefined();
    expect(Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler)).toEqual({
      moduleCode: 'REPORTS',
      resource: 'LOGISTICS_COST_PER_FARM',
      action: 'view',
    });
  });

  it('guards vehicle-utilisation with its own REPORTS key', () => {
    const handler = (LogisticsReportController.prototype as any)
      .vehicleUtilisation;
    expect(handler).toBeDefined();
    expect(Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler)).toEqual({
      moduleCode: 'REPORTS',
      resource: 'LOGISTICS_VEHICLE_UTILISATION',
      action: 'view',
    });
  });
});
