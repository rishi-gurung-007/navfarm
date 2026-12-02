"use client";

import { nameOrCode } from "@/utils/code-name";
import { useEffect, useState } from "react";
import { api } from "@/services/api-client";
import { Dialog } from "@/components/ui/dialog";
import { InlineAlert } from "@/components/ui/alert";
import { showToast } from "@/components/ui/toast";
import type { MasterDataConfig } from "./types";
import { singularLabel } from "./labels";
import { BcOwnershipNotice } from "./BcOwnershipNotice";
import { StatusBadge } from "@/components/ui/status-badge";
import { MasterFieldValue } from "./MasterFieldValue";
import { getActiveWorkspaceScope } from "@/hooks/useAuth";

export function MasterRecordView({ config, id, onClose }: { config: MasterDataConfig; id: string; onClose: () => void }) {
  const [record, setRecord] = useState<Record<string, unknown>>();
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setRecord(undefined);
    setError("");
    api.get(`${config.apiBase}/${encodeURIComponent(id)}`).then((result) => {
      if (!cancelled) setRecord(result?.data ?? result);
    }).catch((err: Error) => {
      if (!cancelled) {
        const msg = err.message || "Could not load record.";
        setError(msg);
        showToast.error(msg);
      }
    });
    return () => { cancelled = true; };
  }, [config.apiBase, id]);
  // A form-only gate (Item Tracking) has no column of its own: it is whether any
  // of the columns it stands for is set. Derive it here the way the form does
  // when editing, or every field behind such a gate reads as hidden on every
  // record — the gate would evaluate "off" purely because the record has no key
  // by that name. MySQL tinyint arrives as 1 as readily as true.
  const gates: Record<string, unknown> = {};
  const isOn = (key: string) => record?.[key] === true || record?.[key] === 1;
  config.fields.forEach((field) => {
    if (field.seedFromAnyTrue) gates[field.key] = field.seedFromAnyTrue.some(isOn);
    // Same for a control that stands in for a set of boolean columns: its value
    // is whichever column is set, and a label reading off it ("Lot No. Series")
    // has to resolve here as well as in the form.
    if (field.booleanColumns) gates[field.key] = Object.entries(field.booleanColumns).find(([, column]) => isOn(column))?.[0] ?? "";
  });
  const conditionValues = { ...record, ...gates };
  const labelOf = (field: { label: string; labelWhen?: { key: string; labels: Record<string, string> } }) =>
    (field.labelWhen && field.labelWhen.labels[String(conditionValues[field.labelWhen.key] ?? "")]) || field.label;
  const matchesViewCondition = (condition: { key: string; equals?: any; notEquals?: any; startsWith?: string }) => {
    const rawValue = conditionValues?.[condition.key];
    if (condition.startsWith !== undefined) return String(rawValue ?? "").toUpperCase().startsWith(condition.startsWith.toUpperCase());
    const value = rawValue === 1 || rawValue === "1" ? true : rawValue === 0 || rawValue === "0" ? false : (rawValue ?? "");
    if (condition.equals !== undefined) {
      const equalsList = Array.isArray(condition.equals) ? condition.equals : [condition.equals];
      return equalsList.some((target) => {
        if (typeof target === "boolean") {
          return target === (value === true || value === "true" || value === 1 || value === "1");
        }
        const normalizedTarget = target === undefined || target === null ? "" : target;
        return String(normalizedTarget) === String(value);
      });
    }
    if (condition.notEquals !== undefined) {
      const notEqualsList = Array.isArray(condition.notEquals) ? condition.notEquals : [condition.notEquals];
      return !notEqualsList.some((target) => {
        if (typeof target === "boolean") {
          return target === (value === true || value === "true" || value === 1 || value === "1");
        }
        const normalizedTarget = target === undefined || target === null ? "" : target;
        return String(normalizedTarget) === String(value);
      });
    }
    return !!value;
  };

  const fields = config.fields.filter((field) => !field.filterOnly && field.key !== "company_id" &&
    !(getActiveWorkspaceScope() === "OPERATIONAL" && ["nob_id", "lob_id"].includes(field.key)) &&
    !config.bcFields?.some((bcField) => bcField.key === field.key) &&
    (!field.hideInForm || field.readOnly) &&
    !(config.key === "location" && field.key === "parent_location_id" && record?.location_type === "FARM") &&
    (!field.visibleWhen || (
      (field.visibleWhen.anyOf ? field.visibleWhen.anyOf.some(matchesViewCondition) : true) &&
      (field.visibleWhen.allOf ? field.visibleWhen.allOf.every(matchesViewCondition) : true)
    )));

  const sections: { title: string; fields: typeof fields }[] = [];
  const hasSections = fields.some((f) => f.section);
  if (hasSections) {
    const seen = new Set<string>();
    fields.forEach((f) => {
      const sec = f.section || "General";
      if (!seen.has(sec)) {
        seen.add(sec);
        sections.push({ title: sec, fields: fields.filter((x) => (x.section || "General") === sec) });
      }
    });
  } else {
    sections.push({ title: "", fields });
  }

  return <Dialog open onClose={onClose} title={`View ${singularLabel(config)}`} maxWidth="xl"
    presentation={fields.length > 10 ? "page" : "modal"}>
    {error ? <InlineAlert>{error}</InlineAlert> : !record ? <p role="status">Loading record…</p> : <div className="grid gap-6">
      {/* A blocked record still reads in full — the label says what it is, and
          every field stays where it was. Blocking is not a reason to hide the
          record: the list keeps blocked rows precisely so they can be looked at
          and restored. */}
      {(record.is_active === false || !!record.deleted_at) && (() => {
        // An animal that left the herd says how (Dead, Culled, Sold…), not "Blocked" (Rishi, 14 Oct).
        const status = String(record.status ?? "");
        const left = !!config.statusActiveValues && !!status && !config.statusActiveValues.includes(status);
        return <p><StatusBadge status="BLOCKED" label={left ? status.charAt(0) + status.slice(1).toLowerCase() : "Blocked"} /></p>;
      })()}
      {config.owner === "BC" && (record.bc_managed === true
        ? <p role="note" title={config.bcNote} className="text-sm text-(--text-secondary)">Synced from Business Central — change it on the BC card; the next sync brings the change here.</p>
        : <BcOwnershipNotice config={config} />)}
      {sections.map((sec) => (
        <div key={sec.title || "main"} className="space-y-3">
          {sec.title && (
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] border-b pb-1 border-[var(--border)]">
              {sec.title}
            </h4>
          )}
          <dl className={`grid grid-cols-1 gap-4 sm:grid-cols-2${config.owner === "BC" ? " order-last" : ""}`}>
            {sec.fields.map((field) => (
              // A list field takes the full width, so its lines read as a table (14 Oct).
              <div key={field.key} className={`min-w-0${field.type === "json" && field.jsonRow?.length ? " sm:col-span-2" : ""}`}>
                <dt className="text-xs text-[var(--text-muted)]">{labelOf(field)}</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-sm font-medium">
                  <MasterFieldValue field={field} value={record[field.key]} record={record} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      {config.key === "location" && record.location_type === "SHED" && <ShedSilos silos={record.attached_silos} />}
      {/* A record the BC sync did not bring in (bc_managed === false) has no BC values to show. */}
      {!!config.bcFields?.length && record.bc_managed !== false && <section aria-label="Business Central" className="rounded-lg border border-[var(--border)] p-4">
        <h3 className="font-semibold">Business Central</h3>
        <p className="mt-1 text-xs text-[var(--text-muted)]">Read-only references from BC. A dash means no BC value has been received; it is not a zero or a confirmed status.</p>
        {groupBcFields(config.bcFields).map((grp) => <div key={grp.title || "bc"} className="mt-4">
          {grp.title && <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] border-b pb-1 border-[var(--border)]">{grp.title}</h4>}
          <dl className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {grp.fields.map((field) => <div key={field.key}>
              <dt className="text-xs text-[var(--text-muted)]">{field.label} <span className="ml-1 rounded border border-[var(--border)] px-1.5 py-0.5">From BC</span></dt>
              <dd className="mt-1 break-words text-sm"><MasterFieldValue field={config.fields.find((f) => f.key === field.key)} value={record[field.key]} record={record} /></dd>
            </div>)}
          </dl>
        </div>)}
      </section>}
    </div>}
  </Dialog>;
}

/** BC panel fields in config order, under their group headings (one untitled group when none is set). */
function groupBcFields(fields: NonNullable<MasterDataConfig["bcFields"]>) {
  const groups: { title: string; fields: typeof fields }[] = [];
  for (const f of fields) {
    const title = f.group ?? "";
    const g = groups.find((x) => x.title === title);
    if (g) g.fields.push(f);
    else groups.push({ title, fields: [f] });
  }
  return groups;
}

/**
 * Which silos feed this shed (checklist item 1a). The silo side has listed its
 * sheds since D7; from the shed there was no way to see it at all, so answering
 * "where does this shed get its feed?" meant opening every silo on the farm in
 * turn. Read-only on purpose: `silo_shed_link` is written from the silo's
 * Attached Sheds picker, and one editable place for a link is enough.
 */
function ShedSilos({ silos }: { silos: unknown }) {
  const rows = Array.isArray(silos) ? (silos as AttachedSilo[]) : [];
  return (
    <section aria-label="Silos feeding this shed" className="rounded-lg border border-[var(--border)] p-4">
      <h3 className="font-semibold">Silos feeding this shed</h3>
      <p className="mt-1 text-xs text-[var(--text-muted)]">Edited on the silo, under Attached Sheds.</p>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm">No silo feeds this shed yet.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((silo) => (
            <li key={silo.location_id} className="text-sm">
              <span className="font-medium">{nameOrCode(silo.location_code, silo.location_name)}</span>
              <span className="ml-2 text-xs text-[var(--text-muted)]">
                {silo.current_feed_item_name || silo.current_feed_item_code
                  ? `holding ${silo.current_feed_item_name || silo.current_feed_item_code}`
                  : "empty"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface AttachedSilo {
  location_id: string;
  location_code: string;
  location_name: string;
  current_feed_item_code: string | null;
  current_feed_item_name: string | null;
}
