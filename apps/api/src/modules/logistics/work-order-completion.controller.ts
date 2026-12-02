import { Body, Controller, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { FarmScoped } from '../../common/farm-scope';
import { WorkOrderCompletionService } from './work-order-completion.service';

/**
 * Completing a work order (Logistics Phase 5), beside WorkOrderController's routes under the same prefix: its own class
 * because the voucher it raises needs LogisticsCostModule's services. Farm-scoped only so the guard resolves the
 * caller's company boundary, as WorkOrderController is: a truck is a company's, not a farm's. The body is checked by
 * the service.
 */
@ApiTags('Logistics') @ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@FarmScoped()
@Controller('logistics/work-order')
export class WorkOrderCompletionController {
  constructor(private readonly completion: WorkOrderCompletionService) {}

  @Post(':id/complete') @RequirePermission('LOGISTICS', 'MAINTENANCE', 'edit')
  @ApiOperation({ summary: 'Complete a work order in progress: the truck is freed, and a cost raises one voucher for approval' })
  async complete(@Param('id') id: string, @Body() body: Record<string, any>, @Req() req: any) {
    return { data: await this.completion.complete(id, body ?? {}, req.user.tenantId, req.user) };
  }
}
