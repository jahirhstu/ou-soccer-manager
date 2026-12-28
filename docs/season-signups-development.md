# Season signups and package pricing: development release

Implemented on `develop`; `origin/main` was fast-forwarded into it at `ed075da`.
Production is not changed by this feature or its tests.

## Development execution completed — 2026-12-28

Both SQL Editor bundles were committed to development project `vnmloamscqaqmagimfmz`.
The executor checked the API project ref and database host/username against that exact development
ref and rejected the production ref/connection before opening a connection. No production connection
was opened. Execution omitted a database backup at the user's explicit request.

- Stage 1 recorded migrations 121–125; stage 2 recorded 126–127.
- Signup backfill created 21 Fall 2026 records and 24 Summer 2026 records.
- Original financial/sports row checksums, player balances, stats and performance ratings matched after each stage.
- An independent read-only comparison after stage 2 confirmed dashboard figures, dated financial ledger,
  public reports, balances, and performance outputs were unchanged from the post-stage-1 baseline.
- Existing Summer/Fall seasons retain legacy pricing. Winter is not present in development and was not
  created or configured by these scripts.
- Older pre-existing migration-history gaps were not fabricated or rewritten. These bundles record only
  the migrations they execute. Future use of the strict migration runner still requires reviewing those gaps.

Do not rerun the bundles against this now-upgraded development database. Their guards reject a repeat.
Winter setup, authenticated browser acceptance testing, and production release remain separate steps.

## Copy-paste SQL Editor scripts

Development connectivity was restored and inspected on 2026-12-28. The running cash report
matches migration 120, while migration history only records through 101 plus 115–117.
Several older schema changes are present without history; these scripts do not fabricate those records.

Select development project `vnmloamscqaqmagimfmz`, back it up, then copy and run each entire file in order:

1. `scripts/development/01_main_121_125.sql`: running cash ledger and current main features.
2. `scripts/development/02_season_signups_126_127.sql`: signup membership and package/drop-in pricing.

Both files include BEGIN/COMMIT, preflight guards, locks, migration-history inserts containing the
full source SQL, and checksums of original financial/sports records and player-report outputs.
The second script also validates the first script's recorded migrations. Run once; a repeat or a
changed baseline stops with an error. A successful run ends with verification result tables.
If an error leaves the SQL Editor session in an aborted transaction, run `ROLLBACK;` before retrying.

The two files were tested together against a local database with existing payments and a confirmed
signup roster. No remote migrations were executed during preparation. All existing seasons stay in
legacy pricing mode; the scripts do not create Winter or configure its package automatically.

## Migration order

Main adds these migrations relative to the old develop head:

- `122_batch_session_nominations.sql`
- `123_public_session_nomination_awards.sql`
- `124_whatsapp_server_timing.sql`
- `125_season_position_award_eligibility.sql`

The feature adds:

- `126_explicit_season_signups.sql`: permanent signup records, reviewed historical roster union, future confirmed-import synchronization, payment-only review candidates, RLS/auditing, and report membership cutover.
- `127_season_package_pricing.sql`: opt-in exact-cent packages and drop-in rates, session slots, charge classification, pricing guards, individual-rate financial/report fallbacks, and charge breakdowns.

The initial implementation was blocked by `EAUTHQUERY`; connectivity has since been restored, as noted above.
The saved November inspection ends at 101 and is not reliable evidence of today's pending migrations.
Do not blindly replay old migrations or copy production credentials into development.

After connectivity is restored, inspect and preview using the existing guarded runner:

```sh
pnpm exec tsx scripts/inspect-dev-database.ts
pnpm exec tsx scripts/migrate-development.ts --through=125
```

The preview is authoritative about missing migrations and detects schema/history differences.
Back up development first. Execute using the project ref printed by the inspection:

```sh
pnpm exec tsx scripts/migrate-development.ts --through=125 --execute --backup-confirmed --confirm=DEVELOPMENT_PROJECT_REF:MIGRATE
```

To verify this feature against actual development data, capture a baseline with schema through 125,
then apply 126–127 and compare before changing any signup/pricing configuration:

```sh
pnpm exec tsx scripts/verify-season-signups-preservation.ts baseline /private/tmp/ou-signups-before.json
# Refresh inspection, preview and apply only the feature migrations:
pnpm exec tsx scripts/inspect-dev-database.ts
pnpm exec tsx scripts/migrate-development.ts
pnpm exec tsx scripts/migrate-development.ts --execute --backup-confirmed --confirm=DEVELOPMENT_PROJECT_REF:MIGRATE
pnpm exec tsx scripts/verify-season-signups-preservation.ts compare /private/tmp/ou-signups-before.json
```

If development needs older migrations as well, upgrade through 125 and refresh the inspection first;
do not compare older-main behavior against the feature baseline. The verifier is read-only, rejects
the production target, and checks historical rows, finances, scores, report outputs, and performance.

## Membership and configuration

Open a season detail page to see permanent signups, effective and cancellation dates, import sources,
and season-level payment candidates that were not automatically enrolled. Confirmed roster imports
are additive: omissions never cancel a signup, and reimporting does not reactivate a cancelled one.
Carried credit and payments alone do not create membership. Weekly signup priority uses membership
on the target session date. Existing cash-payment categories are retained independently of membership.

Player detail pages also retain signup history across seasons. Public session lists and session details display member/drop-in prices through the additive `scoped_public_session_rates(text,text)` RPC; existing public session report signatures remain unchanged.

No existing season is automatically switched to package pricing. In Winter's detail page configure:

- Member package: $77
- Package sessions: 9
- Drop-in rate: $10

Slots 1–5 charge members $8.56; slots 6–9 charge $8.55. All nine total exactly $77.
Create/import sessions chronologically for automatic numbering or select an explicit unused slot.
The import preview shows rates and amounts per player. Generic legacy session prices do not override
package pricing. Posted charges retain their selected amount and membership reference. Package
pricing locks after charges are posted; later roster changes do not reprice them.

Missed/nonbillable sessions retain credit under existing attendance rules. A signup does not create a
$77 cash receipt or immediately deduct $77. A late signup receives member rates from its effective date;
it does not automatically incur fees for missed sessions. No-show policy remains the existing policy.

For an uncharged cancelled session, clear its slot through pricing reconfiguration before explicitly
assigning that slot to its replacement. Charged sessions require fee reconciliation before cancellation
or moving slots. This release intentionally rejects silent package changes after charging.

## Reports and validation

Season detail, package-season dashboard, and selected-season financial report show posted charges
by legacy/member/drop-in rate. Charge CSV exports include player, date, slot, classification, gross,
waiver, and net charge. Player balances/public reports use actual charges, with the same resolver for
unposted usage. Cash reports retain their separate cash/current/projected balances.

Local migration tests compare pre/post legacy dashboards, balances, public reports, goals/stats,
performance outputs and original records. Additional cases cover roster unions, unpaid members,
payment-only candidates, import retries, effective dates, exact package allocation, nonmember credit,
rate snapshots, and pricing locks. Tests do not access or mutate production.

The production refresh manifest includes `season_signups`. Refresh fails safely until both source
and target have this table; do not refresh from pre-126 production into feature development.
A full backup includes the new table automatically. Source import IDs are historical provenance,
not cascading foreign keys, so retaining signups does not require retaining import payloads forever.

Development database migration and real-data preservation verification are complete. Winter configuration,
browser acceptance testing, and production release remain pending. The SQL Editor bundles above are retained as release evidence.
Production migration/deployment is a separate release after user acceptance. Season closures and
credit/cash rollovers are not executed by these migrations.

## Local validation results

- Optimized Next.js build and web TypeScript checks passed.
- Match-day/mobile package TypeScript check passed.
- Full regression run: 675 passed, 17 failed. The same 17 failing test names were reproduced
  against an untouched `origin/main` archive with its workspace dependencies linked.
- Existing failures are in demo data, generated development maintenance, performance integration,
  native nomination rules, organization refresh, and older UI expectations; they are not reported as passing.
- The dedicated feature SQL suite passes 19 cases. It verifies preservation after migration 126
  separately, then again after 127, including a historical waived charge and its linked ledger entry.
- Import review tests cover both member/drop-in pricing and the later $8.55 slots. Shared billing tests
  cover mixed rosters, repeat execution, saved rates, inferred payments, and unchanged season configuration.
- Live development migrations and real-data preservation comparison subsequently passed, as recorded above.
  Authenticated browser acceptance testing has not been performed.
