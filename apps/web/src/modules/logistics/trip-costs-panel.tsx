'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '@/services/api-client';
import { useLanguage } from '@/hooks/useLanguage';
import { useCompanyCurrency } from '@/hooks/useCompanyCurrency';
import { Button } from '@/components/ui/button';
import { showToast } from '@/components/ui/toast';
import { confirmAction } from '@/components/ui/confirm-dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { TranslationKeys } from '@/utils/translations';
import { errorText, unwrap, type Row } from './trip-shared';

const COST_TYPES = ['FREIGHT', 'FUEL', 'TOLL', 'WAITING', 'LOADING', 'OTHER'] as const;

type LineForm = { costId: string | null; cost_type: string; amount: string; remarks: string };
const BLANK: LineForm = { costId: null, cost_type: 'FUEL', amount: '', remarks: '' };

/**
 * A trip's actual costs (Logistics Phase 4): estimate against actual, the cost lines, Submit for close, and then the
 * per-farm vouchers with who each waits for. The server decides what is allowed (apps/api/.../logistics-cost.controller.ts);
 * the panel only hides what the view says cannot be done, and shows a refusal in the server's own words.
 */
export function TripCostsPanel({ tripId, onSubmitted }: { tripId: string; onSubmitted?: () => void }) {
  const { t } = useLanguage();
  const { formatMoney } = useCompanyCurrency();
  const [view, setView] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<LineForm | null>(null);
  const [reason, setReason] = useState('');
  const [fix, setFix] = useState<{ expenseId: string; amount: string; remarks: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setView(unwrap<Row>(await api.get(`/logistics/trip/${tripId}/costs`)));
    } catch (err) {
      setError(errorText(err));
    }
  }, [tripId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Run one call, take the costs view it answers with, and show a refusal as the server worded it. */
  const run = async (call: () => Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setError('');
    try {
      setView(unwrap<Row>(await call()));
      done?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!view) {
    return error ? (
      <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>
        {error}
      </p>
    ) : (
      <p className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" /> {t('trpLoading')}
      </p>
    );
  }

  const lines = (view.lines as Row[]) ?? [];
  const vouchers = (view.vouchers as Row[]) ?? [];
  const open = !view.locked;
  const pct = view.variance_pct === null || view.variance_pct === undefined ? null : Number(view.variance_pct);
  const limit = Number(view.variance_limit_pct);
  // Exactly at the limit needs no reason; so does a trip with no cost lines (no variance).
  const needsReason = open && view.status === 'RETURNED' && pct !== null && Math.abs(pct) > limit;
  // Summed in cents so 750.00 + 500.00 is exactly 1250.00.
  const vouchersTotal = (vouchers.reduce((sum, v) => sum + Math.round(Number(v.amount) * 100), 0) / 100).toFixed(2);
  const money = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : formatMoney(v as string));

  const saveLine = () => {
    if (!form) return;
    const body = { cost_type: form.cost_type, amount: form.amount.trim(), remarks: form.remarks.trim() };
    void run(
      () => (form.costId ? api.put(`/logistics/trip/${tripId}/costs/${form.costId}`, body) : api.post(`/logistics/trip/${tripId}/costs`, body)),
      () => setForm(null),
    );
  };

  const submit = async () => {
    const confirmed = await confirmAction({
      title: t('tcConfirmSubmitTitle'),
      message: lines.length === 0 ? t('tcConfirmSubmitNoLines') : t('tcConfirmSubmit'),
      confirmLabel: t('tcSubmitForClose'),
      cancelLabel: t('tcCancel'),
    });
    if (!confirmed) return;
    await run(
      () => api.post(`/logistics/trip/${tripId}/submit-costs`, needsReason ? { variance_reason: reason.trim() } : {}),
      () => {
        showToast.success(t('tcSubmitted'));
        onSubmitted?.();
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

  return (
    <div className="flex flex-col gap-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('tcTitle')}</h3>
        {open && !form && (
          <Button type="button" size="sm" onClick={() => setForm({ ...BLANK })}>
            {t('tcAddCost')}
          </Button>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      )}

      <dl className={`grid ${vouchers.length ? 'grid-cols-4' : 'grid-cols-3'} gap-x-4 text-sm`}>
        <Stat label={t('tcEstimate')}>{money(view.estimate)}</Stat>
        <Stat label={t('tcActual')}>{money(view.actual)}</Stat>
        {vouchers.length > 0 && <Stat label={t('tcVouchersTotal')}>{money(vouchersTotal)}</Stat>}
        <Stat label={t('tcVariance')}>{pct === null ? '—' : `${pct > 0 ? '+' : ''}${pct.toFixed(2)} %`}</Stat>
      </dl>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('tcCostType')}</TableHead>
            <TableHead className="text-right">{t('tcAmount')}</TableHead>
            <TableHead>{t('tcRemarks')}</TableHead>
            {open && <TableHead />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.length === 0 ? (
            <TableRow>
              <TableCell colSpan={open ? 4 : 3}>
                <span className="text-[var(--text-muted)]">{t('tcNoLines')}</span>
              </TableCell>
            </TableRow>
          ) : (
            lines.map((l) => (
              <TableRow key={l.cost_id}>
                <TableCell>{t(`tcType_${l.cost_type}` as TranslationKeys)}</TableCell>
                <TableCell className="text-right">{money(l.amount)}</TableCell>
                <TableCell>{l.remarks || '—'}</TableCell>
                {open && (
                  <TableCell className="whitespace-nowrap text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => setForm({ costId: l.cost_id, cost_type: l.cost_type, amount: String(l.amount), remarks: l.remarks ?? '' })}
                    >
                      {t('tcEdit')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => void run(() => api.delete(`/logistics/trip/${tripId}/costs/${l.cost_id}`))}
                    >
                      {t('tcDelete')}
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {open && form && (
        <CostFields
          idPrefix="tc"
          value={form}
          onChange={(v) => setForm({ ...form, ...v })}
          typeLabel={t('tcCostType')}
          amountLabel={t('tcAmount')}
          remarksLabel={t('tcRemarks')}
          typeOptions={COST_TYPES.map((c) => ({ value: c, label: t(`tcType_${c}` as TranslationKeys) }))}
        >
          <Button type="button" onClick={saveLine} disabled={busy || !form.amount.trim()}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {t('tcSave')}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setForm(null)} disabled={busy}>
            {t('tcCancel')}
          </Button>
        </CostFields>
      )}

      {open && view.status === 'RETURNED' && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          {needsReason && (
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <label className="nf-text-label text-[var(--text-secondary)]" htmlFor="tc-variance-reason">
                {t('tcVarianceReason')}
              </label>
              <input
                id="tc-variance-reason"
                type="text"
                className="nf-input"
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <span className="text-[11px] text-[var(--text-muted)]">{t('tcVarianceReasonHint', { limit: String(limit) })}</span>
            </div>
          )}
          <Button type="button" onClick={submit} disabled={busy || (needsReason && !reason.trim())}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {t('tcSubmitForClose')}
          </Button>
        </div>
      )}

      {view.locked && view.variance_reason && (
        <p className="text-sm text-[var(--text-secondary)]">{t('tcVarianceReasonShown', { reason: String(view.variance_reason) })}</p>
      )}

      {vouchers.length > 0 && (
        <div className="flex flex-col gap-2">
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
                  <TableCell className="text-right">{money(v.amount)}</TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1">
                      <span>{voucherStatus(v, t)}</span>
                      {v.status === 'POSTED' && v.journal_no && (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {t('tcJournal')}: {v.journal_no}
                        </span>
                      )}
                      {v.status === 'REJECTED' && (
                        <>
                          {v.rejection_reason && <span className="text-[var(--danger)]">{t('tcRejectionReason', { reason: v.rejection_reason })}</span>}
                          {fix?.expenseId !== v.expense_id && (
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
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {fix && (
            <CostFields
              idPrefix="tc-fix"
              value={fix}
              onChange={(v) => setFix({ ...fix, ...v })}
              amountLabel={t('tcAmount')}
              remarksLabel={t('tcRemarks')}
            >
              <Button type="button" onClick={resubmit} disabled={busy || !fix.amount.trim()}>
                {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                {t('tcSendToFinance')}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setFix(null)} disabled={busy}>
                {t('tcCancel')}
              </Button>
            </CostFields>
          )}
        </div>
      )}
    </div>
  );
}

function voucherStatus(v: Row, t: (key: TranslationKeys) => string): string {
  if (v.status === 'POSTED') return t('tcPosted');
  if (v.status === 'REJECTED') return t('tcRejected');
  if (v.waiting_for === 'FINANCE') return t('tcWaitingFinance');
  if (v.waiting_for === 'HEAD_OF_FARM') return t('tcWaitingHof');
  return String(v.status);
}

/** The amount and remarks (and, for a cost line, the type) shared by the cost form and the resubmit form. */
function CostFields<V extends { amount: string; remarks: string; cost_type?: string }>({
  idPrefix,
  value,
  onChange,
  typeLabel,
  amountLabel,
  remarksLabel,
  typeOptions,
  children,
}: {
  idPrefix: string;
  value: V;
  onChange: (patch: Partial<V>) => void;
  typeLabel?: string;
  amountLabel: string;
  remarksLabel: string;
  typeOptions?: Array<{ value: string; label: string }>;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-raised)] p-3 sm:flex-row sm:items-end">
      {typeOptions && (
        <div className="flex flex-col gap-1">
          <label className="nf-text-label text-[var(--text-secondary)]" htmlFor={`${idPrefix}-type`}>
            {typeLabel}
          </label>
          <select
            id={`${idPrefix}-type`}
            className="nf-input nf-select"
            value={value.cost_type}
            onChange={(e) => onChange({ cost_type: e.target.value } as Partial<V>)}
          >
            {typeOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label className="nf-text-label text-[var(--text-secondary)]" htmlFor={`${idPrefix}-amount`}>
          {amountLabel}
        </label>
        <input
          id={`${idPrefix}-amount`}
          type="text"
          inputMode="decimal"
          className="nf-input"
          value={value.amount}
          onChange={(e) => onChange({ amount: e.target.value } as Partial<V>)}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <label className="nf-text-label text-[var(--text-secondary)]" htmlFor={`${idPrefix}-remarks`}>
          {remarksLabel}
        </label>
        <input
          id={`${idPrefix}-remarks`}
          type="text"
          className="nf-input"
          maxLength={500}
          value={value.remarks}
          onChange={(e) => onChange({ remarks: e.target.value } as Partial<V>)}
        />
      </div>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">{label}</dt>
      <dd className="m-0 font-medium text-[var(--text-primary)]">{children}</dd>
    </div>
  );
}

export default TripCostsPanel;
