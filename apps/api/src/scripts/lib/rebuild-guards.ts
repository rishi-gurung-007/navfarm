/**
 * The rebuild drops databases. These guards are the difference between a demo
 * reset and data loss. Every database this instance owns carries its prefix (see
 * core/database/database-names.ts); the old navfarm_master / tenant_* names
 * are no longer ours to drop — on a shared MySQL, tenant_* may well be someone
 * else's.
 */
import { NEVER_DROP_DATABASES, navfarmDbPrefix } from '../../core/database/database-names';

export function assertSafeRebuildTarget(env: Record<string, string | undefined>, databases: string[]): void {
  const host = (env.DATABASE_HOST || '127.0.0.1').trim();
  if (!['127.0.0.1', 'localhost'].includes(host)) {
    throw new Error(`Demo rebuild only runs against a local MySQL; DATABASE_HOST is ${host}.`);
  }
  // The prefix is [a-z0-9]+_ by validation, so it is safe inside the pattern.
  const navfarmDatabase = new RegExp(`^${navfarmDbPrefix(env)}[a-z0-9_]+$`);
  for (const name of databases) {
    if (NEVER_DROP_DATABASES.includes(name as (typeof NEVER_DROP_DATABASES)[number])) {
      throw new Error(`Refusing to drop protected database ${name}.`);
    }
    if (name.includes('navcrm') || !navfarmDatabase.test(name)) throw new Error(`Refusing to drop ${name}.`);
  }
}

const VOLUMES = ['full', 'standard', 'light'];
const PRESETS = ['porta', 'small', 'full', 'lean', 'costing', 'costing-test', 'costing-two', 'costing-fv', 'costing-freq', 'costing-conv', 'project-full', 'ledger-check', 'recon-five'];

export function parseRebuildArgs(argv: string[]): { apply: boolean; chaptersOnly: boolean; skipReset: boolean; volume?: string; preset?: string } {
  const known = new Set(['--apply', '--chapters-only', '--skip-reset']);
  const valued = (flag: string) => argv.find((a) => a.startsWith(`${flag}=`));
  const volumeArg = valued('--volume');
  const presetArg = valued('--preset');
  const unknown = argv.filter((a) => !known.has(a) && a !== volumeArg && a !== presetArg);
  if (unknown.length) throw new Error(`Unknown flags: ${unknown.join(', ')}. Use --apply, --chapters-only, --skip-reset, --volume=<${VOLUMES.join('|')}>, --preset=<${PRESETS.join('|')}>.`);
  const volume = volumeArg?.slice('--volume='.length);
  if (volume !== undefined && !VOLUMES.includes(volume)) throw new Error(`Unknown volume '${volume}'. Use one of: ${VOLUMES.join(', ')}.`);
  const preset = presetArg?.slice('--preset='.length);
  if (preset !== undefined && !PRESETS.includes(preset)) throw new Error(`Unknown preset '${preset}'. Use one of: ${PRESETS.join(', ')}.`);
  return { apply: argv.includes('--apply'), chaptersOnly: argv.includes('--chapters-only'), skipReset: argv.includes('--skip-reset'), volume, preset };
}
