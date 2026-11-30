"use client";

import { formatDate } from '@/utils/date-short';
import React, { useEffect, useMemo, useState } from "react";
import { ArrowUpDown, ChevronDown, ChevronUp, Inbox, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatCard, StatRow } from "@/components/ui/stat-row";
import { TablePager } from "@/components/ui/table-pager";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLanguage } from "@/hooks/useLanguage";
import type { TranslationKeys } from "@/utils/translations";
import { formatAmount } from "@/lib/utils";

export type Row = Record<string, any>;
export type CostingMethod = "AMORTIZATION" | "FAIR_VALUE";

const S = {
  surface: { backgroundColor: "var(--surface)", borderColor: "var(--border)" },
  raised: { backgroundColor: "var(--surface-raised)", borderColor: "var(--border)" },
  primary: { color: "var(--text-primary)" },
  sub: { color: "var(--text-secondary)" },
  muted: { color: "var(--text-muted)" },
  accent: { color: "var(--accent)" },
};

const n = (v: unknown) => Number(v ?? 0) || 0;
const num = (v: unknown) => (v === null || v === undefined || v === "" ? "" : formatAmount(v as number | string));
/** +45.00 / -354.67: a fair value result keeps its sign, because a gain and a loss are different things. */
const signed = (v: unknown) => (n(v) > 0 ? `+${formatAmount(n(v))}` : n(v) < 0 ? `-${formatAmount(Math.abs(n(v)))}` : formatAmount(0));
const gainTone = (v: unknown) => (n(v) > 0 ? { color: "var(--success)" } : n(v) < 0 ? { color: "var(--danger)" } : S.primary);

/** Feed and overhead entered after the animal's costing start: charged to expense in the period, not to her book value. */
const isExpensed = (row: Row) => String(row.event ?? "").startsWith("EXPENSED_");

export const methodOf = (m?: string | null): CostingMethod => (m === "FAIR_VALUE" ? "FAIR_VALUE" : "AMORTIZATION");

/** What an animal's item costs her by. The API says so; an older answer is read from her ledger (fair value adjustments with nothing amortised). */
export function animalMethod(animal: Row): CostingMethod {
  if (animal.costing_method) return methodOf(animal.costing_method);
  return n(animal.bio_fair_value_adjusted) !== 0 && n(animal.total_amortised) === 0 ? "FAIR_VALUE" : "AMORTIZATION";
}

export function MethodBadge({ method }: { method: CostingMethod }) {
  const { t } = useLanguage();
  return <Badge variant={method === "FAIR_VALUE" ? "info" : "neutral"}>{method === "FAIR_VALUE" ? t("bcrMethodFairValue") : t("bcrMethodAmortisation")}</Badge>;
}

/** One label/value pair of the animal's details panel. */
function Fact({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-wide" style={S.muted}>{label}</dt>
      <dd className={`mt-0.5 truncate text-sm font-medium ${mono ? "font-mono" : ""}`} style={S.primary}>{value || "—"}</dd>
    </div>
  );
}

/**
 * One animal: who she is, how she is costed, and the figures that belong to that method. Her ledger (every posting) is long, so it is kept
 * behind a button, and read newest first by default; the running balance is worked out oldest first, so each row keeps its true balance.
 */
export function AnimalCostCard({ animal, stageName, loading, ledger }: { animal: Row; stageName: string; loading: boolean; ledger: Row[] }) {
  const { t } = useLanguage();
  const method = animalMethod(animal);
  const purchase = animal.bio_acquisition != null ? n(animal.bio_acquisition) : n(animal.acquisition_cost);
  const capitalised = n(animal.bio_capitalised);
  const exits = n(animal.bio_exits); // negative: cost handed to a litter, or written off
  const amortised = n(animal.total_amortised);
  const residual = n(animal.residual_effective);
  // What has been charged plus what is still to charge down to the residual, so a litter's hand-over (which lowers the base) cannot make the bar wrong.
  const base = Math.max(0, amortised + Math.max(0, n(animal.book_value) - residual));
  const pct = base > 0 ? Math.min(100, Math.max(0, (amortised / base) * 100)) : 0;
  const born = String(animal.dob || animal.date_of_birth || "").slice(0, 10);
  const start = String(animal.costing_start_date || "").slice(0, 10);

  const [showLedger, setShowLedger] = useState(false);
  const [newestFirst, setNewestFirst] = useState(true);
  // The balance runs over every posting in date order; the list is then turned round if asked, and the page cut from it.
  const withBalance = useMemo(() => {
    let running = 0;
    // Feed and overhead after her costing start are expensed: they are listed, but they do not change her book value.
    const rows = ledger.map((row) => { if (!isExpensed(row)) running += n(row.cost_amount); return { row, balance: running }; });
    return newestFirst ? [...rows].reverse() : rows;
  }, [ledger, newestFirst]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  useEffect(() => { setPage(1); }, [animal.animal_id, pageSize, newestFirst]);
  useEffect(() => { setShowLedger(false); }, [animal.animal_id]);
  const pages = Math.max(1, Math.ceil(withBalance.length / pageSize));
  const current = Math.min(page, pages);
  const shownRows = withBalance.slice((current - 1) * pageSize, current * pageSize);

  return (
    <section className="overflow-hidden rounded-[var(--radius-lg)] border" style={S.surface} aria-label={animal.animal_code}>
      <header className="flex flex-wrap items-start justify-between gap-4 border-b px-5 py-4" style={{ ...S.raised, borderColor: "var(--border)" }}>
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide" style={S.muted}>{t("bcrAnimalDetails")}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h3 className="font-mono text-xl font-bold" style={S.accent}>{animal.animal_code}</h3>
            {animal.rfid_tag && <span className="font-mono text-xs" style={S.muted}>{animal.rfid_tag}</span>}
            <Badge variant={animal.status === "ACTIVE" ? "success" : "neutral"}>{animal.status}</Badge>
            <MethodBadge method={method} />
            {loading && <Loader2 className="h-4 w-4 animate-spin" style={S.accent} />}
          </div>
        </div>
        <div className="text-right">
          <p className="text-[11px] font-medium uppercase tracking-wide" style={S.muted}>{t("bcrCurrentBookValue")}</p>
          <p className="mt-1 font-mono text-2xl font-bold" style={S.primary}>{formatAmount(animal.book_value ?? 0)}</p>
        </div>
      </header>

      <div className="space-y-5 p-5">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <Fact label={t("bcrBreed")} value={animal.breed_name || animal.breed_code} />
          <Fact label={t("bcrGender")} value={animal.gender === "F" ? t("bcrFemale") : t("bcrMale")} />
          <Fact label={t("bcrStage")} value={stageName} />
          <Fact label={t("bcrCostedBy")} value={animal.costing_item_code} mono />
          <Fact label={t("bcrBorn")} value={born ? formatDate(born) : ""} />
          <Fact label={t("bcrCostingStart")} value={start ? formatDate(start) : ""} />
          <Fact label={t("bcrLastRun")} value={formatDate(animal.last_run_date || "")} />
          <Fact label={t("bcrNextDue")} value={formatDate(animal.next_due_date || "")} />
        </dl>

        {method === "AMORTIZATION" ? (
          <>
            <StatRow columns={exits !== 0 ? 6 : 5}>
              <StatCard label={t("bcrPurchasePrice")} value={formatAmount(purchase)} />
              <StatCard label={t("bcrCapitalisedBeforeStart")} value={formatAmount(capitalised)} />
              <StatCard label={t("bcrResidualFloor")} value={formatAmount(residual)} />
              <StatCard label={t("bcrTotalAmortised")} value={formatAmount(amortised)} tone="warning" />
              {exits !== 0 && <StatCard label={t("bcrExits")} value={signed(exits)} />}
              <StatCard label={t("bcrCurrentBookValue")} value={formatAmount(animal.book_value ?? 0)} />
            </StatRow>
            <div className="rounded-[var(--radius-md)] border p-4" style={S.raised}>
              <div className="mb-2 flex items-center justify-between gap-3 text-xs font-medium">
                <span style={S.primary}>{t("bcrAmortisationProgress")}</span>
                <span className="font-mono" style={S.sub}>{formatAmount(amortised)} / {formatAmount(base)} · {Math.round(pct)}%</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full border" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-2 text-[11px]" style={S.muted}>{t("bcrAmortisationHelp")}</p>
            </div>
          </>
        ) : (
          <>
            <StatRow columns={exits !== 0 ? 5 : 4}>
              <StatCard label={t("bcrPurchasePrice")} value={formatAmount(purchase)} />
              <StatCard label={t("bcrCapitalisedBeforeStart")} value={formatAmount(capitalised)} />
              {exits !== 0 && <StatCard label={t("bcrExits")} value={signed(exits)} />}
              <StatCard label={t("bcrFairValueAdjusted")} value={signed(animal.bio_fair_value_adjusted)} tone={n(animal.bio_fair_value_adjusted) < 0 ? "danger" : n(animal.bio_fair_value_adjusted) > 0 ? "success" : "default"} />
              <StatCard label={t("bcrCurrentBookValue")} value={formatAmount(animal.book_value ?? 0)} />
            </StatRow>
            <p className="rounded-[var(--radius-md)] border p-3.5 text-[12px]" style={{ ...S.raised, ...S.sub }}>{t("bcrFairValueHelp")}</p>
          </>
        )}

        <div className="rounded-[var(--radius-md)] border" style={S.surface}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <h4 className="text-sm font-semibold" style={S.primary}>{t("bcrInspectAnimalTitle")}</h4>
              <p className="text-xs" style={S.muted}>{t("bcrLedgerCount", { count: ledger.length })}</p>
            </div>
            <div className="flex items-center gap-2">
              {showLedger && ledger.length > 1 && (
                <Button size="sm" variant="ghost" onClick={() => setNewestFirst((v) => !v)}>
                  <ArrowUpDown className="mr-1.5 h-3.5 w-3.5" />
                  {newestFirst ? t("bcrLedgerNewest") : t("bcrLedgerOldest")}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => setShowLedger((v) => !v)} aria-expanded={showLedger} disabled={ledger.length === 0}>
                {showLedger ? <ChevronUp className="mr-1.5 h-3.5 w-3.5" /> : <ChevronDown className="mr-1.5 h-3.5 w-3.5" />}
                {showLedger ? t("bcrHideLedger") : t("bcrShowLedger")}
              </Button>
            </div>
          </div>
          {ledger.length === 0 && (
            <p className="flex items-center gap-2 border-t px-4 py-4 text-sm" style={{ ...S.sub, borderColor: "var(--border)" }}>
              <Inbox className="h-4 w-4" style={S.muted} />
              {t("bcrNoLedger")}
            </p>
          )}
          {showLedger && ledger.length > 0 && (
            <div className="border-t" style={{ borderColor: "var(--border)" }}>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <TableHeader>
                    <tr className="border-b" style={{ borderColor: "var(--row-border)" }}>
                      <TableHead className="whitespace-nowrap">{t("bcrLedgerDate")}</TableHead>
                      <TableHead className="whitespace-nowrap">{t("bcrLedgerEvent")}</TableHead>
                      <TableHead className="whitespace-nowrap">{t("bcrLedgerDoc")}</TableHead>
                      <TableHead className="whitespace-nowrap text-right">{t("bcrLedgerAmount")}</TableHead>
                      <TableHead className="whitespace-nowrap text-right">{t("bcrLedgerBalance")}</TableHead>
                    </tr>
                  </TableHeader>
                  <TableBody>
                    {shownRows.map(({ row, balance }) => {
                      const amt = n(row.cost_amount);
                      return (
                        <TableRow key={row.entry_id || row.entry_no}>
                          <TableCell className="whitespace-nowrap font-medium" style={S.primary}>{formatDate(row.posting_date)}</TableCell>
                          <TableCell className="whitespace-nowrap"><Badge variant={isExpensed(row) ? "neutral" : amt < 0 ? "warning" : "success"}>{row.event || row.entry_type}</Badge></TableCell>
                          <TableCell className="whitespace-nowrap font-mono" style={S.sub}>{row.document_no || "-"}</TableCell>
                          <TableCell className="whitespace-nowrap text-right font-mono font-medium" style={isExpensed(row) ? S.muted : gainTone(amt)} title={isExpensed(row) ? t("bcrLedgerExpensedNote") : undefined}>{signed(amt)}</TableCell>
                          <TableCell className="whitespace-nowrap text-right font-mono font-semibold" style={isExpensed(row) ? S.muted : S.primary}>{formatAmount(balance)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </table>
              </div>
              <TablePager page={current} pageSize={pageSize} pageSizeOptions={[10, 25, 50]} total={withBalance.length} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** A run's animals. Every column is on show: the two methods have different ones, because they work differently. */
export function RunLinesTable({ method, lines }: { method: CostingMethod; lines: Row[] | undefined }) {
  const { t } = useLanguage();
  const amort = method === "AMORTIZATION";
  const cols = amort ? 8 : 5;
  const skipLabel = (reason?: string | null) => (reason ? t(`bcrSkip_${reason}` as TranslationKeys) : "");
  const status = (l: Row) => (l.status === "CHARGED" ? <Badge variant="success">{t("bcrLineCharged")}</Badge> : <Badge variant="warning">{skipLabel(l.skip_reason)}</Badge>);

  if (lines && lines.length === 0) return <p className="px-4 py-5 text-sm" style={S.sub}>{t("bcrNoLines")}</p>;
  return (
    <div>
      <p className="border-b px-4 py-2 text-[12px]" style={{ ...S.muted, borderColor: "var(--border)" }}>{amort ? t("bcrHowAmortisation") : t("bcrHowFairValue")}</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <TableHeader>
            <tr className="border-b" style={{ borderColor: "var(--row-border)" }}>
              <TableHead className="whitespace-nowrap">{t("bcrAnimal")}</TableHead>
              <TableHead className="whitespace-nowrap">{t("bcrLineStatus")}</TableHead>
              {amort && <TableHead className="whitespace-nowrap text-right">{t("bcrDays")}</TableHead>}
              {amort && <TableHead className="whitespace-nowrap text-right">{t("bcrRemainingDays")}</TableHead>}
              <TableHead className="whitespace-nowrap text-right">{t("bcrBookValueBefore")}</TableHead>
              {amort && <TableHead className="whitespace-nowrap text-right">{t("bcrResidual")}</TableHead>}
              <TableHead className="whitespace-nowrap text-right">{amort ? t("bcrCharge") : t("bcrFairValueNew")}</TableHead>
              {amort ? <TableHead className="whitespace-nowrap text-right">{t("bcrBookValueAfter")}</TableHead> : <TableHead className="whitespace-nowrap text-right">{t("bcrGainLoss")}</TableHead>}
            </tr>
          </TableHeader>
          <TableBody>
            {!lines ? (
              <tr><TableCell colSpan={cols} className="py-6 text-center" style={S.sub}><Loader2 className="mx-auto h-4 w-4 animate-spin" /></TableCell></tr>
            ) : lines.map((l) => {
              const charged = l.status === "CHARGED";
              return amort ? (
                <TableRow key={l.line_id}>
                  <TableCell className="whitespace-nowrap font-semibold" style={S.primary}>{l.animal_code}</TableCell>
                  <TableCell className="whitespace-nowrap">{status(l)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right" style={S.sub}>{l.days == null ? "" : Number(l.days).toFixed(2)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right" style={S.sub}>{l.remaining_days ?? ""}</TableCell>
                  <TableCell className="whitespace-nowrap text-right" style={S.primary}>{num(l.book_value_before)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right" style={S.sub}>{num(l.residual)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right font-semibold" style={S.primary}>{charged ? num(l.charge) : ""}</TableCell>
                  <TableCell className="whitespace-nowrap text-right" style={S.primary}>{num(l.book_value_after)}</TableCell>
                </TableRow>
              ) : (
                <TableRow key={l.line_id}>
                  <TableCell className="whitespace-nowrap font-semibold" style={S.primary}>{l.animal_code}</TableCell>
                  <TableCell className="whitespace-nowrap">{status(l)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right" style={S.primary}>{num(l.book_value_before)}</TableCell>
                  {/* The new fair value is shown for a charged line and for "no change" (it is the book value); a line with no rate has none. */}
                  <TableCell className="whitespace-nowrap text-right" style={S.primary}>{charged || l.skip_reason === "NO_CHANGE" ? num(l.book_value_after) : ""}</TableCell>
                  <TableCell className="whitespace-nowrap text-right font-semibold" style={charged ? gainTone(l.charge) : S.muted}>{charged ? signed(l.charge) : ""}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </table>
      </div>
    </div>
  );
}
