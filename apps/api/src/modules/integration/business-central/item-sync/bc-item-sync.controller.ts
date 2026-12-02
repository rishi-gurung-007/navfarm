import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ClsService } from 'nestjs-cls';
import { JwtAuthGuard } from '../../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../common/guards/roles.guard';
import { RequirePermission } from '../../../../common/decorators/require-permission.decorator';
import { BcItemSyncService } from './bc-item-sync.service';

/** Item sync from Business Central (NavfarmItems). Uses the Item master's own permissions. */
@ApiTags('Integration — Business Central')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integration/business-central/items')
export class BcItemSyncController {
  constructor(
    private readonly items: BcItemSyncService,
    private readonly cls: ClsService,
  ) {}

  private tenantId(req: any): string {
    return req.user?.tenantId || req['tenantId'] || this.cls.get<string>('tenantId');
  }

  @Get('settings')
  @RequirePermission('MASTER_DATA', 'ITEM', 'view')
  @ApiOperation({ summary: 'Item sync settings: service, scope, master source, category → item type map' })
  settings() {
    return this.items.settings();
  }

  @Get('preview')
  @RequirePermission('MASTER_DATA', 'ITEM', 'edit')
  @ApiOperation({ summary: 'What an item sync would create, update or deactivate — writes nothing' })
  preview(@Req() req: any) {
    return this.items.preview(this.tenantId(req));
  }

  @Post('sync')
  @RequirePermission('MASTER_DATA', 'ITEM', 'edit')
  @ApiOperation({ summary: 'Pull BC items (NavFarm Sync ticked) into the Item master now' })
  sync(@Req() req: any) {
    return this.items.sync(this.tenantId(req), 'MANUAL', req.user?.userId ?? null);
  }

  @Post('refresh-if-stale')
  @RequirePermission('MASTER_DATA', 'ITEM', 'view')
  @ApiQuery({ name: 'maxAgeMinutes', required: false, description: 'Default 15' })
  @ApiOperation({ summary: 'Sync items only if the last successful sync is older than maxAgeMinutes' })
  refreshIfStale(@Req() req: any, @Query('maxAgeMinutes') maxAgeMinutes?: string) {
    const age = Math.min(1440, Math.max(1, Number(maxAgeMinutes) || 15));
    return this.items.refreshIfStale(this.tenantId(req), age, req.user?.userId ?? null);
  }

  @Get('runs')
  @RequirePermission('MASTER_DATA', 'ITEM', 'view')
  @ApiQuery({ name: 'limit', required: false })
  @ApiOperation({ summary: 'Recent item sync runs (integration_sync_log)' })
  runs(@Req() req: any, @Query('limit') limit?: string) {
    return this.items.recentRuns(this.tenantId(req), limit ? Number(limit) : 20);
  }
}
