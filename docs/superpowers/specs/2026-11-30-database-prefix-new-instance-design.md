# Second test-server instance under the `nf2_` database prefix

Date: 30 Nov 2026. Short design, awaiting Rishi's approval.

**Revised later on 30 Nov (Rishi):** the old instance keeps running beside the new one. The new one therefore uses
ports 2878/3003 and `test2-app.navfarm.com`; this replaces the stop-and-reuse-ports server setup below. The code
design is unchanged. The runbook is current.

## Intent
Run a new NAVFarm instance on the latest code on the test server. The old instance is put on hold, not
deleted, and its databases stay untouched. The new instance gets new tenants; no data is carried over.

## What is on the server (`SHOW DATABASES`, 30 Nov)
`nf_master`, `nf_system`, `nf_ccc`, `nf_cccshow`, `nf_devco`, `nf_gvf`, `nf_portatestnavfarm`, `nf_ppl`,
`nf_testanshu`, `nf_triplec`, `nf_master_bak`. Nothing starts with `nf2_`. The new checkout is
`C:\Users\rishi.gurung\Desktop\ins2\navfarm`.

The current code on default names would therefore use the old databases.

## Approaches
1. **Prefix as a setting (chosen).** `NAVFARM_DB_PREFIX` in `apps/api/.env`, default `nf_`. Test tenant codes
   and links stay the same. Costs a code change across the API and its scripts.
2. **New tenant codes** (`devco2`). No change to tenant naming, but master and system still need new names,
   seeds expect `devco`, and testers learn new links.
3. **Second MySQL service on another port.** No code change and the old names are reused, but it costs a second
   server's memory and upkeep, and the names would not change, which was asked for.

## Code change
- `core/database/database-names.ts` reads `NAVFARM_DB_PREFIX` (default `nf_`), when called, not at import.
  Master, system and tenant names derive from it. `DATABASE_NAME` and `SYSTEM_TENANT_DATABASE` still override.
- The prefix must be lowercase letters/digits ending in `_`; anything else stops startup.
- Every script that falls back to a literal `nf_master`, `nf_system`, `nf_devco`, `nf_ccc` or builds
  `nf_<code>` uses the shared helper instead. `seed-demo.ts` matters most: it builds `nf_<code>` itself and
  `--fresh` drops it, so today it would drop the old `nf_devco`.
- The rebuild guard (`scripts/lib/rebuild-guards.ts`) accepts the configured prefix only, so a reset on the new
  instance cannot drop an `nf_` database.
- Also fix the old names still in `fresh-full-project-seed.ts` (`navfarm_master`, `tenant_system`).
- Left as literals on purpose: the `nf_portatestnavfarm` protection and its repair script, the kill-sheet
  integration fixture, `tmp-exp/`, and the local cccshow shell/clone scripts.
- `apps/api/.env.example` documents the setting.
- **Proposed guard, not asked for (strike if unwanted):** refuse to start if `DATABASE_NAME` or
  `SYSTEM_TENANT_DATABASE` does not begin with the prefix. It catches an old `.env` copied into the new folder,
  which would otherwise point the new instance at the old master.

## Done when
- With no setting, names are exactly as today (local databases need no change).
- With `NAVFARM_DB_PREFIX=nf2_`, bootstrap, tenant signup, migrate-all-tenants and the demo seed on local MySQL
  create and use only `nf2_` databases, checked in MySQL, and the `nf_` databases are unchanged.
- API typecheck and tests show no new failures.

## Server setup (runbook written with the code change)
- Back up all `nf_` databases first.
- `.env` in `ins2`: `NAVFARM_DB_PREFIX=nf2_`, `DATABASE_NAME=nf2_master`, `SYSTEM_TENANT_DATABASE=nf2_system`,
  new `JWT_SECRET` and `ENCRYPTION_KEY`, its own uploads and log folders (`C:\navfarm-data2\`).
- Web `.env.local` as before.
- Stop `NAVFarm-API` / `NAVFarm-Web` and set them to Manual start, so a reboot does not start them on the same
  ports. New services `NAVFarm2-API` / `NAVFarm2-Web` on 2877 / 3002; IIS, DNS and certificate unchanged.
- Bootstrap, then create test tenants as needed, starting with `devco`.
- Rollback: stop the new services, start the old ones.

## Open
- GitHub `main` is 3 commits behind this Mac, and the Monthly Ops report work is uncommitted. The server only
  gets what is pushed. Rishi decides whether that work goes with this release.

## Left to the builder
Helper names, how script fallbacks are rewritten, and test layout.
