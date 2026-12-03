import { escapeCsvCell } from '@/modules/master-data/utils/master-csv';
import type { TranslationKeys } from '@/utils/translations';

type Row = Record<string, any>;
type T = (
  key: TranslationKeys,
  vars?: Record<string, string | number>,
) => string;

/** The parts of the fair value movement the report splits it into (gap D), in the order they are shown. */
export const FV_SPLIT_KEYS = [
  ['weight_and_head', 'barfFvSplitWeight'],
  ['price', 'barfFvSplitPrice'],
  ['cost_and_exits', 'barfFvSplitCost'],
  ['first_valuation', 'barfFvSplitFirst'],
  ['not_split', 'barfFvSplitNotSplit'],
] as const;

const PROFILE_COLUMNS = [
  ['opening', 'barfOpeningColumn'],
  ['acquisitions', 'barfAcquisitionsColumn'],
  ['capitalised', 'barfCapitalisedColumn'],
  ['amortisation', 'barfAmortisationColumn'],
  ['fairValue', 'barfFairValueColumn'],
  ['exits', 'barfExitsColumn'],
  ['closing', 'barfClosingColumn'],
] as const;

const day = (v: unknown) => (v ? String(v).slice(0, 10) : '');

/**
 * The IAS 41 statement as a CSV, with everything the page shows and the detail behind it: the movement lines and the fair value split, the GL
 * reconciliation and the accounts it reads, the batch / animal breakdown, the roll-forward by costed item, the costing runs tied to the GL, and
 * each animal's or lot's fair value posting split into its parts (the lines the split total adds up from). Amounts are the API's, unformatted,
 * so they total in a spreadsheet; every cell is escaped, so an account or profile name with a comma stays in its column.
 */
export function buildRollForwardCsv(
  data: Row,
  t: T,
  dateFrom: string,
  dateTo: string,
  currencyCode?: string | null,
): string {
  const lines: unknown[][] = [
    [t('barfCsvTitle')],
    [t('barfCsvPeriod', { dateFrom, dateTo })],
    [t('barfCsvTransactions'), data.transactionCount ?? 0],
    [],
    // The company's own currency: the old heading said INR whatever the company reported in.
    [
      t('barfCsvMovementLine'),
      currencyCode
        ? t('barfCsvAmountIn', { currency: currencyCode })
        : t('barfCsvAmountInr'),
    ],
    [t('barfOpeningCarryingValue'), data.openingCarryingValue],
    [t('barfCsvAcquisitions'), data.movements?.acquisitions],
    [t('barfCsvGrowthCapitalization'), data.movements?.growthCapitalization],
    [t('barfCsvAmortization'), data.movements?.amortization],
    [t('barfCsvFairValueAdjustments'), data.movements?.fairValueAdjustments],
    ...FV_SPLIT_KEYS.map(([key, label]) => [
      `  ${t(label)}`,
      data.fairValueSplit?.total?.[key] ?? 0,
    ]),
    [t('barfCsvHarvestTransfers'), data.movements?.harvestTransfers],
    [t('barfCsvDisposals'), data.movements?.disposals],
    [t('barfNetPeriodMovements'), data.movements?.netMovement],
    [t('barfClosingCarryingValue'), data.closingCarryingValue],
    [],
    [t('barfCsvGlReconciliation')],
  ];

  const gl = data.glReconciliation ?? {};
  const glUnavailable = gl.available === false || gl.status === 'UNAVAILABLE';
  if (glUnavailable) {
    lines.push(
      [t('barfCsvReconciledStatus'), 'UNAVAILABLE'],
      [t('barfCsvReason'), gl.reason || ''],
    );
  } else {
    lines.push(
      [t('barfCsvTotalGlBalance'), gl.totalGlBalance],
      [t('barfCsvGlVariance'), gl.variance],
      [
        t('barfCsvReconciledStatus'),
        gl.isReconciled ? t('barfCsvReconciled') : t('barfCsvVarianceDetected'),
      ],
      [],
      [t('barfGeneralLedgerAccounts')],
      [t('barfCsvAccountCode'), t('barfCsvAccountName'), t('barfCsvBalance')],
      ...(gl.glAccounts ?? []).map((a: Row) => [
        a.account_code,
        a.account_name,
        a.balance,
      ]),
    );
  }

  lines.push(
    [],
    [t('barfAssetTrackingBreakdown')],
    [
      t('barfBatchCohortAssets'),
      data.assetTypeBreakdown?.batchCarryingValue ?? 0,
    ],
    [
      t('barfIndividualTaggedAnimals'),
      data.assetTypeBreakdown?.animalCarryingValue ?? 0,
    ],
  );

  if (Array.isArray(data.byProfile) && data.byProfile.length > 0) {
    const profileLabel = (r: Row) =>
      r.label === 'PROFILE'
        ? r.profile_code
        : r.label === 'NO_PROFILE'
          ? t('barfNoProfileRow')
          : t('barfBatchLevelRow');
    lines.push(
      [],
      [t('barfByProfileTitle')],
      [t('barfProfileColumn'), ...PROFILE_COLUMNS.map(([, label]) => t(label))],
      ...data.byProfile.map((r: Row) => [
        profileLabel(r),
        ...PROFILE_COLUMNS.map(([key]) => r[key] ?? 0),
      ]),
    );
  }

  const tie = data.costingTieOut;
  if (tie) {
    lines.push([], [t('barfTieOutTitle')]);
    if (tie.available === false) {
      lines.push([t('barfCsvReason'), tie.reason || '']);
    } else if (!tie.rows?.length) {
      lines.push([t('barfTieOutNone')]);
    } else {
      lines.push(
        [
          t('barfTieOutAccount'),
          t('barfCsvRole'),
          t('barfTieOutBasis'),
          t('barfTieOutLedger'),
          t('barfTieOutGl'),
          t('barfTieOutDifference'),
          t('barfTieOutStatus'),
        ],
        ...tie.rows.map((r: Row) => [
          r.account_code,
          t(`barfRole_${r.role}` as TranslationKeys),
          r.basis === 'PERIOD' ? t('barfBasisPeriod') : t('barfBasisToDate'),
          r.ledger,
          r.gl,
          r.difference,
          r.reconciled ? t('barfReconciled') : t('barfTieOutVariance'),
        ]),
      );
    }
  }

  const fvLines: Row[] = data.fairValueSplit?.lines ?? [];
  if (fvLines.length) {
    lines.push(
      [],
      [t('barfCsvFvSplitBySubject')],
      [
        t('barfCsvSubject'),
        t('barfCsvSubjectKind'),
        t('barfCsvPostingDate'),
        t('barfCsvAdjustment'),
        ...FV_SPLIT_KEYS.map(([, label]) => t(label)),
      ],
      ...fvLines.map((l) => [
        l.subject,
        l.kind,
        day(l.posting_date),
        l.adjustment,
        ...FV_SPLIT_KEYS.map(([key]) => l[key] ?? 0),
      ]),
    );
  }

  // The report adds numbers in JavaScript, so a sum can arrive as -1700.3901999999998; the ledger holds 4 decimals, and so does the file.
  const cell = (v: unknown) =>
    escapeCsvCell(
      typeof v === 'number' && Number.isFinite(v)
        ? Math.round(v * 1e4) / 1e4
        : v,
    );
  return lines.map((cells) => cells.map(cell).join(',')).join('\r\n');
}
