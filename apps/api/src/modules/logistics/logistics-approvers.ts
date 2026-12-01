import { ForbiddenException } from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from '../../core/database/schema';
import { userHasPermission } from '../../common/permissions';

/**
 * Who may decide a logistics request: Finance (COST_APPROVAL) or Head of Farm (HOF_APPROVAL); tenant and company
 * admins pass both. Checked in the approval handler, because the approve route also admits other kinds of approver.
 */
export async function assertLogisticsApprover(
  db: MySql2Database<typeof schema>,
  user: { userId?: string; userType?: unknown } | undefined,
  resource: 'COST_APPROVAL' | 'HOF_APPROVAL',
): Promise<void> {
  if (!(await userHasPermission(db, user, { moduleCode: 'LOGISTICS', resource, action: 'approve' })))
    throw new ForbiddenException('You do not have permission to approve this logistics request.');
}
