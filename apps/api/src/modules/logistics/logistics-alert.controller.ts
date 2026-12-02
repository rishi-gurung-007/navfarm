import { Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { RequireAnyPermission, type RequiredPermission } from '../../common/decorators/require-permission.decorator';
import { FarmScoped } from '../../common/farm-scope';
import { LogisticsAlertService } from './logistics-alert.service';

class LogisticsAlertQueryDto {
  @ApiPropertyOptional({ enum: ['ACTIVE', 'RESOLVED', 'ALL'] })
  @IsOptional() @IsIn(['ACTIVE', 'RESOLVED', 'ALL'])
  status?: 'ACTIVE' | 'RESOLVED' | 'ALL';
}

/** Whoever may view trips, maintenance or trucks may see and acknowledge their alerts; evaluating is idempotent. */
const ANY_LOGISTICS_VIEW: RequiredPermission[] = [
  { moduleCode: 'LOGISTICS', resource: 'TRIP', action: 'view' },
  { moduleCode: 'LOGISTICS', resource: 'MAINTENANCE', action: 'view' },
  { moduleCode: 'LOGISTICS', resource: 'VEHICLE', action: 'view' },
];

/**
 * The six logistics alerts (Logistics Phase 6) under /logistics/alert. Farm-scoped only so the guard resolves the
 * caller's company boundary: these alerts are a company's, not a farm's.
 */
@ApiTags('Logistics') @ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@FarmScoped()
@Controller('logistics/alert')
export class LogisticsAlertController {
  constructor(private readonly alerts: LogisticsAlertService) {}

  @Get() @RequireAnyPermission(...ANY_LOGISTICS_VIEW)
  @ApiOperation({ summary: 'Logistics alerts visible to the caller, newest first' })
  async list(@Query() query: LogisticsAlertQueryDto, @Req() req: any) {
    return { data: await this.alerts.list(query ?? {}, req.user.tenantId, req.user) };
  }

  @Post('evaluate') @HttpCode(200) @RequireAnyPermission(...ANY_LOGISTICS_VIEW)
  @ApiOperation({ summary: "Evaluate the logistics alert rules of every company in the caller's scope now" })
  async evaluate(@Req() req: any) {
    return { data: await this.alerts.evaluateScope(req.user.tenantId, req.user) };
  }

  @Post(':id/acknowledge') @RequireAnyPermission(...ANY_LOGISTICS_VIEW)
  @ApiOperation({ summary: 'Acknowledge a logistics alert' })
  async acknowledge(@Param('id') id: string, @Req() req: any) {
    return { data: await this.alerts.acknowledge(id, req.user.tenantId, req.user) };
  }
}
