export interface LedgerRowFacts {
  entry_id: string;
  document_no: string | null;
  run_id: string | null;
  posting_date: unknown;
  cost_amount: unknown;
  bio_asset_item_id: string;
  /** Feed or overhead charged to expense (the animal was past her costing start), so its journal debits an expense account, not her asset account. */
  expensed?: boolean;
  /** What the row is (MORTALITY, AMORTIZATION ...): a death's ledger row names the animal, but its journal names the batch she died in. */
  event?: string | null;
  batch_no?: string | null;
}

export interface JournalFacts {
  journal_id: string;
  journal_no: string;
  posting_date: unknown;
  source_document_no: string | null;
  description?: string | null;
  /** The accounts the journal debits, with what each is debited. */
  debits: Array<{ gl_account_id: string; amount: number }>;
}

export interface JournalLink {
  journal_id: string;
  journal_no: string;
}

const day = (value: unknown) => String(value ?? '').slice(0, 10);

/**
 * The journal a bio-asset ledger row was posted with. A costing run's rows name their run, and the run's number is the journal's document;
 * every other row names its document (a batch, a goods receipt) and the day. One feed issue journals the whole group of animals that took it,
 * so several journals can share a document and a day: the one that debits this animal's own acquisition account for at least her share is hers,
 * and failing that the journal with a debit of that size elsewhere (the expense journal of an animal past its costing start).
 */
export function linkLedgerJournals(
  rows: LedgerRowFacts[],
  journals: JournalFacts[],
  runNos: Map<string, string>,
  acquisitionAccountOf: Map<string, string | null>,
): Map<string, JournalLink> {
  const links = new Map<string, JournalLink>();
  for (const row of rows) {
    // A death is journalled against the batch she died in ("Mortality - BATCH-000001"), and only a mortality journal is hers: the batch's feed
    // journals of that day are not.
    if (row.event === 'MORTALITY') {
      const death = journals.find(
        (j) =>
          j.source_document_no === row.batch_no &&
          day(j.posting_date) === day(row.posting_date) &&
          /^mortality/i.test(j.description ?? ''),
      );
      if (death)
        links.set(row.entry_id, {
          journal_id: death.journal_id,
          journal_no: death.journal_no,
        });
      continue;
    }
    const document = row.run_id ? runNos.get(row.run_id) : row.document_no;
    if (!document) continue;
    const sameDocument = journals.filter(
      (j) => j.source_document_no === document,
    );
    const sameDay = row.run_id
      ? sameDocument
      : sameDocument.filter(
          (j) => day(j.posting_date) === day(row.posting_date),
        );
    if (sameDay.length === 0) continue;
    let pick = sameDay[0];
    if (sameDay.length > 1) {
      const share = Math.abs(Number(row.cost_amount ?? 0)) - 0.005;
      const account = acquisitionAccountOf.get(row.bio_asset_item_id);
      const capitalised = account
        ? sameDay.find((j) =>
            j.debits.some(
              (d) => d.gl_account_id === account && d.amount >= share,
            ),
          )
        : undefined;
      const expensed = sameDay.find((j) =>
        j.debits.some((d) => d.gl_account_id !== account && d.amount >= share),
      );
      pick =
        (row.expensed
          ? (expensed ?? capitalised)
          : (capitalised ?? expensed)) ?? sameDay[0];
    }
    links.set(row.entry_id, {
      journal_id: pick.journal_id,
      journal_no: pick.journal_no,
    });
  }
  return links;
}

/** One line of a posting's journal, with its account's code and name. */
export interface JournalLineFacts {
  gl_account_id: string;
  account_code: string | null;
  account_name: string | null;
  debit: number;
  credit: number;
}

/** The GL accounts a posting went to, for the reconciliation file. Null codes where the posting has no journal. */
export interface PostingAccounts {
  gl_debit_code: string | null;
  gl_debit_name: string | null;
  gl_credit_code: string | null;
  gl_credit_name: string | null;
  /** The whole journal (its debits): more than the posting when one journal carries other postings too. */
  journal_total: number | null;
}

/**
 * Which account a posting's journal debits and which it credits. A journal can carry more than this posting: one feed issue journals a group of animals
 * (a debit per class account, one credit to the feed), a costing run every animal of the item. Where a side names several accounts, the posting's is
 * its own asset account, else the line of its own size; failing both, every account on that side is named, so nothing is guessed.
 */
export function postingAccounts(
  row: { cost_amount: unknown },
  lines: JournalLineFacts[],
  ownAccount: string | null | undefined,
): PostingAccounts {
  if (!lines.length)
    return {
      gl_debit_code: null,
      gl_debit_name: null,
      gl_credit_code: null,
      gl_credit_name: null,
      journal_total: null,
    };
  const share = Math.abs(Number(row.cost_amount ?? 0)) || 0;
  const pick = (side: 'debit' | 'credit') => {
    const on = lines.filter((l) => Number(l[side]) > 0);
    const accounts = [...new Map(on.map((l) => [l.gl_account_id, l])).values()];
    if (accounts.length <= 1) return accounts[0] ?? null;
    return (
      accounts.find((l) => l.gl_account_id === ownAccount) ??
      on.find((l) => Math.abs(Number(l[side]) - share) < 0.005) ?? {
        gl_account_id: '',
        account_code: accounts.map((l) => l.account_code ?? '').join(' / '),
        account_name: accounts.map((l) => l.account_name ?? '').join(' / '),
        debit: 0,
        credit: 0,
      }
    );
  };
  const debit = pick('debit');
  const credit = pick('credit');
  return {
    gl_debit_code: debit?.account_code ?? null,
    gl_debit_name: debit?.account_name ?? null,
    gl_credit_code: credit?.account_code ?? null,
    gl_credit_name: credit?.account_name ?? null,
    journal_total:
      Math.round(lines.reduce((n, l) => n + Number(l.debit || 0), 0) * 1e4) /
      1e4,
  };
}
