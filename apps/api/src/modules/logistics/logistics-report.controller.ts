import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { FarmScoped } from '../../common/farm-scope';
import { LogisticsReportService } from './logistics-report.service';
import { DueQueryDto, RangeQueryDto } from './reports/logistics-report.dto';
import { envelope } from './reports/report-common';

/** Logistics Phase 7 reports under /reports/logistics, each behind its own REPORTS key. Read-only. */
@ApiTags('Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@FarmScoped()
@Controller('reports/logistics')
export class LogisticsReportController {
  constructor(private readonly reports: LogisticsReportService) {}

  @Get('document-expiry')
  @RequirePermission('REPORTS', 'LOGISTICS_DOCUMENT_EXPIRY', 'view')
  @ApiOperation({ summary: 'Truck papers expired or expiring within N days' })
  async documentExpiry(@Query() query: DueQueryDto, @Req() req: any) {
    const data = await this.reports.documentExpiry(
      query ?? {},
      req.user?.tenantId || req['tenantId'],
    );
    return envelope('Document expiry report retrieved successfully.', data);
  }

  @Get('maintenance-due')
  @RequirePermission('REPORTS', 'LOGISTICS_MAINTENANCE_DUE', 'view')
  @ApiOperation({
    summary: 'Service plans overdue, due soon or falling due within N days',
  })
  async maintenanceDue(@Query() query: DueQueryDto, @Req() req: any) {
    const data = await this.reports.maintenanceDue(
      query ?? {},
      req.user?.tenantId || req['tenantId'],
    );
    return envelope('Maintenance due report retrieved successfully.', data);
  }

  @Get('trip-register')
  @RequirePermission('REPORTS', 'LOGISTICS_TRIP_REGISTER', 'view')
  @ApiOperation({ summary: 'Trips of a date range with their load and cost' })
  async tripRegister(@Query() query: RangeQueryDto, @Req() req: any) {
    const data = await this.reports.tripRegister(
      query,
      req.user?.tenantId || req['tenantId'],
    );
    return envelope('Trip register report retrieved successfully.', data);
  }

  @Get('estimate-vs-actual')
  @RequirePermission('REPORTS', 'LOGISTICS_ESTIMATE_VS_ACTUAL', 'view')
  @ApiOperation({
    summary:
      'Estimated against actual cost per trip, with the variance and the company limit',
  })
  async estimateVsActual(@Query() query: RangeQueryDto, @Req() req: any) {
    const data = await this.reports.estimateVsActual(
      query,
      req.user?.tenantId || req['tenantId'],
    );
    return envelope('Estimate vs actual report retrieved successfully.', data);
  }

  @Get('cost-per-farm')
  @RequirePermission('REPORTS', 'LOGISTICS_COST_PER_FARM', 'view')
  @ApiOperation({
    summary:
      "Actual trip cost per farm and cost type, with each farm's trips and weight shipped",
  })
  async costPerFarm(@Query() query: RangeQueryDto, @Req() req: any) {
    const data = await this.reports.costPerFarm(
      query,
      req.user?.tenantId || req['tenantId'],
    );
    return envelope('Cost per farm report retrieved successfully.', data);
  }

  @Get('vehicle-utilisation')
  @RequirePermission('REPORTS', 'LOGISTICS_VEHICLE_UTILISATION', 'view')
  @ApiOperation({
    summary:
      'Trips, km, days on the road and days in the workshop per truck, with its utilisation',
  })
  async vehicleUtilisation(@Query() query: RangeQueryDto, @Req() req: any) {
    const data = await this.reports.vehicleUtilisation(
      query,
      req.user?.tenantId || req['tenantId'],
    );
    return envelope('Vehicle utilisation report retrieved successfully.', data);
  }
}
