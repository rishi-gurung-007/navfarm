"use client";

/**
 * The Alerts page (D24, Rishi 27 Sep): batch KPI alerts and feed alerts in
 * one list, with a type and farm filter. Opening the page evaluates the feed
 * rules of every farm the user may open, once — there is still no scheduler,
 * so diet-change and deadline alerts are only as fresh as the last
 * evaluation; logistics alerts are evaluated once too (and by a 15-minute
 * server job). The three lists are read independently (F1, review I1): a role
 * that holds one grant and not the other keeps the half it may read, and the
 * Type filter stops offering the half it may not.
 * Fixed-height page: the table is the one thing that scrolls (review C).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Inbox, Loader2 } from "lucide-react";
import { api } from "@/services/api-client";
import { InlineAlert } from "@/components/ui/alert";
import { Toast } from "@/components/ui/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { ScrollTable } from "@/components/ui/scroll-table";
import { getActiveCompanyId, getStoredUser } from "@/hooks/useAuth";
import { useLanguage } from "@/hooks/useLanguage";
import { cn } from "@/lib/utils";
import { formatStampShort } from "@/utils/date-short";
import type { TranslationKeys } from "@/utils/translations";
import { loadFeedFarms, type FeedFarm } from "@/components/console/inventory/use-feed-farm";
import { PRIORITY_LABEL, labelOf, variantOf } from "@/components/console/inventory/requisition-labels";
import { RecordLink, batchHref, locationHref } from "@/components/console/inventory/feed-requisition-header";
import { AlertRow, AlertState, AlertSubject, AlertSubjectType, fromBatchAlert, fromFeedAlert, fromLogisticsAlert, mergeAlerts } from "./alerts-list";

type TypeFilter = "ALL" | "BATCH" | "FEED" | "LOGISTICS";
type ShowFilter = "OPEN" | "ALL";

const STATE_KEY: Record<AlertState, TranslationKeys> = {
  OPEN: "alrtStatusOpen", READ: "alrtStatusRead", ACKNOWLEDGED: "alrtStatusAcknowledged", RESOLVED: "alrtStatusResolved",
};
const COLUMNS = ["alrtColPriority", "alrtColType", "alrtColAlert", "alrtColSubject", "alrtColFarm", "alrtColRaised", "alrtColStatus", "alrtColAction"] as const;

/** W2D W11: where each subject opens. A requisition opens through the Requisition page, which routes feed ids on. */
const SUBJECT_HREF: Record<AlertSubjectType, (id: string) => string> = {
  SILO: locationHref,
  REQUISITION: (id) => `/requisitions?id=${encodeURIComponent(id)}`,
  BATCH: batchHref,
  // Logistics: a truck, its paper and its work order open the work-order page; a trip opens Trips.
  VEHICLE: () => "/logistics/work-orders",
  VEHICLE_DOCUMENT: () => "/logistics/work-orders",
  WORK_ORDER: () => "/logistics/work-orders",
  TRIP: () => "/logistics/trips",
};
const TYPE_KEY: Record<AlertRow["kind"], TranslationKeys> = {
  BATCH: "alrtTypeBatch", FEED: "alrtTypeFeed", LOGISTICS: "alrtTypeLogistics",
};
const SUBJECT_LABEL: Record<AlertSubjectType, TranslationKeys> = {
  SILO: "alrtSubjectSilo", REQUISITION: "alrtSubjectRequisition", BATCH: "alrtSubjectBatch",
  VEHICLE: "alrtSubjectVehicle", VEHICLE_DOCUMENT: "alrtSubjectVehicleDocument", WORK_ORDER: "alrtSubjectWorkOrder", TRIP: "alrtSubjectTrip",
};

function SubjectLink({ subject, t }: { subject: AlertSubject | null; t: (key: TranslationKeys) => string }) {
  if (!subject) return <span className="text-[var(--text-secondary)]">{t("alrtNoSubject")}</span>;
  return <RecordLink code={subject.code ?? t(SUBJECT_LABEL[subject.type])} href={SUBJECT_HREF[subject.type](subject.id)} />;
}
const TH = "h-9 whitespace-nowrap px-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]";
const TD = "whitespace-nowrap px-3 py-1.5 text-xs text-[var(--text-primary)]";
const SMALL_BADGE = "px-1.5 py-0 text-[10px]";
const unwrapList = (res: any): any[] => {
  const raw = res?.data ?? res;
  return Array.isArray(raw) ? raw : [];
};

export default function AlertPanel() {
  const { t } = useLanguage();
  const tRef = useRef(t);
  tRef.current = t;

  const [farms, setFarms] = useState<FeedFarm[]>([]);
  const [type, setType] = useState<TypeFilter>("ALL");
  const [farmId, setFarmId] = useState("");
  const [show, setShow] = useState<ShowFilter>("OPEN");
  const [rows, setRows] = useState<AlertRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [acting, setActing] = useState<string | null>(null);
  // Which halves the user may read. A list starts offered and is withdrawn
  // when its own read is refused, so nothing flickers on a slow first load.
  const [mayReadBatch, setMayReadBatch] = useState(true);
  const [mayReadFeed, setMayReadFeed] = useState(true);
  const [mayReadLogistics, setMayReadLogistics] = useState(true);
  const evaluated = useRef(false);
  const farmsRef = useRef<FeedFarm[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    if (!evaluated.current) {
      evaluated.current = true;
      try {
        farmsRef.current = await loadFeedFarms(getStoredUser() as any);
      } catch {
        farmsRef.current = [];
      }
      setFarms(farmsRef.current);
      const notices: string[] = [];
      try {
        const res: any = await api.post("/feed-alert/evaluate-scope", {});
        const result = res?.data ?? res;
        const short = [...(result?.failed ?? []), ...(result?.forecastErrors ?? [])].map((f: any) => f.farmCode);
        if (short.length) notices.push(tRef.current("alrtFeedPartly", { farms: [...new Set(short)].sort().join(", ") }));
      } catch (err: any) {
        // A refusal (403) means no feed grant: say nothing. Any other failure is worth a notice.
        if (err?.status !== 403) notices.push(tRef.current("alrtFeedCheckFailed"));
      }
      try {
        await api.post("/logistics/alert/evaluate", {});
      } catch (err: any) {
        // A refusal (403) means no logistics grant: say nothing. Any other failure is worth a notice.
        if (err?.status !== 403) notices.push(tRef.current("alrtLogisticsCheckFailed"));
      }
      if (notices.length) setNotice(notices.join(" "));
    }
    const codeOf = (id: string | null) => farmsRef.current.find((f) => f.farmId === id)?.code ?? null;
    try {
      const batchParams = new URLSearchParams();
      const companyId = getActiveCompanyId();
      if (companyId) batchParams.set("companyId", companyId);
      if (farmId) batchParams.set("farmId", farmId);
      if (show === "OPEN") batchParams.set("isRead", "false");
      batchParams.set("limit", "200");
      const feedParams = new URLSearchParams({ status: show === "OPEN" ? "ACTIVE" : "ALL" });
      if (farmId) feedParams.set("farmId", farmId);
      const logisticsStatus = show === "OPEN" ? "ACTIVE" : "ALL";
      // Logistics alerts are company-level (no farm), so choosing a farm leaves them out.
      const wantBatch = type === "ALL" || type === "BATCH";
      const wantFeed = type === "ALL" || type === "FEED";
      const wantLogistics = (type === "ALL" || type === "LOGISTICS") && !farmId;
      // allSettled, not all: one refused list must not throw the others away.
      const [batch, feed, logistics] = await Promise.allSettled([
        wantBatch ? api.get(`/alert?${batchParams.toString()}`).then(unwrapList) : Promise.resolve([]),
        wantFeed ? api.get(`/feed-alert/scope?${feedParams.toString()}`).then(unwrapList) : Promise.resolve([]),
        wantLogistics ? api.get(`/logistics/alert?status=${logisticsStatus}`).then(unwrapList) : Promise.resolve([]),
      ]);
      if (wantBatch) setMayReadBatch(batch.status === "fulfilled");
      if (wantFeed) setMayReadFeed(feed.status === "fulfilled");
      if (wantLogistics) setMayReadLogistics(logistics.status === "fulfilled");
      const rowsOf = <T,>(r: PromiseSettledResult<any[]>, map: (a: any) => T): T[] =>
        r.status === "fulfilled" ? r.value.map(map) : [];
      setRows(mergeAlerts(rowsOf(batch, (a) => fromBatchAlert(a, codeOf)), rowsOf(feed, fromFeedAlert), rowsOf(logistics, fromLogisticsAlert)));
      // Only a user who may read none of the lists it asked for is told the load failed.
      setError(batch.status === "rejected" && feed.status === "rejected" && (!wantLogistics || logistics.status === "rejected")
        ? (batch.reason as any)?.message || tRef.current("alrtLoadFailed")
        : "");
    } catch (err: any) {
      setError(err?.message || tRef.current("alrtLoadFailed"));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [type, farmId, show]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (row: AlertRow) => {
    setActing(row.key);
    try {
      if (row.kind === "FEED") await api.post(`/feed-alert/${row.id}/acknowledge`, {});
      else if (row.kind === "LOGISTICS") await api.post(`/logistics/alert/${row.id}/acknowledge`, {});
      else await api.post(`/alert/${row.id}/read`, { companyId: row.companyId });
      await load();
    } catch (err: any) {
      setError(err?.message || tRef.current(row.kind === "BATCH" ? "alrtMarkReadFailed" : "alrtAckFailed"));
    } finally {
      setActing(null);
    }
  };

  const readableCount = [mayReadBatch, mayReadFeed, mayReadLogistics].filter(Boolean).length;

  return (
    <div data-fill-body>
      <div className="flex shrink-0 flex-wrap items-end gap-3">
        <Field label={t("alrtType")} htmlFor="alrt-type">
          <div className="relative min-w-[8rem]">
            <SearchableSelect
              value={type}
              onChange={(val) => setType(val as TypeFilter)}
              options={[
                ...(readableCount > 1 ? [{ value: "ALL", label: t("alrtTypeAll") }] : []),
                ...(mayReadBatch ? [{ value: "BATCH", label: t("alrtTypeBatch") }] : []),
                ...(mayReadFeed ? [{ value: "FEED", label: t("alrtTypeFeed") }] : []),
                ...(mayReadLogistics ? [{ value: "LOGISTICS", label: t("alrtTypeLogistics") }] : []),
              ]}
              columnHeaders={false}
              triggerClassName="nf-input-sm min-w-[8rem] h-9"
            />
            <select
              id="alrt-type"
              className="absolute inset-0 h-full w-full opacity-0 pointer-events-none"
              tabIndex={-1}
              value={type}
              onChange={(e) => setType(e.target.value as TypeFilter)}
            >
              {readableCount > 1 && <option value="ALL">{t("alrtTypeAll")}</option>}
              {mayReadBatch && <option value="BATCH">{t("alrtTypeBatch")}</option>}
              {mayReadFeed && <option value="FEED">{t("alrtTypeFeed")}</option>}
              {mayReadLogistics && <option value="LOGISTICS">{t("alrtTypeLogistics")}</option>}
            </select>
          </div>
        </Field>
        <Field label={t("alrtFarm")} htmlFor="alrt-farm">
          <div className="relative min-w-[12rem]">
            <SearchableSelect
              value={farmId}
              onChange={(val) => setFarmId(val)}
              options={[
                { value: "", label: t("alrtFarmAll") },
                ...farms.map((f) => ({
                  value: f.farmId,
                  code: f.code,
                  name: f.name,
                  label: `${f.code} — ${f.name}`,
                })),
              ]}
              columnHeaders={false}
              triggerClassName="nf-input-sm min-w-[12rem] h-9"
            />
            <select
              id="alrt-farm"
              className="absolute inset-0 h-full w-full opacity-0 pointer-events-none"
              tabIndex={-1}
              value={farmId}
              onChange={(e) => setFarmId(e.target.value)}
            >
              <option value="">{t("alrtFarmAll")}</option>
              {farms.map((f) => <option key={f.farmId} value={f.farmId}>{f.code} — {f.name}</option>)}
            </select>
          </div>
        </Field>
        <Field label={t("alrtShow")} htmlFor="alrt-show">
          <div className="relative min-w-[8rem]">
            <SearchableSelect
              value={show}
              onChange={(val) => setShow(val as ShowFilter)}
              options={[
                { value: "OPEN", label: t("alrtShowOpen") },
                { value: "ALL", label: t("alrtShowAll") },
              ]}
              columnHeaders={false}
              triggerClassName="nf-input-sm min-w-[8rem] h-9"
            />
            <select
              id="alrt-show"
              className="absolute inset-0 h-full w-full opacity-0 pointer-events-none"
              tabIndex={-1}
              value={show}
              onChange={(e) => setShow(e.target.value as ShowFilter)}
            >
              <option value="OPEN">{t("alrtShowOpen")}</option>
              <option value="ALL">{t("alrtShowAll")}</option>
            </select>
          </div>
        </Field>
      </div>

      {notice && <InlineAlert variant="warning">{notice}</InlineAlert>}
      <Toast variant="danger" message={error} onClose={() => setError("")} />

      <ScrollTable label={t("alrtTableLabel")}>
        <thead>
          <tr>{COLUMNS.map((c) => <th key={c} scope="col" className={TH}>{t(c)}</th>)}</tr>
        </thead>
        <tbody>
          {loading ? (
            <tr><td colSpan={COLUMNS.length} className="px-3 py-10 text-center text-xs text-[var(--text-secondary)]"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" /> {t("alrtLoading")}</td></tr>
          ) : rows.length === 0 ? (
            <tr><td colSpan={COLUMNS.length} className="px-3 py-10 text-center text-xs text-[var(--text-secondary)]"><Inbox className="mx-auto mb-2 h-6 w-6" /> {t("alrtNoAlerts")}</td></tr>
          ) : (
            rows.map((row) => (
              <tr key={row.key} className={row.state === "OPEN" ? undefined : "opacity-70"}>
                <td className={TD}><Badge variant={variantOf(PRIORITY_LABEL, row.priority)} className={SMALL_BADGE}>{labelOf(PRIORITY_LABEL, row.priority, t)}</Badge></td>
                <td className={cn(TD, "text-[var(--text-secondary)]")}>{t(TYPE_KEY[row.kind])}</td>
                <td className={cn(TD, "w-[28rem] max-w-[28rem] whitespace-normal")}>
                  <span className="block truncate font-medium" title={row.title}>{row.title}</span>
                  <span className="mt-0.5 block truncate text-[var(--text-secondary)]" title={row.message}>{row.message}</span>
                </td>
                <td className={TD}><SubjectLink subject={row.subject} t={t} /></td>
                <td className={TD}>{row.farmId
                  ? <RecordLink code={row.farmCode ?? t("alrtNoFarmCode")} href={locationHref(row.farmId)} />
                  : <span className="text-[var(--text-secondary)]">{row.kind === "LOGISTICS" ? "—" : t("alrtNoFarmCode")}</span>}</td>
                <td className={cn(TD, "tabular-nums")}>{formatStampShort(row.raisedAt, row.raisedUtc)}</td>
                <td className={TD}>{t(STATE_KEY[row.state])}</td>
                <td className={TD}>
                  {row.state === "OPEN" && (
                    <Button size="sm" variant="outline" className="h-7 px-2.5 text-[11px]" onClick={() => act(row)} disabled={acting === row.key}>
                      <CheckCircle2 className="h-3 w-3" /> {t(row.kind === "BATCH" ? "alrtMarkRead" : "alrtAcknowledge")}
                    </Button>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </ScrollTable>
    </div>
  );
}
