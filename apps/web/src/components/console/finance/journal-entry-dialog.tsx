'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '@/services/api-client';
import { Dialog } from '@/components/ui/dialog';
import { useLanguage } from '@/hooks/useLanguage';
import { JournalEntryDetails } from './journal-entry-details';
import { JournalSourceDialog } from './journal-source-dialog';

type Row = Record<string, any>;

const unwrap = <T = any,>(res: any): T =>
  (Array.isArray(res) ? res : (res?.data ?? res)) as T;

/**
 * A journal entry, read-only, in a window: its header and every line with the account's code and name. For the screens that name a journal
 * (a ledger posting, a costing run) and let the person open it where they stand, without leaving for the Journal Entries page.
 */
export function JournalEntryDialog({
  journalId,
  onClose,
}: {
  journalId: string | null;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [journal, setJournal] = useState<Row | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sourceOpen, setSourceOpen] = useState(false);

  useEffect(() => {
    if (!journalId) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setJournal(null);
    api
      .get(`/journal/${journalId}`)
      .then((j) => {
        if (!cancelled) setJournal(unwrap<Row>(j));
      })
      .catch((err: any) => {
        if (!cancelled)
          setError(err?.message || t('jpFailedToLoadJournalEntryDetails'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journalId]);

  return (
    <>
      <Dialog
        open={!!journalId}
        onClose={onClose}
        title={
          journal
            ? t('jpJournalEntryTitle', { journalNo: journal.journal_no })
            : t('jpJournalEntries')
        }
        maxWidth="xl"
      >
        {loading && (
          <div className="py-8 text-center">
            <Loader2 className="mx-auto h-5 w-5 animate-spin text-[var(--text-muted)]" />
          </div>
        )}
        {error && (
          <p className="py-4 text-center text-sm text-[var(--danger,#dc2626)]">
            {error}
          </p>
        )}
        {journal && (
          <JournalEntryDetails
            entry={journal}
            onOpenSource={
              journal.source_document_no ? () => setSourceOpen(true) : undefined
            }
          />
        )}
      </Dialog>
      <JournalSourceDialog
        journalId={sourceOpen && journal ? journal.journal_id : null}
        documentNo={journal?.source_document_no ?? ''}
        onClose={() => setSourceOpen(false)}
      />
    </>
  );
}
