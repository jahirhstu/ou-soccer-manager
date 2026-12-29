# Session-specific member and drop-in prices

Migration: `supabase/migrations/128_session_rate_overrides.sql`. Deploy it before deploying the matching application. It adds nullable session fields; it does not change any existing price or posted fee.

## Create a session

1. Open **Sessions → New session** and choose the season and date.
2. For a package season, select the appropriate package session number or create dates chronologically for automatic numbering.
3. Under **Prices for this session (optional)**, enter **Member price override**, **Drop-in price override**, or both.
4. Leave a field blank to use the normal rate for that group. Enter `0` to make that group's fee free. Only nonnegative amounts with at most two decimal places are accepted.
5. Save the session. Its detail/list price displays both resolved rates and identifies a session override.
6. Review the amounts before importing attendance or posting the first fees. Overrides lock once any charge exists for that session.

To give everyone the same special price, enter the same amount in both override fields.

These fields work in both legacy and package-priced seasons. The old single legacy session-price field continues to provide the common default in legacy seasons; it is ignored by package seasons. An explicit member/drop-in override has precedence over that common legacy default as well.

## Example: Winter's $77 package and $10 drop-in rate

For package slot 1, the normal member fee is $8.56:

| Member override | Drop-in override | Member charged | Drop-in charged |
|---|---|---:|---:|
| Blank | Blank | $8.56 | $10.00 |
| $7.00 | $12.00 | $7.00 | $12.00 |
| $7.00 | Blank | $7.00 | $10.00 |
| Blank | $12.00 | $8.56 | $12.00 |
| $0.00 | $0.00 | $0.00 | $0.00 |

An override changes that session only. Other package slots keep their existing allocation; they are **not rebalanced** to restore the original package total. For example, changing slot 1's member fee from $8.56 to $7 makes nine-session member charges total $75.44 instead of $77, assuming no other changes. Use this only when that change is intended.

Eligibility still comes from the player's signup for this season on the session date. A carried balance or payment alone does not make the player a season member.

## Imports, billing and reports

- Manual WhatsApp review includes the two override fields and previews each player's selected fee. Existing posted fees show their saved amount; fields are disabled once fees exist.
- Scheduled imports retain overrides already configured on the session. They do not infer new overrides from prose or overwrite them with a general message price.
- Manual billing and mobile attendance/completion use the same rates.
- Posted fee snapshots and approved waivers stay unchanged on retries and later membership changes. Different rates do not create duplicate payments or session fees.
- Player credit/debt, public reports, financial current/projected balances and charge CSV amounts use the actual charge. A fee funded by existing credit is not new cash received.
- Override changes are audited. To correct an already-posted mistake, reconcile the affected fees through a reviewed correction; do not bypass the lock or delete one side of linked financial records.

## Development verification

Migration 128 was applied to development project `vnmloamscqaqmagimfmz` on 2026-12-29.
The executor rejected production before connecting, verified the existing resolver definitions against
migration 127, and compared original data inside the migration transaction. An independent read-only
comparison confirmed that existing balances, dashboard figures, public/dated financial reports and
performance outputs were unchanged. No production migration or data sync was performed.

Local checks cover creation-time overrides, both pricing modes, partial/zero overrides, locked posted
fees, inferred payments, import retries, mobile billing and public displays. The full regression run
retains the same 17 pre-existing failures reproduced on main; no new failing cases were found.
