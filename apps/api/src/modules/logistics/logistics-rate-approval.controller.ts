import { Controller, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { FarmScoped } from '../../common/farm-scope';
import { LogisticsRateApprovalService } from './logistics-rate-approval.service';

/** Farm-scoped for its company boundary: submitting refuses a rate of a company other than the active one. */
@ApiTags('Logistics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('logistics/freight-rate')
@FarmScoped()
export class LogisticsRateApprovalController {
  constructor(private readonly rates: LogisticsRateApprovalService) {}

  @Post(':id/submit')
  @RequirePermission('LOGISTICS', 'FREIGHT_RATE', 'edit')
  @ApiOperation({ summary: 'Submit a draft freight rate for approval' })
  async submit(@Param('id') id: string, @Req() req: any) {
    return { data: await this.rates.submit(id, req.user.tenantId, req.user) };
  }
}
