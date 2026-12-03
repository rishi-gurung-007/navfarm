import {
  Injectable,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { eq, and, asc, inArray, isNull, or, sql, SQL } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../core/database/schema';
import {
  farmScope,
  FarmScope,
  batchScopeConditions,
} from '../../../common/farm-scope';
import { loadBatchDeaths, loadHeadMoves } from '../../production/batch-heads';
import { bioEventSql } from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';
import { saleDocumentsSql } from '../../inventory/bio-asset-ledger/sold-documents.sql';
import { killSheetWindow } from '../../production/kill-sheets/kill-sheet-window';
import { kpiBands, kpiLimits } from '../../production/lifecycle/kpi-limits';
import { MonthlyOpsService } from '../reports/monthly-ops.service';
import {
  targetsFromLifecycle,
  Target,
  Targets,
  TargetKey,
} from '../reports/farrowing-report.metrics';
import type { OpsMetrics } from '../reports/monthly-ops.metrics';
import {
  GmDashboardPeriod,
  GmFarmView,
  GmSlaughterMetrics,
  PiggeryGmDashboardData,
  QueryPiggeryGmDashboardDto,
} from './piggery-analytics.dto';
import {
  alertsFrom,
  BreedingFigures,
  breedingFigures,
  cell,
  DatedQty,
  farmAlerts,
  farmRow,
  farmWindows,
  HeadMoveRow,
  headsByPeriod,
  kgSoldPerSowYear,
  OTHER_OVERHEAD_GL,
  OverheadRow,
  overheadFigures,
  pbtByPeriod,
  STAFF_OVERHEAD_GL,
  meanTarget,
  MetricRow,
  SaleRow,
  SalesFigures,
  salesFigures,
  StageBatch,
  stageExit,
  StageExit,
  StageFigures,
  stageFigures,
  stageSegments,
} from './gm-dashboard.metrics';
import { budgetMetric } from '../budget/budget-metrics';
import { BudgetLine } from './gm-budget.metrics';
import {
  budgetActuals,
  budgetSection,
  customRangeBudgetSection,
} from './gm-budget.dashboard';

type Farm = { farm_id: string; farm_code: string; farm_name: string };

/** How many periods back the dashboard looks for one with records when it opens on a period that has none. */
const MAX_FALLBACK_PERIODS = 6;

/** The Breeding & Farrowing rows: the figure, its lifecycle target and whether lower is better. */
const BREEDING_ROWS: Array<{
  key: keyof BreedingFigures;
  label: string;
  unit: string;
  target: TargetKey;
  lower: boolean;
}> = [
  {
    key: 'farrowing_rate_pct',
    label: 'Farrowing Rate',
    unit: '%',
    target: 'farrowing_rate',
    lower: false,
  },
  {
    key: 'total_born_per_litter',
    label: 'Total Born / Litter',
    unit: '',
    target: 'total_born',
    lower: false,
  },
  {
    key: 'born_alive_per_litter',
    label: 'Born Alive / Litter',
    unit: '',
    target: 'born_alive',
    lower: false,
  },
  {
    key: 'pre_wean_mortality_pct',
    label: 'Pre-wean Mortality',
    unit: '%',
    target: 'pre_wean_mortality',
    lower: true,
  },
  {
    key: 'weaned_per_sow',
    label: 'Avg Weaned / Sow',
    unit: '',
    target: 'wean_per_sow',
    lower: false,
  },
  {
    key: 'avg_wean_weight_kg',
    label: 'Avg Wean Weight',
    unit: 'kg',
    target: 'weaning_weight',
    lower: false,
  },
  {
    key: 'litter_mass_kg',
    label: 'Total Litter Mass',
    unit: 'kg',
    target: 'total_litter_mass',
    lower: false,
  },
];

type StagePair = { weaner: StageFigures; grower: StageFigures };
type ExitPair = { weaner: StageExit[]; grower: StageExit[] };
const target = (exits: StageExit[], pick: (e: StageExit) => Target | null) =>
  meanTarget(exits.map(pick));

/** The Weaner-Grower rows: the figure from the stage spells, and its target from those spells' breeds. */
const STAGE_ROWS: Array<{
  key: string;
  label: string;
  unit: string;
  lower: boolean;
  pick: (s: StagePair) => number | null;
  target: ((e: ExitPair) => Target | null) | null;
}> = [
  {
    key: 'weight_70_day',
    label: 'Avg 70 Day Weight',
    unit: 'kg',
    lower: false,
    pick: (s) => s.weaner.exit_weight_kg,
    target: (e) => target(e.weaner, (x) => x.target_weight),
  },
  {
    key: 'gain_70_day',
    label: '70 Day Gain',
    unit: 'kg',
    lower: false,
    pick: (s) => s.weaner.gain_kg,
    target: (e) => target(e.weaner, (x) => x.target_gain),
  },
  {
    key: 'fce_weaner',
    label: 'FCE Weaner',
    unit: '',
    lower: true,
    pick: (s) => s.weaner.fce,
    target: (e) => target(e.weaner, (x) => x.target_fcr),
  },
  {
    key: 'weaner_mortality',
    label: 'Weaner Mortality',
    unit: '%',
    lower: true,
    pick: (s) => s.weaner.mortality_pct,
    target: (e) => target(e.weaner, (x) => x.target_mortality),
  },
  {
    key: 'fce_grower',
    label: 'FCE Grower',
    unit: '',
    lower: true,
    pick: (s) => s.grower.fce,
    target: (e) => target(e.grower, (x) => x.target_fcr),
  },
  {
    key: 'grower_mortality',
    label: 'Grower Mortality',
    unit: '%',
    lower: true,
    pick: (s) => s.grower.mortality_pct,
    target: (e) => target(e.grower, (x) => x.target_mortality),
  },
];

const WEANER = 'WEANER';
const GROWER = 'GROWER';
const STAGE_METRICS = {
  weight: 'BODY_WEIGHT',
  fcr: 'FCR',
  mortality: 'MORTALITY_PCT',
  /** The weaner stage's 70-day gain in kg: carried only by the sheet's red / yellow / green cut-offs (16 Nov). */
  gain: 'GAIN_70_DAY',
} as const;

const day = (v: unknown) => String(v).slice(0, 10);
const daysIn = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  ) + 1;

/**
 * GM Dashboard (Rishi, 2 Nov; docs/superpowers/specs/2026-11-02-gm-dashboard-phase-1-design.md): for a Reporting
 * Period and the farms the user may see, Kg Meat Sold / Sow / Year (month and year to date), the Breeding &
 * Farrowing and Weaner-Grower matrices against the breed lifecycle targets, and the alerts their red and amber
 * cells raise.
 */
@Injectable()
export class PiggeryAnalyticsService {
  constructor(
    private readonly cls: ClsService,
    private readonly ops: MonthlyOpsService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const tenantDb = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!tenantDb) {
      throw new Error('Tenant database connection context not established.');
    }
    return tenantDb;
  }

  private resolveCompanyId(scope: FarmScope, queryCompanyId?: string): string {
    if (scope.companyId) {
      if (queryCompanyId && queryCompanyId !== scope.companyId) {
        throw new ForbiddenException(
          'Report company must match the workspace.',
        );
      }
      return scope.companyId;
    }
    return queryCompanyId || '';
  }

  private today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  async getGmDashboard(
    tenantId: string,
    query: QueryPiggeryGmDashboardDto,
    userType?: string,
  ): Promise<PiggeryGmDashboardData> {
    const scope = farmScope(this.cls);
    const companyId = this.resolveCompanyId(scope, query.companyId);
    const P = schema.reportingPeriod;
    const periods: GmDashboardPeriod[] = await this.db
      .select({
        period_id: P.period_id,
        period_code: P.period_code,
        business_year: P.business_year,
        start_date: P.start_date,
        end_date: P.end_date,
      })
      .from(P)
      .where(
        and(
          eq(P.tenant_id, tenantId),
          companyId ? eq(P.company_id, companyId) : undefined,
        ),
      )
      .orderBy(asc(P.start_date));
    const today = this.today();
    const allFarms = (await this.ops.listFarms(tenantId, userType)).filter(
      (f) => !companyId || !f.company_id || f.company_id === companyId,
    );
    if (query.farmId && !allFarms.some((f) => f.farm_id === query.farmId)) {
      throw new ForbiddenException('This farm is outside your workspace.');
    }
    const farms: Farm[] = allFarms
      .filter((f) => !query.farmId || f.farm_id === query.farmId)
      .map(({ farm_id, farm_code, farm_name }) => ({
        farm_id,
        farm_code,
        farm_name,
      }));

    if (
      (query.fromDate && !query.toDate) ||
      (!query.fromDate && query.toDate)
    ) {
      throw new BadRequestException(
        'A custom range needs both a from and a to date.',
      );
    }
    if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
      throw new BadRequestException(
        "The custom range's from date cannot be after its to date.",
      );
    }

    // With no period asked for, open on the one holding today; when it has no records yet (a new period, or a
    // database whose records stop earlier) step back to the latest period that does, so the page opens on figures.
    let chosen: GmDashboardPeriod | undefined;
    let fallbackFrom: string | null = null;
    if (query.fromDate && query.toDate) {
      // A custom range (19 Nov) is not a Reporting Period: it carries no period_id or business_year, so it is read
      // through rangeBudget/customRangeBudgetSection below instead of monthBudget/ytdBudget — every Period the
      // range overlaps contributes its own daily rate for the days of overlap, rather than one line matched by id.
      // Month and YTD become the same window: the range itself.
      chosen = {
        period_id: '',
        period_code: 'CUSTOM',
        business_year: '',
        start_date: query.fromDate,
        end_date: query.toDate > today ? today : query.toDate,
      };
    } else if (query.periodId) {
      chosen = periods.find((p) => p.period_id === query.periodId);
    } else {
      const current =
        periods.find((p) => p.start_date <= today && today <= p.end_date) ??
        periods[periods.length - 1];
      chosen = current;
      if (current && current.start_date <= today) {
        const at = periods.indexOf(current);
        for (let i = at; i >= 0 && i > at - MAX_FALLBACK_PERIODS; i--) {
          const p = periods[i];
          const upTo = p.end_date > today ? today : p.end_date;
          const reporting = await this.farmsWithRecords(
            tenantId,
            companyId,
            farms.map((f) => f.farm_id),
            p.start_date,
            upTo,
          );
          if (reporting.size) {
            chosen = p;
            break;
          }
        }
        if (chosen && chosen !== current) fallbackFrom = current.period_code;
      }
    }

    const empty: PiggeryGmDashboardData = {
      period: null,
      periods,
      farms,
      kg_sold_per_sow_year: { month: {}, ytd: {}, cells: {} },
      financial: { month: {}, ytd: {}, heads_by_period: [], pbt_by_period: [] },
      budget: { month: {}, ytd: {}, by_period: [] },
      breeding: [],
      weaner_grower: [],
      financial_rows: [],
      alerts: [],
      farm_view: null,
      farms_reporting: { reporting: 0, total: farms.length, farm_ids: [] },
    };
    if (!chosen) {
      const slaughter = await this.slaughterMetrics(
        tenantId,
        companyId,
        query.farmId,
        null,
      );
      return { ...empty, slaughter };
    }
    const isCustomRange = chosen.period_id === '';
    const ytdFrom =
      periods.find((p) => p.business_year === chosen.business_year)
        ?.start_date ?? chosen.start_date;
    const to = chosen.end_date > today ? today : chosen.end_date;
    const period = {
      ...chosen,
      ytd_from: ytdFrom,
      to,
      fallback_from: fallbackFrom,
    };
    // A period still to come has no day to count yet.
    if (chosen.start_date > today) {
      const slaughter = await this.slaughterMetrics(
        tenantId,
        companyId,
        query.farmId,
        { start_date: chosen.start_date, to },
      );
      return { ...empty, period, slaughter };
    }
    // Farms with any farrowing, weaning or sale inside the period: the others have nothing to show yet.
    const reportingFarms = await this.farmsWithRecords(
      tenantId,
      companyId,
      farms.map((f) => f.farm_id),
      chosen.start_date,
      to,
    );

    const month = { name: 'month', startDate: chosen.start_date, endDate: to };
    const ytd = { name: 'ytd', startDate: ytdFrom, endDate: to };
    // With no company chosen, each farm answers for the company it belongs to: its colour levels and stages are
    // that company's, so an empty company must not mean "rows with no company".
    const farmCompany = new Map(allFarms.map((f) => [f.farm_id, f.company_id]));
    const companyOf = (farmId: string): string =>
      companyId || farmCompany.get(farmId) || '';
    const stageIdCache = new Map<string, Record<string, string[]>>();
    const stageIdsFor = async (cid: string) => {
      if (!stageIdCache.has(cid))
        stageIdCache.set(cid, await this.stageIds(tenantId, cid));
      return stageIdCache.get(cid)!;
    };

    const sales = await this.soldDisposals(
      tenantId,
      companyId,
      farms.map((f) => f.farm_id),
      ytd.startDate,
      ytd.endDate,
    );
    const overheads = await this.overheadRows(
      tenantId,
      companyId,
      farms,
      ytd.startDate,
      ytd.endDate,
    );
    const keys: Array<[string, string | null]> = [
      ['all', null],
      ...farms.map((f): [string, string | null] => [f.farm_id, f.farm_id]),
    ];
    const financial: PiggeryGmDashboardData['financial'] = {
      month: Object.fromEntries(
        keys.map(([k, id]) => [
          k,
          salesFigures(sales, month.startDate, month.endDate, id),
        ]),
      ),
      ytd: Object.fromEntries(
        keys.map(([k, id]) => [
          k,
          salesFigures(sales, ytd.startDate, ytd.endDate, id),
        ]),
      ),
      heads_by_period: headsByPeriod(
        sales,
        periods.filter((p) => p.business_year === chosen.business_year),
        query.farmId ?? null,
        to,
      ),
      pbt_by_period: pbtByPeriod(
        sales,
        overheads,
        periods.filter((p) => p.business_year === chosen.business_year),
        query.farmId ?? null,
        to,
      ),
    };

    const slaughterMonth = await this.slaughterByFarm(
      tenantId,
      companyId,
      farms.map((f) => f.farm_id),
      month.startDate,
      month.endDate,
      financial.month,
    );
    const slaughterYtd = await this.slaughterByFarm(
      tenantId,
      companyId,
      farms.map((f) => f.farm_id),
      ytd.startDate,
      ytd.endDate,
      financial.ytd,
    );

    const breedingByFarm = new Map<
      string,
      { figures: BreedingFigures; targets: Targets; kgTarget: Target | null }
    >();
    const kgMonth: Record<string, number | null> = {};
    const kgYtd: Record<string, number | null> = {};
    const allMonth: OpsMetrics[] = [];
    const allYtd: OpsMetrics[] = [];
    const stageByFarm = new Map<
      string,
      { weaner: StageExit[]; grower: StageExit[] }
    >();

    for (const farm of farms) {
      const rows = await this.ops.farmMetrics(tenantId, farm.farm_id, [
        month,
        ytd,
      ]);
      const inMonth = rows
        .filter((r) => r.month === 'month')
        .map((r) => r.metrics);
      const inYtd = rows.filter((r) => r.month === 'ytd').map((r) => r.metrics);
      allMonth.push(...inMonth);
      allYtd.push(...inYtd);
      kgMonth[farm.farm_id] = kgSoldPerSowYear(
        inMonth,
        daysIn(month.startDate, month.endDate),
        slaughterMonth.get(farm.farm_id)?.cold_mass_kg,
      );
      kgYtd[farm.farm_id] = kgSoldPerSowYear(
        inYtd,
        daysIn(ytd.startDate, ytd.endDate),
        slaughterYtd.get(farm.farm_id)?.cold_mass_kg,
      );

      const breedIds = [...new Set(rows.map((r) => r.breed_id))];
      const farmCid = companyOf(farm.farm_id);
      const lifecycle = await this.lifecycleRows(
        tenantId,
        farmCid,
        farm.farm_id,
        month.startDate,
        month.endDate,
        breedIds,
      );
      const perBreed = breedIds.map((id) =>
        targetsFromLifecycle(
          lifecycle.filter((r) => r.breed_id === id),
          farm.farm_id,
        ),
      );
      const targets = {} as Targets;
      for (const row of BREEDING_ROWS)
        targets[row.target] = meanTarget(perBreed.map((t) => t[row.target]));
      breedingByFarm.set(farm.farm_id, {
        figures: breedingFigures(inMonth),
        targets,
        kgTarget: meanTarget(perBreed.map((t) => t.kg_sold_per_sow_year)),
      });

      stageByFarm.set(
        farm.farm_id,
        await this.stageExits(
          tenantId,
          farmCid,
          farm.farm_id,
          month.startDate,
          month.endDate,
          await stageIdsFor(farmCid),
          scope,
        ),
      );
    }
    kgMonth.all = kgSoldPerSowYear(
      allMonth,
      daysIn(month.startDate, month.endDate),
      slaughterMonth.get('all')?.cold_mass_kg,
    );
    kgYtd.all = kgSoldPerSowYear(
      allYtd,
      daysIn(ytd.startDate, ytd.endDate),
      slaughterYtd.get('all')?.cold_mass_kg,
    );

    const breeding: MetricRow[] = BREEDING_ROWS.map((row) => ({
      key: row.key,
      label: row.label,
      unit: row.unit,
      lower_is_better: row.lower,
      cells: Object.fromEntries(
        farms.map((f) => {
          const b = breedingByFarm.get(f.farm_id)!;
          return [
            f.farm_id,
            cell(b.figures[row.key], b.targets[row.target], row.lower),
          ];
        }),
      ),
    }));

    // Kg Meat Sold / Sow / Year closes the Breeding & Farrowing matrix; its red / yellow / green come from the sheet.
    const kgRow: MetricRow = {
      key: 'kg_sold_per_sow_year',
      label: 'Kg Meat Sold / Sow / Year',
      unit: 'kg',
      lower_is_better: false,
      cells: Object.fromEntries(
        farms.map((f) => [
          f.farm_id,
          cell(
            kgMonth[f.farm_id] ?? null,
            breedingByFarm.get(f.farm_id)!.kgTarget,
            false,
          ),
        ]),
      ),
    };

    const figures = new Map(
      farms.map((f) => {
        const s = stageByFarm.get(f.farm_id)!;
        return [
          f.farm_id,
          {
            weaner: stageFigures(s.weaner),
            grower: stageFigures(s.grower),
            exits: s,
          },
        ];
      }),
    );
    const weanerGrower: MetricRow[] = STAGE_ROWS.map((row) => ({
      key: row.key,
      label: row.label,
      unit: row.unit,
      lower_is_better: row.lower,
      cells: Object.fromEntries(
        farms.map((f) => {
          const s = figures.get(f.farm_id)!;
          return [
            f.farm_id,
            cell(
              row.pick(s),
              row.target ? row.target(s.exits) : null,
              row.lower,
            ),
          ];
        }),
      ),
    }));

    // A custom range reads every Period it overlaps (rangeBudget prorates each by its own days of overlap);
    // a Reporting Period reads its own business year, the running total by_period already walks.
    const overlappingPeriods = isCustomRange
      ? periods.filter(
          (p) => p.start_date <= to && p.end_date >= chosen.start_date,
        )
      : [];
    const yearPeriods = isCustomRange
      ? []
      : periods.filter((p) => p.business_year === chosen.business_year);
    const budgetLines = await this.budgetLines(
      tenantId,
      farms.map((f) => f.farm_id),
      isCustomRange
        ? overlappingPeriods.map((p) => p.period_id)
        : yearPeriods.map((p) => p.period_id),
    );
    const actualsOf = (
      sales: Record<string, SalesFigures | null>,
      kg: Record<string, number | null>,
      window: { startDate: string; endDate: string },
      slaughterMap: Map<
        string,
        { avg_cdm: number | null; cos_per_tonne: number | null }
      >,
    ) =>
      Object.fromEntries(
        keys.map(([k, id]) => [
          k,
          budgetActuals(
            sales[k] ?? null,
            kg[k] ?? null,
            overheadFigures(overheads, window.startDate, window.endDate, id),
            slaughterMap.get(k) ?? null,
          ),
        ]),
      );
    const { budget, financialRows } = isCustomRange
      ? customRangeBudgetSection({
          lines: budgetLines,
          farms,
          periods: overlappingPeriods,
          from: chosen.start_date,
          to,
          actuals: {
            month: actualsOf(financial.month, kgMonth, month, slaughterMonth),
            ytd: actualsOf(financial.ytd, kgYtd, ytd, slaughterYtd),
          },
        })
      : budgetSection({
          lines: budgetLines,
          farms,
          yearPeriods,
          periodId: chosen.period_id,
          actuals: {
            month: actualsOf(financial.month, kgMonth, month, slaughterMonth),
            ytd: actualsOf(financial.ytd, kgYtd, ytd, slaughterYtd),
          },
        });

    const slaughter = await this.slaughterMetrics(
      tenantId,
      companyId,
      query.farmId,
      { start_date: chosen.start_date, to },
    );

    return {
      period,
      periods,
      farms,
      kg_sold_per_sow_year: { month: kgMonth, ytd: kgYtd, cells: kgRow.cells },
      financial,
      budget,
      breeding,
      weaner_grower: weanerGrower,
      financial_rows: financialRows,
      alerts: alertsFrom(
        [...breeding, kgRow, ...weanerGrower, ...financialRows],
        farms,
      ),
      farm_view:
        query.farmId && farms.length === 1
          ? await this.farmView(
              tenantId,
              companyOf(farms[0].farm_id),
              farms[0],
              period,
              periods,
              await stageIdsFor(companyOf(farms[0].farm_id)),
              scope,
              kgYtd[farms[0].farm_id] ?? null,
            )
          : null,
      farms_reporting: {
        reporting: reportingFarms.size,
        total: farms.length,
        farm_ids: [...reportingFarms],
      },
      slaughter,
    };
  }

  /**
   * One farm, as the mockup's Farm view (Rishi, 2 Nov): each matrix row's figure for This Week, the 4-week average,
   * This Month, Prev. Month and 3 Months (farmWindows), its six-week trend, and This Week against the target; the
   * farm's sows on the period's last day; and This Week's red, amber and on-target rows as alerts.
   */
  private async farmView(
    tenantId: string,
    companyId: string,
    farm: Farm,
    period: GmDashboardPeriod & { to: string },
    periods: GmDashboardPeriod[],
    stageIds: Record<string, string[]>,
    scope: FarmScope,
    kgYtd: number | null,
  ): Promise<GmFarmView> {
    const at = periods.findIndex((p) => p.period_id === period.period_id);
    const previous = [periods[at - 1], periods[at - 2]].filter(
      (p): p is GmDashboardPeriod => !!p,
    );
    const windows = farmWindows(period.to, period, previous);
    const has = (key: string) => windows.some((w) => w.key === key);
    const from = windows.map((w) => w.startDate).sort()[0];

    const rows = await this.ops.farmMetrics(
      tenantId,
      farm.farm_id,
      windows.map((w) => ({ name: w.key, ...w })),
    );
    const opsOf = (key: string) =>
      rows.filter((r) => r.month === key).map((r) => r.metrics);
    const breedIds = [...new Set(rows.map((r) => r.breed_id))];
    const lifecycle = await this.lifecycleRows(
      tenantId,
      companyId,
      farm.farm_id,
      period.start_date,
      period.to,
      breedIds,
    );
    const perBreed = breedIds.map((id) =>
      targetsFromLifecycle(
        lifecycle.filter((r) => r.breed_id === id),
        farm.farm_id,
      ),
    );
    const figures = new Map(
      windows.map((w) => [w.key, breedingFigures(opsOf(w.key))]),
    );
    const breeding = BREEDING_ROWS.map((row) =>
      farmRow(
        { key: row.key, label: row.label, unit: row.unit, lower: row.lower },
        (k) => figures.get(k)?.[row.key] ?? null,
        meanTarget(perBreed.map((t) => t[row.target])),
        has,
      ),
    );

    const exits = await this.stageExits(
      tenantId,
      companyId,
      farm.farm_id,
      from,
      period.to,
      stageIds,
      scope,
    );
    const inWindow = (list: StageExit[], key: string) => {
      const w = windows.find((x) => x.key === key);
      return w
        ? list.filter(
            (e) => e.exit_date >= w.startDate && e.exit_date <= w.endDate,
          )
        : [];
    };
    const stage = new Map(
      windows.map((w) => [
        w.key,
        {
          weaner: stageFigures(inWindow(exits.weaner, w.key)),
          grower: stageFigures(inWindow(exits.grower, w.key)),
        },
      ]),
    );
    const weanerGrower = STAGE_ROWS.map((row) =>
      farmRow(
        { key: row.key, label: row.label, unit: row.unit, lower: row.lower },
        (k) => (stage.get(k) ? row.pick(stage.get(k)!) : null),
        row.target ? row.target(exits) : null,
        has,
      ),
    );

    const sows = opsOf('this_month').reduce(
      (a, m) => a + m.sows_on_last_day,
      0,
    );
    return {
      farm,
      sows,
      windows: windows
        .filter((w) => !w.key.startsWith('week_'))
        .map((w) => ({
          key: w.key,
          start_date: w.startDate,
          end_date: w.endDate,
        })),
      kg_sold_per_sow_year_ytd: kgYtd,
      breeding,
      weaner_grower: weanerGrower,
      alerts: farmAlerts([...breeding, ...weanerGrower]),
    };
  }

  /** The live budget lines of the farms and periods, in one query (GM Dashboard Budget master, 16 Nov). */
  private async budgetLines(
    tenantId: string,
    farmIds: string[],
    periodIds: string[],
  ): Promise<BudgetLine[]> {
    if (!farmIds.length || !periodIds.length) return [];
    const B = schema.gmBudget;
    const rows = await this.db
      .select({
        period_id: B.period_id,
        farm_id: B.farm_id,
        metric_code: B.metric_code,
        amount: B.amount,
        tolerance_pct: B.tolerance_pct,
      })
      .from(B)
      .where(
        and(
          eq(B.tenant_id, tenantId),
          inArray(B.farm_id, farmIds),
          inArray(B.period_id, periodIds),
          eq(B.is_active, true),
          isNull(B.deleted_at),
        ),
      );
    return rows
      .filter((r) => budgetMetric(r.metric_code))
      .map((r) => ({
        period_id: r.period_id,
        farm_id: r.farm_id,
        metric_code: r.metric_code as BudgetLine['metric_code'],
        amount: Number(r.amount),
        tolerance_pct: r.tolerance_pct == null ? null : Number(r.tolerance_pct),
      }));
  }

  /** The stage ids of WEANER and GROWER, the company's own row first, as stage masters are overridden. */
  private async stageIds(
    tenantId: string,
    companyId: string,
  ): Promise<Record<string, string[]>> {
    const S = schema.stageMaster;
    const rows = await this.db
      .select({ stage_id: S.stage_id, stage_code: S.stage_code })
      .from(S)
      .where(
        and(
          eq(S.tenant_id, tenantId),
          inArray(S.stage_code, [WEANER, GROWER]),
          companyId
            ? or(isNull(S.company_id), eq(S.company_id, companyId))
            : isNull(S.company_id),
        ),
      );
    const out: Record<string, string[]> = { [WEANER]: [], [GROWER]: [] };
    for (const r of rows) out[r.stage_code]?.push(r.stage_id);
    return out;
  }

  /** The breeds' active lifecycle rows in force during the dates, for the farm or company-wide (as R07 reads them). */
  private async lifecycleRows(
    tenantId: string,
    companyId: string,
    farmId: string,
    from: string,
    to: string,
    breedIds: string[],
    stageIds?: string[],
  ) {
    if (!breedIds.length) return [];
    const l = schema.breedLifecycleStages;
    const conditions: SQL[] = [
      eq(l.tenant_id, tenantId),
      inArray(l.breed_id, breedIds),
      eq(l.is_active, true),
      isNull(l.retired_at),
      or(isNull(l.farm_id), eq(l.farm_id, farmId)) as SQL,
      or(isNull(l.effective_from), sql`${l.effective_from} <= ${to}`) as SQL,
      or(isNull(l.effective_to), sql`${l.effective_to} >= ${from}`) as SQL,
      companyId ? eq(l.company_id, companyId) : isNull(l.company_id),
    ];
    if (stageIds)
      conditions.push(
        stageIds.length ? inArray(l.stage_id, stageIds) : sql`FALSE`,
      );
    return this.db
      .select({
        breed_id: l.breed_id,
        farm_id: l.farm_id,
        kpi_thresholds: l.kpi_thresholds,
      })
      .from(l)
      .where(and(...conditions));
  }

  /** One KPI's target from lifecycle rows, the farm's own row first. */
  private metricTarget(
    rows: Array<{ farm_id: string | null; kpi_thresholds: unknown }>,
    farmId: string,
    metric: string,
  ): Target | null {
    const ordered = [...rows].sort(
      (a, b) => Number(b.farm_id === farmId) - Number(a.farm_id === farmId),
    );
    for (const row of ordered) {
      let list = row.kpi_thresholds;
      if (typeof list === 'string') {
        try {
          list = JSON.parse(list);
        } catch {
          list = null;
        }
      }
      if (!Array.isArray(list)) continue;
      const found = list.find((t: any) => t?.metric === metric);
      if (!found) continue;
      const limits = kpiLimits(found);
      const bands = kpiBands(found);
      if (
        limits.average !== null ||
        limits.lower !== null ||
        limits.upper !== null ||
        bands
      )
        return bands ? { ...limits, bands } : limits;
    }
    return null;
  }

  /**
   * The weaner and grower spells of the farm's batches that ended in the period (the batch moved on, or closed), with
   * the records stageExit needs. Weight is the batch's posted BODY_WEIGHT (per-animal rows averaged per day); feed is
   * its unreversed CONSUMPTION kg; a weaner spell's entry weight is the weaning weight of the batch's litters, a
   * grower spell's the last weighing on or before it entered.
   */
  /**
   * Cold mass, slaughtered heads, Avg CDM and COS per tonne from confirmed kill sheets
   * for the given farms and period window.
   */
  private async slaughterByFarm(
    tenantId: string,
    companyId: string,
    farmIds: string[],
    from: string,
    to: string,
    salesByFarm: Record<string, SalesFigures | null>,
  ): Promise<
    Map<
      string,
      {
        cold_mass_kg: number;
        heads: number;
        avg_cdm: number | null;
        cos_per_tonne: number | null;
      }
    >
  > {
    const map = new Map<
      string,
      {
        cold_mass_kg: number;
        heads: number;
        avg_cdm: number | null;
        cos_per_tonne: number | null;
      }
    >();
    if (!farmIds.length) return map;

    try {
      const importTable = schema.killSheetImport;
      const rows = await this.db
        .select({
          farm_id: importTable.farm_id,
          heads: sql<number>`coalesce(sum(${importTable.actual_animal_count}), 0)`,
          cold_mass_kg: sql<number>`coalesce(sum(${importTable.actual_cold_mass_kg}), 0)`,
        })
        .from(importTable)
        .where(
          and(
            eq(importTable.tenant_id, tenantId),
            eq(importTable.status, 'IMPORTED'),
            companyId ? eq(importTable.company_id, companyId) : undefined,
            inArray(importTable.farm_id, farmIds),
            killSheetWindow(from, to),
          ),
        )
        .groupBy(importTable.farm_id);

      let totalColdMass = 0;
      let totalHeads = 0;

      for (const r of rows) {
        const fid = String(r.farm_id);
        const heads = Number(r.heads);
        const coldMass = Number(Number(r.cold_mass_kg).toFixed(2));
        totalColdMass += coldMass;
        totalHeads += heads;

        const avgCdm = heads > 0 ? Number((coldMass / heads).toFixed(2)) : null;
        const cos = salesByFarm[fid]?.cost_of_sales ?? null;
        const tonnes = coldMass / 1000;
        const cosPerTonne =
          tonnes > 0 && cos != null ? Number((cos / tonnes).toFixed(2)) : null;

        map.set(fid, {
          cold_mass_kg: coldMass,
          heads,
          avg_cdm: avgCdm,
          cos_per_tonne: cosPerTonne,
        });
      }

      const totalCos = salesByFarm.all?.cost_of_sales ?? null;
      const allAvgCdm =
        totalHeads > 0 ? Number((totalColdMass / totalHeads).toFixed(2)) : null;
      const allTonnes = totalColdMass / 1000;
      const allCosPerTonne =
        allTonnes > 0 && totalCos != null
          ? Number((totalCos / allTonnes).toFixed(2))
          : null;

      map.set('all', {
        cold_mass_kg: totalColdMass,
        heads: totalHeads,
        avg_cdm: allAvgCdm,
        cos_per_tonne: allCosPerTonne,
      });
    } catch {
      // kill_sheet_import table not present or unmigrated; return empty map
    }

    return map;
  }

  /**
   * The sold disposals of the farms' batches, reported on the date their sale journal posted: heads and book value
   * from the bio-asset ledger's disposal (TRANSFORMATION) entries, proceeds from the matching "Sale" journal. A
   * disposal with no sale journal (a harvest into the store) is not a sale and is left out. The two are not
   * necessarily posted on the same day — a Slaughter Transfer Order dispatches on one date and its kill sheet
   * (where the sale is actually invoiced) lands days later — so they join on document number only, and the
   * window filter applies to the journal's date, not the dispatch's.
   *
   * TRANSFORMATION is an event, not a literal entry_type (bio-asset-ledger.types.ts refactored entry_type down to
   * POSITIVE/NEGATIVE/TRANSFER/OVERHEAD/DESCRIPTIVE; the event now lives in document_type) — bioEventSql is the
   * raw-SQL twin of that event lookup, kept here so this cannot drift from it again. The join key is each row's
   * own document_no rather than the batch number: a Slaughter Transfer Order's dispatch and its kill-sheet sale
   * journal both carry the Transfer Order's number (to_no), not the batch_no.
   */
  private async soldDisposals(
    tenantId: string,
    companyId: string,
    farmIds: string[],
    from: string,
    to: string,
  ): Promise<SaleRow[]> {
    if (!farmIds.length) return [];
    const [rows] = (await this.db.execute(sql`
      SELECT x.farm_id AS farm_id, DATE_FORMAT(p.d, '%Y-%m-%d') AS d,
             x.heads AS heads, x.cost AS cost, p.proceeds AS revenue
      FROM (
        SELECT b.farm_id, bal.document_no AS doc_key,
               SUM(-bal.quantity) AS heads, SUM(-bal.cost_amount) AS cost
        FROM bio_asset_ledger bal
        JOIN batch_header b ON b.batch_id = bal.batch_id
        WHERE bal.tenant_id = ${tenantId}
          ${companyId ? sql`AND bal.company_id = ${companyId}` : sql``}
          AND ${sql.raw(bioEventSql('TRANSFORMATION', 'bal'))}
          AND b.farm_id IN (${sql.join(
            farmIds.map((id) => sql`${id}`),
            sql`, `,
          )})
        GROUP BY b.farm_id, bal.document_no
      ) x
      JOIN (${saleDocumentsSql(tenantId, companyId, from, to)}) p ON p.doc_key = x.doc_key
    `)) as unknown as [Array<Record<string, unknown>>, unknown];
    return rows.map((r) => ({
      farm_id: String(r.farm_id),
      date: String(r.d),
      heads: Number(r.heads),
      cost: Number(r.cost),
      revenue: Number(r.revenue),
    }));
  }

  /**
   * The overheads posted between two dates: each posted journal line on the Other Overheads (4600) or Staff Overheads
   * (4610) account, net debit, to the farm whose cost centre (CC-<farm code>) it carries.
   */
  private async overheadRows(
    tenantId: string,
    companyId: string,
    farms: Farm[],
    from: string,
    to: string,
  ): Promise<OverheadRow[]> {
    if (!farms.length) return [];
    const byCostCentre = new Map(
      farms.map((f) => [`CC-${f.farm_code}`, f.farm_id]),
    );
    const [rows] = (await this.db.execute(sql`
      SELECT cc.cost_center_code AS cc, a.account_code AS code,
             DATE_FORMAT(h.posting_date, '%Y-%m-%d') AS d,
             SUM(l.debit_amount - l.credit_amount) AS amount
      FROM journal_header h
      JOIN journal_line l ON l.journal_id = h.journal_id
      JOIN gl_account_master a ON a.gl_account_id = l.gl_account_id
      JOIN cost_center_master cc ON cc.cost_center_id = l.cost_center_id
      WHERE h.tenant_id = ${tenantId}
        ${companyId ? sql`AND h.company_id = ${companyId}` : sql``}
        AND h.status = 'POSTED'
        AND h.posting_date BETWEEN ${from} AND ${to}
        AND a.account_code IN (${OTHER_OVERHEAD_GL}, ${STAFF_OVERHEAD_GL})
        AND cc.cost_center_code IN (${sql.join(
          [...byCostCentre.keys()].map((c) => sql`${c}`),
          sql`, `,
        )})
      GROUP BY cc.cost_center_code, a.account_code, h.posting_date
    `)) as unknown as [Array<Record<string, unknown>>, unknown];
    return rows.flatMap((r) => {
      const farmId = byCostCentre.get(String(r.cc));
      return farmId
        ? [
            {
              farm_id: farmId,
              date: String(r.d),
              kind:
                String(r.code) === STAFF_OVERHEAD_GL
                  ? ('STAFF' as const)
                  : ('OTHER' as const),
              amount: Number(r.amount),
            },
          ]
        : [];
    });
  }

  /**
   * The farms, among those given, with a farrowing, an actual weaning (piglets weaned; a planned weaning date alone is
   * not one) or a disposal dated inside the window. A farm with none has no records to report for it, and the dashboard
   * says so instead of drawing empty figures.
   */
  private async farmsWithRecords(
    tenantId: string,
    companyId: string,
    farmIds: string[],
    from: string,
    to: string,
  ): Promise<Set<string>> {
    if (!farmIds.length) return new Set();
    const ids = sql.join(
      farmIds.map((id) => sql`${id}`),
      sql`, `,
    );
    const [rows] = (await this.db.execute(sql`
      SELECT b.farm_id AS farm_id
      FROM farrowing_record f
      JOIN batch_header b ON b.batch_id = f.batch_id
      WHERE f.tenant_id = ${tenantId}
        ${companyId ? sql`AND f.company_id = ${companyId}` : sql``}
        AND b.farm_id IN (${ids})
        AND (f.farrowing_date BETWEEN ${from} AND ${to}
          OR (f.weaning_date BETWEEN ${from} AND ${to} AND f.piglets_weaned > 0))
      UNION
      SELECT b.farm_id AS farm_id
      FROM bio_asset_ledger bal
      JOIN batch_header b ON b.batch_id = bal.batch_id
      WHERE bal.tenant_id = ${tenantId}
        ${companyId ? sql`AND bal.company_id = ${companyId}` : sql``}
        AND bal.entry_type = 'TRANSFORMATION'
        AND bal.posting_date BETWEEN ${from} AND ${to}
        AND b.farm_id IN (${ids})
    `)) as unknown as [Array<Record<string, unknown>>, unknown];
    return new Set(rows.map((r) => String(r.farm_id)));
  }

  private async stageExits(
    tenantId: string,
    companyId: string,
    farmId: string,
    from: string,
    to: string,
    stageIds: Record<string, string[]>,
    scope: FarmScope,
  ): Promise<{ weaner: StageExit[]; grower: StageExit[] }> {
    const B = schema.batchHeader;
    const batches = await this.db
      .select({
        batch_id: B.batch_id,
        breed_id: B.breed_id,
        start_date: B.start_date,
        actual_end_date: B.actual_end_date,
        closed_at: B.closed_at,
        status: B.status,
        current_stage_code: B.current_stage_code,
        opening: B.opening_quantity,
      })
      .from(B)
      .where(
        and(
          eq(B.tenant_id, tenantId),
          eq(B.farm_id, farmId),
          isNull(B.deleted_at),
          ...batchScopeConditions(scope),
        ),
      );
    if (!batches.length) return { weaner: [], grower: [] };
    const ids = batches.map((b) => b.batch_id);

    const L = schema.batchStageLog;
    const logs = await this.db
      .select({
        batch_id: L.batch_id,
        from: L.from_stage_code,
        to: L.to_stage_code,
        at: L.transferred_at,
      })
      .from(L)
      .where(inArray(L.batch_id, ids));
    const stageBatches = new Map<string, StageBatch>(
      batches.map((b) => [
        b.batch_id,
        {
          batch_id: b.batch_id,
          start_date: day(b.start_date),
          end_date:
            b.status === 'CLOSED'
              ? day(b.actual_end_date ?? b.closed_at ?? to)
              : null,
          current_stage_code: b.current_stage_code,
          moves: logs
            .filter((l) => l.batch_id === b.batch_id)
            .map((l) => ({ from: l.from, to: l.to, date: day(l.at) })),
        },
      ]),
    );
    const ending = (stage: string) =>
      batches.flatMap((b) =>
        stageSegments(stageBatches.get(b.batch_id)!, stage)
          .filter(
            (s): s is { start: string; exit: string } =>
              !!s.exit && s.exit >= from && s.exit <= to,
          )
          .map((segment) => ({ batch: b, segment })),
      );
    const weanerSpells = ending(WEANER);
    const growerSpells = ending(GROWER);
    const used = [
      ...new Set(
        [...weanerSpells, ...growerSpells].map((s) => s.batch.batch_id),
      ),
    ];
    if (!used.length) return { weaner: [], grower: [] };

    const deaths = await loadBatchDeaths(this.db, used, to);
    const moves = new Map<string, HeadMoveRow[]>();
    for (const m of await loadHeadMoves(this.db, used, to)) {
      if (m.toBatchId && used.includes(m.toBatchId))
        moves.set(m.toBatchId, [
          ...(moves.get(m.toBatchId) ?? []),
          { date: m.date, heads: m.heads },
        ]);
      if (m.fromBatchId && used.includes(m.fromBatchId))
        moves.set(m.fromBatchId, [
          ...(moves.get(m.fromBatchId) ?? []),
          { date: m.date, heads: -m.heads },
        ]);
    }

    const T = schema.batchTransaction;
    const feedRows = await this.db
      .select({
        batch_id: T.batch_id,
        date: T.transaction_date,
        quantity: T.quantity,
      })
      .from(T)
      .where(
        and(
          inArray(T.batch_id, used),
          eq(T.transaction_type, 'CONSUMPTION'),
          isNull(T.reversed_at),
          sql`UPPER(${T.uom}) = 'KG'`,
          sql`${T.transaction_date} <= ${to}`,
        ),
      );
    const feed = new Map<string, DatedQty[]>();
    for (const r of feedRows)
      feed.set(r.batch_id, [
        ...(feed.get(r.batch_id) ?? []),
        { date: day(r.date), quantity: Number(r.quantity) || 0 },
      ]);

    const D = schema.batchDailyData;
    const SL = schema.schedulerLine;
    const weightRows = await this.db
      .select({
        batch_id: D.batch_id,
        date: D.entry_date,
        value: sql<string>`AVG(${D.entered_value})`,
      })
      .from(D)
      .innerJoin(SL, eq(SL.line_id, D.line_id))
      .where(
        and(
          inArray(D.batch_id, used),
          eq(D.posted, true),
          eq(SL.kpi_metric, 'BODY_WEIGHT'),
          sql`${D.entered_value} > 0`,
          sql`${D.entry_date} <= ${to}`,
        ),
      )
      .groupBy(D.batch_id, D.entry_date);
    const weights = new Map<string, DatedQty[]>();
    for (const r of weightRows)
      weights.set(r.batch_id, [
        ...(weights.get(r.batch_id) ?? []),
        { date: day(r.date), quantity: Number(r.value) },
      ]);

    const F = schema.farrowingRecord;
    const weanRows = await this.db
      .select({
        batch_id: F.piglet_batch_id,
        weight: sql<
          string | null
        >`SUM(${F.piglets_weaned} * ${F.avg_weaning_weight_kg}) / NULLIF(SUM(${F.piglets_weaned}), 0)`,
      })
      .from(F)
      .where(
        and(
          inArray(F.piglet_batch_id, used),
          sql`${F.avg_weaning_weight_kg} IS NOT NULL`,
          sql`${F.piglets_weaned} > 0`,
        ),
      )
      .groupBy(F.piglet_batch_id);
    const weanWeight = new Map(
      weanRows.map((r) => [
        r.batch_id as string,
        r.weight == null ? null : Number(r.weight),
      ]),
    );

    const breedIds = [
      ...new Set(
        batches.map((b) => b.breed_id).filter((id): id is string => !!id),
      ),
    ];
    const targetsFor = async (stage: string) => {
      const rows = await this.lifecycleRows(
        tenantId,
        companyId,
        farmId,
        from,
        to,
        breedIds,
        stageIds[stage],
      );
      return new Map(
        breedIds.map((id) => {
          const own = rows.filter((r) => r.breed_id === id);
          return [
            id,
            {
              weight: this.metricTarget(own, farmId, STAGE_METRICS.weight),
              fcr: this.metricTarget(own, farmId, STAGE_METRICS.fcr),
              mortality: this.metricTarget(
                own,
                farmId,
                STAGE_METRICS.mortality,
              ),
              gain: this.metricTarget(own, farmId, STAGE_METRICS.gain),
            },
          ];
        }),
      );
    };
    const weanerTargets = await targetsFor(WEANER);
    const growerTargets = await targetsFor(GROWER);
    const none = { weight: null, fcr: null, mortality: null, gain: null };

    const exitOf = (
      spell: {
        batch: (typeof batches)[number];
        segment: { start: string; exit: string };
      },
      targets: Map<
        string,
        {
          weight: Target | null;
          fcr: Target | null;
          mortality: Target | null;
          gain: Target | null;
        }
      >,
      entryWeight: number | null,
    ) =>
      stageExit({
        segment: spell.segment,
        opening: Number(spell.batch.opening) || 0,
        deaths: (deaths.get(spell.batch.batch_id) ?? []).map((d) => ({
          date: d.date,
          quantity: d.quantity,
        })),
        moves: moves.get(spell.batch.batch_id) ?? [],
        feed: feed.get(spell.batch.batch_id) ?? [],
        weights: weights.get(spell.batch.batch_id) ?? [],
        entryWeight,
        targets: targets.get(spell.batch.breed_id ?? '') ?? none,
      });
    const firstIn = (batchId: string, start: string, exit: string) =>
      (weights.get(batchId) ?? [])
        .filter((w) => w.date >= start && w.date <= exit)
        .sort((a, b) => a.date.localeCompare(b.date))[0]?.quantity ?? null;
    const lastBy = (batchId: string, upTo: string) =>
      (weights.get(batchId) ?? [])
        .filter((w) => w.date <= upTo)
        .sort((a, b) => b.date.localeCompare(a.date))[0]?.quantity ?? null;

    return {
      weaner: weanerSpells.map((s) =>
        exitOf(
          s,
          weanerTargets,
          weanWeight.get(s.batch.batch_id) ??
            firstIn(s.batch.batch_id, s.segment.start, s.segment.exit),
        ),
      ),
      grower: growerSpells.map((s) =>
        exitOf(
          s,
          growerTargets,
          lastBy(s.batch.batch_id, s.segment.start) ??
            firstIn(s.batch.batch_id, s.segment.start, s.segment.exit),
        ),
      ),
    };
  }

  private async slaughterMetrics(
    tenantId: string,
    companyId?: string,
    farmId?: string,
    period?: { start_date: string; to: string } | null,
  ): Promise<GmSlaughterMetrics> {
    try {
      const importTable = schema.killSheetImport;
      const carcassTable = schema.killSheetCarcass;
      const productTable = schema.killSheetProduct;
      const companyTable = schema.companyMaster;
      const locationTable = schema.locationMaster;

      const startTimestamp = period?.start_date
        ? `${period.start_date} 00:00:00`
        : null;
      const endTimestamp = period?.to ? `${period.to} 23:59:59` : null;
      // The caller's own farm bounds the panel as it bounds the kill-sheet list: a farm-bound user asking for
      // "all farms" (no farmId) must still see only their farm's kill sheets.
      const scopeFarmId = farmScope(this.cls).farmId;

      const baseWhere = and(
        eq(importTable.tenant_id, tenantId),
        eq(importTable.status, 'IMPORTED'),
        companyId ? eq(importTable.company_id, companyId) : undefined,
        farmId ? eq(importTable.farm_id, farmId) : undefined,
        scopeFarmId ? eq(importTable.farm_id, scopeFarmId) : undefined,
        startTimestamp && endTimestamp
          ? or(
              and(
                sql`${importTable.slaughter_from} <= ${endTimestamp}`,
                sql`${importTable.slaughter_to} >= ${startTimestamp}`,
              ),
              and(
                sql`${importTable.confirmed_at} >= ${startTimestamp}`,
                sql`${importTable.confirmed_at} <= ${endTimestamp}`,
              ),
            )
          : undefined,
      );

      const [header] = await this.db
        .select({
          total_animals: sql<number>`coalesce(sum(${importTable.actual_animal_count}), 0)`,
          warm_mass_kg: sql<number>`coalesce(sum(${importTable.actual_warm_mass_kg}), 0)`,
          cold_mass_kg: sql<number>`coalesce(sum(${importTable.actual_cold_mass_kg}), 0)`,
          reported_product_value: sql<number>`coalesce(sum(${importTable.reported_product_value}), 0)`,
        })
        .from(importTable)
        .where(baseWhere);

      const totalAnimals = Number(header?.total_animals ?? 0);
      const warmMass = Number(Number(header?.warm_mass_kg ?? 0).toFixed(2));
      const coldMass = Number(Number(header?.cold_mass_kg ?? 0).toFixed(2));
      const reportedValue = Number(
        Number(header?.reported_product_value ?? 0).toFixed(3),
      );
      const avgWeight =
        totalAnimals > 0 ? Number((coldMass / totalAnimals).toFixed(2)) : null;

      if (totalAnimals === 0) {
        return {
          total_animals: 0,
          warm_mass_kg: 0,
          cold_mass_kg: 0,
          average_carcass_weight_kg: null,
          reported_product_value: 0,
          grades: [],
          sexes: [],
          sick_codes: [],
          by_company: [],
          by_farm: [],
          trends: [],
          product_categories: [],
        };
      }

      const gradeRows = await this.db
        .select({
          grade: sql<string>`coalesce(${carcassTable.grade}, 'UNGRADED')`,
          count: sql<number>`count(*)`,
          warm_mass_kg: sql<number>`round(coalesce(sum(${carcassTable.warm_mass_kg}), 0), 2)`,
          cold_mass_kg: sql<number>`round(coalesce(sum(${carcassTable.cold_mass_kg}), 0), 2)`,
        })
        .from(carcassTable)
        .innerJoin(
          importTable,
          eq(importTable.import_id, carcassTable.import_id),
        )
        .where(baseWhere)
        .groupBy(sql`coalesce(${carcassTable.grade}, 'UNGRADED')`)
        .orderBy(sql`1`);

      const grades = gradeRows.map((r) => {
        const count = Number(r.count);
        return {
          grade: r.grade,
          count,
          percentage:
            totalAnimals > 0
              ? Number(((count / totalAnimals) * 100).toFixed(1))
              : 0,
          warm_mass_kg: Number(r.warm_mass_kg),
          cold_mass_kg: Number(r.cold_mass_kg),
        };
      });

      const sexRows = await this.db
        .select({
          sex: sql<string>`coalesce(${carcassTable.sex}, 'UNKNOWN')`,
          count: sql<number>`count(*)`,
        })
        .from(carcassTable)
        .innerJoin(
          importTable,
          eq(importTable.import_id, carcassTable.import_id),
        )
        .where(baseWhere)
        .groupBy(sql`coalesce(${carcassTable.sex}, 'UNKNOWN')`)
        .orderBy(sql`1`);

      const sexes = sexRows.map((r) => {
        const count = Number(r.count);
        return {
          sex: r.sex,
          count,
          percentage:
            totalAnimals > 0
              ? Number(((count / totalAnimals) * 100).toFixed(1))
              : 0,
        };
      });

      const sickRows = await this.db
        .select({
          sick_code: sql<string>`coalesce(${carcassTable.sick_code}, '0')`,
          count: sql<number>`count(*)`,
        })
        .from(carcassTable)
        .innerJoin(
          importTable,
          eq(importTable.import_id, carcassTable.import_id),
        )
        .where(baseWhere)
        .groupBy(sql`coalesce(${carcassTable.sick_code}, '0')`)
        .orderBy(sql`1`);

      const sickCodes = sickRows.map((r) => ({
        sick_code: r.sick_code,
        count: Number(r.count),
      }));

      const companyRows = await this.db
        .select({
          company_id: importTable.company_id,
          company_name: companyTable.company_name,
          animals: sql<number>`coalesce(sum(${importTable.actual_animal_count}), 0)`,
          warm_mass_kg: sql<number>`round(coalesce(sum(${importTable.actual_warm_mass_kg}), 0), 2)`,
          cold_mass_kg: sql<number>`round(coalesce(sum(${importTable.actual_cold_mass_kg}), 0), 2)`,
        })
        .from(importTable)
        .innerJoin(
          companyTable,
          eq(companyTable.company_id, importTable.company_id),
        )
        .where(baseWhere)
        .groupBy(importTable.company_id, companyTable.company_name)
        .orderBy(sql`1`);

      const byCompany = companyRows.map((r) => ({
        company_id: r.company_id,
        company_name: r.company_name,
        animals: Number(r.animals),
        warm_mass_kg: Number(r.warm_mass_kg),
        cold_mass_kg: Number(r.cold_mass_kg),
      }));

      const farmRows = await this.db
        .select({
          farm_id: importTable.farm_id,
          farm_name: locationTable.location_name,
          animals: sql<number>`coalesce(sum(${importTable.actual_animal_count}), 0)`,
          warm_mass_kg: sql<number>`round(coalesce(sum(${importTable.actual_warm_mass_kg}), 0), 2)`,
          cold_mass_kg: sql<number>`round(coalesce(sum(${importTable.actual_cold_mass_kg}), 0), 2)`,
        })
        .from(importTable)
        .innerJoin(
          locationTable,
          eq(locationTable.location_id, importTable.farm_id),
        )
        .where(baseWhere)
        .groupBy(importTable.farm_id, locationTable.location_name)
        .orderBy(sql`1`);

      const byFarm = farmRows.map((r) => ({
        farm_id: r.farm_id,
        farm_name: r.farm_name,
        animals: Number(r.animals),
        warm_mass_kg: Number(r.warm_mass_kg),
        cold_mass_kg: Number(r.cold_mass_kg),
      }));

      const trendRows = await this.db
        .select({
          date: sql<string>`coalesce(date(${carcassTable.slaughtered_at}), date(${importTable.confirmed_at}), date(${importTable.created_at}))`,
          animals: sql<number>`count(*)`,
          warm_mass_kg: sql<number>`round(coalesce(sum(${carcassTable.warm_mass_kg}), 0), 2)`,
          cold_mass_kg: sql<number>`round(coalesce(sum(${carcassTable.cold_mass_kg}), 0), 2)`,
        })
        .from(carcassTable)
        .innerJoin(
          importTable,
          eq(importTable.import_id, carcassTable.import_id),
        )
        .where(baseWhere)
        .groupBy(
          sql`coalesce(date(${carcassTable.slaughtered_at}), date(${importTable.confirmed_at}), date(${importTable.created_at}))`,
        )
        .orderBy(sql`1`);

      const trends = trendRows.map((r) => ({
        date: String(r.date),
        animals: Number(r.animals),
        warm_mass_kg: Number(r.warm_mass_kg),
        cold_mass_kg: Number(r.cold_mass_kg),
      }));

      const categoryRows = await this.db
        .select({
          category: sql<string>`coalesce(${productTable.category}, 'Uncategorized')`,
          quantity: sql<number>`round(coalesce(sum(${productTable.quantity}), 0), 0)`,
          warm_mass_kg: sql<number>`round(coalesce(sum(${productTable.warm_mass_kg}), 0), 2)`,
          cold_mass_kg: sql<number>`round(coalesce(sum(${productTable.cold_mass_kg}), 0), 2)`,
          reported_value: sql<number>`round(coalesce(sum(${productTable.reported_value}), 0), 3)`,
        })
        .from(productTable)
        .innerJoin(
          importTable,
          eq(importTable.import_id, productTable.import_id),
        )
        .where(baseWhere)
        .groupBy(sql`coalesce(${productTable.category}, 'Uncategorized')`)
        .orderBy(sql`1`);

      const productCategories = categoryRows.map((r) => {
        const quantity = Number(r.quantity);
        const cold = Number(r.cold_mass_kg);
        return {
          category: r.category,
          quantity,
          warm_mass_kg: Number(r.warm_mass_kg),
          cold_mass_kg: cold,
          average_mass_kg:
            quantity > 0 ? Number((cold / quantity).toFixed(2)) : 0,
          reported_value: Number(r.reported_value),
        };
      });

      return {
        total_animals: totalAnimals,
        warm_mass_kg: warmMass,
        cold_mass_kg: coldMass,
        average_carcass_weight_kg: avgWeight,
        reported_product_value: reportedValue,
        grades,
        sexes,
        sick_codes: sickCodes,
        by_company: byCompany,
        by_farm: byFarm,
        trends,
        product_categories: productCategories,
      };
    } catch (err: any) {
      if (
        err?.code === 'ER_NO_SUCH_TABLE' ||
        err?.cause?.code === 'ER_NO_SUCH_TABLE' ||
        String(err?.message || '').includes("doesn't exist") ||
        String(err?.cause?.sqlMessage || '').includes("doesn't exist")
      ) {
        return {
          total_animals: 0,
          warm_mass_kg: 0,
          cold_mass_kg: 0,
          average_carcass_weight_kg: null,
          reported_product_value: 0,
          grades: [],
          sexes: [],
          sick_codes: [],
          by_company: [],
          by_farm: [],
          trends: [],
          product_categories: [],
        };
      }
      throw err;
    }
  }
}
