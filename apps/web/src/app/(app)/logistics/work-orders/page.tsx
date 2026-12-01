'use client';

import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { ConsolePage } from '@/components/ui/console-page';
import { PageHeader } from '@/components/ui/PageHeader';
import { getStoredUser, hasPermission, type NavUser } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { WorkOrdersScreen } from '@/modules/logistics/work-orders-screen';

/** Vehicle maintenance work orders (Logistics Phase 5), guarded as its API is: module LOGISTICS, resource MAINTENANCE, view. */
export default function LogisticsWorkOrdersPage() {
  const { t } = useLanguage();
  const [user, setUser] = useState<NavUser | null>(() => getStoredUser());
  useEffect(() => setUser(getStoredUser()), []);

  if (!user) return null;
  if (!hasPermission(user, 'LOGISTICS', 'MAINTENANCE', 'can_view'))
    return (
      <ConsolePage size="narrow">
        <PageHeader title={t('woTitle')} sticky={false} />
        <div
          className="flex items-center gap-3 rounded-[var(--radius-lg)] border p-5"
          style={{ borderColor: 'var(--warning)', backgroundColor: 'var(--warning-muted)', color: 'var(--warning)' }}
        >
          <ShieldAlert className="h-5 w-5 shrink-0" />
          <p className="text-sm font-semibold">{t('woAccessDenied')}</p>
        </div>
      </ConsolePage>
    );

  return (
    <ConsolePage>
      <PageHeader title={t('woTitle')} />
      <WorkOrdersScreen />
    </ConsolePage>
  );
}
