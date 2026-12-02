# Farrowing Report Batch Dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Clicking a batch code on the Farrowing Report opens a full dialog with that batch's figures, charts and sow
records.

**Architecture:** A read-only `GET /reports/farrowing/batch-detail` reuses the report's `periodData` and one shared
pre-weaning-death rule. The web dialog takes the headline figures from the clicked row and the records from the
endpoint.

**Tech Stack:** NestJS, Drizzle, Next.js, recharts, Jest.

**Spec:** `docs/superpowers/specs/2026-11-29-farrowing-batch-dialog-design.md`

## Global Constraints

- New UI strings go in the `en` dictionary only. Missing figures read N/A, never a dash. No prior-year batch number.
- No change to any report figure, table column or the Excel export. Read-only: no tenant data is written.
- Jest capped at `--maxWorkers=2`; strip `NX_WORKSPACE_ROOT_PATH` for Nx. No commit, push or merge without the
  user's word. Leave other work's hunks in `translations.ts`, `feed-stock-count-panel.tsx`, `mill-plan-panel.tsx`.

## Review Focus

- A sow served twice for the same parity: one line with both dates, so no service disappears.
- A litter farrowed in the dates but weaned after them: weaning shown and marked outside dates.
- A litter weaned in the dates but farrowed before them: weaning only.
- A filter changed after Generate: the dialog still uses the generated filters.
- The detail call fails: figures and rate charts still show, with the error.

### Task 1: API batch detail

**Files:** create `apps/api/src/modules/piggery/reports/farrowing-batch-detail.metrics.ts` and `.spec.ts`; modify
`farrowing-report.metrics.ts`, `.service.ts`, `.dto.ts`, `.controller.ts`.

**Interfaces — Produces:**
- `preWeanMortality(farrowings: FarrowingRow[], mortality: MortalityRow[]): MortalityRow[]` (metrics file;
  `computeFarrowingMetrics` uses it).
- `weeklyDeaths(deaths: MortalityRow[]): {week_start: string; deaths: number; total: number}[]` — Monday weeks,
  ascending, empty weeks between filled with 0.
- `sowRecords(services, farrowings, weaned, sowCodes: Map<string,string>, dateTo: string): SowRecord[]` where
  `SowRecord = {sow_animal_id, sow_code, parity: number|null, served: string[], farrowed: string|null,
  born_total, born_live, born_dead, mummified: number|null, weaned: string|null, weaned_outside_dates: boolean,
  piglets_weaned: number|null, avg_weaning_weight_kg: number|null}`, ordered by sow code then parity. A litter in
  `farrowings` keeps its own `weaning_date` (outside when it is after `dateTo`).
- `GET /reports/farrowing/batch-detail` → `data: {batch_id, sows: SowRecord[], weekly_deaths}`; query
  `FarrowingBatchDetailQueryDto` (`OmitType(FarrowingReportQueryDto, ['batchId'])` plus required UUID `batchId`).

- [ ] Write the spec: `weeklyDeaths` (same week summed, gap week 0, running total, empty input);
  `preWeanMortality` (death on weaning day counted, day after not, nursing litter all, other lot excluded);
  `sowRecords` (repeat service, served only, weaned after dates, weaned only).
- [ ] Run `npx jest farrowing --maxWorkers=2` in `apps/api`; expect FAIL (module missing).
- [ ] Implement; `periodData` also selects sow, dates, parity and weaning weight; factor the farm and batch lookup
  into one private method used by both reads (404 for a batch not on the farm).
- [ ] Run again; expect PASS, existing report specs included.

### Task 2: Web dialog

**Files:** create `apps/web/src/components/console/reports/farrowing-batch-figures.ts`,
`farrowing-batch-dialog.tsx`, `apps/web/specs/farrowing-batch-dialog.spec.tsx`; modify `farrowing-report-panel.tsx`,
`utils/translations.ts`.

**Interfaces — Consumes:** Task 1's endpoint; `FARROWING_COLUMNS`, `changeTone`. **Produces:**
- `figureLines(row, t): {group, cells: Partial<Record<Sub, {text, tone}>>}[]` (`rptPriorYearSows` becomes the Prior
  YR of `rptSowsServed`).
- `RATE_CHARTS` (the six metric/target keys) and `ratePoints(row, key, targetKey)` → target at `average`, else the
  single limit.
- `<FarrowingBatchDialog report row query batchStatus onClose />`.

- [ ] Write the spec: figure lines equal the row's cell text and Prior Year Sows merges; target point rules;
  clicking a batch code calls batch-detail with the generated filters after a filter is changed; Farm Total is not a
  button; failed load keeps the figures and shows the error; data entry link only with the permission.
- [ ] Run `npx jest farrowing --maxWorkers=2` in `apps/web`; expect FAIL.
- [ ] Implement.
- [ ] Run again; expect PASS. Typecheck api and web; lint changed files, no new errors.

### Task 3: Live check

- [ ] With the running servers, open the report on a local tenant, open a batch with deaths and weanings, and compare
  the dialog with the row and MySQL, unfiltered and with a parity or sow filter. Check no console errors.
