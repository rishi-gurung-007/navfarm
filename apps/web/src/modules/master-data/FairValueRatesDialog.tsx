"use client";

import { DateInput } from "@/components/ui/date-input";
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "@/services/api-client";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InfoTip } from "@/components/ui/info-tip";
import { showToast } from "@/components/ui/toast";
import { getStoredUser, hasPermission } from "@/hooks/useAuth";
import { useLanguage } from "@/hooks/useLanguage";
import { formatAmount } from "@/lib/utils";

type Rate = Record<string, any>;

const unwrap = <T = any,>(res: any): T => (Array.isArray(res) ? res : res?.data ?? res) as T;
const day = (v: unknown) => String(v ?? "").slice(0, 10);
const todayStr = () => new Date().toISOString().slice(0, 10);
const S = { primary: { color: "var(--text-primary)" }, sub: { color: "var(--text-secondary)" }, muted: { color: "var(--text-muted)" }, line: { borderColor: "var(--border)" } };

/** The weight a rate prices: live weight x dressing % (the CDM) when a CDM-based rate gives a dressing %, else the weight as typed (the engine's pricedWeightKg). */
export const pricedWeightOf = (weight: number, cdmBased: boolean, dressingPct: number | null) =>
  cdmBased && dressingPct != null && dressingPct > 0 ? (weight * dressingPct) / 100 : weight;

/** What one rate is worth: priced (CDM) weight x price per kg, less costs to sell. The API's figure is the one posted; this only shows it. */
export const fairValueOf = (weight: number, price: number, costsPct: number | null, cdmBased = false, dressingPct: number | null = null) =>
  Math.round(pricedWeightOf(weight, cdmBased, dressingPct) * price * (1 - (costsPct ?? 0) / 100) * 1e4) / 1e4;

const num = (v: unknown) => (v == null || v === "" ? null : Number(v));

type Basis = "LIVE" | "CDM" | "DRESSING";
const BASES: Basis[] = ["LIVE", "CDM", "DRESSING"];

/**
 * Item card > Fair value rates (TDD Item Card, Fair Value Setup). A dated list of expected weight and price per kg for an item costed by fair value. A rate is
 * never edited: a change is a new row with a later date, so the history a posted run used is kept.
 */
export default function FairValueRatesDialog({ itemId, itemCode, open, onClose }: { itemId: string; itemCode?: string; open: boolean; onClose: () => void }) {
  const { t } = useLanguage();
  const canEdit = hasPermission(getStoredUser(), "MASTER_DATA", "GL_MAPPING", "can_edit");
  const [rates, setRates] = useState<Rate[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ effective_from: todayStr(), age_week_from: "0", expected_weight_kg: "", price_per_kg: "", costs_to_sell_pct: "", dressing_pct: "" });
  // How the weight is priced: as live weight, as CDM weight typed in, or as live weight turned into CDM by a dressing %. The last two are "CDM based" rates.
  const [basis, setBasis] = useState<Basis>("LIVE");

  const load = useCallback(async () => {
    setLoading(true);
    try { setRates(unwrap<Rate[]>(await api.get(`/bio-costing/items/${itemId}/rates`)) || []); }
    catch (e: any) { showToast.error(e?.message || String(e)); }
    finally { setLoading(false); }
  }, [itemId]);
  useEffect(() => { if (open) void load(); }, [open, load]);

  const weight = Number(form.expected_weight_kg);
  const price = Number(form.price_per_kg);
  const costs = form.costs_to_sell_pct === "" ? null : Number(form.costs_to_sell_pct);
  const cdmBased = basis !== "LIVE";
  // A dressing % only means something when live weight is turned into CDM (the API refuses it otherwise), so it is sent only on that basis.
  const dressing = basis === "DRESSING" && form.dressing_pct !== "" ? Number(form.dressing_pct) : null;
  const dressingOk = basis !== "DRESSING" || (dressing !== null && dressing > 0 && dressing <= 100);
  const valid = weight > 0 && price > 0 && !!form.effective_from && (costs === null || (costs >= 0 && costs < 100)) && dressingOk;

  const add = async () => {
    setSaving(true);
    try {
      const res = await api.post(`/bio-costing/items/${itemId}/rates`, {
        effective_from: form.effective_from, age_week_from: Number(form.age_week_from) || 0, expected_weight_kg: weight, price_per_kg: price,
        cdm_based: cdmBased, ...(costs !== null ? { costs_to_sell_pct: costs } : {}), ...(dressing !== null ? { dressing_pct: dressing } : {}),
      });
      setRates(unwrap<Rate[]>(res) || []);
      setForm((f) => ({ ...f, expected_weight_kg: "", price_per_kg: "", costs_to_sell_pct: "", dressing_pct: "" }));
      showToast.success(t("fvrAdded"));
    } catch (e: any) { showToast.error(e?.message || String(e)); }
    finally { setSaving(false); }
  };

  const field = (key: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5 text-xs font-semibold" style={S.sub}>
        <span className="min-h-[1rem] leading-4">{label}</span>
        {props.type === "date" ? (
          <DateInput className="nf-input h-10" value={String(form[key])} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
        ) : (
          <Input value={String(form[key])} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} aria-describedby={hint ? `fvr-hint-${key}` : undefined} {...props} />
        )}
      </label>
      {hint && <span id={`fvr-hint-${key}`} className="text-[11px] leading-4" style={S.muted}>{hint}</span>}
    </div>
  );

  const fmt = (n: number, dp = 3) => String(Math.round(n * 10 ** dp) / 10 ** dp);
  const cdmWeight = pricedWeightOf(weight, cdmBased, dressing);
  const gross = cdmWeight * price;
  const fair = fairValueOf(weight, price, costs, cdmBased, dressing);
  const weightLabel = basis === "CDM" ? t("fvrWeightCdm") : t("fvrWeightLive");
  const priceLabel = cdmBased ? t("fvrPriceCdm") : t("fvrPriceLive");

  return (
    <Dialog open={open} onClose={onClose} title={`${t("fvrTitle")}${itemCode ? ` - ${itemCode}` : ""}`} maxWidth="xl"
      footer={<div className="flex w-full justify-end"><Button onClick={onClose}>{t("fvrDone")}</Button></div>}>
      <div className="flex flex-col gap-4">
        <p className="text-sm" style={S.sub}>{t("fvrIntro")}</p>

        {canEdit && (
          <section className="flex flex-col gap-4 rounded-lg border p-4" style={S.line} aria-label={t("fvrNewRate")}>
            <h3 className="text-sm font-semibold" style={S.primary}>{t("fvrNewRate")}</h3>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {field("effective_from", t("fvrFrom"), { type: "date" })}
              {field("age_week_from", t("fvrAge"), { type: "number", min: 0 })}
              {field("costs_to_sell_pct", t("fvrCosts"), { type: "number", min: 0, max: 99, step: "any", placeholder: "0" }, t("fvrCostsHint"))}
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold" style={S.sub}>
                {t("fvrBasis")}
                <InfoTip title={t("fvrCdmWhatTitle")}>{t("fvrCdmWhat")}</InfoTip>
              </div>
              <div role="radiogroup" aria-label={t("fvrBasis")} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {BASES.map((b) => {
                  const on = basis === b;
                  return (
                    <button key={b} type="button" role="radio" aria-checked={on} onClick={() => setBasis(b)}
                      className="flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors"
                      style={{ borderColor: on ? "var(--accent)" : "var(--border)", background: on ? "var(--accent-muted)" : "transparent" }}>
                      <span className="text-sm font-semibold" style={S.primary}>{t(`fvrBasis_${b}`)}</span>
                      <span className="text-[11px] leading-4" style={S.muted}>{t(`fvrBasisHint_${b}`)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={`grid grid-cols-1 gap-3 ${basis === "DRESSING" ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
              {field("expected_weight_kg", weightLabel, { type: "number", min: 0, step: "any" })}
              {basis === "DRESSING" && field("dressing_pct", t("fvrDressing"), { type: "number", min: 0, max: 100, step: "any", placeholder: "62" }, t("fvrDressingHint"))}
              {field("price_per_kg", priceLabel, { type: "number", min: 0, step: "any" })}
            </div>

            <div className="flex flex-col gap-3 rounded-lg px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between" style={{ background: "var(--row-hover)" }}>
              <div className="flex flex-col gap-0.5" data-testid="fvr-calc">
                <span className="text-xs" style={S.muted}>{t("fvrCalcTitle")}</span>
                {valid ? (
                  <span className="font-mono text-sm" style={S.primary}>
                    {basis === "DRESSING" && `${fmt(weight)} kg × ${fmt(dressing ?? 0, 2)}% = `}
                    {`${fmt(cdmWeight)} kg${cdmBased ? " CDM" : ""} × ${fmt(price, 6)} = ${formatAmount(gross)}`}
                    {costs ? ` − ${fmt(costs, 2)}% = ` : " = "}
                    <strong>{formatAmount(fair)}</strong>
                  </span>
                ) : (
                  <span className="text-sm" style={S.muted}>{basis === "DRESSING" && weight > 0 && price > 0 && !dressingOk ? t("fvrNeedDressing") : t("fvrCalcEmpty")}</span>
                )}
              </div>
              <Button onClick={add} disabled={!valid || saving}>{saving ? t("saving") : t("fvrAdd")}</Button>
            </div>
          </section>
        )}

        {loading ? (
          <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin" style={S.muted} /></div>
        ) : rates.length === 0 ? (
          <p className="rounded-lg border p-4 text-center text-sm" style={{ ...S.line, ...S.muted }}>{t("fvrEmpty")}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border" style={S.line}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase" style={S.muted}>
                  <th className="p-2">{t("fvrFrom")}</th><th className="p-2">{t("fvrAge")}</th><th className="p-2 text-right">{t("fvrWeight")}</th>
                  <th className="p-2 text-right">{t("fvrPrice")}</th><th className="p-2 text-right">{t("fvrCosts")}</th><th className="p-2 text-right">{t("fvrCdmColumn")}</th>
                  <th className="p-2 text-right">{t("fvrFairValue")}</th>
                </tr>
              </thead>
              <tbody>
                {rates.map((r) => (
                  <tr key={r.rate_id} className="border-t" style={S.line}>
                    <td className="p-2" style={S.primary}>{day(r.effective_from)}</td>
                    <td className="p-2" style={S.sub}>{r.age_week_from}</td>
                    <td className="p-2 text-right" style={S.sub}>{Number(r.expected_weight_kg)}</td>
                    <td className="p-2 text-right" style={S.sub}>{Number(r.price_per_kg)}</td>
                    <td className="p-2 text-right" style={S.sub}>{r.costs_to_sell_pct == null ? "-" : `${Number(r.costs_to_sell_pct)}%`}</td>
                    <td className="p-2 text-right" style={S.sub}>
                      {!r.cdm_based ? t("fvrBasis_LIVE") : num(r.dressing_pct) == null ? t("fvrCdmAsTyped") : `${Number(r.dressing_pct)}% = ${Math.round(pricedWeightOf(Number(r.expected_weight_kg), true, num(r.dressing_pct)) * 1000) / 1000} kg CDM`}
                    </td>
                    <td className="p-2 text-right font-semibold" style={S.primary}>{formatAmount(fairValueOf(Number(r.expected_weight_kg), Number(r.price_per_kg), num(r.costs_to_sell_pct), !!r.cdm_based, num(r.dressing_pct)))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  );
}
