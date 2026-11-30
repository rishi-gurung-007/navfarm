# Test server: second NAVFarm instance (`nf2_` databases)

Both instances run at the same time. The old one keeps its folder, services, ports, address and `nf_…` databases.

| | Old (unchanged) | New |
|---|---|---|
| Address | `test-app.navfarm.com` | `test2-app.navfarm.com` |
| API / web port | 2877 / 3002 | 2878 / 3003 |
| Databases | `nf_…` | `nf2_…` |
| Services | `NAVFarm-API`, `NAVFarm-Web` | `NAVFarm2-API`, `NAVFarm2-Web` |
| Files | `C:\navfarm-data` | `C:\navfarm-data2` |

**Before you start:** the prefix change must be committed and pushed to GitHub. Without it, `NAVFARM_DB_PREFIX`
is ignored and the scripts write to the old `nf_` databases.

All commands are for **Command Prompt** (cmd) on the server, not PowerShell. Run password prompts one command at a time.

## Never run on this server
These drop databases, and with them the tenants of the new instance:
- `pnpm seed`, any `pnpm seed:*`, any `pnpm db:*` seed, setup or reset command, `pnpm check:costing`,
  `db-rebuild-demo -- --apply`, `db-seed-triplec -- --recreate`, `db-seed-triplec-import -- --apply`, any `--fresh`.
- (Under `nf2_` the rebuild should refuse here, because `nf_portatestnavfarm` exists and is not registered in
  `nf2_master`. That is from reading the code; it has not been tried.)

Also never:
- `db-repair-protected-tenant`: it belongs to the old instance (it now refuses under `nf2_`).
- `db-seed-demo`: it currently fails half way (stage 4, stage code `GILT_GROWER`).
- `pnpm nx run web:start`: it rebuilds under a running service.
- A `--database=nf_…` or `--tenant=nf_…` argument. Typed arguments are not checked against the prefix.

Use a **new** Command Prompt for this runbook. An old window may still hold something like
`set DEV_TENANT_DATABASE=nf_portatestnavfarm`, and a variable in the window wins over `.env`.

## 1. Back up the old databases
```
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" -u root -p -e "SHOW DATABASES LIKE 'nf%'"
mkdir C:\navfarm-backups
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysqldump.exe" -u root -p --single-transaction --routines --triggers --events --no-tablespaces --set-gtid-purged=OFF --default-character-set=utf8mb4 --result-file=C:\navfarm-backups\nf-before-nf2.sql --databases nf_master nf_system nf_ccc nf_cccshow nf_devco nf_gvf nf_portatestnavfarm nf_ppl nf_testanshu nf_triplec
```
Add any database the first command lists that the dump line does not. `mkdir` says the folder already exists; carry on.
Check the dump finished:
```
findstr /c:"Dump completed" C:\navfarm-backups\nf-before-nf2.sql
```

## 2. Check the new ports are free and the old instance is up
```
netstat -ano | findstr ":2878 :3003"
sc query NAVFarm-API
sc query NAVFarm-Web
```
`netstat` should print nothing; if a port is taken, choose another and use it everywhere below. Both services should be
`RUNNING`. If they were stopped earlier:
```
sc config NAVFarm-API start= auto
sc config NAVFarm-Web start= auto
net start NAVFarm-API
net start NAVFarm-Web
```
The server now runs two of everything and the build needs memory on top. Check Task Manager has a few GB free first.

## 3. Code and folders
```
cd /d C:\Users\rishi.gurung\Desktop\ins2\navfarm
git status --short
git pull --ff-only origin main
findstr /c:"NAVFARM_DB_PREFIX" apps\api\src\core\database\database-names.ts
```
`findstr` must print a line. If it prints nothing, stop: the change is not on this server.
```
pnpm install --frozen-lockfile
mkdir C:\navfarm-data2\uploads
mkdir C:\navfarm-data2\kill-sheets
mkdir C:\navfarm-data2\logs
icacls C:\navfarm-data2 /grant "SYSTEM:(OI)(CI)M"
```

## 4. Environment files
`git status` above should print nothing. Copy the old API settings, then edit the new file:
```
copy C:\Users\rishi.gurung\Desktop\navfarm\apps\api\.env apps\api\.env
notepad apps\api\.env
```
Set these lines:
```
NAVFARM_DB_PREFIX=nf2_
DATABASE_NAME=nf2_master
SYSTEM_TENANT_DATABASE=nf2_system
NAVFARM_API_HOST=127.0.0.1
NAVFARM_API_PORT=2878
UPLOADS_DIR=C:\navfarm-data2\uploads
KILL_SHEET_UPLOADS_DIR=C:\navfarm-data2\kill-sheets
FRONTEND_URL=https://test2-app.navfarm.com
CORS_ORIGINS=https://test2-app.navfarm.com
JWT_SECRET=<new value>
ENCRYPTION_KEY=<new, different value>
DEV_TENANT_CODE=devco
DEV_TENANT_NAME="Triple C"
DEV_COMPANY_CODE=DEVCO
DEV_COMPANY_NAME="Triple C"
```
Generate each secret with:
```
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```
If a database name is left as `nf_master` or `nf_system`, the API and scripts refuse to start and name the line.
Delete any `NAVFARM_DB_ALLOWLIST`, `DEV_TENANT_DATABASE`, `DEMO_TENANT_DATABASE`, `TENANT_DB_NAME`, `TENANT_DB`,
`DATABASE_NAME_TENANT` or `RESEED_SERIES_TENANT_DB` line. `CORS_ORIGINS` holds only the new address.

**Save, then check the file before going on.** If the prefix line is missing and the database names still say `nf_`,
nothing refuses them and the new instance works on the old instance's data.
```
findstr /b "NAVFARM_ DATABASE_NAME SYSTEM_TENANT_DATABASE UPLOADS_DIR KILL_SHEET_UPLOADS_DIR FRONTEND_URL CORS_ORIGINS" apps\api\.env
findstr /i "ALLOWLIST DEV_TENANT_DATABASE DEMO_TENANT_DATABASE TENANT_DB DATABASE_NAME_TENANT" apps\api\.env
set | findstr /i "DATABASE TENANT_DB NAVFARM"
```
The first must show `NAVFARM_DB_PREFIX=nf2_`, `DATABASE_NAME=nf2_master`, `SYSTEM_TENANT_DATABASE=nf2_system` and
port `2878`, each name once and none of them `nf_`. The other two print nothing. None of these show passwords.

`apps\web\.env.local`:
```
NAVFARM_API_MODE=proxy
NAVFARM_API_UPSTREAM_URL=http://127.0.0.1:2878
NAVFARM_API_TIMEOUT_MS=15000
```
**This file must be right before the build.** The web build records the API port; without it the new site would use the
old instance's API and data. If you change it later, rebuild the web.

## 5. Build and create the databases
```
pnpm nx reset
pnpm nx run api:build --skipNxCache
pnpm nx run web:build --skipNxCache
pnpm nx run api:db-bootstrap
```
Bootstrap must say `Bootstrapped nf2_master and nf2_system.` If it names any `nf_` database, stop.

## 6. Test tenant `devco` (only if you want it)
```
pnpm nx run api:db-seed-dev-tenant
pnpm nx run api:db-seed-system-master-data
pnpm nx run api:db-seed-activity-master
cd apps\api
node --env-file-if-exists=.env --import tsx src/scripts/seed-company-master-templates.ts --apply
cd ..\..
pnpm nx run api:db-seed-documented-reasons -- --apply
pnpm nx run api:db-seed-accounting-periods-posting-groups -- --apply
```
This gives Triple C with starter masters, not the full demo activity.

**Passwords:** the four `…@triplec.local` users are created with the fixed password written in
`seed-dev-tenant.ts`. The site is public. Change those passwords before sharing the address, or skip this step and
create tenants through signup.

Other new tenants are created through the app's signup; each gets `nf2_<code>`.

## 7. Services
First read where the old service's NSSM is and which account it runs as. Use that path below if it differs.
```
sc qc NAVFarm-API
```
```
dir C:\navfarm-data2\logs
```
The folder must exist, or the service fails to start with `service specific error: 4`. If it is missing, run the
`mkdir` and `icacls` lines in step 3.
```
set NSSM="C:\Tools\NSSM\nssm.exe"
set ROOT=C:\Users\rishi.gurung\Desktop\ins2\navfarm

%NSSM% install NAVFarm2-API "C:\Program Files\nodejs\node.exe"
%NSSM% set NAVFarm2-API AppDirectory "%ROOT%\apps\api"
%NSSM% set NAVFarm2-API AppParameters "--env-file-if-exists=.env dist/main.js"
%NSSM% set NAVFarm2-API AppStdout "C:\navfarm-data2\logs\api-out.log"
%NSSM% set NAVFarm2-API AppStderr "C:\navfarm-data2\logs\api-error.log"
%NSSM% set NAVFarm2-API AppExit Default Restart
%NSSM% set NAVFarm2-API AppRestartDelay 5000
sc config NAVFarm2-API depend= MySQL84

%NSSM% install NAVFarm2-Web "C:\Program Files\nodejs\node.exe"
%NSSM% set NAVFarm2-Web AppDirectory "%ROOT%\apps\web"
%NSSM% set NAVFarm2-Web AppParameters "node_modules\next\dist\bin\next start -H 127.0.0.1 -p 3003"
%NSSM% set NAVFarm2-Web AppStdout "C:\navfarm-data2\logs\web-out.log"
%NSSM% set NAVFarm2-Web AppStderr "C:\navfarm-data2\logs\web-error.log"
%NSSM% set NAVFarm2-Web AppExit Default Restart
%NSSM% set NAVFarm2-Web AppRestartDelay 5000
sc config NAVFarm2-Web depend= NAVFarm2-API

net start NAVFarm2-API
net start NAVFarm2-Web
```
If a service does not start, read the reason in the Windows event log:
```
powershell -Command "Get-WinEvent -FilterHashtable @{LogName='Application';ProviderName='nssm'} -MaxEvents 8 | Format-List TimeCreated,Message"
```
(Running `node dist/main.js` by hand while the service is up ends in `EADDRINUSE`; that is expected.)

## 8. DNS and IIS
1. GoDaddy DNS for `navfarm.com`: add an `A` record, name `test2-app`, value `103.234.185.14`.
2. Make the new site's folder and copy the old proxy rule:
```
mkdir C:\inetpub\navfarm2
copy C:\inetpub\navfarm\web.config C:\inetpub\navfarm2\web.config
notepad C:\inetpub\navfarm2\web.config
```
   Change `3002` to `3003` and save. If the old folder has no `web.config`, the rule is stored elsewhere: stop and check
   the old site's URL Rewrite screen. Never edit the old site's rule.
3. IIS Manager, Sites, Add Website: name `Navfarm2`, path `C:\inetpub\navfarm2`, binding `http`, port 80, host name
   `test2-app.navfarm.com`.
4. Add a second binding: `https`, port 443, host name `test2-app.navfarm.com`, tick Require Server Name Indication,
   certificate `Navfarm New 2026-27` (the `*.navfarm.com` wildcard covers it).

Give each binding its host name before starting the site: a port 80 binding without one collides with other sites and
the site stays stopped. ARR's "Enable proxy" setting is server-wide and already on.

Test IIS and the certificate without waiting for DNS:
```
curl.exe --resolve test2-app.navfarm.com:443:127.0.0.1 https://test2-app.navfarm.com/api/v1/health
```

## 9. Check
```
powershell -Command "Invoke-RestMethod http://127.0.0.1:2878/api/v1/health"
powershell -Command "Invoke-RestMethod http://127.0.0.1:3003/api/v1/health"
powershell -Command "Invoke-RestMethod https://test2-app.navfarm.com/api/v1/health"
powershell -Command "Invoke-RestMethod https://test-app.navfarm.com/api/v1/health"
findstr /c:"Master Database" C:\navfarm-data2\logs\api-out.log
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" -u root -p -e "SELECT tenant_code, db_name FROM nf2_master.tenant_master"
```
All four health checks must answer, the last being the old instance. Just after the DNS record is added, the server
itself may still say the name cannot be resolved while `nslookup` finds it; check from outside the server instead. The log must show `/nf2_master`, and every
`db_name` must start with `nf2_`. Then sign in at `https://test2-app.navfarm.com`. A tenant created on the new instance
must not exist on the old one: a health check alone cannot tell the two APIs apart.

## Take the new instance down
```
net stop NAVFarm2-Web
net stop NAVFarm2-API
sc config NAVFarm2-API start= demand
sc config NAVFarm2-Web start= demand
```
Then stop the `Navfarm2` site in IIS Manager. The old instance is not involved.

## Later updates to the new instance
Back up the `nf2_` databases, `git pull --ff-only`, `pnpm install --frozen-lockfile`, build both, then
`pnpm nx run api:db-bootstrap` and `pnpm nx run api:db-migrate-all-tenants`, and restart `NAVFarm2-*`.
