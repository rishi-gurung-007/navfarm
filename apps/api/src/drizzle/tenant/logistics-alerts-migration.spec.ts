import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = __dirname;
const journal = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8')).entries as Array<{ idx: number; when: number; tag: string }>;

describe('Tenant migration 0273 — Logistics Phase 6 alerts', () => {
  const sql = () => readFileSync(join(dir, '0273_logistics_alerts.sql'), 'utf8');

  it('is journalled at a `when` past every earlier entry, and shares its number with nothing', () => {
    const entry = journal.find((e) => e.tag === '0273_logistics_alerts')!;
    expect(entry).toBeDefined();
    expect(entry.idx).toBe(270);
    expect(entry.when).toBe(1795824000000);
    const earlier = journal.filter((e) => e.idx < entry.idx);
    expect(earlier.every((e) => e.when < entry.when)).toBe(true);
    expect(journal.filter((e) => e.tag.startsWith('0273_'))).toHaveLength(1);
  });

  it('keeps the journal idx contiguous', () => {
    journal.forEach((e, i) => expect(e.idx).toBe(i));
  });

  it('makes the alert farm optional and indexes alerts by company and status', () => {
    expect(sql()).toMatch(/MODIFY `farm_id` varchar\(36\) NULL/);
    expect(sql()).toMatch(/CREATE INDEX `idx_feed_alert_company_status` ON `feed_alert` \(`tenant_id`,`company_id`,`status`\)/);
  });

  it('destroys and rewrites nothing', () => {
    const statements = sql().replace(/--(?!>).*$/gm, '');
    expect(statements).not.toMatch(/\b(DROP|DELETE|TRUNCATE|UPDATE|INSERT)\b/i);
  });
});
