'use client';

import { DateInput } from '@/components/ui/date-input';
import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '@/services/api-client';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { showToast } from '@/components/ui/toast';
import { getStoredUser, hasPermission } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { formatAmount } from '@/lib/utils';

type Rate = Record<string, any>;

const unwrap = <T = any,>(res: any): T =>
  (Array.isArray(res) ? res : (res?.data ?? res)) as T;
const day = (v: unknown) => String(v ?? '').slice(0, 10);
const todayStr = () => new Date().toISOString().slice(0, 10);

/** The weight a rate prices: live weight x dressing % (the CDM) when a CDM-based rate gives a dressing %, else the weight as typed (the engine's pricedWeightKg). */
export const pricedWeightOf = (
  weight: number,
  cdmBased: boolean,
  dressingPct: number | null,
) =>
  cdmBased && dressingPct != null && dressingPct > 0
    ? (weight * dressingPct) / 100
    : weight;

/** What one rate is worth: priced (CDM) weight x price per kg, less costs to sell. The API's figure is the one posted; this only shows it. */
export const fairValueOf = (
  weight: number,
  price: number,
  costsPct: number | null,
  cdmBased = false,
  dressingPct: number | null = null,
) =>
  Math.round(
    pricedWeightOf(weight, cdmBased, dressingPct) *
      price *
      (1 - (costsPct ?? 0) / 100) *
      1e4,
  ) / 1e4;

const num0 = (v: unknown) => (v == null || v === '' ? null : Number(v));

type Basis = 'LIVE' | 'CDM' | 'DRESSING';
const BASES: Basis[] = ['LIVE', 'CDM', 'DRESSING'];

/**
 * Item card > Fair value rates (TDD Item Card, Fair Value Setup). A dated list of expected weight and price per kg for an item costed by fair value. A rate is
 * never edited: a change is a new row with a later date, so the history a posted run used is kept.
 */
export default function FairValueRatesDialog({
  itemId,
  itemCode,
  open,
  onClose,
}: {
  itemId: string;
  itemCode?: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const canEdit = hasPermission(
    getStoredUser(),
    'MASTER_DATA',
    'GL_MAPPING',
    'can_edit',
  );
  const [rates, setRates] = useState<Rate[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    effective_from: todayStr(),
    age_week_from: '0',
    expected_weight_kg: '',
    price_per_kg: '',
    costs_to_sell_pct: '',
    dressing_pct: '',
  });
  // How the weight is priced: as live weight, as CDM weight typed in, or as live weight turned into CDM by a dressing %. The last two are "CDM based" rates.
  const [basis, setBasis] = useState<Basis>('LIVE');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRates(
        unwrap<Rate[]>(await api.get(`/bio-costing/items/${itemId}/rates`)) ||
          [],
      );
    } catch (e: any) {
      showToast.error(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, [itemId]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const weight = Number(form.expected_weight_kg);
  const price = Number(form.price_per_kg);
  const costs =
    form.costs_to_sell_pct === '' ? null : Number(form.costs_to_sell_pct);
  const cdmBased = basis !== 'LIVE';
  // A dressing % only means something when live weight is turned into CDM (the API refuses it otherwise), so it is sent only on that basis.
  const dressing =
    basis === 'DRESSING' && form.dressing_pct !== ''
      ? Number(form.dressing_pct)
      : null;
  const dressingOk =
    basis !== 'DRESSING' ||
    (dressing !== null && dressing > 0 && dressing <= 100);
  const valid =
    weight > 0 &&
    price > 0 &&
    !!form.effective_from &&
    (costs === null || (costs >= 0 && costs < 100)) &&
    dressingOk;

  const add = async () => {
    setSaving(true);
    try {
      const res = await api.post(`/bio-costing/items/${itemId}/rates`, {
        effective_from: form.effective_from,
        age_week_from: Number(form.age_week_from) || 0,
        expected_weight_kg: weight,
        price_per_kg: price,
        cdm_based: cdmBased,
        ...(costs !== null ? { costs_to_sell_pct: costs } : {}),
        ...(dressing !== null ? { dressing_pct: dressing } : {}),
      });
      setRates(unwrap<Rate[]>(res) || []);
      setForm((f) => ({
        ...f,
        expected_weight_kg: '',
        price_per_kg: '',
        costs_to_sell_pct: '',
        dressing_pct: '',
      }));
      showToast.success(t('fvrAdded'));
    } catch (e: any) {
      showToast.error(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  };

  const set =
    (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));
  const num = (
    key: keyof typeof form,
    label: string,
    extra: React.InputHTMLAttributes<HTMLInputElement> & {
      tooltip?: string;
    } = {},
  ) => {
    const { tooltip, ...props } = extra;
    return (
      <Field label={label} htmlFor={`fvr-${key}`} tooltip={tooltip}>
        <Input
          id={`fvr-${key}`}
          type="number"
          min={0}
          step="any"
          value={form[key]}
          onChange={set(key)}
          {...props}
        />
      </Field>
    );
  };

  const fmt = (n: number, dp = 3) =>
    String(Math.round(n * 10 ** dp) / 10 ** dp);
  const cdmWeight = pricedWeightOf(weight, cdmBased, dressing);
  const gross = cdmWeight * price;
  const fair = fairValueOf(weight, price, costs, cdmBased, dressing);
  const basisOf = (r: Rate) => {
    if (!r.cdm_based) return t('fvrBasis_LIVE');
    const d = num0(r.dressing_pct);
    return d == null
      ? t('fvrCdmAsTyped')
      : `${d}% = ${Math.round(pricedWeightOf(Number(r.expected_weight_kg), true, d) * 1000) / 1000} kg CDM`;
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`${t('fvrTitle')}${itemCode ? ` - ${itemCode}` : ''}`}
      maxWidth="xl"
      footer={
        <div className="flex w-full justify-end">
          <Button onClick={onClose}>{t('fvrDone')}</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-(--text-secondary)">{t('fvrIntro')}</p>

        {canEdit && (
          <section
            className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-(--border) p-4"
            aria-label={t('fvrNewRate')}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <Field label={t('fvrFrom')} htmlFor="fvr-effective_from">
                <DateInput
                  id="fvr-effective_from"
                  className="nf-input"
                  value={form.effective_from}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, effective_from: e.target.value }))
                  }
                />
              </Field>
              {num('age_week_from', t('fvrAge'))}
              <Field
                label={t('fvrBasis')}
                htmlFor="fvr-basis"
                tooltip={t('fvrCdmWhat')}
              >
                <Select
                  id="fvr-basis"
                  aria-label={t('fvrBasis')}
                  value={basis}
                  onChange={(e) => setBasis(e.target.value as Basis)}
                >
                  {BASES.map((b) => (
                    <option key={b} value={b}>
                      {t(`fvrBasis_${b}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              {num('costs_to_sell_pct', t('fvrCosts'), {
                max: 99,
                placeholder: '0',
                tooltip: t('fvrCostsHint'),
              })}
            </div>
            <div
              className={`grid grid-cols-1 gap-3 ${basis === 'DRESSING' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}
            >
              {num(
                'expected_weight_kg',
                basis === 'CDM' ? t('fvrWeightCdm') : t('fvrWeightLive'),
              )}
              {basis === 'DRESSING' &&
                num('dressing_pct', t('fvrDressing'), {
                  max: 100,
                  placeholder: '62',
                  tooltip: t('fvrDressingHint'),
                })}
              {num(
                'price_per_kg',
                cdmBased ? t('fvrPriceCdm') : t('fvrPriceLive'),
              )}
            </div>
            <div className="flex flex-col gap-3 border-t border-(--row-border) pt-3 sm:flex-row sm:items-center sm:justify-between">
              <div
                className="flex min-w-0 flex-col gap-0.5"
                data-testid="fvr-calc"
              >
                <span className="nf-text-label text-(--text-muted)">
                  {t('fvrCalcTitle')}
                </span>
                {valid ? (
                  <span className="font-mono text-[13px] text-(--text-primary)">
                    {basis === 'DRESSING' &&
                      `${fmt(weight)} kg × ${fmt(dressing ?? 0, 2)}% = `}
                    {`${fmt(cdmWeight)} kg${cdmBased ? ' CDM' : ''} × ${fmt(price, 6)} = ${formatAmount(gross)}`}
                    {costs ? ` − ${fmt(costs, 2)}% = ` : ' = '}
                    <strong>{formatAmount(fair)}</strong>
                  </span>
                ) : (
                  <span className="text-[13px] text-(--text-muted)">
                    {basis === 'DRESSING' &&
                    weight > 0 &&
                    price > 0 &&
                    !dressingOk
                      ? t('fvrNeedDressing')
                      : t('fvrCalcEmpty')}
                  </span>
                )}
              </div>
              <Button onClick={add} disabled={!valid || saving}>
                {saving ? t('saving') : t('fvrAdd')}
              </Button>
            </div>
          </section>
        )}

        {loading ? (
          <div className="flex justify-center p-6">
            <Loader2 className="h-5 w-5 animate-spin text-(--text-muted)" />
          </div>
        ) : rates.length === 0 ? (
          <p className="rounded-[var(--radius-md)] border border-(--border) p-4 text-center text-[13px] text-(--text-muted)">
            {t('fvrEmpty')}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t('fvrFrom')}</TableHead>
                <TableHead className="text-right">{t('fvrAge')}</TableHead>
                <TableHead className="text-right">{t('fvrWeight')}</TableHead>
                <TableHead>{t('fvrCdmColumn')}</TableHead>
                <TableHead className="text-right">{t('fvrPrice')}</TableHead>
                <TableHead className="text-right">{t('fvrCosts')}</TableHead>
                <TableHead className="text-right">
                  {t('fvrFairValue')}
                </TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {rates.map((r) => (
                <TableRow key={r.rate_id}>
                  <TableCell className="whitespace-nowrap">
                    {day(r.effective_from)}
                  </TableCell>
                  <TableCell className="text-right text-(--text-secondary)">
                    {r.age_week_from}
                  </TableCell>
                  <TableCell className="text-right text-(--text-secondary)">
                    {Number(r.expected_weight_kg)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-(--text-secondary)">
                    {basisOf(r)}
                  </TableCell>
                  <TableCell className="text-right text-(--text-secondary)">
                    {Number(r.price_per_kg)}
                  </TableCell>
                  <TableCell className="text-right text-(--text-secondary)">
                    {r.costs_to_sell_pct == null
                      ? '-'
                      : `${Number(r.costs_to_sell_pct)}%`}
                  </TableCell>
                  <TableCell className="text-right font-semibold">
                    {formatAmount(
                      fairValueOf(
                        Number(r.expected_weight_kg),
                        Number(r.price_per_kg),
                        num0(r.costs_to_sell_pct),
                        !!r.cdm_based,
                        num0(r.dressing_pct),
                      ),
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </Dialog>
  );
}
