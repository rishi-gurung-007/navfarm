import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ClsService } from 'nestjs-cls';
import { JwtAuthGuard } from '../../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../common/guards/roles.guard';
import { RequirePermission } from '../../../../common/decorators/require-permission.decorator';
import { BcFaSyncService } from './bc-fa-sync.service';

/**
 * Bio-asset fixed assets from Business Central (NavfarmBioAssets). Reading/reconciling needs the animal register's
 * view permission; storing the category links writes the costing-profile items, so it needs Item edit.
 */
@ApiTags('Integration — Business Central')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integration/business-central/fixed-assets')
export class BcFaSyncController {
  constructor(
    private readonly fa: BcFaSyncService,
    private readonly cls: ClsService,
  ) {}

  private tenantId(req: any): string {
    return req.user?.tenantId || req['tenantId'] || this.cls.get<string>('tenantId');
  }

  @Get('settings')
  @RequirePermission('PIGGERY', 'ANIMAL', 'view')
  @ApiOperation({ summary: 'Fixed-asset sync settings (service, depreciation book, tolerance)' })
  settings() {
    return this.fa.settings();
  }

  @Get('preview')
  @RequirePermission('PIGGERY', 'ANIMAL', 'view')
  @ApiOperation({ summary: 'Match BC bio-asset FAs to NAVFarm profiles and animals, and reconcile — writes nothing' })
  preview(@Req() req: any) {
    return this.fa.preview(this.tenantId(req));
  }

  @Post('sync')
  @RequirePermission('MASTER_DATA', 'ITEM', 'edit')
  @ApiOperation({ summary: 'Store BC category FA links on the costing profiles and log the reconciliation' })
  sync(@Req() req: any) {
    return this.fa.sync(this.tenantId(req), 'MANUAL', req.user?.userId ?? null);
  }

  @Get('runs')
  @RequirePermission('PIGGERY', 'ANIMAL', 'view')
  @ApiQuery({ name: 'limit', required: false })
  @ApiOperation({ summary: 'Recent fixed-asset sync runs (integration_sync_log)' })
  runs(@Req() req: any, @Query('limit') limit?: string) {
    return this.fa.recentRuns(this.tenantId(req), limit ? Number(limit) : 20);
  }
}
