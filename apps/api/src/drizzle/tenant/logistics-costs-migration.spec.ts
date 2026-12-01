import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = __dirname;
const journal = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8')).entries as Array<{ idx: number; when: number; tag: string }>;

describe('Tenant migration 0271 — Logistics Phase 4 trip costs', () => {
  const sql = () => readFileSync(join(dir, '0271_logistics_costs.sql'), 'utf8');

  it('is journalled at a `when` past every earlier entry, and shares its number with nothing', () => {
    const entry = journal.find((e) => e.tag === '0271_logistics_costs')!;
    expect(entry).toBeDefined();
    expect(entry.when).toBe(1795651200000);
    const earlier = journal.filter((e) => e.idx < entry.idx);
    expect(earlier.every((e) => e.when < entry.when)).toBe(true);
    expect(journal.filter((e) => e.tag.startsWith('0271_'))).toHaveLength(1);
  });

  it('is numbered after every other branch: journal idx is contiguous', () => {
    journal.forEach((e, i) => expect(e.idx).toBe(i));
  });

  it('adds the trip cost columns and the voucher trip link, nullable and indexed', () => {
    expect(sql()).toMatch(/ALTER TABLE `logistics_trip` ADD `costs_submitted_at` datetime NULL/);
    expect(sql()).toMatch(/ALTER TABLE `logistics_trip` ADD `cost_variance_reason` varchar\(500\) NULL/);
    expect(sql()).toMatch(/ALTER TABLE `expense_document` ADD `trip_id` varchar\(36\) NULL/);
    expect(sql()).toMatch(/CREATE INDEX `idx_expense_document_trip` ON `expense_document` \(`tenant_id`,`trip_id`\)/);
  });

  it('grants Finance cost approval to the Accountant role, and Head of Farm to nobody', () => {
    expect(sql()).toMatch(/INSERT INTO `role_permissions`/);
    expect(sql()).toMatch(/r\.`role_code` = 'ACCOUNTANT'/);
    expect(sql()).toMatch(/'LOGISTICS', 'COST_APPROVAL'/);
    expect(sql()).toMatch(/NOT EXISTS/);
    expect(sql()).not.toMatch(/'HOF_APPROVAL'/);
  });

  it('destroys and rewrites nothing', () => {
    expect(sql()).not.toMatch(/\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i);
  });
});
