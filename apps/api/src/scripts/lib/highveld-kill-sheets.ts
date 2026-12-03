/**
 * Highveld's abattoir kill sheets: one per finisher batch sold, from Sable Ridge Abattoir (an invented customer), in
 * the layout the app's kill-sheet parser reads (an individual carcass sheet with a "Batch Total" footer, and a product
 * summary with a "Grand Total" row). The figures are invented, following the profile of the client's real sheet in
 * the Triple C tenant: grades A and B, sex M/F, sick code 0, one carcass about every 28 seconds, products by carcass
 * weight. Each sheet is seeded by its batch number, so the same batch always gives the same workbook.
 */
import * as XLSX from 'xlsx';

export const HV_ABATTOIR = 'Sable Ridge Abattoir (Pvt) Ltd';

/** Carcass and pricing profile. Cold mass is the warm mass less 3% (the sheet's "Cold Mass 3%"). */
const PROFILE = {
  coldMeanKg: 89,
  coldSdKg: 6,
  coldMinKg: 62,
  coldMaxKg: 112,
  fatMeanMm: 13,
  fatSdMm: 3,
  meatMeanMm: 65,
  meatSdMm: 5,
  meatPctMean: 63,
  meatPctSd: 2.2,
  malesShare: 0.6,
  // Price a kg cold mass, by grade: set so a pig fetches about what the history booked as its sale (118 kg live at 2.10).
  pricePerKg: { A: 2.78, B: 2.68 } as Record<string, number>,
  firstKill: '08:00:00',
  secondsApart: 28,
};

/** Products by cold mass, lightest first: [upper limit kg, category, code stem]. */
const PRODUCTS: Array<[number, string, string]> = [
  [65, 'Porker', 'PCP'],
  [86, 'Baconer', 'PCB'],
  [100, 'Heavy Baconer', 'PCH'],
  [Infinity, 'Trimmings Pig', 'PCTP'],
];

function seeded(text: string): () => number {
  let a = 0;
  for (const ch of text) a = (Math.imul(31, a) + ch.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;

export interface HvKillSheet {
  individualName: string;
  summaryName: string;
  individual: Buffer;
  summary: Buffer;
  head: number;
  warmKg: number;
  coldKg: number;
  value: number;
}

/** The two workbooks for one sold batch: `head` pigs killed on `date` (YYYY-MM-DD). */
export function buildKillSheet(
  batchNo: string,
  date: string,
  head: number,
  serialBase: number,
): HvKillSheet {
  const rnd = seeded(`${batchNo}|${date}`);
  const normal = (mean: number, sd: number) => {
    const u = Math.max(rnd(), 1e-9);
    return (
      mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd())
    );
  };
  const start = new Date(`${date}T${PROFILE.firstKill}Z`).getTime();
  const carcasses = Array.from({ length: head }, (_, i) => {
    const cold = r2(
      Math.min(
        PROFILE.coldMaxKg,
        Math.max(
          PROFILE.coldMinKg,
          normal(PROFILE.coldMeanKg, PROFILE.coldSdKg),
        ),
      ),
    );
    const warm = r2(cold / 0.97);
    const fat = r1(Math.max(5, normal(PROFILE.fatMeanMm, PROFILE.fatSdMm)));
    const meatMm = r1(normal(PROFILE.meatMeanMm, PROFILE.meatSdMm));
    const meatPct = r1(normal(PROFILE.meatPctMean, PROFILE.meatPctSd));
    const grade = fat > 19 || meatPct < 58.5 ? 'B' : 'A';
    const at = new Date(start + i * PROFILE.secondsApart * 1000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    return {
      sn: String(serialBase + i + 1),
      grade,
      warm,
      cold,
      sex: rnd() < PROFILE.malesShare ? 'M' : 'F',
      fat,
      meatMm,
      meatPct,
      at,
    };
  });
  const warmKg = r2(carcasses.reduce((a, c) => a + c.warm, 0));
  const coldKg = r2(carcasses.reduce((a, c) => a + c.cold, 0));

  const individualRows: unknown[][] = [
    [HV_ABATTOIR],
    ['Individual Carcass Report'],
    [
      `Supplier: Highveld Pork Producers   Batch: ${batchNo}   Slaughter date: ${date}`,
    ],
    [],
    [
      'SN',
      'Ear Tag',
      'Grade',
      'Warm Mass',
      'Cold Mass 3%',
      'Sex',
      'Fat mm',
      'Meat mm',
      'Meat %',
      'Sick',
      'Date/Time',
    ],
    ...carcasses.map((c) => [
      c.sn,
      null,
      c.grade,
      c.warm,
      c.cold,
      c.sex,
      c.fat,
      c.meatMm,
      c.meatPct,
      '0',
      c.at,
    ]),
    [],
    ['Batch Total', head, warmKg, coldKg],
    ['Sick codes: 0 = none'],
  ];

  // Products: one line per category and grade, summed from the carcass rows so the totals agree to the cent.
  const lines = new Map<
    string,
    {
      category: string;
      code: string;
      grade: string;
      qty: number;
      warm: number;
      cold: number;
    }
  >();
  for (const c of carcasses) {
    const [, category, stem] = PRODUCTS.find(([limit]) => c.cold < limit)!;
    const code = `${stem}${c.grade}`;
    const line = lines.get(code) ?? {
      category,
      code,
      grade: c.grade,
      qty: 0,
      warm: 0,
      cold: 0,
    };
    line.qty += 1;
    line.warm = r2(line.warm + c.warm);
    line.cold = r2(line.cold + c.cold);
    lines.set(code, line);
  }
  const summaryRows: unknown[][] = [
    [HV_ABATTOIR],
    ['Product Summary'],
    [
      `Supplier: Highveld Pork Producers   Batch: ${batchNo}   Slaughter date: ${date}`,
    ],
    [],
    [
      'Product',
      'Description',
      'Qty',
      'Warm Mass',
      'CCM',
      'Avg Mass',
      'Price',
      'Value',
    ],
  ];
  let value = 0;
  for (const [, category] of PRODUCTS.map((p) => [p[0], p[1]] as const)) {
    const inCategory = [...lines.values()]
      .filter((l) => l.category === category)
      .sort((a, b) => a.grade.localeCompare(b.grade));
    if (!inCategory.length) continue;
    summaryRows.push([category]);
    for (const l of inCategory) {
      const price = PROFILE.pricePerKg[l.grade];
      const lineValue = r2(l.cold * price);
      value = r2(value + lineValue);
      summaryRows.push([
        l.code,
        `${category} ${l.grade}`,
        l.qty,
        l.warm,
        l.cold,
        r2(l.cold / l.qty),
        price,
        lineValue,
      ]);
    }
  }
  summaryRows.push(
    [],
    ['Grand Total', null, head, warmKg, coldKg, null, null, value],
  );

  const book = (rows: unknown[][], sheet: string) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheet);
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  };
  return {
    individualName: `Sable Ridge kill sheet ${batchNo} ${date}.xlsx`,
    summaryName: `Sable Ridge product summary ${batchNo} ${date}.xlsx`,
    individual: book(individualRows, 'Carcasses'),
    summary: book(summaryRows, 'Products'),
    head,
    warmKg,
    coldKg,
    value,
  };
}
