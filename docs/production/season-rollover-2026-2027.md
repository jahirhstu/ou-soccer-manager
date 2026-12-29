# Website checklist: Fall 2026 → Winter 2027 → Summer 2027

Production migrations 126–128 were completed on **December 29, 2026**; see the [release record](2026-12-29-season-pricing-release.md). This checklist covers the operational transition, which is separate from the migration.

Use a production admin account with program finance access. Select the correct organization/program. After every save, refresh **both season views** and record the checks below. Stop if a count or amount differs unexpectedly.

## Record the starting counts

Keep Fall and Winter open in separate tabs. Record these figures for **each season**, with the same report date/filters:

| Check | Where to count/check |
|---|---|
| Signup rows and eligible members | **Seasons → season → Season signups**; count all rows, then members eligible on the first session date separately (check Member from / Cancelled from). |
| Sessions and charged player sessions | Season detail → **Sessions** (count rows/statuses) and **Session charges by rate** (sum Player sessions). |
| Players with credit / owing; dollar totals | **Reports → Payments**, filter season, clear player/session filters, then select **Has credit** / **Owes**. Use the total record count, not just the visible page; export CSV for totals and refund review. |
| Club funds and cash | **Dashboard** and **Reports → Finances**, explicitly selecting each season; also save **All seasons** cash figures. |

Release baseline: **Fall 21 signup rows; Winter 0**. Recheck live data before using these numbers. Expected Winter membership is **16 only if the reviewed roster still agrees**. Record actual starting session and balance counts; do not assume they are zero. Keep the original Fall player list, including cancellations, for Summer invitations.

## Fall → Winter: follow in order

| Step and website operation | Fall validation | Winter validation |
|---|---|---|
| **1. Pause imports.** In **Communications → Signup imports**, disable/save Fall’s schedule. Resolve queued/review-needed runs; keep Winter automation paused during transfers. | Enabled Fall schedules **0**; unresolved Fall runs **0**. Signup/session/charge counts unchanged except reviewed pending work. | Enabled Winter schedules **0** during rollover; signup/session/charge counts unchanged. |
| **2. Finish Fall.** Reconcile final attendance, replacements, fees/waivers, refunds and expenses; complete/cancel sessions appropriately. Resolve future sessions/charges and assign unallocated program expenses. Save closing reports. | Unfinished sessions **0**; unresolved future charges **0**; refunds due **0**; unallocated program expenses **0**. Signup rows stay at the recorded baseline. | Signup/session/charge counts and balances unchanged. Do not duplicate Fall venue prepayments in Winter. |
| **3. Prepare Winter.** Reuse the existing draft; create one via **Seasons → New season** only if missing. Dates **Jan 3–Mar 28, 2027**. In **Member package and drop-in pricing**, enter **$77 / 9 sessions / $10 drop-in**, then **Configure package pricing** before any charges. | Signup/session/charge counts and balances unchanged. | Exactly **1 Winter season**; planned sessions **9**; posted player charges **0** before configuration. Allocation **5 × $8.56 + 4 × $8.55 = $77**. If pricing is locked, reconcile existing charges first. |
| **4. Add confirmed members.** Winter → **Season signups** → select existing player, **Member from Jan 3** (or agreed later date), **Save signup**. Repeat only for confirmed players. Inspect any existing signup before saving. | Signup count stays at baseline (normally **21**); balances and charges unchanged. Never cancel everyone to close Fall. | Each new player adds **1 signup row**; final eligible count matches the reviewed roster (expected **16**). Charges and balances unchanged: signup does not deduct $77. |
| **5. Build the booked schedule.** Create/import only the **9 confirmed dates**, with unique **Package session numbers 1–9**. Leave optional rate overrides blank unless agreed. | Session and charged-player-session counts unchanged. | After each creation: session rows **+1**, no duplicate date/slot; final **9 sessions**. Check any import-generated charges separately. The date range contains 13 Sundays, not 9. |
| **6. Move each player balance.** **Payments → Carry forward balance**: select player, **Fall → Winter**, full credit or owing, actual transfer date and note; review preview, submit, refresh. Include nonmembers/inactive players. | Each full transfer removes **1 player** from the applicable credit/owing work list. Finish with **0 credit players / $0 credit** and **0 owing players / $0 owing**. Signup/session/charge counts unchanged. | Same player’s signed balance increases by exactly the transferred amount; existing debt/credit may offset, so destination player counts need not rise by 1. Signup/session/charge counts unchanged. |
| **7. Move club funds last.** Refresh Fall **Dashboard → Carry club balance forward**; explicitly choose Winter, full refreshed amount (including a loss), actual date, confirm and **Carry forward**. | Remaining club balance **$0**; credit/owing/refund counts remain **0**. Signup/session/charge counts unchanged. | Receives exactly the signed allocation shown in the preview. Signup/session/charge counts unchanged; **All seasons cash unchanged** by both kinds of internal transfer. |

Carry **dollars**, not remaining-session counts. Do not enter carried funds as a new payment or expense. Reopen the transfer form for each operation; retain transfer references. Move the club amount shown **after** player transfers, not the earlier surplus.

## Activate Winter and resume imports

**Administrator step required:** the current website has no existing-season archive/activate control. After the checks above pass, arrange a reviewed status-only change: Fall **archived**, Winter **active**, preserving dates and history. Do not treat the migration as having done this.

In **Seasons**, validate **1 active season** in this program (Winter), Fall archived, and both seasons’ signup/session/charge counts unchanged. Fall must still be selectable in reports with zero remaining obligations and club funds.

Review one Winter import manually before enabling its schedule. For each confirmed run, compare both seasons:

- **Fall:** signup/session/charge counts and zero closing balances unchanged; enabled schedules **0**.
- **Winter:** target date/slot correct; added attendance and charged-player-session counts match reviewed billable players; waitlisted players charged **0**. Eligible members receive **$8.56/$8.55**, nonmembers **$10**. Season signup count stays unchanged for a weekly session import. Verify affected balances and finances, then enable exactly the intended Winter schedule.

Archiving does not prevent later writes. Keep Fall automation disabled and review any later correction before carrying its resulting balance forward.

## Winter → Summer

1. **Prepare Summer before Winter ends:** create/reuse one Summer draft with agreed April dates, capacity, booked sessions and prices. Configure pricing before charges. Validate **1 Summer season**, planned session count matches bookings, and **0 posted charges** before configuration; Winter signup/session/charge counts and balances remain unchanged.
2. **Invite the original Fall roster first:** use Fall’s saved signup list, including players who skipped Winter or have zero credit. Track responses/deadline separately. Add only confirmed Summer members through **Save signup**, using the existing player and Summer effective date. After each save, Summer signup rows **+1** for a new member; Fall and Winter signup counts stay unchanged. At the deadline, invited + not-yet-invited must equal the reviewed Fall priority list; confirmed + declined + no-response must equal invited. Then admit other confirmed players within capacity.
3. **After Winter’s last session, repeat steps 1–7 with Winter as source and Summer as destination**, using Summer’s agreed roster/rates/session count. Apply every two-season count and money check. Transfer only Winter’s actual remaining balances; do not transfer Fall’s original money again.
4. Arrange the same administrator status change, then validate **Winter archived / Summer active / exactly 1 active season**, preserved historical counts, and Winter **0 credit / 0 owing / 0 refunds / $0 club funds**. Review Summer’s first import and counts as above before enabling its schedule; Winter enabled schedules must be **0**.

Keep a dated record of both seasons’ before/after counts, report exports, roster confirmations and transfer references. Membership, player balances and club funds are three separate checks; none creates the others.
