import { Body, Controller, Delete, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { RequireAnyPermission, RequirePermission } from '../../common/decorators/require-permission.decorator';
import { FarmScoped } from '../../common/farm-scope';
import { LogisticsCostService, TripCostInput } from './logistics-cost.service';
import { LogisticsVoucherApprovalService } from './logistics-voucher-approval.service';

/**
 * Actual costs of a trip (Logistics Phase 4), under the trip's own permissions. Farm-scoped as the trip routes are:
 * the service loads the trip through the same company and farm scope. Bodies are checked by the service.
 */
@ApiTags('Logistics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('logistics/trip')
@FarmScoped()
export class LogisticsCostController {
  constructor(private readonly costs: LogisticsCostService) {}

  @Get(':id/costs')
  @RequirePermission('LOGISTICS', 'TRIP', 'view')
  @ApiOperation({ summary: "A trip's estimate, actual cost lines and variance" })
  async view(@Param('id') id: string, @Req() req: any) {
    return { data: await this.costs.view(id, req.user.tenantId) };
  }

  @Post(':id/costs')
  @RequirePermission('LOGISTICS', 'TRIP', 'edit')
  @ApiOperation({ summary: 'Add an actual cost line' })
  async add(@Param('id') id: string, @Body() body: Record<string, any>, @Req() req: any) {
    return { data: await this.costs.add(id, body as TripCostInput, req.user.tenantId, req.user) };
  }

  @Post(':id/submit-costs')
  @RequirePermission('LOGISTICS', 'TRIP', 'edit')
  @ApiOperation({ summary: "Submit the trip's costs for close: one voucher per farm, sent for approval" })
  async submit(@Param('id') id: string, @Body() body: Record<string, any>, @Req() req: any) {
    return { data: await this.costs.submitCosts(id, body ?? {}, req.user.tenantId, req.user) };
  }

  @Put(':id/costs/:costId')
  @RequirePermission('LOGISTICS', 'TRIP', 'edit')
  @ApiOperation({ summary: 'Change an actual cost line' })
  async update(@Param('id') id: string, @Param('costId') costId: string, @Body() body: Record<string, any>, @Req() req: any) {
    return { data: await this.costs.update(id, costId, body as TripCostInput, req.user.tenantId, req.user) };
  }

  @Delete(':id/costs/:costId')
  @RequirePermission('LOGISTICS', 'TRIP', 'edit')
  @ApiOperation({ summary: 'Remove an actual cost line' })
  async remove(@Param('id') id: string, @Param('costId') costId: string, @Req() req: any) {
    return { data: await this.costs.remove(id, costId, req.user.tenantId, req.user) };
  }
}

/**
 * Logistics vouchers: a trip's farm vouchers (Phase 4) and a work order's maintenance voucher (Phase 5). Its own class
 * for its own prefix. The route admits TRIP or MAINTENANCE editors; the service then requires the voucher's own source's
 * edit permission. Farm-scoped as the trip routes are: the service reaches the voucher through its trip or work order,
 * in that screen's scope.
 */
@ApiTags('Logistics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('logistics/voucher')
@FarmScoped()
export class LogisticsVoucherController {
  constructor(private readonly vouchers: LogisticsVoucherApprovalService) {}

  @Put(':expenseId/resubmit')
  @RequireAnyPermission(
    { moduleCode: 'LOGISTICS', resource: 'TRIP', action: 'edit' },
    { moduleCode: 'LOGISTICS', resource: 'MAINTENANCE', action: 'edit' },
  )
  @ApiOperation({ summary: 'Correct a rejected trip or work-order voucher and send it to Finance again' })
  async resubmit(@Param('expenseId') expenseId: string, @Body() body: Record<string, any>, @Req() req: any) {
    return { data: await this.vouchers.resubmit(expenseId, body ?? {}, req.user.tenantId, req.user) };
  }
}
