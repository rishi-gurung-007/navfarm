import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = __dirname;
const journal = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8')).entries as Array<{ idx: number; when: number; tag: string }>;

describe('Tenant migration 0272 — Logistics Phase 5 maintenance', () => {
  const sql = () => readFileSync(join(dir, '0272_logistics_maintenance.sql'), 'utf8');

  it('is journalled at a `when` past every earlier entry, and shares its number with nothing', () => {
    const entry = journal.find((e) => e.tag === '0272_logistics_maintenance')!;
    expect(entry).toBeDefined();
    expect(entry.idx).toBe(269);
    expect(entry.when).toBe(1795737600000);
    const earlier = journal.filter((e) => e.idx < entry.idx);
    expect(earlier.every((e) => e.when < entry.when)).toBe(true);
    expect(journal.filter((e) => e.tag.startsWith('0272_'))).toHaveLength(1);
  });

  it('is numbered after every other branch: journal idx is contiguous', () => {
    journal.forEach((e, i) => expect(e.idx).toBe(i));
  });

  it('creates the work order table, numbered once per company and indexed by truck and status', () => {
    expect(sql()).toMatch(/CREATE TABLE `logistics_work_order`/);
    expect(sql()).toMatch(/`status` varchar\(20\) NOT NULL DEFAULT 'SCHEDULED'/);
    expect(sql()).toMatch(/`is_service_record` boolean NOT NULL DEFAULT false/);
    expect(sql()).toMatch(/UNIQUE\(`tenant_id`,`company_id`,`work_order_no`\)/);
    expect(sql()).toMatch(/ON `logistics_work_order` \(`tenant_id`,`vehicle_id`,`status`\)/);
  });

  it('adds the service override to the trip and the voucher work order link, nullable and indexed', () => {
    expect(sql()).toMatch(/ALTER TABLE `logistics_trip` ADD `service_override_vehicle_id` varchar\(36\) NULL/);
    expect(sql()).toMatch(/ALTER TABLE `logistics_trip` ADD `service_override_reason` varchar\(500\) NULL/);
    expect(sql()).toMatch(/ALTER TABLE `logistics_trip` ADD `service_override_by` varchar\(36\) NULL/);
    expect(sql()).toMatch(/ALTER TABLE `logistics_trip` ADD `service_override_at` datetime NULL/);
    expect(sql()).toMatch(/ALTER TABLE `expense_document` ADD `work_order_id` varchar\(36\) NULL/);
    expect(sql()).toMatch(/CREATE INDEX `idx_expense_document_work_order` ON `expense_document` \(`tenant_id`,`work_order_id`\)/);
  });

  it("indexes a truck's trips by status, so the maintenance locking read locks that truck's rows only", () => {
    expect(sql()).toMatch(/CREATE INDEX `idx_logistics_trip_vehicle` ON `logistics_trip` \(`tenant_id`,`vehicle_id`,`status`\);/);
    const names = [...sql().matchAll(/CREATE INDEX `([^`]+)`/g)].map((m) => m[1]);
    expect(names.every((n) => n.length < 64)).toBe(true);
  });

  it('ties the work order to its company like the other logistics tables', () => {
    expect(sql()).toMatch(
      /ALTER TABLE `logistics_work_order` ADD CONSTRAINT `logistics_work_order_company_fk` FOREIGN KEY \(`company_id`\) REFERENCES `company_master`\(`company_id`\) ON DELETE cascade;/,
    );
  });

  it('destroys, rewrites and grants nothing', () => {
    // The foreign key's `ON DELETE cascade` is a clause, not a statement; every other use of these words fails.
    const statements = sql().replace(/--(?!>).*$/gm, '').replace(/\bON DELETE cascade\b/g, '');
    expect(statements).not.toMatch(/\b(DROP|DELETE|TRUNCATE|UPDATE|INSERT)\b/i);
  });
});
