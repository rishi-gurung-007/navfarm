import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * A script that writes `nf_` itself ignores NAVFARM_DB_PREFIX and, on a server
 * running two instances, works on the other instance's databases.
 */
const apiRoot = join(__dirname, '../../..');
const scriptsDir = join(apiRoot, 'src/scripts');

/** Deliberately literal: protected-tenant repair, a fixture with its own names, throwaway probes. */
const STAY_LITERAL = ['repair-protected-tenant-registry.ts', 'seed-kill-sheet-integration-fixture.ts', 'tmp-exp/'];

const LITERAL = /['"`]nf_(master|system|devco|ccc)['"`]|nf_\$\{|['"`]navfarm_(dev_)?master['"`]|['"`]tenant_system['"`]/;

const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' ')).replace(/^\s*\/\/.*$/gm, '');

describe('database name literals', () => {
  it('no script writes a database name itself', () => {
    const files = (readdirSync(scriptsDir, { recursive: true }) as string[])
      .map((file) => file.replace(/\\/g, '/'))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .filter((file) => !STAY_LITERAL.some((skip) => file.startsWith(skip)));
    const paths = [...files.map((file) => join(scriptsDir, file)), join(apiRoot, 'drizzle.master.config.ts')];
    const hits = paths.flatMap((path) =>
      stripComments(readFileSync(path, 'utf8'))
        .split('\n')
        .flatMap((line, index) => (LITERAL.test(line) ? [`${relative(apiRoot, path)}:${index + 1}`] : [])),
    );
    expect(hits).toEqual([]);
  });

  // NAVFARM_DB_PREFIX lives in .env, so a task that skips it runs on nf_.
  it('every task that runs a script loads .env', () => {
    const targets = JSON.parse(readFileSync(join(apiRoot, 'package.json'), 'utf8')).nx.targets as Record<
      string,
      { options?: { command?: string; commands?: (string | { command: string })[] } }
    >;
    const missing = Object.entries(targets)
      .filter(([name]) => name !== 'verify-kill-sheet-integration')
      .filter(([, target]) => {
        const commands = [target.options?.command, ...(target.options?.commands ?? [])]
          .map((entry) => (typeof entry === 'string' ? entry : entry?.command))
          .filter((entry): entry is string => !!entry);
        return commands.some((command) => command.includes('src/scripts/') && !command.includes('--env-file-if-exists=.env'));
      })
      .map(([name]) => name);
    expect(missing).toEqual([]);
  });

  // These drop or register a database named by a file or a registry row.
  it.each([
    'scripts/seed-triplec-import.ts', 'scripts/seed-triplec.ts', 'scripts/repair-protected-tenant-registry.ts',
    'modules/core/tenant/tenant.service.ts',
  ])('%s checks the database name it was given', (file) => {
    expect(readFileSync(join(apiRoot, 'src', file), 'utf8')).toContain('assertDatabaseAllowed(');
  });
});
