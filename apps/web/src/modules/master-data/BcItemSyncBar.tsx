"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { api } from "@/services/api-client";
import { Button } from "@/components/ui/button";
import { showToast } from "@/components/ui/toast";
import { getStoredUser, hasPermission } from "@/hooks/useAuth";
import type { MasterDataConfig } from "./types";
import { BcOwnershipNotice } from "./BcOwnershipNotice";

/**
 * Items ↔ Business Central (NavfarmItems; BBP-1 §1.5 "Items … are CREATED IN D365BC only").
 *
 * When the BC item integration is on, the Items screen shows where its items come from, when they were last
 * synced, and a "Sync from BC" button (Item edit permission). It tells the table whether BC is the item master, so
 * the table can hide "Add Item" and "Template": NAVFarm does not create items then (the API refuses it as well).
 * With the integration off it falls back to the generic BC-ownership notice.
 */

type Settings = { enabled: boolean; environment: string; companyName: string; scope: "FLAGGED" | "ALL"; masterSource: "BC" | "NAVFARM"; scheduleEnabled: boolean };
type Run = { status: string; finished_at: string | null; started_at: string; fetched_count: number; created_count: number; updated_count: number; failed_count: number };
type SyncResult = { status: string; fetched: number; counts: { create: number; update: number; unchanged: number; deactivate: number; failed: number }; error: string | null };

const unwrap = <T,>(res: unknown): T => ((res as { data?: T })?.data ?? res) as T;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (v: string | null | undefined) => (v ? v.replace("T", " ").slice(0, 16) : "never");

export function BcItemSyncBar({
  config,
  onChanged,
  onMasterSource,
}: {
  config: MasterDataConfig;
  onChanged: () => void;
  /** true when BC is the item master — the table hides "Add Item" / "Template". */
  onMasterSource: (bcIsMaster: boolean) => void;
}) {
  const canSync = hasPermission(getStoredUser(), "MASTER_DATA", "ITEM", "can_edit");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [lastRun, setLastRun] = useState<Run | null>(null);
  const [syncing, setSyncing] = useState(false);

  const loadRuns = useCallback(async () => {
    try {
      const runs = unwrap<Run[]>(await api.get("/integration/business-central/items/runs?limit=1"));
      setLastRun(Array.isArray(runs) && runs.length ? runs[0] : null);
    } catch {
      setLastRun(null);
    }
  }, []);

  useEffect(() => {
    api
      .get("/integration/business-central/items/settings")
      .then((res) => {
        const s = unwrap<Settings>(res);
        setSettings(s);
        onMasterSource(!!s?.enabled && s.masterSource === "BC");
        if (s?.enabled) void loadRuns();
      })
      .catch(() => {
        setSettings(null);
        onMasterSource(false);
      });
    // once per screen open
  }, []);

  if (!settings?.enabled) return <BcOwnershipNotice config={config} />;

  const sync = async () => {
    setSyncing(true);
    try {
      const r = unwrap<SyncResult>(await api.post("/integration/business-central/items/sync"));
      const c = r.counts;
      const summary = `${r.fetched} read, ${c.create} added, ${c.update} updated, ${c.deactivate} deactivated, ${c.failed} not synced`;
      if (r.status === "FAILED") showToast.error(r.error || "Item sync failed.");
      else if (r.status === "PARTIAL") showToast.success(`Items synced from Business Central with notes: ${summary}.`);
      else showToast.success(`Items synced from Business Central: ${summary}.`);
      onChanged();
      await loadRuns();
    } catch (e) {
      showToast.error(errorText(e));
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--border)" }}>
      <p style={{ color: "var(--text-secondary)" }}>
        <span className="font-medium text-(--text-primary)">Items from Business Central</span>
        {" · "}
        {settings.scope === "ALL" ? "all BC items" : "BC items with “NavFarm Sync” ticked"}
        {" · last synced "}
        {when(lastRun?.finished_at ?? null)}
        {lastRun ? ` (${lastRun.fetched_count} read${lastRun.failed_count ? `, ${lastRun.failed_count} not synced` : ""})` : ""}
        {settings.scheduleEnabled ? " · refreshed hourly" : ""}
      </p>
      {canSync && (
        <Button variant="outline" size="sm" onClick={sync} disabled={syncing}>
          {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {syncing ? " Syncing…" : " Sync from BC"}
        </Button>
      )}
    </div>
  );
}
