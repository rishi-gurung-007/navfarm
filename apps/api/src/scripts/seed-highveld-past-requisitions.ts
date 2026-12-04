/**
 * Highveld history: two feed requisitions Riverside sent on earlier Sundays and the mill approved.
 *
 * UNLIKE the other Highveld seeds this writes straight to the tenant database, not through the API. The app lets a
 * feed requisition be sent only on a Sunday, so past Sundays cannot be reached through it. The rows copy the shape of
 * an approved feed requisition made through the app (the requisition, its lines and its approval request), all dated
 * on the Sunday. The numbers come before the current draft's, so the next one the app allocates still follows on.
 * Invented demo data. Skips what is already there.
 *
 *   node --env-file-if-exists=.env --import tsx src/scripts/seed-highveld-past-requisitions.ts --apply
 */
import { randomUUID } from 'crypto';
import * as mysql from 'mysql2/promise';
import { tenantDatabaseName } from '../core/database/database-names';
import { assertDatabaseAllowed } from '../core/database/database-allowlist';

const TENANT_CODE = 'example';
const SENDER = {
  id: 'f67c69bd-76c5-45b5-baa7-6ed85b9ea7ec',
  name: 'Chipo Ndlovu',
  role: 'COMPANY ADMIN',
};
const APPROVER = {
  id: 'a4d0e9a5-c8de-4389-a363-d05663af03bd',
  name: 'Farai Mutasa',
};

// Sent on a Sunday for the following Sunday's production; 3,000 kg multiples.
const PAST = [
  {
    no: 'REQ-LOC-003-2026-00001',
    sunday: '2026-11-15',
    remarks: 'Riverside silo first fill (DEMO)',
    lines: [
      { item: 'HV-FEED-GRW-BULK', silo: 'RS-SILO-GRW', kg: 6000 },
      { item: 'HV-FEED-FIN-BULK', silo: 'RS-SILO-FIN', kg: 9000 },
    ],
  },
  {
    no: 'REQ-LOC-003-2026-00002',
    sunday: '2026-11-22',
    remarks: 'Finisher top-up (DEMO)',
    lines: [{ item: 'HV-FEED-FIN-BULK', silo: 'RS-SILO-FIN', kg: 3000 }],
  },
];
const CURRENT_DRAFT = 'REQ-LOC-003-2026-00003';

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000)
    .toISOString()
    .slice(0, 10);

async function apply() {
  const database = tenantDatabaseName(TENANT_CODE);
  assertDatabaseAllowed(database, 'seed-highveld-past-requisitions');
  const db = await mysql.createConnection({
    host: process.env.DATABASE_HOST || 'localhost',
    port: Number(process.env.DATABASE_PORT || 3306),
    user: process.env.DATABASE_USERNAME || 'root',
    password: process.env.DATABASE_PASSWORD || '',
    database,
  });
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.query<any[]>(sql, params))[0] as any[];
  const one = async (sql: string, params: unknown[] = []) =>
    (await q(sql, params))[0];

  const co = await one(
    'SELECT tenant_id, company_id FROM company_master WHERE deleted_at IS NULL',
  );
  const farm = (
    await one(
      "SELECT location_id FROM location_master WHERE location_code = 'LOC-003' AND deleted_at IS NULL",
    )
  ).location_id;
  const area = (
    await one(
      "SELECT area_id FROM operational_area_master WHERE area_code = 'PIG' AND is_active = 1",
    )
  ).area_id;

  await db.beginTransaction();
  try {
    // The app numbers the next requisition after the highest one, so the current draft moves up behind the history.
    const draft = await one(
      "SELECT requisition_id FROM requisition WHERE req_no = 'REQ-LOC-003-2026-00001' AND status = 'DRAFT'",
    );
    if (draft) {
      await q('UPDATE requisition SET req_no = ? WHERE requisition_id = ?', [
        CURRENT_DRAFT,
        draft.requisition_id,
      ]);
    }
    let made = 0;
    for (const r of PAST) {
      if (await one('SELECT 1 x FROM requisition WHERE req_no = ?', [r.no]))
        continue;
      const reqId = randomUUID();
      const arId = randomUUID();
      const sentAt = `${r.sunday} 08:30:00`;
      const decidedAt = `${r.sunday} 14:10:00`;
      const total = r.lines.reduce((s, l) => s + l.kg, 0);
      const required = addDays(r.sunday, 1);
      await q(
        `INSERT INTO approval_request (request_id, tenant_id, company_id, operational_area_id, doc_type, doc_no, title,
           requested_by, requestor_label, requestor_role, location_label, urgency, item_or_stage, requested_qty, uom,
           justification, status, submitted_at, decided_at, decided_by, decider_label, created_by, updated_by,
           created_at, updated_at, farm_id, document_id)
         VALUES (?, ?, ?, ?, 'FEED_REQUISITION', ?, ?, ?, ?, ?, 'Riverside Farm', 'MEDIUM', 'Feed', ?, 'KG', ?,
           'APPROVED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          arId,
          co.tenant_id,
          co.company_id,
          area,
          r.no,
          `Feed requisition ${r.no}`,
          SENDER.id,
          SENDER.name,
          SENDER.role,
          total.toLocaleString('en-US'),
          r.remarks,
          sentAt,
          decidedAt,
          APPROVER.id,
          APPROVER.name,
          SENDER.id,
          APPROVER.id,
          sentAt,
          decidedAt,
          farm,
          reqId,
        ],
      );
      await q(
        `INSERT INTO requisition (requisition_id, tenant_id, company_id, farm_id, req_no, doc_type, status, required_date,
           approval_request_id, created_by, updated_by, created_at, updated_at, requisition_type, source, purpose,
           supply_source, production_date, submission_deadline, remarks, approved_by, approved_at, requisition_date,
           requester_user_id, requester_name, approval_status)
         VALUES (?, ?, ?, ?, ?, 'FEED', 'APPROVED', ?, ?, ?, ?, ?, ?, 'MANUAL', 'MANUAL_ENTRY', 'INTERNAL_TRANSFER',
           'MILL', ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED')`,
        [
          reqId,
          co.tenant_id,
          co.company_id,
          farm,
          r.no,
          required,
          arId,
          SENDER.id,
          APPROVER.id,
          sentAt,
          decidedAt,
          addDays(r.sunday, 7),
          addDays(r.sunday, 6),
          `${r.remarks}\nApproved: Approved for the mill (DEMO)`,
          APPROVER.id,
          decidedAt,
          r.sunday,
          SENDER.id,
          SENDER.name,
        ],
      );
      let seq = 10000;
      for (const l of r.lines) {
        const item = await one(
          'SELECT item_id, item_name FROM item_master WHERE item_code = ? AND company_id IS NOT NULL AND deleted_at IS NULL',
          [l.item],
        );
        const silo = await one(
          'SELECT location_id FROM location_master WHERE location_code = ? AND deleted_at IS NULL',
          [l.silo],
        );
        await q(
          `INSERT INTO requisition_line (line_id, requisition_id, line_seq, item_id, description, quantity, uom,
             created_at, destination_location_id, source_type, feed_type, proposed_delivery_date, quantity_edited)
           VALUES (?, ?, ?, ?, ?, ?, 'KG', ?, ?, 'SILO', 'BULK', ?, 1)`,
          [
            randomUUID(),
            reqId,
            seq,
            item.item_id,
            item.item_name,
            l.kg,
            sentAt,
            silo.location_id,
            required,
          ],
        );
        seq += 10000;
      }
      made += 1;
    }
    await db.commit();
    console.log(
      `  past feed requisitions: ${made} created${draft ? '; current draft renumbered ' + CURRENT_DRAFT : ''}`,
    );
  } catch (e) {
    await db.rollback();
    throw e;
  } finally {
    await db.end();
  }
}

if (process.argv.includes('--apply'))
  apply().catch((e: unknown) => {
    console.error(`\nFAILED: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  });
else
  console.log(
    `Would add ${PAST.length} approved feed requisitions dated on past Sundays to tenant ${TENANT_CODE}. Run with --apply.`,
  );
