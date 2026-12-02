'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { SearchableSelect } from '@/components/ui/searchable-select';
import type { PagedOptions } from '@/hooks/usePagedOptions';
import { useLanguage } from '@/hooks/useLanguage';
import { api } from '@/services/api-client';

type Row = Record<string, any>;

export type LinkProblem =
  | { kind: 'notActive'; code: string; status: string }
  | { kind: 'notFound' }
  | { kind: 'error'; message: string };

/**
 * The batch a Data Entry link names. Only an ACTIVE one opens. While it is
 * being looked up, or when it cannot be opened, `held` stays true so the screen
 * never puts another batch in its place; `dismiss` is for the user's own pick.
 */
export function useLinkedBatch(id: string | null, companyId: string | null | undefined) {
  const [found, setFound] = useState<{ id: string; row: Row | null; error: string } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    if (!id || !companyId) return;
    let live = true;
    // No status filter: a closed batch has to be found to be named.
    const qs = new URLSearchParams({ companyId, batchId: id, limit: '1' });
    api
      .get(`/batch?${qs.toString()}`)
      .then((res: any) => {
        const rows: Row[] = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
        const row = rows.find((r) => String(r.batch_id) === id) ?? null;
        if (live) setFound({ id, row, error: '' });
      })
      .catch((e: unknown) => {
        if (live) setFound({ id, row: null, error: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      live = false;
    };
  }, [id, companyId]);

  const wanted = !!id && !!companyId && dismissed !== id;
  const answer = wanted && found?.id === id ? found : null;
  const row = answer?.row?.status === 'ACTIVE' ? answer.row : null;
  const problem: LinkProblem | null = !answer || row
    ? null
    : answer.error
      ? { kind: 'error', message: answer.error }
      : answer.row
        ? { kind: 'notActive', code: String(answer.row.batch_no), status: String(answer.row.status) }
        : { kind: 'notFound' };

  return {
    /** The linked batch, only when it can be opened. */
    row,
    problem,
    held: wanted && !row,
    dismiss: () => setDismissed(id),
  };
}

/** Shown instead of the entry form when the linked batch cannot be opened. */
export function LinkedBatchBlocked({
  problem,
  options,
  remote,
  onPick,
}: {
  problem: LinkProblem;
  options: { value: string; label: string }[];
  remote: PagedOptions;
  onPick: (batchId: string) => void;
}) {
  const { t } = useLanguage();
  const message =
    problem.kind === 'notActive'
      ? t('deLinkedNotActive', { code: problem.code, status: problem.status.toLowerCase() })
      : problem.kind === 'error'
        ? t('deLinkedError', { error: problem.message })
        : t('deLinkedNotFound');

  return (
    <div className="space-y-6 animate-fade-in text-[var(--text-primary)]">
      <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-12 text-center">
        <AlertTriangle className="mx-auto mb-3 h-8 w-8" style={{ color: 'var(--warning)' }} />
        <p role="alert" className="text-sm font-semibold mb-1">
          {message}
        </p>
        {options.length > 0 && (
          <>
            <p className="text-xs text-[var(--text-muted)] mb-3">{t('deLinkedPickAnother')}</p>
            <div className="mx-auto w-80 max-w-full text-left">
              <SearchableSelect
                ariaLabel={t('activeProductionBatch')}
                value=""
                onChange={onPick}
                options={options}
                placeholder={t('activeProductionBatch')}
                searchPlaceholder="Search batches…"
                remote={remote}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
