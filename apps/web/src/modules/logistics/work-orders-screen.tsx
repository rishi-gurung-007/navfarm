'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, Inbox, Loader2 } from 'lucide-react';
import { api } from '@/services/api-client';
import { useLanguage } from '@/hooks/useLanguage';
import { useCompanyCurrency } from '@/hooks/useCompanyCurrency';
import { getStoredUser, hasPermission } from '@/hooks/useAuth';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/date-input';
import { StatusBadge } from '@/components/ui/status-badge';
import { Tabs } from '@/components/ui/tabs';
import { showToast } from '@/components/ui/toast';
import { confirmAction } from '@/components/ui/confirm-dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDate, formatDateTime } from '@/utils/date-short';
import { todayStored } from '@/utils/date-input';
import type { TranslationKeys } from '@/utils/translations';
import { errorText, unwrap, type Row } from './trip-shared';

const STATUSES = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
const STATE_VARIANT: Record<string, BadgeProps['variant']> = {
  OK: 'success',
  DUE_SOON: 'warning',
  OVERDUE: 'danger',
  NOT_RECORDED: 'neutral',
};

type T = (key: TranslationKeys, vars?: Record<string, string>) => string;

const listOf = (res: unknown): Row[] => {
  const rows = unwrap<Row[]>(res);
  return Array.isArray(rows) ? rows : [];
};
const km = (v: unknown) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 });
/** A number the server sent, or null: never NaN on the screen. */
const numberOr = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
/** A stored server-local stamp, 'YYYY-MM-DD HH:mm:ss', as a moment on the same clock. */
const moment = (v: unknown) => new Date(String(v).replace(' ', 'T')).getTime();

/** Downtime is actual start to actual end; a running order shows since when. */
function downtime(o: Row, t: T): string {
  if (o.status === 'IN_PROGRESS' && o.started_at) return t('woDowntimeFrom', { date: formatDate(o.started_at) });
  if (!o.started_at || !o.completed_at) return '—';
  const ms = moment(o.completed_at) - moment(o.started_at);
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const hours = Math.floor(ms / 3_600_000);
  return t('woDowntimeSpan', { days: String(Math.floor(hours / 24)), hours: String(hours % 24) });
}

function dates(o: Row, t: T): string {
  if (o.is_service_record) return `${t('woServiceRecord')} ${formatDate(o.completion_date)}`;
  if (!o.planned_start && !o.planned_end) return '—';
  return `${formatDate(o.planned_start)} – ${formatDate(o.planned_end)}`;
}

function voucherState(v: Row, t: T): string {
  if (v.status === 'POSTED') return t('tcPosted');
  if (v.status === 'REJECTED') return t('tcRejected');
  if (v.waiting_for === 'FINANCE') return t('tcWaitingFinance');
  if (v.waiting_for === 'HEAD_OF_FARM') return t('tcWaitingHof');
  return String(v.status);
}

type Masters = { vehicles: Row[]; plans: Row[]; workshops: Row[]; error: string };

/**
 * What the forms pick from, under the screen's own Maintenance grant: the vehicle, service-plan and supplier masters
 * need grants of their own. A refusal is kept, so an empty picker says why.
 */
function useMasters(): Masters {
  const [masters, setMasters] = useState<Masters>({ vehicles: [], plans: [], workshops: [], error: '' });
  useEffect(() => {
    let live = true;
    api
      .get('/logistics/work-order/form-options')
      .then((res) => {
        const o = unwrap<Partial<Masters>>(res) ?? {};
        if (live) setMasters({ vehicles: o.vehicles ?? [], plans: o.plans ?? [], workshops: o.workshops ?? [], error: '' });
      })
      .catch((err) => live && setMasters((m) => ({ ...m, error: errorText(err) })));
    return () => {
      live = false;
    };
  }, []);
  return masters;
}

/** A truck's own plans, or its type's, as the server judges them (work-order.service.ts assertPlanOfTruck). */
const appliesTo = (plan: Row, truck: Row) =>
  plan.vehicle_id ? plan.vehicle_id === truck.vehicle_id : plan.vehicle_type === truck.vehicle_type;

/** The plans offered for the chosen truck: none before one is chosen; all for a truck the list no longer has. */
function plansForTruck(masters: Masters, vehicleId: string): Row[] {
  if (!vehicleId) return [];
  const truck = masters.vehicles.find((v) => v.vehicle_id === vehicleId);
  return truck ? masters.plans.filter((p) => appliesTo(p, truck)) : masters.plans;
}

/**
 * Vehicle maintenance (Logistics Phase 5): work orders, with their start, cancellation, completion and voucher, and
 * where each truck's service plans stand. The server decides what is allowed
 * (apps/api/src/modules/logistics/work-order.controller.ts and work-order-completion.controller.ts); the screen hides
 * what the user's grant does not cover and shows a refusal in the server's own words.
 */
export function WorkOrdersScreen() {
  const { t } = useLanguage();
  const [user] = useState(() => getStoredUser());
  const canCreate = hasPermission(user, 'LOGISTICS', 'MAINTENANCE', 'can_create');
  const canEdit = hasPermission(user, 'LOGISTICS', 'MAINTENANCE', 'can_edit');
  const [tab, setTab] = useState('orders');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const masters = useMasters();

  if (selectedId)
    return <WorkOrderDetail id={selectedId} canEdit={canEdit} masters={masters} onBack={() => setSelectedId(null)} />;

  return (
    <div className="flex flex-col gap-4">
      <Tabs
        items={[
          { value: 'orders', label: t('woTabOrders') },
          { value: 'status', label: t('woTabStatus') },
        ]}
        value={tab}
        onChange={setTab}
      />
      <FormError error={masters.error} />
      {tab === 'orders' ? (
        <OrderList canCreate={canCreate} masters={masters} onOpen={setSelectedId} />
      ) : (
        <ServiceStatus plans={masters.plans} />
      )}
    </div>
  );
}

function OrderList({
  canCreate,
  masters,
  onOpen,
}: {
  canCreate: boolean;
  masters: Masters;
  onOpen: (id: string) => void;
}) {
  const { t } = useLanguage();
  const { formatMoney } = useCompanyCurrency();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [form, setForm] = useState<'new' | 'record' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = status ? `?status=${encodeURIComponent(status)}&limit=200` : '?limit=200';
      setRows(listOf(await api.get(`/logistics/work-order${qs}`)));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label={t('woStatus')}
          className="nf-input nf-select w-56"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('woAllStatuses')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`woStatus_${s}` as TranslationKeys)}
            </option>
          ))}
        </select>
        {canCreate && !form && (
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="outline" onClick={() => setForm('record')}>
              {t('woRecordService')}
            </Button>
            <Button type="button" onClick={() => setForm('new')}>
              {t('woNew')}
            </Button>
          </div>
        )}
      </div>

      {form === 'new' && (
        <OrderForm
          masters={masters}
          onClose={() => setForm(null)}
          onSaved={(o) => {
            setForm(null);
            showToast.success(t('woBooked', { no: o.work_order_no ?? '' }));
            void load();
          }}
        />
      )}
      {form === 'record' && (
        <RecordServiceForm
          masters={masters}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            showToast.success(t('woRecorded'));
            void load();
          }}
        />
      )}

      {error && (
        <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      )}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('woNo')}</TableHead>
            <TableHead>{t('woTruck')}</TableHead>
            <TableHead>{t('woTitleCol')}</TableHead>
            <TableHead>{t('woStatus')}</TableHead>
            <TableHead>{t('woDates')}</TableHead>
            <TableHead>{t('woDowntime')}</TableHead>
            <TableHead className="text-right">{t('woCost')}</TableHead>
            <TableHead>{t('woVoucher')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableRow>
              <TableCell colSpan={8}>
                <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                  <Loader2 className="h-4 w-4 animate-spin" /> {t('trpLoading')}
                </span>
              </TableCell>
            </TableRow>
          ) : rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={8}>
                <span className="flex items-center gap-2 text-[var(--text-muted)]">
                  <Inbox className="h-4 w-4" /> {t('woNoOrders')}
                </span>
              </TableCell>
            </TableRow>
          ) : (
            rows.map((o) => {
              const vouchers = (o.vouchers as Row[] | undefined) ?? [];
              return (
                <TableRow key={o.work_order_id} className="cursor-pointer" onClick={() => onOpen(o.work_order_id)}>
                  <TableCell>
                    <button type="button" className="font-medium text-[var(--accent)]">
                      {o.work_order_no}
                    </button>
                  </TableCell>
                  <TableCell>{o.vehicle_no || '—'}</TableCell>
                  <TableCell>{o.title}</TableCell>
                  <TableCell>
                    <StatusBadge status={o.status} label={t(`woStatus_${o.status}` as TranslationKeys)} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{dates(o, t)}</TableCell>
                  <TableCell className="whitespace-nowrap">{downtime(o, t)}</TableCell>
                  <TableCell className="text-right">{numberOr(o.cost) === null ? '—' : formatMoney(o.cost)}</TableCell>
                  <TableCell>
                    {vouchers.length
                      ? vouchers.map((v) => (
                          <span key={v.expense_id} className="block whitespace-nowrap">
                            {`${v.document_no} · ${voucherState(v, t)}`}
                          </span>
                        ))
                      : '—'}
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function FormError({ error }: { error: string }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>
      {error}
    </p>
  );
}

function Labelled({ id, label, children, grow }: { id: string; label: string; children: ReactNode; grow?: boolean }) {
  return (
    <div className={`flex flex-col gap-1 ${grow ? 'min-w-0 flex-1' : ''}`}>
      <label className="nf-text-label text-[var(--text-secondary)]" htmlFor={id}>
        {label}
      </label>
      {children}
    </div>
  );
}

function VehicleSelect({ id, vehicles, value, onChange }: { id: string; vehicles: Row[]; value: string; onChange: (v: string) => void }) {
  const { t } = useLanguage();
  return (
    <select id={id} className="nf-input nf-select" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('woChooseTruck')}</option>
      {vehicles.map((v) => (
        <option key={v.vehicle_id} value={v.vehicle_id}>
          {v.registration_no}
        </option>
      ))}
    </select>
  );
}

/** A stored choice the picker no longer lists (an inactive plan, say) stays selectable, so an edit does not hide it. */
function withStored(rows: Row[], idKey: string, nameKey: string, id: unknown, name: unknown): Row[] {
  if (!id || rows.some((r) => r[idKey] === id)) return rows;
  return [...rows, { [idKey]: id, [nameKey]: name || id }];
}

/** Books a new work order, or with `order` edits a scheduled one; its truck cannot change. */
function OrderForm({
  masters,
  order,
  onClose,
  onSaved,
}: {
  masters: Masters;
  order?: Row;
  onClose: () => void;
  onSaved: (order: Row) => void;
}) {
  const { t } = useLanguage();
  const [f, setF] = useState(() => ({
    vehicle_id: String(order?.vehicle_id ?? ''),
    title: String(order?.title ?? ''),
    plan_id: String(order?.plan_id ?? ''),
    workshop_supplier_id: String(order?.workshop_supplier_id ?? ''),
    planned_start: String(order?.planned_start ?? '').slice(0, 10),
    planned_end: String(order?.planned_end ?? '').slice(0, 10),
    remarks: String(order?.remarks ?? ''),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof f>) => setF((prev) => ({ ...prev, ...patch }));
  const plans = withStored(plansForTruck(masters, f.vehicle_id), 'plan_id', 'plan_name', order?.plan_id, order?.plan_name);
  /** Another truck drops a plan that is not its own. */
  const chooseTruck = (vehicle_id: string) =>
    set({ vehicle_id, ...(plansForTruck(masters, vehicle_id).some((p) => p.plan_id === f.plan_id) ? {} : { plan_id: '' }) });
  const workshops = withStored(masters.workshops, 'supplier_id', 'supplier_name', order?.workshop_supplier_id, order?.workshop_name);

  const save = async () => {
    if (order) {
      const ok = await confirmAction({
        title: t('woConfirmEditTitle', { no: String(order.work_order_no) }),
        message: t('woConfirmEdit'),
        confirmLabel: t('woSave'),
      });
      if (!ok) return;
    }
    setBusy(true);
    setError('');
    try {
      // null, not left out: the API keeps a field it is not sent and clears one sent as null.
      const fields = {
        title: f.title.trim(),
        plan_id: f.plan_id || null,
        workshop_supplier_id: f.workshop_supplier_id || null,
        planned_start: f.planned_start,
        planned_end: f.planned_end,
        remarks: f.remarks.trim() || null,
      };
      const res = order
        ? await api.put(`/logistics/work-order/${order.work_order_id}`, fields)
        : await api.post('/logistics/work-order', { vehicle_id: f.vehicle_id, ...fields });
      onSaved(unwrap<Row>(res));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-raised)] p-4">
      <FormError error={error} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Labelled id="wo-form-vehicle" label={t('woTruck')}>
          {order ? (
            <input id="wo-form-vehicle" type="text" className="nf-input" readOnly value={String(order.vehicle_no ?? '')} />
          ) : (
            <VehicleSelect id="wo-form-vehicle" vehicles={masters.vehicles} value={f.vehicle_id} onChange={chooseTruck} />
          )}
        </Labelled>
        <Labelled id="wo-form-title" label={t('woTitleCol')}>
          <input id="wo-form-title" type="text" className="nf-input" maxLength={150} value={f.title} onChange={(e) => set({ title: e.target.value })} />
        </Labelled>
        <Labelled id="wo-form-plan" label={t('woPlan')}>
          <select id="wo-form-plan" className="nf-input nf-select" value={f.plan_id} onChange={(e) => set({ plan_id: e.target.value })}>
            <option value="">{t('woNoPlan')}</option>
            {plans.map((p) => (
              <option key={p.plan_id} value={p.plan_id}>
                {p.plan_name}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled id="wo-form-workshop" label={t('woWorkshop')}>
          <select
            id="wo-form-workshop"
            className="nf-input nf-select"
            value={f.workshop_supplier_id}
            onChange={(e) => set({ workshop_supplier_id: e.target.value })}
          >
            <option value="">{t('woNoWorkshop')}</option>
            {workshops.map((s) => (
              <option key={s.supplier_id} value={s.supplier_id}>
                {s.supplier_name}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled id="wo-form-start" label={t('woPlannedStart')}>
          <DateInput id="wo-form-start" className="nf-input" value={f.planned_start} onChange={(e) => set({ planned_start: e.target.value })} />
        </Labelled>
        <Labelled id="wo-form-end" label={t('woPlannedEnd')}>
          <DateInput
            id="wo-form-end"
            className="nf-input"
            value={f.planned_end}
            min={f.planned_start || undefined}
            onChange={(e) => set({ planned_end: e.target.value })}
          />
        </Labelled>
      </div>
      <Labelled id="wo-form-remarks" label={t('woRemarks')}>
        <input id="wo-form-remarks" type="text" className="nf-input" maxLength={500} value={f.remarks} onChange={(e) => set({ remarks: e.target.value })} />
      </Labelled>
      <div className="flex gap-2">
        <Button type="button" onClick={() => void save()} disabled={busy}>
          {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          {t(order ? 'woSave' : 'woBook')}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
          {t('woClose')}
        </Button>
      </div>
    </div>
  );
}

function RecordServiceForm({
  masters,
  onClose,
  onSaved,
}: {
  masters: Masters;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLanguage();
  const [f, setF] = useState({ vehicle_id: '', plan_id: '', completion_date: '', odometer_km: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof f>) => setF((prev) => ({ ...prev, ...patch }));

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.post('/logistics/work-order/record-service', {
        vehicle_id: f.vehicle_id,
        plan_id: f.plan_id,
        completion_date: f.completion_date,
        odometer_km: f.odometer_km.trim() || null,
      });
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-raised)] p-4">
      <FormError error={error} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Labelled id="wo-rec-vehicle" label={t('woTruck')}>
          <VehicleSelect
            id="wo-rec-vehicle"
            vehicles={masters.vehicles}
            value={f.vehicle_id}
            onChange={(vehicle_id) =>
              set({ vehicle_id, ...(plansForTruck(masters, vehicle_id).some((p) => p.plan_id === f.plan_id) ? {} : { plan_id: '' }) })
            }
          />
        </Labelled>
        <Labelled id="wo-rec-plan" label={t('woPlan')}>
          <select id="wo-rec-plan" className="nf-input nf-select" value={f.plan_id} onChange={(e) => set({ plan_id: e.target.value })}>
            <option value="" />
            {plansForTruck(masters, f.vehicle_id).map((p) => (
              <option key={p.plan_id} value={p.plan_id}>
                {p.plan_name}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled id="wo-rec-date" label={t('woServiceDate')}>
          <DateInput
            id="wo-rec-date"
            className="nf-input"
            value={f.completion_date}
            max={todayStored()}
            onChange={(e) => set({ completion_date: e.target.value })}
          />
        </Labelled>
        <Labelled id="wo-rec-km" label={t('woOdometerOptional')}>
          <input
            id="wo-rec-km"
            type="text"
            inputMode="decimal"
            className="nf-input"
            value={f.odometer_km}
            onChange={(e) => set({ odometer_km: e.target.value })}
          />
        </Labelled>
      </div>
      <div className="flex gap-2">
        <Button type="button" onClick={() => void save()} disabled={busy}>
          {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          {t('woSave')}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
          {t('woClose')}
        </Button>
      </div>
    </div>
  );
}

function WorkOrderDetail({
  id,
  canEdit,
  masters,
  onBack,
}: {
  id: string;
  canEdit: boolean;
  masters: Masters;
  onBack: () => void;
}) {
  const { t } = useLanguage();
  const { formatMoney } = useCompanyCurrency();
  const [order, setOrder] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<'edit' | 'cancel' | 'complete' | null>(null);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState({ completion_date: '', cost: '', odometer_km: '', remarks: '' });
  const [fix, setFix] = useState<{ expenseId: string; amount: string; remarks: string } | null>(null);

  useEffect(() => {
    let live = true;
    api
      .get(`/logistics/work-order/${id}`)
      .then((res) => live && setOrder(unwrap<Row>(res)))
      .catch((err) => live && setError(errorText(err)));
    return () => {
      live = false;
    };
  }, [id]);

  /** Run one call, take the work order it answers with, and show a refusal as the server worded it. */
  const run = async (call: () => Promise<unknown>, after?: (o: Row) => void) => {
    setBusy(true);
    setError('');
    try {
      const updated = unwrap<Row>(await call());
      setOrder(updated);
      after?.(updated);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const no = String(order?.work_order_no ?? '');

  const start = async () => {
    const ok = await confirmAction({
      title: t('woConfirmStartTitle', { no }),
      message: t('woConfirmStart'),
      confirmLabel: t('woStart'),
    });
    if (!ok) return;
    await run(() => api.post(`/logistics/work-order/${id}/start`), () => showToast.success(t('woStarted', { no })));
  };

  const cancel = async () => {
    const ok = await confirmAction({
      title: t('woConfirmCancelTitle', { no }),
      message: t('woConfirmCancel'),
      confirmLabel: t('woConfirmCancelOrder'),
      cancelLabel: t('woKeepOrder'),
      tone: 'danger',
    });
    if (!ok) return;
    await run(
      () => api.post(`/logistics/work-order/${id}/cancel`, { reason: reason.trim() }),
      () => {
        setPanel(null);
        setReason('');
        showToast.success(t('woCancelled', { no }));
      },
    );
  };

  const complete = async () => {
    const ok = await confirmAction({
      title: t('woConfirmCompleteTitle', { no }),
      message: t('woConfirmCompleteMessage'),
      confirmLabel: t('woConfirmComplete'),
    });
    if (!ok) return;
    await run(
      () =>
        api.post(`/logistics/work-order/${id}/complete`, {
          completion_date: done.completion_date,
          cost: done.cost.trim(),
          odometer_km: done.odometer_km.trim() || null,
          remarks: done.remarks.trim() || null,
        }),
      () => {
        setPanel(null);
        showToast.success(t('woCompleted', { no }));
      },
    );
  };

  const resubmit = () => {
    if (!fix) return;
    void run(
      () => api.put(`/logistics/voucher/${fix.expenseId}/resubmit`, { amount: fix.amount.trim(), remarks: fix.remarks.trim() }),
      () => setFix(null),
    );
  };

  const vouchers = (order?.vouchers as Row[] | undefined) ?? [];
  const open = order && (order.status === 'SCHEDULED' || order.status === 'IN_PROGRESS');

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="mr-1.5 h-4 w-4" /> {t('woBackToList')}
        </Button>
      </div>

      <FormError error={error} />

      {!order ? (
        !error && (
          <p className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" /> {t('trpLoading')}
          </p>
        )
      ) : (
        <>
          <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="text-lg font-semibold text-[var(--text-primary)]">{order.work_order_no}</span>
              <StatusBadge status={order.status} label={t(`woStatus_${order.status}` as TranslationKeys)} />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-4">
              <Field label={t('woTruck')}>{order.vehicle_no || '—'}</Field>
              <Field label={t('woTitleCol')}>{order.title}</Field>
              <Field label={t('woPlan')}>{order.plan_name || '—'}</Field>
              <Field label={t('woWorkshop')}>{order.workshop_name || '—'}</Field>
              <Field label={t('woDates')}>{dates(order, t)}</Field>
              <Field label={t('woStarted_at')}>{formatDateTime(order.started_at)}</Field>
              <Field label={t('woCompleted_at')}>{formatDateTime(order.completed_at)}</Field>
              <Field label={t('woDowntime')}>{downtime(order, t)}</Field>
              <Field label={t('woCompletionDate')}>{formatDate(order.completion_date)}</Field>
              <Field label={t('woOdometer')}>
                {numberOr(order.odometer_km) === null ? '—' : t('woOdometerKm', { km: km(order.odometer_km) })}
              </Field>
              <Field label={t('woCost')}>{numberOr(order.cost) === null ? '—' : formatMoney(order.cost)}</Field>
            </dl>
            {order.remarks && <p className="mt-3 text-sm text-[var(--text-secondary)]">{order.remarks}</p>}
            {order.completion_remarks && <p className="mt-3 text-sm text-[var(--text-secondary)]">{order.completion_remarks}</p>}
            {order.status === 'CANCELLED' && order.cancel_reason && (
              <p className="mt-3 text-sm text-[var(--text-secondary)]">{t('woCancelReasonShown', { reason: order.cancel_reason })}</p>
            )}
          </div>

          {canEdit && open && !panel && (
            <div className="flex flex-wrap gap-2">
              {order.status === 'SCHEDULED' && (
                <Button type="button" onClick={() => void start()} disabled={busy}>
                  {t('woStart')}
                </Button>
              )}
              {order.status === 'SCHEDULED' && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setError('');
                    setPanel('edit');
                  }}
                  disabled={busy}
                >
                  {t('woEdit')}
                </Button>
              )}
              {order.status === 'IN_PROGRESS' && (
                <Button type="button" onClick={() => setPanel('complete')} disabled={busy}>
                  {t('woComplete')}
                </Button>
              )}
              <Button type="button" variant="outline" onClick={() => setPanel('cancel')} disabled={busy}>
                {t('woCancelOrder')}
              </Button>
            </div>
          )}

          {canEdit && order.status === 'SCHEDULED' && panel === 'edit' && (
            <OrderForm
              masters={masters}
              order={order}
              onClose={() => setPanel(null)}
              onSaved={(updated) => {
                setOrder(updated);
                setPanel(null);
                showToast.success(t('woUpdated', { no }));
              }}
            />
          )}

          {canEdit && open && panel === 'cancel' && (
            <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-raised)] p-4 sm:flex-row sm:items-end">
              <Labelled id="wo-cancel-reason" label={t('woCancelReason')} grow>
                <input
                  id="wo-cancel-reason"
                  type="text"
                  className="nf-input"
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Labelled>
              <div className="flex gap-2">
                <Button type="button" onClick={() => void cancel()} disabled={busy || !reason.trim()}>
                  {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  {t('woConfirmCancelOrder')}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setPanel(null)} disabled={busy}>
                  {t('woClose')}
                </Button>
              </div>
            </div>
          )}

          {canEdit && order.status === 'IN_PROGRESS' && panel === 'complete' && (
            <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-raised)] p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Labelled id="wo-done-date" label={t('woCompletionDate')}>
                  <DateInput
                    id="wo-done-date"
                    className="nf-input"
                    value={done.completion_date}
                    max={todayStored()}
                    onChange={(e) => setDone({ ...done, completion_date: e.target.value })}
                  />
                </Labelled>
                <Labelled id="wo-done-cost" label={t('woCost')}>
                  <input
                    id="wo-done-cost"
                    type="text"
                    inputMode="decimal"
                    className="nf-input"
                    value={done.cost}
                    onChange={(e) => setDone({ ...done, cost: e.target.value })}
                  />
                </Labelled>
                <Labelled id="wo-done-km" label={t('woOdometerOptional')}>
                  <input
                    id="wo-done-km"
                    type="text"
                    inputMode="decimal"
                    className="nf-input"
                    value={done.odometer_km}
                    onChange={(e) => setDone({ ...done, odometer_km: e.target.value })}
                  />
                </Labelled>
              </div>
              <Labelled id="wo-done-remarks" label={t('woRemarks')}>
                <input
                  id="wo-done-remarks"
                  type="text"
                  className="nf-input"
                  maxLength={500}
                  value={done.remarks}
                  onChange={(e) => setDone({ ...done, remarks: e.target.value })}
                />
              </Labelled>
              <div className="flex gap-2">
                <Button type="button" onClick={() => void complete()} disabled={busy}>
                  {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  {t('woConfirmComplete')}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setPanel(null)} disabled={busy}>
                  {t('woClose')}
                </Button>
              </div>
            </div>
          )}

          {vouchers.length > 0 && (
            <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">{t('tcVouchers')}</h4>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('tcVoucherNo')}</TableHead>
                    <TableHead>{t('tcFarm')}</TableHead>
                    <TableHead className="text-right">{t('tcAmount')}</TableHead>
                    <TableHead>{t('tcStatus')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vouchers.map((v) => (
                    <TableRow key={v.expense_id}>
                      <TableCell>{v.document_no}</TableCell>
                      <TableCell>{v.farm_name || '—'}</TableCell>
                      <TableCell className="text-right">{formatMoney(v.amount)}</TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <span>{voucherState(v, t)}</span>
                          {v.status === 'POSTED' && v.journal_no && (
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {t('tcJournal')}: {v.journal_no}
                            </span>
                          )}
                          {v.status === 'REJECTED' && v.rejection_reason && (
                            <span className="text-[var(--danger)]">{t('tcRejectionReason', { reason: v.rejection_reason })}</span>
                          )}
                          {v.status === 'REJECTED' && canEdit && fix?.expenseId !== v.expense_id && (
                            <div>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setFix({ expenseId: v.expense_id, amount: String(v.amount), remarks: v.remarks ?? '' })}
                              >
                                {t('tcResubmit')}
                              </Button>
                            </div>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {fix && (
                <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-raised)] p-3 sm:flex-row sm:items-end">
                  <Labelled id="wo-fix-amount" label={t('tcAmount')}>
                    <input
                      id="wo-fix-amount"
                      type="text"
                      inputMode="decimal"
                      className="nf-input"
                      value={fix.amount}
                      onChange={(e) => setFix({ ...fix, amount: e.target.value })}
                    />
                  </Labelled>
                  <Labelled id="wo-fix-remarks" label={t('tcRemarks')} grow>
                    <input
                      id="wo-fix-remarks"
                      type="text"
                      className="nf-input"
                      maxLength={500}
                      value={fix.remarks}
                      onChange={(e) => setFix({ ...fix, remarks: e.target.value })}
                    />
                  </Labelled>
                  <div className="flex gap-2">
                    <Button type="button" onClick={resubmit} disabled={busy || !fix.amount.trim()}>
                      {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                      {t('tcSendToFinance')}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setFix(null)} disabled={busy}>
                      {t('tcCancel')}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Where each truck's service plans stand today (GET /logistics/work-order/service-status). A side the server could not
 * judge is shown as not recorded, never as a number: no starting km for a km plan, or a truck with no odometer.
 */
function ServiceStatus({ plans }: { plans: Row[] }) {
  const { t } = useLanguage();
  const [trucks, setTrucks] = useState<Row[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    api
      .get('/logistics/work-order/service-status')
      .then((res) => live && setTrucks(listOf(res)))
      .catch((err) => live && setError(errorText(err)));
    return () => {
      live = false;
    };
  }, []);

  /** Whether the plan has a km (or days) side at all; unknown when the plan master could not be read. */
  const side = (planId: string, key: 'interval_km' | 'interval_days'): boolean | null => {
    const plan = plans.find((p) => p.plan_id === planId);
    return plan ? numberOr(plan[key]) !== null && Number(plan[key]) > 0 : null;
  };
  const muted = (text: string) => <span className="text-[var(--text-muted)]">{text}</span>;

  if (error)
    return (
      <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>
        {error}
      </p>
    );
  if (!trucks)
    return (
      <p className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" /> {t('trpLoading')}
      </p>
    );

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('woTruck')}</TableHead>
          <TableHead>{t('woPlan')}</TableHead>
          <TableHead>{t('woDueKm')}</TableHead>
          <TableHead>{t('woDueDate')}</TableHead>
          <TableHead>{t('woStatus')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {trucks.length === 0 ? (
          <TableRow>
            <TableCell colSpan={5}>{muted(t('woNoTrucks'))}</TableCell>
          </TableRow>
        ) : (
          trucks.flatMap((v) => {
            const odometer = numberOr(v.odometer_km);
            const truckCell = (span: number) => (
              <TableCell rowSpan={span} className="align-top">
                <span className="block font-medium text-[var(--text-primary)]">{v.registration_no}</span>
                <span className="block text-[11px] text-[var(--text-muted)]">
                  {odometer === null ? t('woOdometerNotRecorded') : t('woOdometerNow', { km: km(odometer) })}
                </span>
              </TableCell>
            );
            const rows = (v.plans as Row[] | undefined) ?? [];
            if (!rows.length)
              return [
                <TableRow key={v.vehicle_id}>
                  {truckCell(1)}
                  <TableCell colSpan={4}>{muted(t('woNoPlans'))}</TableCell>
                </TableRow>,
              ];
            return rows.map((p, i) => {
              const dueKm = numberOr(p.dueKm);
              const overKm = numberOr(p.overKm);
              const overDays = numberOr(p.overDays);
              const hasKm = side(p.plan_id, 'interval_km');
              const hasDays = side(p.plan_id, 'interval_days');
              return (
                <TableRow key={`${v.vehicle_id}-${p.plan_id}`}>
                  {i === 0 && truckCell(rows.length)}
                  <TableCell>{p.plan_name}</TableCell>
                  <TableCell>
                    {dueKm !== null ? t('woOdometerKm', { km: km(dueKm) }) : hasKm === false ? '—' : muted(t('woNotRecorded'))}
                  </TableCell>
                  <TableCell>{p.dueDate ? formatDate(p.dueDate) : hasDays === false ? '—' : muted(t('woNotRecorded'))}</TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <Badge variant={STATE_VARIANT[p.state] ?? 'neutral'}>{t(`woState_${p.state}` as TranslationKeys)}</Badge>
                      {overKm !== null && <span className="text-[11px] text-[var(--danger)]">{t('woOverKm', { km: km(overKm) })}</span>}
                      {overDays !== null && (
                        <span className="text-[11px] text-[var(--danger)]">{t('woOverDays', { days: String(overDays) })}</span>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            });
          })
        )}
      </TableBody>
    </Table>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">{label}</dt>
      <dd className="m-0 text-[var(--text-primary)]">{children}</dd>
    </div>
  );
}

export default WorkOrdersScreen;
