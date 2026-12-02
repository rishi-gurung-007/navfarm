/**
 * Reads the reconciliation seed (chapter 24-recon-five, `pnpm seed:recon`) back from MySQL and proves it reconciles to ZERO:
 *   - every journal balances (debit - credit = 0, header totals = its lines)
 *   - the trial balance nets to 0
 *   - the only journals are the three GRNs, and they total 7050.00
 *   - the Inventory Ledger (feed + medicine) = 2150 + 600 = 2750.00, item by item, and equals the GL inventory debits
 *   - the Bio Asset Ledger: each GRN head drawn into a registered animal, each animal's book value = her GRN price (4300.00), equal to the acquisition accounts
 * Prints the trial balance by account so it can be ticked off by hand. Read-only. Exits 1 when any check fails.
 *
 *   pnpm nx run api:db-verify-recon-five
 *   env: DATABASE_HOST, DATABASE_PORT, DATABASE_USERNAME, DATABASE_PASSWORD, DEMO_TENANT_DATABASE (default nf_devco)
 */
import * as mysql from 'mysql2/promise';
import { BOOK_VALUE_EVENTS } from '../modules/inventory/bio-asset-ledger/animal-book-value.service';
import { tenantDatabaseName } from '../core/database/database-names';
import { bioEventOf, type BioEvent } from '../modules/inventory/bio-asset-ledger/bio-asset-ledger.types';
import { RECON_ANIMALS, RECON_ANIMALS_REF, RECON_BATCH, RECON_STOCK, reconAnimalsTotal, reconStockTotal } from './demo/chapters/24-recon-five';

const num = (v: unknown) => Number(v ?? 0);
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const f2 = (n: number) => n.toFixed(2);

interface Check { id: string; what: string; pass: boolean; detail: string }
const checks: Check[] = [];
const check = (id: string, what: string, pass: boolean, detail = '') => checks.push({ id, what, pass, detail });

async function main() {
  const c = await mysql.createConnection({
    host: process.env.DATABASE_HOST || '127.0.0.1', port: Number(process.env.DATABASE_PORT || 3306), user: process.env.DATABASE_USERNAME || 'root',
    password: process.env.DATABASE_PASSWORD || '', database: process.env.DEMO_TENANT_DATABASE || tenantDatabaseName('devco'), dateStrings: true,
  });
  const q = async <T = any>(sql: string, params: unknown[] = []) => (await c.query(sql, params))[0] as T[];
  const grnRefs = [...new Set([...RECON_STOCK.map((l) => l.ref), RECON_ANIMALS_REF])];

  // ---- the herd ---------------------------------------------------------------------------------------------------------------
  const herd = await q(`select a.rfid_tag tag, a.animal_code code, i.item_code item, a.costing_start_date start, b.remarks batch
    from animal_register a join item_master i on i.item_id = a.item_id left join batch_header b on b.batch_id = a.current_batch_id order by a.rfid_tag`);
  const tags = RECON_ANIMALS.map((a) => a.tag).sort();
  check('A1', `the register holds exactly the 5 animals, all in ${RECON_BATCH}`, herd.length === 5 && herd.every((h, i) => h.tag === tags[i] && h.batch === RECON_BATCH),
    herd.map((h) => `${h.tag}/${h.item}/${h.batch}`).join(', '));
  for (const a of RECON_ANIMALS) check(`A2 ${a.tag}`, `registered on item ${a.item}`, herd.some((h) => h.tag === a.tag && String(h.item).toLowerCase() === a.item.toLowerCase()));

  // ---- journals ---------------------------------------------------------------------------------------------------------------
  const journals = await q(`select h.journal_id, h.journal_no, h.source, h.source_document_type, h.source_document_no, h.status, h.total_debit, h.total_credit,
      coalesce(sum(l.debit_amount),0) dr, coalesce(sum(l.credit_amount),0) cr, count(l.line_id) n
    from journal_header h left join journal_line l on l.journal_id = h.journal_id where h.deleted_at is null group by h.journal_id order by h.journal_no`);
  const unbalanced = journals.filter((j) => !near(num(j.dr), num(j.cr)) || !near(num(j.total_debit), num(j.dr)) || !near(num(j.total_credit), num(j.cr)));
  check('J1', 'every journal balances: lines debit = credit, header totals = lines', unbalanced.length === 0,
    unbalanced.length ? unbalanced.map((j) => `${j.journal_no} dr ${j.dr} cr ${j.cr}`).join('; ') : `${journals.length} journals`);
  const receipts = await q(`select receipt_id, receipt_no, external_reference_no ref, status from goods_receipt where external_reference_no in (?)`, [grnRefs]);
  check('J2', 'the three GRNs are POSTED', receipts.length === grnRefs.length && receipts.every((r) => r.status === 'POSTED'), receipts.map((r) => `${r.ref}=${r.receipt_no} ${r.status}`).join(', '));
  const grnNos = new Set(receipts.flatMap((r) => [r.receipt_no, r.receipt_id, r.ref]));
  const other = journals.filter((j) => !grnNos.has(j.source_document_no));
  check('J3', 'every journal comes from one of the three GRNs (nothing else posted to the GL)', other.length === 0,
    other.length ? other.map((j) => `${j.journal_no} ${j.source}/${j.source_document_type}/${j.source_document_no} ${f2(num(j.dr))}`).join('; ') : journals.map((j) => `${j.journal_no}<-${j.source_document_no} ${f2(num(j.dr))}`).join(', '));
  const totalDr = journals.reduce((n, j) => n + num(j.dr), 0);
  const totalCr = journals.reduce((n, j) => n + num(j.cr), 0);
  const expected = reconStockTotal() + reconAnimalsTotal();
  check('J4', `the trial balance nets to 0 (debits ${f2(totalDr)} - credits ${f2(totalCr)})`, near(totalDr - totalCr, 0), `difference ${f2(totalDr - totalCr)}`);
  check('J5', `total posted = the GRNs' arithmetic ${f2(expected)}`, near(totalDr, expected), `posted ${f2(totalDr)}`);

  // ---- inventory ledger (feed and medicine) ----------------------------------------------------------------------------------
  const inv = await q(`select i.item_name name, sum(l.quantity) qty, sum(l.amount) amt from inventory_ledger l join item_master i on i.item_id = l.item_id
    where coalesce(i.is_biological_asset,0) = 0 group by i.item_name`);
  for (const l of RECON_STOCK) {
    const row = inv.find((r) => r.name === l.name);
    check(`I1 ${l.name}`, `${l.qty} ${l.uom} x ${l.rate} = ${f2(l.qty * l.rate)}`, !!row && near(num(row.qty), l.qty) && near(num(row.amt), l.qty * l.rate), row ? `${row.qty} / ${row.amt}` : 'no ledger row');
  }
  const invTotal = inv.reduce((n, r) => n + num(r.amt), 0);
  check('I2', `inventory ledger (non-bio) total = ${f2(reconStockTotal())}`, near(invTotal, reconStockTotal()), `ledger ${f2(invTotal)}, ${inv.length} items`);

  // ---- bio asset ledger --------------------------------------------------------------------------------------------------------
  // A GRN row (PURCHASE) holds the head until it is registered, and is drawn to remaining 0 then; the animal's value is her own book-value rows
  // (ACQUISITION at registration, then costing). So the bio value = undrawn GRN head + each animal's book value - never both.
  const bio = (await q(`select a.rfid_tag tag, l.entry_type, l.transaction_type, l.document_type, l.quantity, l.remaining_quantity, l.cost_amount amt
    from bio_asset_ledger l left join animal_register a on a.animal_id = l.animal_id`)).map((l) => ({ ...l, event: bioEventOf(l) }));
  const purchases = bio.filter((b) => b.event === 'PURCHASE');
  const undrawn = purchases.reduce((n, b) => n + (num(b.quantity) ? num(b.amt) * num(b.remaining_quantity) / num(b.quantity) : 0), 0);
  check('B0', 'each GRN head was drawn into a registered animal (GRN rows remaining 0)', purchases.length === RECON_ANIMALS.length && near(undrawn, 0),
    `${purchases.length} GRN rows, purchased ${f2(purchases.reduce((n, b) => n + num(b.amt), 0))}, undrawn ${f2(undrawn)}`);
  let animalsValue = 0;
  for (const a of RECON_ANIMALS) {
    const rows = bio.filter((b) => b.tag === a.tag && (BOOK_VALUE_EVENTS as readonly (BioEvent | null)[]).includes(b.event));
    const value = rows.reduce((n, b) => n + num(b.amt), 0);
    animalsValue += value;
    check(`B1 ${a.tag}`, `book value from the ledger = GRN price ${f2(a.price)}`, near(value, a.price), rows.map((b) => `${b.event} ${b.amt}`).join(', '));
  }
  const bioTotal = undrawn + animalsValue;
  check('B2', `bio asset value (undrawn GRN + animals' book value) = ${f2(reconAnimalsTotal())}`, near(bioTotal, reconAnimalsTotal()), `undrawn ${f2(undrawn)} + animals ${f2(animalsValue)} = ${f2(bioTotal)}`);

  // ---- ledgers vs GL -----------------------------------------------------------------------------------------------------------
  const tb = await q(`select g.account_code code, g.account_name name, sum(l.debit_amount) dr, sum(l.credit_amount) cr
    from journal_line l join journal_header h on h.journal_id = l.journal_id join gl_account_master g on g.gl_account_id = l.gl_account_id
    where h.deleted_at is null group by g.gl_account_id order by g.account_code`);
  const bioAccounts = new Set((await q(`select distinct g.account_code code from item_master i join gl_account_master g on g.gl_account_id = i.bio_acquisition_gl_id
    join animal_register a on a.item_id = i.item_id`)).map((r) => r.code));
  const bioGl = tb.filter((r) => bioAccounts.has(r.code)).reduce((n, r) => n + num(r.dr) - num(r.cr), 0);
  check('G1', 'Bio Asset Ledger = net debit on the animals\' acquisition accounts (difference 0)', near(bioGl, bioTotal), `GL ${f2(bioGl)} vs ledger ${f2(bioTotal)}, difference ${f2(bioGl - bioTotal)}`);
  const debitSide = tb.filter((r) => num(r.dr) - num(r.cr) > 0 && !bioAccounts.has(r.code)).reduce((n, r) => n + num(r.dr) - num(r.cr), 0);
  check('G2', 'Inventory Ledger = net debit on the inventory accounts (difference 0)', near(debitSide, invTotal), `GL ${f2(debitSide)} vs ledger ${f2(invTotal)}, difference ${f2(debitSide - invTotal)}`);
  const creditSide = tb.filter((r) => num(r.cr) - num(r.dr) > 0).reduce((n, r) => n + num(r.cr) - num(r.dr), 0);
  check('G3', `the liability side (GRNI / payables) = all purchases ${f2(expected)}`, near(creditSide, expected), `credit ${f2(creditSide)}`);

  console.log('\nTRIAL BALANCE (all posted journals)');
  console.log('  code      account                                          debit        credit');
  for (const r of tb) console.log(`  ${String(r.code).padEnd(9)} ${String(r.name).slice(0, 46).padEnd(46)} ${f2(num(r.dr)).padStart(12)} ${f2(num(r.cr)).padStart(12)}`);
  console.log(`  ${''.padEnd(56)} ${f2(totalDr).padStart(12)} ${f2(totalCr).padStart(12)}`);
  console.log(`  difference ${f2(totalDr - totalCr)}`);

  await c.end();
  report();
}

function report() {
  console.log('\nRECON-FIVE CHECKS');
  for (const k of checks) console.log(`  ${k.pass ? 'PASS' : 'FAIL'}  ${k.id.padEnd(48)} ${k.what}${k.detail ? `  [${k.detail}]` : ''}`);
  const failed = checks.filter((k) => !k.pass).length;
  console.log(`\n${checks.length - failed}/${checks.length} passed${failed ? `, ${failed} FAILED` : ' - everything reconciles to 0'}`);
  if (failed) process.exitCode = 1;
}

main().catch((err) => { console.error(err); process.exit(1); });
