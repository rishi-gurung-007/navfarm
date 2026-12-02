import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = __dirname;
const journal = JSON.parse(readFileSync(join(directory, 'meta/_journal.json'), 'utf8')).entries as Array<{ idx: number; tag: string; when: number }>;
const sql = readFileSync(join(directory, '0267_feed_loading_parts.sql'), 'utf8');

describe('tenant migration 0267 — feed loading sheet parts', () => {
  it('is journalled after 0266 with a later date, so the migrator runs it', () => {
    const position = journal.findIndex((e) => e.tag === '0267_feed_loading_parts');
    expect(journal[position]).toMatchObject({ idx: 264, tag: '0267_feed_loading_parts' });
    expect(journal[position - 1].tag).toBe('0266_semen_item');
    expect(journal[position].when).toBeGreaterThan(journal[position - 1].when);
  });

  it('numbers every existing loading sheet as part 1', () => {
    expect(sql).toContain('ALTER TABLE `feed_loading_sheet` ADD `part_no` int DEFAULT 1 NOT NULL;');
  });

  it('makes a line unique per part, creating the new index before dropping the one the foreign key uses', () => {
    const create = 'CREATE UNIQUE INDEX `uq_feed_loading_sheet_line_part` ON `feed_loading_sheet` (`consolidation_line_id`,`part_no`);';
    const drop = 'DROP INDEX `uq_feed_loading_sheet_consolidation_line` ON `feed_loading_sheet`;';
    expect(sql).toContain(create);
    expect(sql).toContain(drop);
    expect(sql.indexOf(drop)).toBeGreaterThan(sql.indexOf(create));
  });

  it('adds the short-close record to the requisition', () => {
    expect(sql).toContain('ALTER TABLE `requisition` ADD `short_closed_at` timestamp NULL;');
    expect(sql).toContain('ALTER TABLE `requisition` ADD `short_closed_by` varchar(36);');
    expect(sql).toContain('ALTER TABLE `requisition` ADD `short_close_reason` varchar(500);');
  });
});
