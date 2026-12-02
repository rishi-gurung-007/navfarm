import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { FarmScoped } from '../../common/farm-scope';
import { WorkOrderService } from './work-order.service';

class WorkOrderListQueryDto {
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() vehicle_id?: string;
  @IsOptional() @IsString() limit?: string;
  @IsOptional() @IsString() offset?: string;
}

class ServiceStatusQueryDto {
  @IsOptional() @IsString() vehicle_id?: string;
}

/**
 * Vehicle maintenance work orders (Logistics Phase 5) under /logistics/work-order, guarded by module LOGISTICS,
 * resource MAINTENANCE. Bodies are checked by the service, which names every problem in plain words. Farm-scoped only
 * so the guard resolves the caller's company boundary: a truck is a company's, not a farm's.
 */
@ApiTags('Logistics') @ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@FarmScoped()
@Controller('logistics/work-order')
export class WorkOrderController {
  constructor(private readonly orders: WorkOrderService) {}

  @Get() @RequirePermission('LOGISTICS', 'MAINTENANCE', 'view')
  list(@Query() query: WorkOrderListQueryDto, @Req() req: any) {
    return this.orders.findAll(query, req.user.tenantId);
  }

  /** Declared before ':id' so "service-status" is not read as a work order id. No vehicle_id: every active truck. */
  @Get('service-status') @RequirePermission('LOGISTICS', 'MAINTENANCE', 'view')
  async serviceStatus(@Query() query: ServiceStatusQueryDto, @Req() req: any) {
    return { data: await this.orders.serviceStatus(query, req.user.tenantId) };
  }

  /** The forms' pickers, under the MAINTENANCE grant alone. Declared before ':id', as service-status is. */
  @Get('form-options') @RequirePermission('LOGISTICS', 'MAINTENANCE', 'view')
  async formOptions(@Req() req: any) {
    return { data: await this.orders.formOptions(req.user.tenantId) };
  }

  @Post() @RequirePermission('LOGISTICS', 'MAINTENANCE', 'create')
  async create(@Body() body: Record<string, any>, @Req() req: any) {
    return { data: await this.orders.create(body as never, req.user.tenantId, req.user) };
  }

  /** "Record last service": a completed work order with a date and km and no cost, the starting point of a plan. */
  @Post('record-service') @RequirePermission('LOGISTICS', 'MAINTENANCE', 'create')
  async recordService(@Body() body: Record<string, any>, @Req() req: any) {
    return { data: await this.orders.recordService(body as never, req.user.tenantId, req.user) };
  }

  @Get(':id') @RequirePermission('LOGISTICS', 'MAINTENANCE', 'view')
  async get(@Param('id') id: string, @Req() req: any) {
    return { data: await this.orders.findOne(id, req.user.tenantId) };
  }

  @Put(':id') @RequirePermission('LOGISTICS', 'MAINTENANCE', 'edit')
  async update(@Param('id') id: string, @Body() body: Record<string, any>, @Req() req: any) {
    return { data: await this.orders.update(id, body ?? {}, req.user.tenantId, req.user) };
  }

  @Post(':id/start') @RequirePermission('LOGISTICS', 'MAINTENANCE', 'edit')
  async start(@Param('id') id: string, @Req() req: any) {
    return { data: await this.orders.start(id, req.user.tenantId, req.user) };
  }

  @Post(':id/cancel') @RequirePermission('LOGISTICS', 'MAINTENANCE', 'edit')
  async cancel(@Param('id') id: string, @Body() body: Record<string, any>, @Req() req: any) {
    return { data: await this.orders.cancel(id, body ?? {}, req.user.tenantId, req.user) };
  }
}
