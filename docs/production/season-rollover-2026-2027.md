# Production runbook: Fall 2026 → Winter 2027 → Summer 2027

Use this guide to close Fall for new activity, operate Winter, and give the original Fall signup players first opportunity to join Summer. It follows the application implemented on `develop`; production must have the matching schema and website release before using the new signup/pricing screens.

This is an operator guide, not an executed production rollover. All amounts in the worked example are illustrative, not current production balances.

## 1. Establish the production starting point

1. Open the production website and select the correct organization and soccer program. Use an organization admin account with program finance access.
2. Confirm the database project is **production: `uqntqbcimkyoiptvtrem`**. Development is `vnmloamscqaqmagimfmz`; success in development does not upgrade production.
3. Have the reviewed production schema/code release completed first. This includes the prerequisites for migrations 126–127, those migrations, migration 128 for the current session-price override interface, and the matching website. The current website needs migration 128 even when override fields are left blank. The new migrations are [126: explicit season signups](../../supabase/migrations/126_explicit_season_signups.sql) and [127: package pricing](../../supabase/migrations/127_season_package_pricing.sql).
4. Do **not** use `scripts/development/01_main_121_125.sql` or `02_season_signups_126_127.sql` as production deployment scripts. Those bundles were prepared for the inspected development baseline. Do not replay older migrations merely because history has gaps. Production schema/history inspection is a separate release step.
5. In **Seasons**, open Fall 2026 and verify the **Season signups** section contains the reviewed historical roster. Membership must come from `season_signups`, not payments or remaining credit.
6. Find the existing **Winter 2027** draft before creating anything. A Winter draft existed in the earlier production inspection; recheck the live list and reuse it if present. Do not create a duplicate season.
7. Fill in this worksheet using the actual records:

| Item | Record before starting |
|---|---|
| Organization / program | Names and UUIDs |
| Fall 2026 | UUID; original start/end dates |
| Winter 2027 | UUID; January 3–March 28, 2027; 9 booked sessions |
| Actual rollover date | Date you perform the transfers, in America/Toronto |
| Final Fall session | Actual final session before Winter |
| Fall closing figures | Player credit total, amount owing, refunds due, club cash allocation, current club balance, projected surplus |
| Fall priority roster | Exported player UUIDs/names and signup/cancellation dates |
| Summer 2027 | Create later; agreed April start, end, session count, rates, capacity |

Use Appendix A to check IDs and feature readiness. Record the financial figures from the production dashboard and **Reports → Finances** using the same as-of date. Export **Reports → Payments** filtered to Fall; the CSV contains all filtered rows, not just the visible page.

### The three things being carried forward are separate

| Item | How to preserve/move it |
|---|---|
| Player money | Carry each player's credit or amount owing into the next season. |
| Club funds | Carry the source season's remaining club balance separately, after moving player balances. |
| Signup history | Keep Fall's signup rows permanently; create new Winter/Summer signup rows only for confirmed signups. |

A balance transfer never creates membership. Membership never creates a payment. A season status change does neither.

## 2. Pause Fall activity and reconcile its final sessions

1. In **Communications → Signup imports**, disable the Fall import schedule and save it. Also review any other scheduled messages or processes that still target Fall.
2. Check queued, reading, or review-needed Fall import runs. Finish legitimate final-session work before proceeding. Do not let a pending run create another Fall charge after the closing figures have been agreed.
3. Complete the real final Fall session: correct attendance, replacements, charges and waivers, then mark it completed. Keep real historical sessions, goals, assists and match results in Fall.
4. Run Appendix B. There must be no unfinished Fall sessions or unresolved future posted fees before moving its full remaining balance.
5. Agree that unplayed April activity will be organized under **Summer 2027**, rather than reactivating Fall in April. Keep the original Fall roster as the priority reference.
6. If April sessions exist only as plans, create them under Summer when its schedule is agreed. If Fall already contains future session rows with attendance, fees, payments, expenses, teams or scores, reconcile/reschedule them explicitly before closing. Do not change their `season_id` directly: related financial and sporting records would also need reconciliation. The current website has no complete automatic session-migration workflow.
7. Settle outstanding refunds or document and resolve the obligation before closure. Refund-due records are not automatically moved by credit/debt carry-forward.
8. Assign unallocated program expenses to their proper season. Review venue prepayments and April bookings: a paid expense must not be entered a second time in Summer. Any correction to an already assigned expense needs an audited, reviewed adjustment; the carry-forward forms do not reclassify it.
9. Refresh the Fall dashboard, payment report and financial report. Use the same as-of date; resolve any displayed dashboard/report discrepancy, future-dated payment or backdated adjustment before closing. Save the final pre-transfer figures and the original signup roster.

Do **not** click **Cancel signup** for every Fall member to close the season. That button cancels an individual membership from a date; it is not the season closure control. Preserve real individual cancellations, but do not manufacture cancellations for the rollover.

This guide assumes remaining Fall credit is available to spend in Winter. Spending it in Winter reduces what will reach Summer. Historical Fall membership preserves signup priority, not a second copy of the money or an automatic promise of additional free April sessions.

## 3. Prepare Winter before any session charge is posted

1. Open the existing Winter draft. If it is missing, use **Seasons → New season** in the same program and create it as **Draft**.
2. Confirm the name and dates: **Winter 2027**, **2027-01-03** to **2027-03-28**. Confirm **9** planned sessions.
3. For a newly created draft, enter **$8.60** in the required legacy **Price per session** field only as the initial draft value. If reusing the existing draft, leave that field unchanged. It is not the final package configuration: complete the next steps before importing/completing any session. Package mode will use $8.56/$8.55 for members and $10 for drop-ins instead.
4. Open Winter's detail page → **Member package and drop-in pricing**. Enter:

| Setting | Value |
|---|---:|
| Member package total | $77.00 |
| Package sessions | 9 |
| Drop-in per session | $10.00 |

5. Click **Configure package pricing**. Verify the allocation displayed on the page: **five charges of $8.56 and four of $8.55 = $77.00**. Leave the optional per-session member/drop-in override fields blank unless an exception is intended: an override can change the season total, and other slots are not rebalanced. See [session-specific prices](../session-rate-overrides.md) for examples.
6. Confirm the actual nine booked dates. January 3–March 28 contains **13 Sundays**, so nine planned sessions does not mean every Sunday in that period. Do not invent dates or create four extra sessions.
7. Create/import sessions in chronological order for automatic package numbering, or choose an explicit unused **Package session number**. Slots 1–5 use $8.56; slots 6–9 use $8.55. A rescheduled uncharged session keeps its agreed slot; resolve cancellations and slot reuse deliberately.

The **16 expected Winter members** are the signup roster count, not the package-session divisor. $77 is divided across **9 sessions**, not 16 players.

If configuration reports that pricing is locked because charges already exist, stop and reconcile those charges first. Do not bypass the guard with direct updates to pricing fields. A generic legacy session-price override does not override package pricing.

## 4. Add the actual Winter season signups

Use either method below. Membership is independent of how the player funds their attendance.

### Method A — individual signups

1. On Winter's detail page → **Season signups**, select a confirmed Winter player.
2. Set **Member from** to **2027-01-03** for a full-season signup. Use the agreed later effective date for a late joiner.
3. Click **Save signup**.
4. Repeat for the reviewed Winter roster, expected to contain 16 players if that remains the agreed list.
5. Verify each name/UUID and effective date. Someone carrying Fall credit but not signing up for Winter must remain a Winter nonmember.

### Method B — a reviewed season-signup import

1. Open **WhatsApp import** and select the existing Winter season.
2. Parse the season signup roster. Confirm the detected type is **season_signup**, not a weekly **session_update**.
3. Review every identity, including duplicate/similar names. Confirm only the people who actually signed up.
4. Do not attach an ordinary weekly session or invent attendance for the whole season.
5. Do not label a player **Paid** unless new money was actually received. Carried credit will be moved separately.
6. Confirm the import, then verify Winter's **Season signups** table. Repeated imports are additive; an omitted name does not cancel membership, and importing again does not reactivate a cancelled signup.

Use **Member from** for eligibility start. The date under **Manage** is only a proposed cancellation date until **Cancel signup** is clicked. Eligibility ends on the saved cancellation date, not the following day. Already-posted charges, including upcoming ones, do not automatically change after cancellation.

The scheduled importer requires at least one signup eligible on the target session date. If the season intentionally has no eligible members, use a reviewed manual import rather than assuming an empty membership scope will run automatically.

## 5. Carry Fall player balances into Winter

Do this for **all players with balances**, including drop-ins and inactive players, not just the Fall or Winter members.

1. Open **Payments → Carry forward balance** (`/payments/carry-forward`).
2. Under **Player and source season**, choose the correct player and **Fall 2026**. Verify the UUID prefix if names are similar.
3. Explicitly select **Winter 2027** under **Destination season**; do not accept an unrelated default.
4. The form identifies **Credit** or **Amount owing**. Enter the full available source amount for this rollover.
5. Enter the actual transfer date and a note such as `Fall 2026 closing balance → Winter 2027`.
6. Review the displayed source/destination balances after transfer, then click **Carry forward balance**.
7. Confirm success and refresh the report before proceeding to the next player. Reopen the form for the next operation; do not reuse an old browser submission for a different transfer.
8. Repeat until Fall has **zero remaining player credit and zero amount owing**. Use Appendix C to find any rows that remain.

Dates cannot be in the future. You can perform the rollover after the final Fall game, before January 3, using the actual date of the transfer; membership can still start January 3.

Carry forward **dollars**, not the old season's `remaining_sessions` count. Different rates mean the same dollar balance may fund a different number of sessions.

Do not record transferred credit as a new Winter payment. A real new deposit is recorded once, separately, against Winter. Saving a Winter signup does not immediately deduct $77 or reserve a package amount. Eligible session charges consume the balance as they are posted; existing credit can fund them. Agree and record any genuinely new contribution you require without fabricating a second receipt for old funds.

During this stage the season-level club figures can look temporarily distorted because player obligations have moved but club funds have not. Finish step 6 before treating the destination's club balance as the completed rollover result.

## 6. Carry the club's remaining Fall funds into Winter

1. Confirm all Fall player transfers are finished and refresh **Dashboard**, explicitly selecting **Fall 2026**.
2. Find **Carry club balance forward**. Its available amount is calculated from the refreshed source figures. Unallocated expenses must already be resolved.
3. Select **Winter 2027** as the destination. It must be a later-starting season in the same program.
4. Carry the full remaining amount shown after the player transfers. For a negative amount the form presents **Loss to carry** and records the corresponding signed allocation.
5. Use the same actual rollover date and add a descriptive note. Confirm that this is a carry-forward, then submit.
6. Verify Fall's remaining club balance is zero and Winter received the allocation. Retain the transfer history entry.

Transfer the amount shown **after moving player credit**, not the old pre-transfer surplus. Example: Fall holds $100 and owes players $60 of unused credit. Its initial surplus is $40. After moving that $60 player credit to Winter, move the **$100 cash allocation** to Winter as well; Winter then holds $100 against $60 credit, leaving the same $40 surplus. Moving only $40 would leave the player credit incompletely backed in Winter.

This records an internal season allocation. It does not send a bank transfer, receive new money, or create an expense. Do not also enter a payment/expense for it. In the financial report, **All seasons** excludes internal season allocations from club-wide cash movements.

There is no single transaction covering the whole UI rollover. Each player transfer and the club transfer is a separate operation. Keep the schedules paused and finish the reconciliation before resuming imports.

## 7. Archive Fall and make Winter active

1. Confirm Fall has no unfinished sessions, player credit, amount owing, refunds due, unassigned expenses, or remaining club balance.
2. Confirm the Fall signup roster is still present. A zero balance must not remove membership history.
3. The current website has no existing-season edit/archive button. Use the guarded **status-only SQL in Appendix E** in the production SQL Editor after filling in the exact source/destination UUIDs. It checks the closing conditions, archives Fall, makes Winter active, and records audit entries.
4. Keep Fall's original date range and recorded sessions as historical information. The SQL does not shorten its original end date or rewrite its past schedule. Record the separate operational cutover in the audit note; the agreed April activity belongs to Summer under this guide.
5. Refresh **Seasons**, **Dashboard**, and the public report. Winter should be the only active season in this program; Fall should be archived and still selectable for historical reporting.
6. In **Communications → Signup imports**, create/select a Winter schedule with the correct group, capacity and timezone. Keep Fall's schedule disabled. Review other communications for hard-coded old season details.
7. Run the first Winter signup manually/review its draft before enabling unattended operation. Confirm the target is Winter, the nine-slot plan is correct, members receive $8.56/$8.55 as applicable, nonmembers receive $10, and waitlisted players have no charge.
8. Compare **Session charges by rate**, the affected player balances, and the financial report. Then enable the reviewed Winter schedule.

`archived` is a status/default-selection change, **not a database write lock**. It does not stop a mistaken manual import, payment or still-enabled schedule from targeting Fall. Keep selecting the correct season and keep the Fall schedule disabled. Any later genuine Fall correction must be reviewed, then its resulting balance carried forward again; never delete one side of a transfer pair.

## 8. Invite the original Fall members to Summer 2027

Start this preparation before Winter ends; leave Winter active until its final reconciliation.

1. Use **Seasons → Fall 2026 → Season signups** or Appendix D to retrieve the **original Fall roster**. Do not derive it from Winter signups, a positive balance, or current payment records.
2. Export the roster with player IDs and cancellation dates. Include cancelled historical signups in the review list so their history is visible; decide explicitly whether a cancellation affects your invitation policy.
3. Give these Fall players the first invitation opportunity for Summer. Choose and communicate a response deadline and capacity. Track `invited / confirmed / declined / no response` in a separate operator list; the application does not yet implement an invitation queue or historical-season priority window.
4. A Fall member who skipped Winter or has zero credit must still appear on the Fall reference list. Conversely, Winter membership or carried credit alone does not establish Fall priority.
5. Create/reuse **Summer 2027** as a **Draft**, in the same program, with the agreed April start, real booked dates, end date, capacity, package/session count and prices. Do not invent a Summer fee from the Winter package.
6. Configure Summer's package/drop-in prices before posting any Summer session charges, or deliberately keep its existing single-rate pricing if that is the agreed policy.
7. For each confirmed returning Fall player, create a **new Summer signup** with **Member from** equal to Summer's first eligible date. Use the same existing player ID. Leave Fall's and Winter's signup rows intact.
8. If that player already has a Summer signup, inspect its effective/cancellation dates before saving again; do not unintentionally reactivate or overwrite it.
9. After the Fall-priority deadline, admit other confirmed players up to the agreed capacity and add their Summer signup records. Do not register everyone automatically just because they were a Fall member.

“Resume Fall players” means **new confirmed Summer memberships linked to the same players**, not reopening Fall or extending an old membership into another season. Archived Fall history remains the evidence for the invitations.

Summer's weekly importer prioritizes eligible **Summer** signups. It does not automatically read Fall history to reserve weekly places. A Fall player who has not accepted a Summer signup is not automatically entitled to Summer member pricing or weekly member priority.

## 9. Close Winter and transfer its remaining balances to Summer

1. Disable the Winter signup import schedule and resolve pending runs after its last real session.
2. Reconcile the final Winter attendance, all posted fees/waivers, refunds, expenses and venue prepayments. Resolve any future Winter charges before carrying the full balance.
3. Save the closing Winter reports. Summer should already exist as a draft; confirm its UUID.
4. Repeat **step 5** for every player with Winter credit or debt, selecting **Winter → Summer**. Include nonmembers and players who are not signing up for Summer so their monetary obligations are not lost. Carrying their balance does not enroll them.
5. Repeat **step 6** for club funds, selecting **Winter → Summer** and using the refreshed amount after player transfers.
6. Verify Winter's remaining player balances/refunds and club balance are zero. Refresh Summer and confirm the amounts arrived.
7. Reuse Appendix E with **Winter as source and Summer as destination** to archive Winter and activate Summer. Do not edit Fall's archived membership records.
8. Point the reviewed signup schedule and messages to Summer, confirm the correct Summer roster/rates on a manual run, then enable the schedule.

Do not transfer Fall's original balances again. They were moved into Winter already; only Winter's actual remaining amounts go to Summer.

## Worked example: funds and memberships across the three seasons

Assume all listed sessions are completed and no future charges remain at each closing snapshot. Summer prices have not yet been chosen.

| Player | Fall closing balance/history | Winter membership and activity | Balance carried into Summer | Summer membership decision |
|---|---|---|---:|---|
| A | $100 credit; Fall signup | Confirms Winter signup; attends all 9 member sessions, charged $77 total | $23 credit | Receives Fall-priority invitation; add a new Summer signup only if accepted |
| B | $50 credit; Fall signup | Does not sign up for Winter; attends 3 drop-ins at $10 | $20 credit | Still receives Fall-priority invitation despite skipping Winter membership |
| C | $10 owing; no Fall signup | Debt is carried to Winter; no new activity/payment | $10 owing | Carry debt to Summer; neither debt nor a balance transfer grants membership |

Suppose Fall's closing club cash allocation is $180. Winter receives the $180 club allocation and the player balances above, receives no new cash, and later pays $80 of venue expenses:

| Measure | Winter opening after Fall → Winter transfers | Winter closing before rollover = Summer opening after rollover |
|---|---:|---:|
| New cash collected in Winter | $0 | $0 |
| Club cash allocation | $180 | $100 |
| Unused player credit | $150 | $43 |
| Player amounts owing, shown separately | $10 | $10 |
| Current club balance: cash minus unused credit | $30 | $57 |
| Projected club surplus, with no upcoming fees left | $30 | $57 |

Winter consumed $107 of prepaid player funds and spent $80: a $27 increase in available club funds, added to the $30 opening amount. The $180 carry-forward is not Winter income. The $10 debt is not cash and is not added to the displayed available funds. Future expenses and uncollected amounts mean available/projected balances should not be described as guaranteed net profit.

After the full Winter → Summer rollover, Winter itself has zero remaining credit, debt and club allocation. The $100 cash allocation, $43 credit and $10 owing in the example now belong to Summer; Winter's historical payments, expenses and sessions remain recorded.

Actual **signup collected** and **drop-in collected** dashboard categories still classify cash receipts by whether a payment links to a session. They are not the membership list and do not include carried credit. Use **Season signups** for membership and **Session charges by rate** for pricing classification.

## Final sign-off

Record the actual transfer date, season UUIDs, closing report exports, signup roster counts, and transfer references. Confirm:

- Source player credit, owing, refunds due, unfinished sessions and remaining club funds are reconciled to zero.
- Destination contains the transferred funds and the correct separately confirmed signup roster.
- Club-wide cash is unchanged by internal carry-forwards; only real payments, refunds and expenses change it.
- Historical Fall sessions, goals, assists, match results and membership rows remain in Fall.
- Exactly the intended next season is active, and schedules explicitly target it.
- No signup or balance was copied twice; individual cancellations did not erase history.

## Appendix A — read-only readiness and season IDs

Run in the **production** SQL Editor. These queries do not change anything.

```sql
SELECT
  to_regclass('public.season_signups') AS signup_table,
  to_regprocedure('public.configure_season_package(uuid,numeric,integer,numeric)') AS package_configuration;

SELECT version, name
FROM supabase_migrations.schema_migrations
WHERE version IN ('126', '127')
ORDER BY version;

SELECT id, organization_id, program_id, name, status,
       start_date, end_date, total_planned_sessions
FROM public.seasons
ORDER BY program_id, start_date;
```

If the feature objects are missing or history conflicts with the live schema, complete the production release inspection first. Do not start the rollover by running a development-only bundle.

## Appendix B — read-only unresolved Fall sessions and future charges

Replace `FALL_SEASON_UUID` with the actual Fall ID.

```sql
SELECT s.id, s.session_date, s.name, s.status,
       (SELECT COUNT(*) FROM public.attendance a WHERE a.session_id = s.id) AS attendance_rows,
       (SELECT COUNT(*) FROM public.session_player_charges c WHERE c.session_id = s.id) AS charge_rows,
       (SELECT COALESCE(SUM(c.amount), 0)
        FROM public.session_player_charges c WHERE c.session_id = s.id) AS posted_charge_amount
FROM public.sessions s
WHERE s.season_id = 'FALL_SEASON_UUID'::uuid
  AND (s.status NOT IN ('completed', 'cancelled')
       OR s.session_date >= (NOW() AT TIME ZONE 'America/Toronto')::date)
ORDER BY s.session_date;
```

Review each row. `scheduled` is not automatically changed to `completed` just because its date has passed. Posted future charges can already reduce the balance offered by the carry-forward form.

## Appendix C — read-only player balances and remaining obligations

Use this before and after player transfers. Replace the source ID with Winter's ID for the second rollover.

```sql
SELECT player_id, player_name, credit_amount, owes_money, refund_due_amount
FROM public.player_season_payment_summary
WHERE season_id = 'SOURCE_SEASON_UUID'::uuid
  AND (credit_amount <> 0 OR owes_money <> 0 OR refund_due_amount <> 0)
ORDER BY player_name, player_id;
```

Before rollover this is the work list. After a fully reconciled rollover it should return no rows. The transfer forms do not automatically move refund-due markers.

## Appendix D — read-only original Fall priority roster

This deliberately includes historical cancellations for review. Credit and Winter participation do not filter it.

```sql
SELECT p.id AS player_id, p.display_name,
       m.effective_from AS fall_member_from,
       m.cancelled_on AS fall_cancelled_from,
       m.source
FROM public.season_signups m
JOIN public.players p ON p.id = m.player_id
WHERE m.season_id = 'FALL_SEASON_UUID'::uuid
ORDER BY p.display_name, p.id;
```

Use this list for invitations. Add confirmed people through Summer's **Season signups** form or a reviewed Summer season-signup import; this query does not enroll anybody.

## Appendix E — guarded status change after balances are reconciled

This is the **only mutating SQL block in this guide**. It does not move money or create memberships. Run it only after completing the UI transfers and checks above. Replace the three marked values. The note should identify the operator and the actual rollover date. For the second rollover substitute Winter/Summer UUIDs.

It preserves the original season date ranges. It refuses closure if player obligations, unfinished sessions, unallocated expenses, or the dashboard-style cash allocation remain. It records one audit entry per changed season.

```sql
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $rollover$
DECLARE
  v_source_id uuid := 'SOURCE_SEASON_UUID'::uuid;
  v_destination_id uuid := 'DESTINATION_SEASON_UUID'::uuid;
  v_operator_note text := 'OPERATOR NAME — actual rollover date — reports reconciled';
  v_source public.seasons%ROWTYPE;
  v_destination public.seasons%ROWTYPE;
  v_cash numeric;
BEGIN
  IF v_operator_note LIKE 'OPERATOR NAME%' THEN
    RAISE EXCEPTION 'Replace the operator note with your name and the actual rollover date';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('season-operational-rollover'));
  LOCK TABLE public.seasons, public.sessions, public.players, public.payments,
    public.ledger_entries, public.session_player_charges, public.attendance,
    public.club_expenses, public.club_balance_transfers IN SHARE ROW EXCLUSIVE MODE;

  SELECT * INTO v_source FROM public.seasons WHERE id = v_source_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source season not found'; END IF;
  SELECT * INTO v_destination FROM public.seasons WHERE id = v_destination_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Destination season not found'; END IF;

  IF v_source.id = v_destination.id
     OR v_source.organization_id IS DISTINCT FROM v_destination.organization_id
     OR v_source.program_id IS NULL
     OR v_source.program_id IS DISTINCT FROM v_destination.program_id
     OR v_source.start_date IS NULL OR v_destination.start_date IS NULL
     OR v_destination.start_date <= v_source.start_date THEN
    RAISE EXCEPTION 'Choose a later season in the same organization and program';
  END IF;
  IF v_source.status <> 'active' OR v_destination.status NOT IN ('draft', 'active') THEN
    RAISE EXCEPTION 'Expected an active source and draft/active destination; inspect current statuses';
  END IF;
  IF EXISTS (SELECT 1 FROM public.seasons
             WHERE program_id = v_source.program_id AND status = 'active'
               AND id NOT IN (v_source_id, v_destination_id)) THEN
    RAISE EXCEPTION 'Another season is active in this program';
  END IF;
  IF EXISTS (SELECT 1 FROM public.sessions WHERE season_id = v_source_id
             AND status NOT IN ('completed', 'cancelled')) THEN
    RAISE EXCEPTION 'Finish reconciling source sessions before closure';
  END IF;
  IF EXISTS (SELECT 1 FROM public.sessions s
             WHERE s.season_id = v_source_id
               AND s.session_date > (NOW() AT TIME ZONE 'America/Toronto')::date
               AND (s.status <> 'cancelled' OR EXISTS (
                 SELECT 1 FROM public.session_player_charges c WHERE c.session_id = s.id))) THEN
    RAISE EXCEPTION 'Future source sessions or posted charges still require reconciliation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.player_season_payment_summary
             WHERE season_id = v_source_id
               AND (credit_amount <> 0 OR owes_money <> 0 OR refund_due_amount <> 0)) THEN
    RAISE EXCEPTION 'Source player credit, owing or refunds remain';
  END IF;
  IF EXISTS (SELECT 1 FROM public.club_expenses
             WHERE organization_id = v_source.organization_id
               AND program_id = v_source.program_id AND season_id IS NULL) THEN
    RAISE EXCEPTION 'Assign unallocated program expenses first';
  END IF;

  -- Same cash allocation used by the season dashboard; credits are already zero.
  SELECT
    COALESCE((SELECT SUM(amount) FROM public.payments
              WHERE season_id = v_source_id AND amount > 0), 0)
    - COALESCE((SELECT SUM(amount) FROM public.club_expenses
                WHERE season_id = v_source_id), 0)
    - COALESCE((SELECT SUM(amount) FROM public.ledger_entries
                WHERE season_id = v_source_id AND type = 'refund_paid'), 0)
    + COALESCE((SELECT SUM(amount) FROM public.club_balance_transfers
                WHERE destination_season_id = v_source_id), 0)
    - COALESCE((SELECT SUM(amount) FROM public.club_balance_transfers
                WHERE source_season_id = v_source_id), 0)
  INTO v_cash;
  IF ROUND(v_cash, 2) <> 0 THEN
    RAISE EXCEPTION 'Source club allocation remains: %. Carry club funds before closure.', v_cash;
  END IF;

  UPDATE public.seasons SET status = 'archived' WHERE id = v_source_id;
  UPDATE public.seasons SET status = 'active' WHERE id = v_destination_id;

  INSERT INTO public.audit_logs
    (organization_id, actor_id, action, entity_type, entity_id, old_data, new_data)
  VALUES
    (v_source.organization_id, auth.uid(), 'season_rollover_status_changed', 'seasons', v_source_id,
     to_jsonb(v_source), jsonb_build_object('status', 'archived', 'destination_season_id', v_destination_id,
       'operator_note', v_operator_note)),
    (v_destination.organization_id, auth.uid(), 'season_rollover_status_changed', 'seasons', v_destination_id,
     to_jsonb(v_destination), jsonb_build_object('status', 'active', 'source_season_id', v_source_id,
       'operator_note', v_operator_note));
END;
$rollover$;
COMMIT;
```

`auth.uid()` can be null in the SQL Editor; the explicit operator note identifies the manual operation. If a guard fails, the status changes are not committed. If the editor session remains in an aborted transaction, run `ROLLBACK;`, fix the underlying issue through the appropriate workflow, and rerun the whole block. Do not remove the guard to force closure.

After success, rerun Appendix A's season query and Appendix C. Confirm the intended destination is active, the source is archived, and the historical Fall roster is still present.
