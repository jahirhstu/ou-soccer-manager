# Season memberships and session pricing production release

Production project: `uqntqbcimkyoiptvtrem`. Development project: `vnmloamscqaqmagimfmz`.

## Applied changes

Migrations 126, 127 and 128 were applied in one transaction on December 29, 2026. The transaction ran successfully once with an intentional rollback before the final commit. Production schema inspection identified already-applied changes despite gaps in older migration history; older migrations were not blindly replayed or marked as executed.

- `126_explicit_season_signups.sql`: permanent membership independent of payments; union of confirmed, reviewed signup imports. Payment-only candidates remain available for review.
- `127_season_package_pricing.sql`: opt-in exact package allocation and separate drop-in rates; billing and reports use the shared rate resolver and saved charges.
- `128_session_rate_overrides.sql`: optional member/drop-in prices per session, locked after charges are posted.

Historical backfill: Fall 2026 has 21 members; Summer 2026 has 24; Winter 2027 has zero. Winter memberships must be registered separately. All existing seasons remain in legacy pricing mode, and all existing session overrides are empty. The release does not close seasons, transfer money, or activate package pricing.

## Backup location and recovery verification

The private backup directory on Jahir's Mac is:

```text
/Users/jahir/.local/share/ou-production-releases/2026-12-29T16-37-18.551Z/
```

Files include:

- `database.dump`: full PostgreSQL custom-format archive from a consistent read-only exported snapshot.
- `manifest.json`: archive SHA-256, source schema, application row hashes, account/password hash summary, migration history and storage object count.
- `restore-verification.json`: successful isolated restore verification.
- `migration-rehearsal.json`: successful migration and preservation checks against the restored production data.
- `production-rollback-rehearsal.json`: successful real production transaction rehearsal, rolled back.
- `production-migration-verification.json` and `production-commit.json`: preservation checks and acknowledged commit receipt.
- `production-post-commit-verification.json`: independent read-only checks after commit.

The directory is mode 0700; archive and reports are mode 0600. These contain private production data and must stay outside Git. This is a local backup; move a protected copy to your normal backup storage if you need off-machine recovery.

The archive was listed and fully decoded, then its `public`, `auth`, and `supabase_migrations` schemas/data were restored into an isolated local PostgreSQL runtime. Every application table's count/hash, application schema including function privileges, and account/password hash summary matched the original manifest. Both hosted databases were untouched by this restore. There were zero storage objects, so no storage file bytes needed separate backup.

Managed Supabase service schemas/extensions, service configuration, project secrets and infrastructure were **not** restored in this rehearsal. Recovering a hosted project requires a compatible Supabase environment and its managed service bootstrap. The PostgreSQL archive is not a replacement for project configuration or platform recovery procedures.

### If a migration fails before commit

The runner applies all migrations inside one transaction, checks preservation before committing, and rolls back on SQL/check failures. Do not manually restore over a running production database merely because the runner reported a connection error: a dropped connection during COMMIT can leave its outcome uncertain. Check migration history and the commit receipt first:

```sql
select version, name
from supabase_migrations.schema_migrations
where version in ('126', '127', '128')
order by version;
```

If none committed, the previous production schema/data remain in place. If all three committed, verify rather than replay. Do not reverse an already-used release without reviewing new memberships, posted charges and any later payments.

### Recheck the archive or rehearse recovery

Run from the repository with Node available. These commands do not write to either hosted database:

```sh
/usr/local/opt/libpq@17/bin/pg_restore --list \
  /Users/jahir/.local/share/ou-production-releases/2026-12-29T16-37-18.551Z/database.dump

node node_modules/tsx/dist/cli.mjs scripts/production/rehearse-season-release.ts \
  /Users/jahir/.local/share/ou-production-releases/2026-12-29T16-37-18.551Z
```

The rehearsal verifies the archive checksum, restores application and Auth data locally, verifies hashes/schema, and rehearses the three migrations. It uses the PostgreSQL 17 `pg_restore` client and the repository's PGlite dependency. Private verification reports are rewritten in the backup directory. Credentials are unnecessary for the isolated rehearsal. For a real disaster recovery, first provision an isolated compatible Supabase target, restore and verify there, disable outbound integrations, and only switch application traffic after validation. Do not use development as that recovery target.

## Validation results

- Production build and TypeScript check passed.
- Full automated suite: **713 tests; 696 passed, 17 failed**. All 17 failure identities match a run on untouched `main`; there are no new failures from this release. Existing failures affect demo/maintenance expectations, performance and nominations expectations, organization refresh, session sharing and team builder tests. The full suite is not green.
- Focused signup/pricing/billing/migration tests: **50 passed**, including 29 SQL integration cases.
- All repository pgTAP SQL test files passed against production: **19 assertions** across scheduler, public performance RPC and tenant isolation. Every test transaction rolled back its fixtures and extension setup.
- Restore, local migration, production rollback rehearsal and final production preservation checks passed.
- All 66 pre-existing application tables were preserved during migration, including financial and sports records. Original audit records were preserved; later membership changes can add new audit entries.
- Finance dashboards, player balances, payment/statistics summaries, public player reports, dated cash reports and performance outputs were unchanged across all three seasons.
- An independent read-only post-commit check passed. Existing attendance rates still resolve to the original legacy prices. The package allocator totals exactly $77 across nine sessions.

Release scripts:

- `scripts/production/rehearse-season-release.ts`: offline restore and upgrade rehearsal.
- `scripts/production/apply-season-release.ts`: production identity, archive integrity, restore proof, unchanged schema/business records, transaction locks and preservation gates. Without `--apply`, it deliberately rolls back. Do not rerun after successful commit.
- `scripts/production/verify-season-release.ts`: independent read-only post-commit checks.
- `scripts/production/test-season-release-db.ts`: repository pgTAP tests with unconditional rollback of fixtures.

Next operations are covered in [the season rollover guide](season-rollover-2026-2027.md).
