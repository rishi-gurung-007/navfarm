import { Controller, Get, Post, Delete, Param, Body, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ApprovalService } from './approval.service';
import { ApproveApprovalDto, CreateApprovalRequestDto, DecideApprovalDto, QueryApprovalDto } from './dto/approval.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { RequireAnyPermission, RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { FarmScoped } from '../../../common/farm-scope';

@ApiTags('Operational Approvals')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('approval')
@FarmScoped()
export class ApprovalController {
  constructor(private readonly approvalService: ApprovalService) {}

  @Get()
  @RequireAnyPermission(
    { moduleCode: 'PRODUCTION', resource: 'APPROVAL', action: 'view' },
    { moduleCode: 'PROCUREMENT', resource: 'REQUISITION', action: 'view' },
  )
  @ApiOperation({ summary: 'List approval requests' })
  async findAll(@Query() query: QueryApprovalDto, @Req() req: any) {
    const tenantId = req.user?.tenantId || req['tenantId'];
    const data = await this.approvalService.findAll(query, tenantId, req.user?.userType);
    return { success: true, message: 'Approval requests retrieved successfully.', data };
  }

  @Get('counts')
  @RequireAnyPermission(
    { moduleCode: 'PRODUCTION', resource: 'APPROVAL', action: 'view' },
    { moduleCode: 'PROCUREMENT', resource: 'REQUISITION', action: 'view' },
  )
  @ApiOperation({ summary: 'Pending / approved / rejected counts for the tab badges' })
  async counts(@Query() query: QueryApprovalDto, @Req() req: any) {
    const tenantId = req.user?.tenantId || req['tenantId'];
    const data = await this.approvalService.counts(query, tenantId, req.user?.userType);
    return { success: true, message: 'Approval counts retrieved successfully.', data };
  }

  @Get('counts-requisitions')
  @RequireAnyPermission(
    { moduleCode: 'PRODUCTION', resource: 'APPROVAL', action: 'view' },
    { moduleCode: 'PROCUREMENT', resource: 'REQUISITION', action: 'view' },
  )
  @ApiOperation({ summary: 'Pending requisition approvals — the inbox card that links to the Requisitions hub (WP1b)' })
  async countsRequisitions(@Query() query: QueryApprovalDto, @Req() req: any) {
    const tenantId = req.user?.tenantId || req['tenantId'];
    const data = await this.approvalService.countsRequisitions(query, tenantId, req.user?.userType);
    return { success: true, message: 'Pending requisition approvals retrieved.', data };
  }

  @Get(':id')
  @RequireAnyPermission(
    { moduleCode: 'PRODUCTION', resource: 'APPROVAL', action: 'view' },
    { moduleCode: 'PROCUREMENT', resource: 'REQUISITION', action: 'view' },
  )
  async findOne(@Param('id') id: string, @Req() req: any) {
    const tenantId = req.user?.tenantId || req['tenantId'];
    const data = await this.approvalService.findOne(id, tenantId, req.user?.userType);
    return { success: true, message: 'Approval request retrieved successfully.', data };
  }

  @Post()
  @RequirePermission('PRODUCTION', 'APPROVAL', 'create')
  @ApiOperation({ summary: 'Raise an approval request' })
  async create(@Body() dto: CreateApprovalRequestDto, @Req() req: any) {
    const tenantId = req.user?.tenantId || req['tenantId'];
    const data = await this.approvalService.create(dto, tenantId, req.user);
    return { success: true, message: 'Approval request submitted successfully.', data };
  }

  @Post(':id/approve')
  @RequireAnyPermission(
    { moduleCode: 'PRODUCTION', resource: 'APPROVAL', action: 'approve' },
    { moduleCode: 'PROCUREMENT', resource: 'REQUISITION', action: 'approve' },
    // Logistics requests: their own handler checks which of these the decider needs.
    { moduleCode: 'LOGISTICS', resource: 'COST_APPROVAL', action: 'approve' },
    { moduleCode: 'LOGISTICS', resource: 'HOF_APPROVAL', action: 'approve' },
  )
  async approve(@Param('id') id: string, @Body() dto: ApproveApprovalDto, @Req() req: any) {
    const tenantId = req.user?.tenantId || req['tenantId'];
    const data = await this.approvalService.approve(id, tenantId, req.user, dto?.remarks);
    return { success: true, message: 'Request approved.', data };
  }

  @Post(':id/reject')
  @RequireAnyPermission(
    { moduleCode: 'PRODUCTION', resource: 'APPROVAL', action: 'approve' },
    { moduleCode: 'PROCUREMENT', resource: 'REQUISITION', action: 'approve' },
    // Logistics requests: their own handler checks which of these the decider needs.
    { moduleCode: 'LOGISTICS', resource: 'COST_APPROVAL', action: 'approve' },
    { moduleCode: 'LOGISTICS', resource: 'HOF_APPROVAL', action: 'approve' },
  )
  async reject(@Param('id') id: string, @Body() dto: DecideApprovalDto, @Req() req: any) {
    const tenantId = req.user?.tenantId || req['tenantId'];
    const data = await this.approvalService.reject(id, dto, tenantId, req.user);
    return { success: true, message: 'Request rejected.', data };
  }

  @Delete(':id')
  @RequirePermission('PRODUCTION', 'APPROVAL', 'delete')
  @ApiOperation({ summary: 'Withdraw a pending request' })
  async remove(@Param('id') id: string, @Req() req: any) {
    const tenantId = req.user?.tenantId || req['tenantId'];
    const data = await this.approvalService.remove(id, tenantId, req.user);
    return { success: true, message: 'Request withdrawn.', data };
  }
}
