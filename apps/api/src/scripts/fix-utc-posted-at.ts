import * as mysql from 'mysql2/promise';
import { assertDatabaseAllowed } from '../core/database/database-allowlist';
import { masterDatabaseName } from '../core/database/database-names';

/**
 * Puts back the posting times that were saved 5½ hours early.
 *
 *   pnpm nx run api:db-fix-utc-posted-at                      # read-only: what each database would change
 *   pnpm nx run api:db-fix-utc-posted-at -- --verify          # change, read back, roll back
 *   pnpm nx run api:db-fix-utc-posted-at -- --apply           # commit
 *   pnpm nx run api:db-fix-utc-posted-at -- --tenant devco    # one tenant only (the registry's tenant_code)
 *
 * Journals, goods receipts, stock adjustments, stock transfers, feed stock counts and FA conversions stamped posted_at with a UTC
 * date-time string. The column is a TIMESTAMP and the session is the server's zone (IST), so MySQL read that string as IST and stored
 * an instant 5½ hours early, while created_at (the column default, NOW()) was right. A system journal was "posted" 5h30m before it
 * was created. The services now stamp posted_at with CURRENT_TIMESTAMP, as created_at is; this moves the rows already written.
 *
 * Which rows: posted_at more than a minute before created_at, by no more than the session's UTC offset (and a minute). Nothing is
 * posted before it exists, so those rows took the UTC string, and each moves forward by the offset (a system journal lands on its
 * created_at, give or take a second). A row seeded with a back-dated posted_at (days before it was created) is outside the window and
 * is left alone; so is a manual document posted within a minute of 5½ hours after it was created, which cannot be told apart. Safe to
 * run twice: a moved row is no longer more than a minute before its created_at. A database whose session runs on UTC never had the fault and is skipped.
 * Honours NAVFARM_DB_ALLOWLIST like the other db-* scripts.
 */
const host = process.env.DATABASE_HOST || 'localhost';
const port = Number(process.env.DATABASE_PORT || 3306);
const user = process.env.DATABASE_USERNAME || 'root';
const password = process.env.DATABASE_PASSWORD || '';
const ssl =
  process.env.DATABASE_SSL === 'true'
    ? { minVersion: 'TLSv1.2' as const, rejectUnauthorized: true }
    : undefined;
const masterDatabase = masterDatabaseName();

/** The tables whose services wrote posted_at as a UTC string, with the key and the document number to report each row by. */
export const UTC_POSTED_TABLES = [
  { table: 'journal_header', id: 'journal_id', no: 'journal_no' },
  { table: 'goods_receipt', id: 'receipt_id', no: 'receipt_no' },
  { table: 'stock_adjustment', id: 'adjustment_id', no: 'adjustment_no' },
  { table: 'stock_transfer', id: 'transfer_id', no: 'transfer_no' },
  { table: 'feed_stock_count', id: 'count_id', no: 'count_no' },
  {
    table: 'fa_inventory_conversion',
    id: 'conversion_id',
    no: 'conversion_no',
  },
] as const;

/**
 * Seconds of slack either side. The UTC string was stamped in Node a moment before the insert whose NOW() set created_at, so a system
 * journal can sit offset + 1s before its created_at; once moved it sits up to this much before it. A row is moved only while it is more
 * than SLACK before its created_at, so a moved row is never picked again.
 */
export const SLACK_SECONDS = 60;

/** The rows to move: posted more than a minute before they were created, by no more than the offset (seconds) and the slack. */
export const shiftedRowsWhere = (offsetSeconds: number) =>
  `posted_at IS NOT NULL AND posted_at < created_at - INTERVAL ${SLACK_SECONDS} SECOND AND posted_at >= created_at - INTERVAL ${Math.trunc(offsetSeconds) + SLACK_SECONDS} SECOND`;

const args = process.argv.slice(2);
const mode = args.includes('--apply')
  ? 'apply'
  : args.includes('--verify')
    ? 'verify'
    : 'read';
const only = args.includes('--tenant')
  ? args[args.indexOf('--tenant') + 1]
  : null;
const known = new Set(['--apply', '--verify', '--tenant']);
const unknown = args.filter((a) => a.startsWith('--') && !known.has(a));
if (unknown.length || (args.includes('--apply') && args.includes('--verify'))) {
  console.error(
    unknown.length
      ? `Unknown option(s): ${unknown.join(' ')}`
      : 'Use --verify or --apply, not both.',
  );
  process.exit(2);
}

type Row = Record<string, any>;

async function run() {
  console.log(
    mode === 'apply'
      ? 'APPLYING.'
      : mode === 'verify'
        ? 'VERIFY: changes are rolled back.'
        : 'Read-only (pass --verify or --apply to change anything).',
  );

  assertDatabaseAllowed(masterDatabase, 'fix-utc-posted-at master');
  const master = await mysql.createConnection({
    host,
    port,
    user,
    password,
    database: masterDatabase,
    ssl,
  });
  const [tenants] = (await master.query(
    'SELECT tenant_code, db_name, db_host, db_port, db_user, db_password FROM tenant_master ORDER BY tenant_code',
  )) as unknown as [Row[], unknown];
  await master.end();

  const failed: string[] = [];
  for (const t of tenants) {
    if (only && t.tenant_code !== only) continue;
    try {
      assertDatabaseAllowed(
        t.db_name,
        `fix-utc-posted-at tenant ${t.tenant_code}`,
      );
    } catch (err) {
      console.error(
        `[${t.tenant_code}] REFUSED: ${err instanceof Error ? err.message : err}`,
      );
      failed.push(t.tenant_code);
      continue;
    }
    const conn = await mysql.createConnection({
      host: t.db_host || host,
      port: t.db_port || port,
      user: t.db_user || user,
      password: t.db_password || password,
      database: t.db_name,
      ssl,
      dateStrings: true,
    });
    try {
      const [[{ offset }]] = (await conn.query(
        'SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) AS offset',
      )) as unknown as [Row[], unknown];
      if (Number(offset) <= 0) {
        console.log(
          `[${t.tenant_code}] ${t.db_name}: session is UTC or behind it (offset ${offset}s); a UTC string was read as written, nothing to move.`,
        );
        continue;
      }
      const [present] = (await conn.query(
        'SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()',
      )) as unknown as [Row[], unknown];
      const tables = new Set(present.map((r) => String(r.t)));
      const where = shiftedRowsWhere(Number(offset));
      console.log(
        `[${t.tenant_code}] ${t.db_name}: session offset +${Number(offset) / 3600}h`,
      );

      await conn.beginTransaction();
      let moved = 0;
      for (const spec of UTC_POSTED_TABLES) {
        if (!tables.has(spec.table)) continue;
        const [rows] = (await conn.query(
          `SELECT ${spec.id} AS id, ${spec.no} AS no, created_at, posted_at FROM ${spec.table} WHERE ${where} ORDER BY created_at`,
        )) as unknown as [Row[], unknown];
        console.log(
          `  ${spec.table}: ${rows.length} row(s) posted before they were created`,
        );
        for (const r of rows.slice(0, 3))
          console.log(
            `    ${r.no}: created ${r.created_at}, posted ${r.posted_at} -> moved forward ${Number(offset) / 3600}h`,
          );
        if (rows.length > 3) console.log(`    ... and ${rows.length - 3} more`);
        if (mode === 'read' || !rows.length) continue;

        const [res] = (await conn.query(
          `UPDATE ${spec.table} SET posted_at = posted_at + INTERVAL ? SECOND WHERE ${where}`,
          [Number(offset)],
        )) as unknown as [{ affectedRows: number }, unknown];
        if (res.affectedRows !== rows.length)
          throw new Error(
            `${spec.table}: planned ${rows.length}, moved ${res.affectedRows}`,
          );
        const [[left]] = (await conn.query(
          `SELECT COUNT(*) AS n FROM ${spec.table} WHERE posted_at < created_at - INTERVAL ${SLACK_SECONDS} SECOND AND ${spec.id} IN (?)`,
          [rows.map((r) => r.id)],
        )) as unknown as [Row[], unknown];
        if (Number(left.n) !== 0)
          throw new Error(
            `${spec.table}: ${left.n} row(s) still posted before they were created after the move`,
          );
        console.log(
          `    moved ${res.affectedRows}; read back: none is posted before it was created`,
        );
        moved += res.affectedRows;
      }
      if (mode === 'apply') {
        await conn.commit();
        console.log(`  committed: ${moved} row(s) moved`);
      } else {
        await conn.rollback();
        if (mode === 'verify')
          console.log(`  rolled back: ${moved} row(s) would move`);
      }
    } catch (err) {
      await conn.rollback().catch(() => undefined);
      console.error(
        `[${t.tenant_code}] FAILED, rolled back: ${err instanceof Error ? err.message : err}`,
      );
      failed.push(t.tenant_code);
    } finally {
      await conn.end();
    }
  }
  if (failed.length) {
    console.error(`Failed: ${failed.join(', ')}`);
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
