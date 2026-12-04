# BangkaGo — Agent Guide

BangkaGo is a capstone ride-hailing platform for sea travel between Mactan and
Olango, Cebu. Passengers book boat trips; bangkeros (boat operators) receive
the requests in real time. It is a demo app: **every feature must run inside
Expo Go**, on stage, on unreliable venue wifi.

## Expo HAS CHANGED — read the versioned docs

This project is pinned to **Expo SDK 57**. Read the exact versioned docs at
https://docs.expo.dev/versions/v57.0.0/ before writing any code.

Do not upgrade the SDK. The stores' Expo Go ships support for exactly one SDK
at a time (currently 57). Bumping this breaks the presentation phone.

## Authority — read before writing code

- **CLAUDE.md** — the authority for rules, scope, stack constraints, key
  decisions, data-model gotchas, and demo reliability. Follow it. Its rules
  are not repeated here.
- **BANGKAGO_KNOWLEDGE_BASE.md** — ERD, schema knowledge, system decisions.
- **LAUNCH_DEFERRED_FEATURES.txt** — full tracker of everything consciously
  deferred or known-broken. Update it whenever you defer something.
- **Current Development Status** (below) — what changed most recently, what is
  pending, what is next. Check it first; update it in the same commit as any
  push that changes status.

## Verify before you push

```bash
npx tsc --noEmit      # must be clean
npm run lint          # must be 0 errors (warnings are known debt)
npx expo-doctor       # must pass 21/21
```

The eslint `react-hooks/*` compiler rules are demoted to `warn` on purpose
(`eslint.config.js`) — the codebase predates them; the compiler degrades
gracefully. Don't mass-refactor hooks to silence warnings.

## Current Development Status

**Rule: update this section in every push that changes project status.**

- **2026-12-05 — Installable Android APK + public download page + real QR
  (no migration; gates: tsc clean, lint 0 errors / 139 warnings, unit tests
  86/86, edited web scripts pass `node --check`, the QR decoded back to the
  exact URL with `jsqr`).**
  - **Build config:** `eas.json` has one `preview` profile — internal
    distribution, `android.buildType: apk` — and carries the two
    `EXPO_PUBLIC_SUPABASE_*` values. The anon key is already public in
    `web/config.js`; the service-role key is not in the file (checked).
    `.easignore` drops `ml/` (543 MB), `web/`, `docs/`, `tests/`,
    `migrations/`, `supabase/` — the upload is 33.6 MB instead of
    unusable. `app.json`: `android.package` `com.anonymous.bangkago` →
    `com.bangkago.app`, `versionCode: 1`, and the `expo-notifications`
    plugin (the Android 13 permission the app already requests at
    runtime). Project linked to `@insik2/bangkago`.
  - **`docs/index.html` is the download page.** GitHub Pages serves
    `main` / `docs` at `https://incheckk.github.io/base-bangkago/`. One
    self-contained file — inline boat mark, no CDN, no JS, `clamp()`
    type, single 520 px column, 56 px tap target, the three install
    steps and the Android-only note. Its button points at
    `releases/latest/download/bangkago.apk` so the APK never enters git
    history (GitHub blocks files >100 MB and the repo already carries a
    32 MB PDF).
  - **`docs/qr-download.png`** (800×800) encodes that page. It was
    decoded back with `jsqr` rather than eyeballed — a wrong QR on a
    slide is unrecoverable.
  - **The landing page's Join Us QR is the real one now.** It encoded
    `exp://<lan-host>:8081`, so a panellist scanning it got an Expo Go
    dev-server error. `web/config.js` `EXPO_GO_URL` became `DOWNLOAD_URL`
    and `FrontPage/script.js` encodes that instead.
  - **FrontPage lost its CDN.** It still loaded Bootstrap CSS, Bootstrap
    Icons CSS and the Bootstrap bundle from `cdn.jsdelivr.net` while the
    vendored copies sat unused in `web/assets/vendor/`. Offline — i.e.
    venue wifi — the landing page would have rendered unstyled.
  - **Responsive audit:** all 35 real pages carry a viewport meta, and
    the shared theme layer already has 992/768/576/375 tiers with an
    off-canvas sidebar and a hamburger (`admin-theme.js`). Two real gaps
    were fixed: the only two tables without `.table-responsive`
    (`admin-dashboard/port-queues.html` and the coast guard copy), plus
    the viewport on the `web/index.html` redirect stub.
  - **Test repair:** `tests/unit/downpayment-resubmit.test.cjs` was
    already red at HEAD — `downpayment.service.ts` had gained an import
    of `base64ToBytes` from `./documents.service` and the test's stub map
    did not know it. One stub line; 86/86.
  - **Next:** Settings → Pages → *Deploy from a branch* → `main` /
    `/docs`; publish release `v1.0.0` with the asset named exactly
    `bangkago.apk`; scan `docs/qr-download.png` on a real Android phone
    and install. Nothing in the app code or schema changed.

- **2026-11-29 — Advance-booking payment policy, one source of truth
  (migration **103 PENDING — USER MUST RUN, after 101**; gates: tsc
  clean, lint 0 errors / 138 known warnings, unit tests 80/80 (+9
  advance-policy), edited web service and inline page scripts parse;
  expo-doctor not re-run — nothing dependency-related).**
  - **The policy is now written down and enforced in one place:** an
    advance booking (a future Manila sailing date) pays a **deposit** —
    default **50%** of the fare, admin-set **10–50%** — and the
    remainder on board. The deposit is **fully refundable until 24 h
    before sailing** (admin-set **1–168 h**); inside the cutoff, or on
    a no-show, it is **forfeited**. **Same-day trips take no deposit**
    (pay the fare onboard); **rentals always take one** (the charter
    day's local midnight is the cutoff). The gateway still
    auto-confirms; a manually uploaded GCash receipt still needs admin
    review (020).
  - **103 is the single source of truth:** `app_settings`
    `advance_deposit_pct` / `advance_refund_cutoff_hours`, admin-only
    `set_advance_payment_policy(pct, hours)` (validates 0.10–0.50 and
    1–168), and helpers `advance_deposit_amount`, `advance_cutoff_hours`,
    `advance_refund_due`, `advance_rental_refund_due`. `downpayments`
    gains `refund_due`, `forfeited_at`, `forfeit_reason`.
  - **The server refuses to be lied to:** a BEFORE INSERT/UPDATE
    trigger re-prices a deposit to `round(fare × pct)` on insert (and
    only when the amount itself is written, so approvals, refunds and
    payout stamps never re-price a row after a policy change). The
    advance test matches `isAdvanceDate` — `scheduled_date > today`
    (Manila) — so a today-with-date booking pays nothing.
    `cancel_own_booking`, `mark_no_show` and `mark_booker_absent` stamp
    `refund_due` / `forfeited_at` / `forfeit_reason`; a new
    `trg_boat_rentals_cancel_refund` does the same when a charter flips
    to `cancelled`, because the app cancels rentals with a plain
    status update.
  - **One client mirror, every screen:** `utils/advance-policy.ts`
    (`depositAmount`, `remainderAmount`, `sailingDateTime`,
    `refundCutoffPassed`, `refundDue`, `advancePolicyCopy`) and the
    shared `AdvancePaymentPolicyCard`. The passenger flow now reads
    the live share instead of a hardcoded 50%: `payment`, `rental-form`,
    `rental-payment`, `booking/[id]` (cancel/escape dialogs),
    `my-rentals`, `booking-confirmed`, `fares-info`, `book-package`,
    `book-ride` and the bangkero `charter/[id]` close-out. Admin →
    Downpayments gains a deposit/cutoff editor and shows a forfeited
    row or the refund owed; the web console reads the same two keys and
    disables refund on a forfeited row. Static "50% downpayment"
    marketing copy is now generic.
  - **Next:** run **103** after 101, then smoke: book an advance trip
    and confirm the deposit = `round(fare × pct)` on Payment and
    Booking Confirmed; change the rate in Admin → Downpayments and
    confirm a new booking follows it while an already-filed row does
    not move; cancel outside the cutoff (refund due = full deposit) and
    inside it / no-show (forfeited, refund disabled); book a same-day
    trip (no deposit); cancel a charter outside and inside the cutoff;
    open the web Downpayments page and confirm the policy alert, the
    refund-due line and the forfeited guard.

- **2026-11-26 — Admin web commission desk + Commission report (no
  migration; gates: unit tests 69/69 (+8 commission), edited web service
  and inline page script pass `node --check`/parse; the report reads only
  columns that already exist).**
  - **The gap:** the commission percentage existed only on mobile (Admin →
    Downpayments). The admin website only printed a frozen "Comm ₱x" on a
    row, and View Reports had no commission view at all. The rate was
    reachable in one console and invisible in the other.
  - **One value, two consoles:** `web/assets/js/services/stats.js` gained
    `getCommissionRate`/`setCommissionRate`, reading and writing the same
    `app_settings.commission_rate` row the app uses through
    `set_commission_rate`; both payout rails (096 `claim_gateway_payouts`,
    097 `release_downpayment`) keep reading that same row. Nothing is
    redefined — the report recomputes with that rate only for rows release
    has not stamped yet, and uses `commission_amount` verbatim when it has.
    The 0.07 fallback in the web service exists only for pre-096 databases
    and is commented as such.
  - **`view-reports.html` Commission section:** rate editor (5–9%, saved
    through the guarded RPC; "Use 8%" applies the recommendation) plus
    four honest tiles — total booking revenue, BangkaGo commission (split
    into withheld / in escrow / not withheld), bangkero earnings,
    commission percentage — and a transaction breakdown (ref, completed
    date, route, fare, held downpayment, commission + rate + where it is,
    net to bangkero, payout state). Same range chips as the rest of the
    report, realtime on `downpayments` and the existing 30 s poll, so an
    approval/release updates the split.
  - **The maths is 096/097's rule — a share of the WHOLE fare:** the
    downpayment is only where it is *taken from*. A released/paid row uses
    its frozen `commission_amount`; an approved row projects
    `round(fare × rate, 2)` (in escrow, deducted at release); a fare with
    nothing held (same-day, refunded, rejected) still owes its share but it
    was never withheld, and the tile names that amount instead of reporting
    ₱0 and hiding the platform's earning. `downpayments(*)` is selected on
    purpose so a pre-096 database still renders the page.
  - **Recommended 8%:** ₱8 on the ₱100 seat fare, 16% of the 50%
    downpayment BangkaGo holds — mid-band in 096's 5–9% guard, leaves
    ₱92/seat with the bangkero, and earns ₱64–80 on a full 8–10 seat demo
    boat for receipt review + escrow. It is a recommendation in the UI,
    not a silent data change: the admin applies it with **Use
    recommended** so history and the mobile console stay on one stored
    value.
  - **Deferred:** the report covers completed *bookings* (the same scope as
    the rest of View Reports); rentals carry their own downpayments and
    are not in this split (tracker B15). Nothing in the app *collects* the
    share of a fare with no downpayment (same-day) — the report shows it as
    "not withheld", settled with the operator outside the payout, and the
    bangkero app still lists gross fares. The mobile admin report has no
    commission section yet.
  - **Next:** open Admin → View Reports on 7 days, check
    `revenue = bangkero + commission` and that a same-day trip now shows a
    commission (not ₱0) marked "not withheld", press **Use recommended**
    and confirm Admin → Downpayments (app) shows the new rate and an
    unreleased row's net moves, then release that row and lower the rate
    again to confirm the report keeps the released amount.
- **2026-11-18 — Demo-bug batch: capacity prompt, readable alert badges,
  Philippines-only fleet map, Coast Guard weather/queues, gateway health
  probe, checkout sheet copy (migration **101 PENDING — USER MUST RUN, after
  100**; the 095–100 schema is live — its columns,
  `gateway_events` and `app_settings.commission_rate` were verified through
  the REST API — and `dev_flags.manual_payments` is already FALSE; gates:
  tsc clean, lint 0 errors / 138 known warnings (the two new effects follow
  the known demoted `set-state-in-effect` pattern), unit tests 63/63, edited
  inline web scripts parse, `gateway/index.ts` bundles with esbuild;
  expo-doctor not re-run — nothing dependency-related).**
  - **Bangkero boat prompt (the "cannot accept a booking" wall).** 081's
    `fits_booking` reads `coalesce(capacity,0)`, so a boat with no
    capacity on file is refused as "not enough space" on every trip and
    Home blocked Go Online without offering a fix — and the saved value
    read back as missing: `getMyBangkaCapacity` filtered `is_active =
    true`, so the live Lapu Lapu boat (capacity **12**, active false)
    looked empty on the next mount. `getMyBoat`
    (`profile.service.ts`) replaces it and reads with the SAME selector
    `updateBoat` writes with (`deleted_at IS NULL`, newest row); capacity
    is not filtered by `is_active`. Saving the boat sets
    `is_active = true` — 081 refuses accepts on an inactive boat and the
    app has no other activation path. One **Bangka name + Capacity**
    `Modal` opens from `finishTour()` (finish **or replay**) and from the
    always-tappable READINESS **Boat** row; capacity is a **10–25
    picker** (`CapacityPicker`, shared `ChoiceField`), validated in
    `utils/validation.ts` (`MIN/MAX_CAPACITY`, `capacityError`) and again
    in `updateBoat`. A fresh account can finally replace the "My Bangka"
    placeholder; the save re-reads the boat before closing, so what the
    screen shows next mount is what the DB holds. `chipFor()` says "Set
    your boat capacity first" instead of an Accept the server would
    refuse. Prompts chain boat → payout account.
  - **Bangkero TODAY'S PREDICTION now agrees with Admin → Analyze
    Demand.** `getRouteDemandSummary` summed **every** prediction date on
    file, so today's 11 read as 22 with Nov 13–19 on file. It now takes a
    Manila date (default today) and filters `prediction_date`, then
    breaks ties by route id — the same tie-break added to the admin
    page's `aggregateByRoute`, so equal totals keep one order on both
    screens. Home subscribes to `demand_predictions` through
    `useRealtimeQuery` and shows the top three by **today's** total,
    ranked 1st High / 2nd Steady / 3rd Low (the old absolute >100
    thresholds labelled every one-day route Low). Frontend only; no
    schema change.
  - **Admin `system-alerts.html` severity badges were grey on
    crimson.** `.alert-card > .mb-2 > span { color:#667085 !important }`
    also matched `.severity-badge` (a direct child of that row), and its
    `::before` drew a stray dot. Both rules are scoped to
    `span.text-muted` (the location line they were written for), so the
    badge is white-on-`#b42318` again.
  - **The "bangka in the USA" was real data, not a hardcode.**
    `fleet-map.js` fits bounds to every plotted newest fix, so one
    out-of-country `vessel_tracking` row zoomed the map to the world.
    `web/assets/js/services/vessels.js` now drops fixes outside the
    Philippines bbox (4.5–21.5 / 116–127) in `getAllLatestPositions()`
    — one choke point for the coast guard index, both monitor-fleet
    pages, search-vessel and the admin dashboard. Rows stay in the DB
    (filter-only by request).
  - **Coast Guard View Weather was reading an empty `weather_data`
    table.** `coastguard-dashboard/view-weather.html` is now the admin
    Open-Meteo page (title + `coastguard-theme.css` only): live
    condition, wind, wave, visibility, per-route safety table and the
    Open-Meteo credit, with loading/error/empty states.
  - **Coast Guard web has Port Queues.** New
    `coastguard-dashboard/port-queues.html` (admin page retitled, cg
    theme) sharing `services/queues.js`, plus a sidebar link under
    Operations and a `port-queues` topbar entry in the **shared**
    `web/BangkaGO-WEB/assets/js/layout-loader.js` (the per-dashboard
    copies are dead; pages load `../assets/js/…`).
  - **Gateway is diagnosable now.** `?health=1` returns
    `{ ok, mode, hasSecret, hasServiceKey, migration096,
    manualPayments, needs }`; `invokeGateway` unwraps the function's own
    error body and `payment.tsx` shows it ("Online checkout failed:
    <reason>…"); `loadCheckout` reports the Postgres error instead of
    "Downpayment not found." so an unrun 096 says so. `GATEWAY_SECRET`
    is set now (the sandbox no longer depends on it — see the next bullet).
  - **The sandbox checkout can never be a web page — it lives in the app.**
    Supabase rewrites `text/html` to `text/plain` on the function's own
    domain (plus `CSP: default-src 'none'; sandbox`); `curl -D-` on
    `?done=1` answers `Content-Type: text/plain`, which is why the browser
    showed the HTML source with `Â·`/`â‚±` mojibake. Only a Pro custom
    domain renders HTML, so `page()`, `sandboxPage`, `sandboxPay` and the
    `?sandbox`/`?sandbox_pay` routes are **deleted**.
    `create-checkout` (sandbox) returns `{ sandbox: { ref, amount, label } }`;
    the app draws the same card in a `Modal` and **Authorize payment**
    calls the new `sandbox-authorize` action — JWT + owner check replaces
    the page signature, then the same `gateway_events` insert and
    `confirm_gateway_downpayment` the browser form fired. **Cancel**
    (or Android back) leaves the row `pending` and the screen says
    "Nothing was charged. You can try again." (new `declined` status: the
    booking screen has no retry for a pending row). `startGatewayCheckout`
    now returns `{ kind: 'browser' | 'sandbox' | 'settled' }`, so an
    already-settled row is reported instead of throwing. Live mode is
    unchanged (`{ url }` → browser). This also kills the "app restarts"
    report: the Custom Tab backgrounded Expo Go, and an in-app sheet never
    leaves the app.
  - **"Online checkout failed: not authenticated" was the dispatch guard.**
    The checkout was never wrong: `confirm_gateway_downpayment` (096)
    flips the booking `pending → open` and then `PERFORM
    assign_next_hold(...)`, whose 100 body opens with `IF auth.uid() IS NULL
    THEN RAISE 'not authenticated'`. The gateway runs as the service role
    (no JWT), so the confirm **rolled back whole** — downpayment stayed
    `pending`, booking stayed `pending` — and the app printed the gate's own
    sentence. Proof from the live DB: the failed attempt left
    `gateway_events` `sandbox:bg_d057c1…`, the row `1446f590…` is still
    `pending`, and `BGO-F5BFE4` is still `pending` with no hold; calling
    `assign_next_hold` with the service key answers exactly `not
    authenticated` (P0001) for a UUID that cannot exist, so it never reached
    a single write. 100 grants the function to `service_role` while its
    guard refuses it. **101** recreates `assign_next_hold` with 100's body
    verbatim and one line changed — `IF auth.uid() IS NULL AND
    COALESCE(auth.role(), '') <> 'service_role'` — so the gateway is let
    through and people are not (anon has neither a uid nor that role).
    Nothing else in the money path changed.
  - **Sandbox sheet copy:** **Fail payment** is **Cancel**, and the "No real
    money moves … same confirmation a provider webhook would" note is gone
    at the user's request. The SANDBOX chip stays.
  - **Next:** run **101** after 100, then in the app book an advance trip and
    tap Pay downpayment — the sheet must open **in the app**, **Authorize**
    must flip the booking to open within ~12 s (retrying `BGO-F5BFE4` is
    safe: its `gateway_events` row is replayed as a 23505 success), and
    **Cancel** must leave it pending with "Nothing was charged." Then smoke
    the boat prompt (replay the tutorial on a boat with no capacity, name it,
    pick 10–25, save, accept a trip; leave Home and return — the Boat row
    must still show both), a CRITICAL/HIGH card on Admin System Alerts,
    the coast guard index map (no USA marker, PH bounds), View Weather
    and Port Queues, and Home's TODAY'S PREDICTION beside Admin → Analyze
    Demand on today (same top three, same order, same counts).

- **2026-11-17 — Dispatch rotation, Analyze Demand, Coast Guard alerts,
  dashboard polish, offer countdown, GPS heartbeat, batched padala
  (migration **100 PENDING — USER MUST RUN, after 099**; gates: tsc clean,
  lint 0 errors / 136 known warnings, unit tests 61/61 (+4 batch-window),
  edited inline web scripts pass `node --check`; expo-doctor not re-run —
  nothing dependency-related).**
  - **100 — the "Pedro and Mang Lito see no bookings" bug.** An EXPIRED
    3-minute offer was appended to `rejected_by`, the same list an explicit
    Decline writes to. `useOpenRequests` hides any booking in
    `rejected_by`, and `accept_booking_hold` refuses those boats, so a boat
    that let an offer lapse silently lost the request forever — and FCFS
    then skipped queue positions 1 and 2 and handed the offer to the first
    boat that had never been offered it (why the last boat got it). 100 adds
    `bookings.last_held_by`: expiry clears the hold and records the previous
    holder, `rejected_by` is declines only, and both holder picks sort
    `last_held_by` LAST (not out), so the queue round-robins and a lone boat
    is re-offered its own request. The migration also clears the polluted
    `rejected_by` on open requests (an expired entry cannot be told from a
    real decline afterwards — a bangkero may see a request they declined
    before 100 ran). `refresh_holds` needed no change (it delegates).
  - **The docked-boat GPS bug is separate:** iOS fires the position watcher
    on distance, not time, so an idle boat at the pier stopped producing
    fixes, aged past the 3-minute freshness gate (008 `dispatch_eligible`,
    081 accept) and dropped out of dispatch while the app still said
    "GPS · live fix". `useLocationTracking` now re-reports the last fix
    every 45 s while tracking is running and the app is foreground;
    `report_boat_position` stamps `now()` server-side, so phone-clock skew
    cannot defeat it. B1 (background) is unchanged. The bangkero home GPS
    row now says the real age ("fix is 6 min old") and warns in the queue
    strip instead of calling every old row live.
  - **Analyze Demand** (`analyze-demand.html`): one shared
    `selectedDate` drives "Demand by Route" AND the View Predictions modal
    (the picker also sits on the page, with an All-days reset), and the KPIs
    are two honest numbers — "Daily network total" (`total / days`) and
    "Average per route / day" (`total / (routes × days)`) — instead of one
    "Daily Average" that read like the second. Table header names the date,
    numbers are right-aligned/tabular, recommendations and Generate Insights
    follow the same scope.
  - **Coast Guard Safety Alerts** (`coastguard-dashboard/alerts.html`)
    rebuilt: 4-tile stat strip, status + severity chips with live counts,
    search, severity-sorted card feed with a colored rail, relative +
    absolute time, view modal, real loading/error/empty states. Compliance
    reports stay excluded.
  - **Dashboard polish without 32 rewrites:** one ~5 KB layer appended to
    `web/assets/css/admin-theme.css` and `coastguard-theme.css` —
    `.page-head`, `.stat-strip`/`.stat-tile`, `.seg-chips`/`.seg-chip`,
    `.alert-feed`/`.alert-card`, `.data-empty`, tabular table numbers, panel
    header divider, responsive rules. Every page already links one of the
    two files, so panels/tables/filters get the calmer look automatically.
  - **Offer countdown:** a request card held by another boat now reads
    "Offered to another boat · 2:41 left" instead of just "offered", using
    the holder's public `hold_expires_at`.
  - **Arrived → Call the receiver:** each parcel card shows the receiver's
    number as a one-tap `tel:` action (hidden once delivered/returned).
  - **Batched padala — the 0:00 screen.** `assignToBatch` returned null when
    no `crossing_times` row matched, so the 1-hour window never started and
    the waiting screen showed 0:00 with a solo/upgrade prompt. The window is
    now always one hour, and the grouping key is route + day only
    (`src/utils/parcel-batch.ts`) — the old key embedded a crossing time,
    which is why two senders in the same hour landed in different groups.
    The crossing is display-only (ETA). `batched-waiting` repairs a parcel
    that has no deadline/key (payment retries it with fromId/toId), says
    "your 1-hour window did not start — Retry", and only offers
    wait/solo for a window that really expired. The umbrella itself was
    already right (071/077 promote one stub, demote — never cancel — the
    other senders' bookings, bangkero sees one card with every ref,
    071's home card lists the refs).
  - **Deferred:** tracker item 3 now records the heartbeat and that
    background/asleep still drops. Nothing else new deferred.
  - **Next:** run **100** after 099, then smoke: park two boats at one port,
    let an offer lapse, confirm the lapsed boat still sees the request and
    the offers alternate instead of stacking on one; leave a docked boat's
    app open 5+ min and confirm its GPS row stays live and Accept does not
    raise "no recent GPS position". Then book two batched padala parcels on
    the same route ~30 min apart, confirm one umbrella booking on the
    bangkero card with both refs, and no sender booking cancelled. Also open
    Analyze Demand on today and on All days (KPIs add up), and Coast Guard →
    Safety Alerts.

- **2026-11-17 — Demo-bug batch: rejected-receipt resubmit, padala
  eligibility, notification back buttons, calm payment fallback
  (migration **099 PENDING — USER MUST RUN, after 097**; gates: tsc clean,
  lint 0 errors / 136 known warnings, unit tests 57/57).**
  - **099 — a rejected receipt can be sent again.** 019 allows one
    `downpayments` row per booking/rental, but the retry inserted a
    second one, so `downpayments_one_per_rental` raised 23505 and no new
    receipt ever reached the admin. `attach_downpayment_proof` now
    reopens a `rejected` row in place — same row back to `pending`, new
    proof, `reject_reason`/`reviewed_at` cleared — and
    `createDownpayment` looks the row up first: rejected → resubmit,
    pending with no proof → attach (097 gateway fallback), approved/
    refunded → an honest message instead of an insert. This also fixes
    the booking-side **Pay ₱x downpayment** retry
    (`downpayments_one_per_booking`).
  - **Padala "Send with a passenger" finds accepted trips again.**
    `findEligiblePiggybackBooking` dropped the `bangkeros.piggyback_opt_in`
    filter — the column defaults false and no screen ever writes it, so
    no trip could ever match; the bangkero's per-request Accept/Decline
    is the consent. Same-day bookings (`scheduled_date` NULL) now
    qualify next to advance trips, using Manila today, ordered
    `nullsFirst` so today wins. The empty state names the missing step:
    "a bangkero must accept a passenger booking first".
  - **Admin + Coast Guard Notifications have a back button** — the
    screens no longer pass `showBack={false}`; the header's 44pt back
    returns Home (bell push), drawer burger stays on the right.
  - **Gateway failure never shows the edge-function text.**
    `payment.tsx` still switches to the GCash QR + receipt rail and
    reuses the filed row, but the banner now reads "Online checkout is
    unavailable right now — scan the GCash QR and attach your receipt
    below." Leave Developer Options → Manual payments **ON** for the
    defense; the edge function is never called.
  - **Next:** run `099_resubmit_rejected_downpayment.sql` after 097, then
    reject a rental receipt → My Rentals **Send a new receipt** →
    **Retry downpayment** → one row back in Admin → Downpayments
    **Pending** with the new screenshot → approve. Smoke the same on an
    advance booking, an accepted same-day ride in Book Delivery, and the
    admin bell → Notifications → back.

- **2026-11-17 — Downpayment reject + retry, one commission rule, boatless
  island hop, demo polish (migrations **097 → 098 PENDING — USER MUST RUN,
  after 096; 095 + 096 are also still pending**; gates: tsc clean, lint
  0 errors / 136 known warnings, unit tests 53/53, edited web inline
  scripts and services parse; expo-doctor not re-run — nothing
  dependency-related).**
  - **097 — the money fixes.** `downpayments.status` gains `rejected` and
    `reject_reason`; `reject_downpayment()` stores a required reason,
    notifies the passenger and **leaves the booking pending**, so a bad
    receipt no longer lies about a refund or cancels the trip.
    `attach_downpayment_proof()` lets the owner finish a gateway row by
    hand and clears `gateway_checkout_ref`, and `release_downpayment`
    now deducts the **same commission as the gateway rail** (share of the
    whole fare, out of the downpayment) before the admin sends the net.
    Admin mobile + web Downpayments both got the reject flow; the release
    box and confirm dialog show `held − commission` before money moves.
    The passenger sees `rejected — pay again` + **Pay ₱x downpayment**,
    and My Rentals' **Send a new receipt** reuses the same
    `boat_rentals` row (`rental-payment?rentalId=…`).
  - **`payment.tsx` never leaves a passenger stuck:** the gateway rail
    always offers **Pay by GCash instead** (QR + receipt), and a checkout
    that dies after the row was filed reuses that row id instead of
    creating a second downpayment.
  - **098 — island hop needs no boat.** `island_packages.max_capacity` is
    nullable and the app/both web consoles no longer read or write it;
    084's boat-binding guard and boat filters in `assign_next_hold` are
    replaced, so a package carries only name, itinerary, duration and
    per-person price. Dispatch offers it to every eligible bangkero; the
    boat's own capacity rules at accept (081) and the one-service-per-day
    lock (079) still hold. Admin web lost the Bangkero/Bangka assign and
    passenger-limit fields and shows `Assigned by dispatch` until accept.
  - **Admin web:** Analyze Demand opens on **today** (Manila), or the
    newest day on file when the model has none, and its KPIs/View Trends
    now say they cover every day on file instead of implying 7 days.
  - **Admin mobile:** Home rows are generated from `ADMIN_HOME_ENTRIES`
    (the menu is the source of truth) and Notifications is a bell with an
    unread count beside Profile. Passenger home menu entries for
    Notifications/Safety Alerts were removed — those live on Home now.
  - **Bangkero polish:** **Mark as paid** no longer asks for a GCash
    reference on `sailing`/`departure`; the duplicate earnings block left
    `home.tsx` (Earnings stays the one source via `utils/earnings.ts`);
    `rentals.tsx` stopped showing a riders list it never loaded; charter
    day has **Contact booker** and a live elapsed clock.
  - **Passenger:** **Contact bangkero** on `trip-en-route` dials the saved
    number again (dialable check + dialer-failure message). **I'm NOT on
    board was removed by request** — the DB RPC `dispute_boarding` and the
    bangkero/Coast Guard handling remain (tracker [A]22).
  - **Deferred (tracker B15):** the live provider branch is still untested,
    rentals still have no gateway rail (always receipt + admin approval),
    and a failed payout batch marks every row failed instead of partially
    paying.
  - **Next:** run **095 → 096 → 097 → 098** in order, deploy `gateway`
    (JWT verification OFF, `GATEWAY_SECRET` set), then smoke the proof
    chain: approve a downpayment → complete the trip → Admin →
    Downpayments **To release** shows the net → release via GCash/ref →
    bangkero Earnings `RELEASED TO YOU` + notification → the row carries
    `commission_amount`, `released_at`, `payout_ref`. Then reject a
    receipt (booking still payable, passenger can pay again), book an
    island hop with no boat assigned, and open Analyze Demand.

- **2026-11-17 — Payout accounts + automatic money loop (migrations **095 →
  096 PENDING — USER MUST RUN, after 094**; edge function `gateway` must be
  deployed by hand; gates: tsc clean, lint 0 errors / 135 known warnings,
  unit tests 53/53; expo-doctor not re-run — nothing dependency-related).**
  - **095** adds `bangkeros.payout_account_name` / `payout_account_number`
    (CHECK `^09[0-9]{9}$`) / `payout_channel` (`gcash`). The bangkero app
    asks for it after the tour and from a Home/Earnings banner, and
    `(bangkero)/qr-code` is now **Payout & GCash QR**. No gate: a bangkero
    without an account still sails; the money just has nowhere to land.
  - **096** is the ledger: `commission_rate` in `app_settings` (default
    `0.0700`, admin-only `set_commission_rate` 5–9%), `gateway_events`
    (idempotency), gateway/payout columns on `downpayments`
    (`gateway_checkout_ref`, `gateway_payout_ref`, `commission_rate`,
    `commission_amount`, `payout_status`, `payout_error`,
    `payout_claimed_at`), `dev_flags.manual_payments` (**ships TRUE**),
    `confirm_gateway_downpayment` (service-role; re-runs 020's two effects
    because `review_advance_escrow` demands `auth.uid()` + `is_admin()`),
    payout-queue triggers on `bookings`/`boat_rentals`, and
    `claim_gateway_payouts` / `record_gateway_payout` (service-role; a
    `processing` row is re-claimed after 10 minutes so a crash between the
    provider call and the write-back cannot strand it).
  - **One edge function, four actions** (`supabase/functions/gateway`):
    `create-checkout`, signed `webhook`, `payout`, and the signed
    **sandbox** checkout page. PayMongo sign-ups are paused, so the
    "provider" is that page: real redirect → Authorize → `webhook` →
    downpayment approved, zero pesos moved. Going live is
    `GATEWAY_MODE=live` + `GATEWAY_BASE_URL` + `GATEWAY_KEY`, not a
    rewrite — but that branch is **untested** against a real account.
    Deploy with **"Enforce JWT verification" OFF** (the page and webhook are
    unauthenticated; each action authenticates itself). Secret
    `GATEWAY_SECRET` is required. `tsconfig.json` + `eslint.config.js`
    ignore the folder (Deno, not RN).
  - **Happy path has no admin in it:** Pay downpayment → hosted page →
    webhook approves → booking opens (`assign_next_hold`) → trip completes
    → queue trigger → the bangkero's app calls `payout` on close-out →
    batched transfer of every completed unpaid downpayment, one provider
    ref per batch, rows stamped. `requestPayout` never runs while
    `manual_payments` is ON, so the two rails cannot both pay a row.
    Admin → Downpayments keeps the commission editor (5–9%), a payout
    label per row, the commission/payout lines in the modal and a
    **Retry payout** button. Admin web `downpayments.html` gained a Payout
    column and a commission line.
  - **Money honesty:** commission is a share of the WHOLE FARE deducted from
    the downpayment (₱1,000 fare, ₱500 down, 7% → ₱70 → ₱430), snapshotted
    per row at claim time, shown to admins only. Bangkero Earnings shows
    `GROSS ₱500 · RELEASED ₱430` summed plus per-trip rows. Copy says "held
    by BangkaGo" — the sandbox asserts nothing about the provider holding
    funds.
  - **payment.tsx** hides the QR + receipt upload in gateway mode, says
    `Pay downpayment` with "50% of your fare · held for your bangkero until
    the trip", and polls ~12 s after the browser closes for the webhook.
  - **Deferred (tracker B15):** the live provider branch, and a failed batch
    marks every row failed instead of partially paying.
  - **Next:** run **095** then **096** after 094; deploy `gateway` (JWT
    verification OFF, `GATEWAY_SECRET` set); then smoke — flip Developer
    Options → Manual payments **OFF**, book an advance trip, pay on the
    sandbox page, confirm the booking opens with no admin click, complete
    the trip, and confirm the payout lands with GROSS/RELEASED in Earnings
    and the payout ref on Admin → Downpayments.

- **2026-11-17 — Merge-conflict recovery: bundle unblocked, island-hop
  catalog hides 091 soft deletes (no migration; gates: tsc clean, lint
  0 errors / 136 known warnings, schema-compat tests 4/4; expo-doctor not
  re-run, nothing dependency-related changed).**
  - PR #49's merge (`26d820f`) committed conflict markers in four files;
    `island-package.service.ts` failed the iOS bundle with
    `Unexpected token (22:0)` and the two Coast Guard pages would have run
    half a script.
  - The island-hop service is plain `select('*')` again (packages carry no
    Bangka, 084) plus one rule: the catalog hides rows soft-deleted by
    **091** via `.is('deleted_at', null)`, retrying without that filter
    when 091 has not been run. `getIslandPackage(id)` stays unfiltered so
    booking and trip history still render. `getIslandPackageAvailability`
    and the boat-join selects stay gone.
  - Coast Guard `alerts.html` kept the alert-details refactor (the other
    half called `parseAlertMessage` / `showAlertDetails` without defining
    them); `report-compliance.html` kept its equivalent half;
    `LAUNCH_DEFERRED_FEATURES.txt` kept the newer 083/082/081 text.
  - **Next:** reload with `npx expo start -c`, then smoke an island hop
    before and after 091–094 and open Coast Guard Alerts + Report an
    Issue.

- **2026-11-16 — Honest en-route/arrived, passenger info pickers, boatless
  island hop, real earnings, Port Queues, Bangka/Bangkero naming (no
  migration; gates: tsc clean, lint 0 errors / 136 known warnings,
  expo-doctor 1 failed check — the 9 known SDK-57 patch drifts, not
  bulk-upgraded).**
  - **Stale manifest was the en-route/arrived bug:** a departed-not-arrived
    snapshot never expired, so an old Marigondon → Caohagan trip beat the
    one actually sailing — wrong route, 3 pax aboard, 100% progress, and 0
    parties at Arrived. `getActiveManifest` now ignores a departed,
    not-arrived manifest older than **18 h**; `departure` derives the route
    from today's accepted trips, regenerates a manifest whose route does not
    match, and **refuses to Finalize or Depart** when the live route and the
    manifest route disagree or when the passenger/parcel snapshot write
    fails (it used to sail with 0 rows).
  - **En route tells the truth:** progress counts only fixes at or after
    `actual_departure_time` (0% and "Waiting for first GPS fix" before the
    first one, 99% cap), a stale fix is no longer drawn, aboard = the live
    manifest rows, and the stuck prompt offers **We're fine** / **We need
    help**.
  - **Arrived tells the truth:** parties = distinct `bookingId`, pax = live
    manifest rows, and **View Summary is gone** — Complete Trip is the one
    exit.
  - **"I'm NOT on board" is honest:** it always calls `dispute_boarding`
    (022) — never cancels, never bans, the trip still completes. The button
    appears once `depart_time` is stamped even if the passenger was never
    scanned, the 10-minute escape hatch disappears after departure, an
    operator penalty is applied **only** when the crew had already marked
    that person aboard, the bangkero gets a notification and the Coast Guard
    gets a critical `safety_alerts` row with the boat's last fix. A
    completed + disputed booking shows a message instead of the rate
    prompt.
  - **Passenger info is picked, not typed:** new
    `src/components/PassengerInfoFields.tsx` — `AgePicker` (1–120 list) and
    `AddressPicker` (house/street + city + barangay over bundled **Region
    VII** data, `src/data/region7.ts`: 132 cities/municipalities, 3,003
    barangays). Wired into `CompanionForm` and `PassengerEditModal`; weight
    and passenger type left the edit sheet, and `updatePassengerDetail` is
    now a **partial patch** (omitted keys are preserved, not nulled). The
    address is still one string in `passenger_details.address` (028) — no
    migration.
  - **Island hop needs no boat:** packages carry no bangka. The service
    reads plain `island_packages` rows (no joins, no availability RPC), the
    booking form dropped its seat check and says BangkaGo assigns a boat and
    bangkero, and capacity comes from `max_capacity`. 084's nullable
    `bangka_id` already covers the row; dispatch picks the bangkero.
  - **Earnings are truthful:** one shared `src/utils/earnings.ts`
    (completed-trip fares bucketed by Manila day: today / week / month /
    all-time) now backs **both** Home and Earnings, so the two cannot
    disagree. `earnings.tsx` is a 2×2 summary, **RELEASED TO YOU** (escrow
    payouts, shown but never double-counted) and a completed-trip history.
    Quick Top-Up / Available Balance are gone; `useWallet` and
    `wallet.service` are deleted.
  - **Port Queues on both consoles:** one shared `PortQueuesScreen`
    (per-port groups, FCFS rank, 5-minute dwell countdown, ready/offline
    dot, realtime on `port_queue`) behind `(coastguard)/queues` and the new
    `(admin)/port-queues`. The web has
    `admin-dashboard/port-queues.html` + `assets/js/services/queues.js` with
    the same grouping, search and port filter. No migration: 008 already
    makes `port_queue` readable and realtime for signed-in users.
  - **Naming:** Fleet/Vessels → **Bangka**, Operators → **Bangkeros** across
    the app (`menu.ts`, admin home quick actions, operators + operator
    detail, fleet overview, coastguard fleet, booking detail, report-issue
    and SOS copy, map marker fallback) and both web dashboards (sidebar,
    Manage Bangka, Monitor Bangka, Search Bangka, manifests, alerts).
    Internal identifiers, file names and route names keep their old names
    on purpose — only what a person reads changed.
  - **Deferred (tracker [H]):** rental party QR boarding still relies on the
    tick list; a full scanner needs a rental-scoped QR payload.
  - **Next:** smoke — sail a trip and confirm En route opens at 0% on the
    booked route with the real pax count and Arrived shows the real parties
    with no View Summary; tap **I'm NOT on board** on a passenger who was
    never scanned (trip continues, bangkero notified, Coast Guard alert, no
    ban); add a companion through the age/address pickers and edit one
    (weight and passenger type unchanged); book an island hop with no boat
    assigned; open Earnings next to Home and compare the four buckets; join
    a port queue and watch it appear on admin mobile and admin web.

- **2026-11-16 — Same-day rentals demo switch (migration 089 PENDING — USER
  MUST RUN, after 088; gates: tsc clean, lint 0 errors / 142 known
  warnings).**
  - Charters stay advance-only unless Admin → Developer Options →
    **Same-day rentals** is ON. It writes `dev_flags.rental_today` (089,
    admin-only `set_rental_today()`), which `rental-form` reads through the
    anon-safe `demo_rental_today_enabled()` and passes as
    `fromTomorrow={!sameDay}`.
  - Today joins the same 14-day strip and reads **Booked** when that boat's
    operator already has an accepted trip today (027/079). Nothing else
    changed: 50% GCash downpayment → admin escrow approval → bangkero
    confirm → charter screen today.
  - The switch hides itself until 089 runs. No rental, escrow or day-lock
    rule was touched; the flag exists so the presentation can book a boat
    for today without changing the production rule (tracker 19).
  - **Next:** run `089_rental_today.sql` after `088`, flip the switch, then
    book a boat for Today and walk it through escrow → confirm.

- **2026-11-16 — Departure lock, demo ports, rental advance visibility,
  suspension banner, idempotent booking, per-passenger no-show (migrations
  **085 → 086 → 087 → 088 PENDING — USER MUST RUN, after 084**; gates:
  tsc clean, lint 0 errors / 143 known warnings).**
  - **Departure lock (085):** `set_booking_boarded` and `verify_boarding_qr`
    refuse once `depart_time` is stamped. Departure shows a read-only "This
    sailing is already under way → Open live trip" card; Booking Status
    hides scan/no-show and turns Prepare Departure into **Open live trip**
    after sailing; en-route lost its back arrow. Cargo was already closed
    by 073/078. Advance bookings (depart_time NULL) are unaffected.
  - **Demo ports (086 + Developer Options):** `demo-stb` (ST Building) and
    `demo-home` (Home), both ~900 m geofence, plus one directed route each
    way, inserted INACTIVE. Admin → Developer Options has a **Show demo
    ports** switch (hidden until 086 is run) that flips
    `ports.is_active` / `routes.is_active` for `id LIKE 'demo-%'`.
    `demo-home` is labelled `island_group='olango'` on purpose so
    book-ride's same-island filter still offers the pair.
  - **Rentals:** `SchedulePicker` grew `dayOptions()`, `fromTomorrow`,
    `hideSlots` and `blockedDays`, and `rental-form` now uses the same
    14-day strip as every other module (was 7 bespoke chips). The bangkero
    home banner also shows a **pending** charter request
    ("CHARTER REQUEST · RESPOND" → Boat Rentals), not only confirmed ones.
  - **Passenger suspension banner:** `(passenger)/home` shows a red
    "Sailing is suspended" card above the weather, with the coastguard's
    reason and a note that booking still works.
  - **No duplicate bookings (087):** `bookings.client_ref` + a partial
    unique index makes `createBooking` idempotent (same payment screen →
    same booking on retry; 23505 returns the winner). Pre-087 inserts
    retry without the column. Booking-confirmed without a ref/bookingId
    redirects Home, and `batched-waiting` lost its swipe-back.
  - **Tutorial save:** the age/address modal's button is **Save details**
    and lands on Home (`router.replace`), never on a stale Booking
    Requested screen.
  - **Per-passenger no-show (088):** new `PartyNoShowSheet` lists the party;
    only not-boarded passengers are selectable, last-minute unticked rows
    are marked aboard, and ticking everyone cancels the booking as a
    whole. Companions go through `set_passenger_boarded`; a companion left
    behind while the booker sailed stamps the booker's `no_show_at`
    (ban + notice) without cancelling the trip. Other accepted bookings on
    the boat keep their seats, holds and manifest rows.
  - **Deferred (tracker 16–18):** demo port rows must be deleted before
    public launch; the companion-no-show-stamps-the-booker rule is a
    product decision; the departure lock is UI + RPC only, the broad
    `bookings` UPDATE policy (E1) still needs its trigger.
  - **Next:** run `085` → `086` → `087` → `088` after 084, then smoke:
    sail a trip and confirm Departure / Booking Status / en-route cannot
    re-open boarding; flip Show demo ports and book ST Building → Home in
    both directions; charter a boat tomorrow from the shared 14-day strip;
    approve a rental escrow and see the pending banner on bangkero home;
    suspend sailing and read the passenger banner; break wifi during a
    payment and tap Pay again (one booking); finish the tutorial and land
    on Home; mark one companion no-show and confirm the booker sailed +
    the other trip on the boat still sails.

- **2026-11-16 - Manifest PDF export restored + Bangkero Manage Bookings.**
  - **Web PDFs:** Admin `manage-bookings.html` and Coast Guard
    `export-manifest.html` regain lazy-loaded jsPDF/autoTable **Export PDF**
    buttons. Admin exports the current booking manifest (booker, companions,
    parcels/items); Coast Guard exports the current `trip_manifest` snapshot
    with passengers and parcels.
  - **Bangkero mobile:** new `(bangkero)/manage-bookings` list shows bookings
    individually by `BGO-XXXX` ref with booker, route, date, status and pax
    count. Each opens a manifest detail screen with the booker, companions,
    `PassengerEditModal` edit/remove actions, and **Share Manifest PDF**.
    `sailing.tsx` also gains a per-booking PDF share button. Dependencies:
    `expo-print`, `expo-sharing`. Profile menu entry added.
  - **Gates:** typed routes regenerated, new detail route uses no cast;
    `npx tsc --noEmit` clean; `npm run lint` 0 errors / 138 known warnings;
    inline scripts in both edited web pages pass `node --check`. Not
    manually smoke-tested in Expo Go or a browser yet.

- **2026-11-16 — RBAC matrix alignment, operations inboxes, passenger safety
  feed/report, passenger-list edit/delete (migration 083 PENDING — USER MUST
  RUN after 082).**
  - **083** closes the RBAC audit gaps: demand forecasts are Admin/Bangkero/
    Coast Guard only; `passenger_details` gains owner/operator/admin UPDATE
    policies plus a guard trigger; `remove_passenger_detail()` atomically
    removes a rider and adjusts pax count + fare; booking lifecycle events
    fan out notifications to Admin and Coast Guard.
  - **Passenger lists are editable after booking:** one shared
    `PassengerEditModal` is wired into Admin booking detail, Admin Boat
    Rentals, Bangkero sailing, Bangkero charter sailing, Passenger booking
    detail, and Passenger My Rentals. Boarding/no-show, ownership, QR token,
    post-departure edits, filed downpayments, and completed/refunded fares
    stay locked; raw DELETE remains unavailable.
  - **Operations inboxes:** Admin and Coast Guard now have web notification
    pages, topbar/sidebar entries, and mobile inboxes. The web service uses
    the real `notifications` columns (`id`, `category`).
  - **Admin compliance is read-only:** Admin submit was removed from
    `report-compliance.html`; Admin `safety_alerts` INSERT remains because
    `manage-alerts.html` legitimately needs it. Admin and Coast Guard
    manifest PDF export is available again (2026-11-16); manifests stay
    read-only apart from exporting.
  - **Admin web auth wait fixed:** `admin-dashboard/assets/js/layout-loader.js`
    now exposes `window.bangkagoAuthReady` like the Coast Guard loader. Every
    Admin page already awaited it, but `await undefined` resolved immediately,
    so first reads could race the restored session and return empty RLS sets.
  - **Passenger safety:** new read-only Safety Alerts screen uses the
    scrubbed `alert_feed()` RPC. Passenger and Bangkero get a Report Issue
    form that files a `[Compliance Report]` row in `safety_alerts` (no new
    table); residents' SOS flows are unchanged.
  - **Gates:** `npx tsc --noEmit` clean after regenerating typed routes;
    `npm run lint` 0 errors / 137 known warnings; `npx expo-doctor` 17/18
    (the 9 known SDK-57 patch-version drifts, not bulk-upgraded). `083` has
    not been executed against Postgres.
  - **Next:** run `083` after `082`; smoke passenger-list edit/delete on all
    six surfaces, an Admin + Coast Guard booking lifecycle notification, the
    passenger Safety Alerts feed, and a Report Issue row appearing in Admin
    Compliance & Feedback.

- **2026-11-16 — Semantic user activity audit (migration 082 PENDING —
  USER MUST RUN after 081).**
  - The audit log now records authenticated business changes from the app
    and web as semantic activities with actor name/role snapshots, a
    readable record label, and safe before/after values. Admins retain
    read-only access. Generated notifications, GPS/weather telemetry,
    SQL-editor and service-role writes are not attributed; notification
    read-state changes are included.
  - Migration 082 preserves and relabels existing 038 records, redacts
    credential and document values, and replaces the admin/coastguard-only
    trigger coverage with the app's business tables.
  - **Next:** run 080 after 079, 081 after 080, then
    `migrations/082_semantic_user_activity_audit.sql`; smoke a passenger
    booking/cancel, bangkero accept/complete, and an admin update. Confirm
    actor, activity, before/after values, and Manila timestamp.

- **2026-11-16 — Defense-polish batch: one boat per bangkero, date-aware
  capacity, per-person island hop, honest approvals (migration **081
  PENDING — USER MUST RUN, after 080**; gates: tsc clean, lint 0 errors /
  136 warnings, expo-doctor 20/21 — the 9 known SDK-57 patch drifts, not
  bulk-upgraded).**
  - **Pedro's fleet, root cause found:** `profile.service` read the boat
    with `.maybeSingle()`, which ERRORS when a bangkero already has two
    `bangkas` rows — so every save fell into the insert branch and created
    another boat. That one bug produced `hasBangka = false`, capacity that
    never saved, and the "lots of boats" list in Boat Rentals. The reads
    (profile, departure, `getMyBangkaCapacity`) now take
    `.order('id').limit(1).maybeSingle()`, and 081 RETIRES every extra
    boat with 049's soft-delete (keep the one with the most history,
    `is_deleted`/`deleted_at`/`is_active = false`) — history is never
    re-pointed or deleted (046/047/048 triggers forbid both) — then adds
    a partial UNIQUE index (`bangkas_one_per_bangkero … WHERE deleted_at
    IS NULL`). The "my boat" reads filter `deleted_at IS NULL`, so a
    retired row can never come back as a second boat.
  - **The boat name is no longer editable:** the field always showed
    `bangkeros.display_name`, never `bangkas.bangka_name`. The header and
    the (read-only) Boat Name field now show the real boat;
    `updateBoat` is called with `boatName: ''` so only capacity is written.
  - **No accept without a boat:** 081's `accept_booking_hold` (071's body
    verbatim plus the gate) raises unless the caller owns an active,
    non-deleted boat. `departure` says the same in English instead of
    "Set up your boat in Profile first."
  - **Capacity is per sailing day:** `fits_booking` summed accepted pax
    across EVERY date, so tomorrow's advance trip ate today's seats.
    081 drops the 3-arg version and installs a 4-arg, date-scoped one
    (`assign_next_hold`'s 3-arg calls resolve to its default). The home
    load bar and request chips only count today's trips.
  - **Island hop is PER PERSON again** (reverses 068's whole-boat
    reading): `total = island_packages.price × pax`, labels read "per
    person" and "Total (₱price × pax)". No data migration — the existing
    prices simply mean per person now.
  - **Approvals are honest:** admin document review is **Approve** /
    **Reject** and the pair disappears once a decision lands (with the
    banner kept); the operator screen has ONE **Review** button instead of
    two that pre-picked the verdict.
  - **Charter sailing day:** `(bangkero)/charter/[id]` shows the boat's
    live position on the map and a party list you can tick ("✓ aboard" /
    "Tick", `n aboard`) — boarding still goes through 081's owner-checked
    `set_rental_rider_boarded`; 083 adds the separate detail edit/remove path.
  - **Bangkero home:** the active-trip card is a state machine — advance →
    **View booking**, moored → **Scan Boarding QR** / **Ready to depart**,
    sailed → **Mark completed** (never before `depart_time`). Earnings
    count COMPLETED trips (waiting for a paid `payments` row read ₱0
    forever). Demand is summed per route before ranking. The confirmed
    charter banner shows the next charter, not only today's. Accepting
    also files a notification in the bangkero's own inbox.
  - **Passenger copy:** an advance booking says "Your trip sails Oct 9 ·
    5:00 PM…" and hides **Track live trip**; the home banner and accept
    notification name the sailing date instead of "Head to the port".
  - **"admin" left the passenger/bangkero screens:** they read BangkaGo
    (payment, rentals, my-rentals, booking, booking-confirmed,
    track-delivery, verify-boat, quick-guide, earnings, charter, sailing,
    home). Admin and coastguard screens keep the word.
  - **Junk names are refused:** `nameError` now rejects one repeated
    letter (`www`, `qqq`, `oooooo`), any triple run (`Leee`) and names
    where every token is one letter (`w-w`) — "Enter a real name". Tests
    in `tests/unit/validation.test.cjs`.
  - **Smaller fixes:** `(bangkero)/boat-under-review` lost its dead
    "Contact Support" line; `(admin)/downpayments` filters
    Approved/To release apart and its subtitle counts the active tab;
    `BangkeroTripSheet` uses `slotLabel()` and says "board and scan on
    that day".
  - **Deferred (tracker [H]):** rental party QR boarding — the tick list
    covers the demo; a full scanner needs a rental-scoped QR payload.
  - **Next:** run `migrations/081_one_boat_and_dated_capacity.sql` after
    080, then smoke: save the boat capacity twice (still one boat in Boat
    Rentals, name unchanged), accept a trip on an account with no active
    boat (must refuse), accept an advance trip for next week on a boat
    that is full today (must accept), book an island hop for 3 pax (total
    = price × 3), Approve a document set (buttons vanish), Review an
    operator (one button), tick a charter rider aboard on the sailing day
    and watch the boat move on the map.

- **2026-11-16 — Finalization-audit fixes: crash, money and state-coverage
  batch (migration 080 PENDING — USER MUST RUN, after 079; gates: tsc clean,
  lint 0 errors / 137 warnings, expo-doctor 20/21 — the 9 known SDK-57 patch
  drifts, not bulk-upgraded).**
  - **Crash:** a new port no longer inserts an empty primary key. The id is
    derived from the name (`portSlug`), a duplicate says so in English
    instead of showing a Postgres error, and the admin form no longer
    passes an id at all.
  - **Rental escrow cannot be orphaned:** `rental-payment` reuses the rental
    it already created and retries the escrow insert in place (the button
    becomes "Retry downpayment"). If the insert still fails the passenger
    stays on the screen instead of landing in My Rentals with a request no
    admin can approve and no operator was told about. My Rentals flags an
    `awaiting_payment` row with no escrow row, and such rows can now be
    cancelled (before, only `pending` could).
  - **Cancel is honest:** the passenger's Cancel booking and "I can't reach
    my boat" both ask first, and when a downpayment is pending or approved
    they say an admin must refund it. "You were not charged" is now
    conditional instead of always shown.
  - **Companion failures are visible:** `payment` reports per-companion
    insert failures as `companionWarning`, and booking-confirmed renders a
    fourth banner telling the passenger to re-add them before boarding.
  - **Admin console:** booking detail gates on loading/error (no more
    "Booking not found" flash on every open); `(admin)/bookings` is now THE
    Trips screen (search + Cancelled filter + shared states) and
    `active-trips.tsx` is deleted; `(admin)/alerts.tsx` and
    `(passenger)/search-boat.tsx` are deleted — one safety-alert screen
    remains, correctly titled; admin profile lost its duplicate All Users
    row and its emoji icons.
  - **States:** arrived, departure and fleet overview use the shared
    Loading/Error/Empty states; `useTripManifest` exposes `reload` for a
    Retry button; `LoadingState` honours reduce-motion; `ErrorState` uses a
    vector icon; track-delivery has real terminal states (parcel returned,
    declined piggyback) with a rebook action and a stale-data banner.
  - **Hygiene:** sign-out clears `booking_cache:*`. 080 adds the capacity
    guard on accept (the old check ran before the per-boat lock), refuses a
    refund once the boat has sailed, and lets one passenger hold a ride AND
    a padala on the same day.
  - **Deferred (tracker [H]):** keyboard avoidance on 3 non-auth screens,
    DB-backed parcel rates, FlatList notifications, location-off warning.
  - **Next:** run `migrations/080_race_and_money_guards.sql` after 079,
    then smoke: add two ports in a row; break wifi during a rental
    downpayment and use Retry; cancel an advance booking with an approved
    downpayment and read the dialog; try to overfill a boat.

- **2026-11-13 — Operator escrow payout, charter sailing day, notification
  kinds, route/module lock split, passenger details + SOS fixes, shared
  loading animation (migration 079 PENDING — USER MUST RUN, after 078;
  gates: tsc clean, lint 0 errors / 136 warnings, expo-doctor 20/21 — the
  9 known SDK-57 patch drifts; do NOT bulk-upgrade).**
  - **079** adds `notifications.category` (+ CHECK and a title backfill),
    `users.age`/`users.address` (+ CHECK, `is_booking_operator` and the
    `users_select_booking_operator` policy so a bangkero can read the
    booker's row), the downpayment release ledger (`released_at`,
    `released_to`, `payout_method`, `payout_ref`) with admin-only
    `release_downpayment`, `boat_rentals.started_at`/`completed_at`,
    `dev_flags.route_lock_bypass`, and `module_lock_ok` +
    `trg_bookings_module_lock`.
  - **Escrow payout:** Admin → Downpayments has a "To release" filter. Once
    the trip/rental is completed the admin releases the held 50% to the
    operator's own `bangkeros.gcash_qr_url` (the QR is previewed in the
    sheet) or as cash, with an optional reference. The RPC refuses a second
    release, refuses before completion, stamps the operator server-side,
    and refuses GCash when that bangkero has no QR. It notifies the
    operator (`payment`) and the row appears on bangkero Earnings under
    "RELEASED TO YOU". No commission is modeled; the transfer itself stays
    outside the app. A released row can no longer be refunded.
  - **Charter day:** `(bangkero)/charter/[id]` is the sailing-day screen for
    a confirmed rental — renter age/address, the party list as the
    manifest, a start gate (charter date), Finish (writes `completed_at`)
    and SOS. Confirmed charters also list in `(bangkero)/trips.tsx` and
    raise a home banner on the day; the advance-rental notification fires
    when the admin approves its escrow. No `trip_manifest` row is created.
  - **Notification kinds:** one shared `NotificationInbox` backs both
    inboxes; rows carry a kind colour + icon + label (booking / payment /
    cargo / safety / account / system), so a safety alert never looks like
    a receipt. Booking, departure, piggyback, rental and downpayment
    notifications all pass their category.
  - **Lock split:** `dev_dispatch_bypass()` still lifts queue/dwell/GPS/
    capacity, but `route_ok` now reads only `dev_route_lock_bypass()` — its
    own Developer Options switch. The module lock is always on with no
    switch: one boat runs one service type per sailing day (ride / island
    hop / rental) while extra same-route accepts keep filling it. Piggyback
    group members are exempt (they are the same trip).
  - **Passenger fixes:** `goOnce()` plus a 400 ms `PrimaryButton` latch stop
    double-tap screen stacking (accepted-trip View, home banners, booking
    cards); `booking/[id]` replays its cache on mount instead of only after
    a failed fetch. Tutorial completion asks for age + home address once,
    Edit Profile edits both, and `createBooking`/`createRental` refuse
    without them. The booker's age/address show on the bangkero sailing
    manifest and admin booking detail. The fake report-issue form is gone;
    trip-en-route SOS now inserts a real critical `safety_alerts` row with
    booking ref + ports behind a confirm dialog, with sending/sent/error
    states.
  - **Loading:** `LoadingState` (used by every screen and role) is the brand
    boat riding a slow swell instead of a spinner — native driver, stops on
    unmount. Expo Go caches visuals: `npx expo start -c` before judging it.
  - **Next:** run `migrations/079_release_charter_profiles_categories_locks.sql`
    after 078, then smoke: complete a trip, release its downpayment via the
    GCash QR (and as cash for a bangkero with no QR), confirm the Earnings
    entry + operator notification, try releasing twice and before
    completion (both must refuse); start/finish a charter on its date and
    check the trips card + home banner; accept a ride then try an island hop
    on the same day (must refuse) while a second same-route ride still
    accepts, and flip the route-lock switch alone to confirm FCFS no longer
    lifts the route lock; finish the tutorial and check the age/address
    prompt, the manifest rows, double-tap View, and SOS on the passenger
    en-route screen.

- **2026-11-11 — Coastguard menu fix, admin suspend sailing, rough-sea
  prompt (no migration; gates: tsc clean, lint 0 errors / 134 warnings,
  expo-doctor 20/21 — the 8 known SDK-57 patch drifts, not bulk-upgraded).**
  - `(coastguard)/home.tsx` rendered `AdminScreenHeader` without
    `role="coastguard"`, so the burger on the coastguard landing page opened
    the 17-row admin drawer. Every other coastguard screen (and the profile
    page) already passed the role; the header now defaults correctly there.
  - `SailingAdvisoryCard` takes `role="admin"` and is rendered on
    `(admin)/home.tsx` under the weather card, so both roles can suspend and
    resume the strait. Admin suspensions write `source = 'admin_override'`
    and the active card labels that "Admin advisory". No migration: 069's
    `set_sailing_advisory` already allows admins.
  - "Suspend sailing" and the sheet's "Suspend" are now danger-red. When the
    live strait reading is `rough` (storm, wind >= 40 km/h or waves >= 1.5 m)
    and not stale, the card shows the numbers in red and prefills the reason
    with them. It still never suspends on its own — a stale/flickering
    Open-Meteo reading must not cancel today's trips; only a manual tap does.
  - **Next:** smoke the coastguard burger on home and profile (six rows, no
    admin rows); admin home card suspend/resume; coastguard suspend with a
    rough reading prefilled; confirm a weather-sourced suspension still
    auto-clears when the sea reads good.

- **2026-11-09 — Cargo boards parcel by parcel: per-parcel checks, parcel-only
  no-show, ghost batch-key fix (migration 073 PENDING — USER MUST RUN, after
  072; 072 is also still pending; gates: tsc clean, lint 0 errors / 132
  warnings; expo-doctor 17/18 — 8 SDK-57 patch drifts, unchanged and not
  bulk-upgraded).**
  - 073 adds `parcels.loaded_at`, backfills already-boarded accepted cargo
    from `bookings.onboarded_at`, and adds `set_parcel_loaded` /
    `mark_parcel_no_show`.
  - Booking Status Cargo Ready is now one checkbox per parcel (and one
    "Not at port" action for pending non-accompanied cargo). Unchecking
    removes the parcel from the manifest and clears the cargo booking's
    `onboarded_at` when nothing is loaded.
  - Parcel no-show NEVER writes `no_show_at` and never bans the sender.
    Returning the last live parcel cancels the non-accompanied cargo
    booking, writes `cancel_reason`, and explicitly sets
    `batch_route_key = NULL`; accompanied cargo is refused.
  - 073 also installs a BEFORE UPDATE trigger that clears every
    `batch_route_key` when `trip_stat` becomes cancelled/completed, plus a
    one-time ghost-key cleanup. This releases the 054 unique batch key so
    later batches on the same route are accepted.
  - Prepare Departure and the departure checklist's Ready to Depart both
    stay locked until every attached cargo parcel is loaded or explicitly
    returned. Complete Trip / departure sync only move or deliver loaded
    cargo; manifest population filters unchecked cargo; Arrived has one
    "Mark All Delivered" action scoped to loaded cargo. Pre-073 service
    reads keep their legacy behavior.
  - Known gap: marking a parcel returned does not re-price the booking or
    issue a refund; that rule is still undecided.
  - **Next:** run `migrations/072_piggyback_group_accept.sql` then
    `migrations/073_per_parcel_cargo_boarding.sql`; smoke: load 2 of 3
    parcels, return the third (trip stays accepted, manifest has 2), depart
    and Mark All Delivered (returned parcel stays returned); return every
    parcel on another batch (trip cancels, sender is not banned), then
    accept a new batch on the same route (no duplicate batch-key error);
    complete a loaded batch and accept another on that route.

- **2026-11-08 — Piggyback joins the accept desk: one request card, one
  grouped boat load (migration 072 PENDING — USER MUST RUN, after 071;
  gates: tsc clean, lint 0 errors / 132 warnings).**
  - The bangkero header cube icon and `piggyback-requests` screen/hook are
    deleted. A pending piggyback parcel now appears in Incoming Requests as
    the sender's cargo stub, and only while 044 RLS exposes that parcel to
    this boat.
  - Accept calls `accept_piggyback_request(parcel_id)` (072): approves the
    parcel, accepts the stub, copies the carrier ride's date/slot, and
    assigns `group_booking_id` with accept_booking_hold's group key +
    advisory lock. Decline goes through `rejectPiggyback`. The stub is never
    passed to accept_booking_hold (it is non-dispatchable).
  - Group cards ignore the stub's synthetic 1 pax (`trip-groups.ts`); the
    request card reads "parcel", not "1 pax".
  - Arrived hides Mark Delivered for accompanied Padala (`complete_trip`
    already auto-delivers it); other cargo keeps the manual step.
  - **Next:** run `migrations/072_piggyback_group_accept.sql`, then smoke:
    accept a passenger ride, send a piggyback parcel on it from the sender
    phone, accept it from Incoming Requests, confirm one Active Trips card
    with the boat load unchanged, Cargo Ready the parcel before Complete
    Trip, and decline a second piggyback request.

- **2026-10-29 — Mobile operations batch: trip history, plain weather,
  guide merge, gated quick login, map bounds, shared route card, two-step
  rentals, admin reports, coastguard console (migration 069 PENDING — USER
  MUST RUN, after 067 and 068; gates: tsc clean, lint 0 errors / 135
  warnings, expo-doctor unchanged — the two new warnings are the known
  demoted `set-state-in-effect` pattern in `useSailingAdvisory` and
  `useAlertFeed`).**
  - **1 · Trip history:** the bangkero Manifest tab is gone. `trips.tsx` is
    one list (All / Active / Completed / Cancelled) and every sailing opens
    `sailing.tsx` — one accepted trip is one manifest with its solo/group
    passengers, parcels and payments. Cancelled requests expand inline with
    reason + date. `manifest.tsx` deleted; the departure screen's link now
    targets trips.
  - **2 · Plain weather:** `WeatherCard` leads with a verdict strip
    ("Good to sail" / "Take care" / "Do not sail") and the numbers move
    below it; `sailVerdict()` in `weather.service` is the single rule. The
    bangkero Weather tab, `weather.tsx` and `useWeatherData.ts` are deleted.
  - **3 · Guide + quick login:** `quick-guide.tsx` is "Guide & Tutorial"
    with the Replay button (the profile replay row is gone). Migration 069
    part 1 adds `dev_flags.show_quick_login`, an anon-safe
    `demo_quick_login_enabled()` reader and admin-only
    `set_show_quick_login()`; the sign-in chips read that flag and
    Developer Options has the switch.
  - **4 · Map:** `OSMMap` frames the port network with `fitBounds`, padded
    `maxBounds` and a derived `minZoom`, so the passenger map opens on
    Lapu-Lapu/Olango and cannot be panned away.
  - **5 · Padala route UI:** Book Ride's map + two-leg card is now
    `RouteLegPicker`; Book Delivery uses the same component (zeroed
    margins), so both forms ask the route one way and a blocked port still
    says why.
  - **6 · Rentals:** `rental-form.tsx` is step 1 (boat, event, date chips,
    passengers, summary) ending on "Proceed to Downpayment"; the new
    `rental-payment.tsx` owns the GCash QR, receipt upload and the
    createRental / createDownpayment / createPassengerDetail calls.
  - **7 · Reports:** `(admin)/reports.tsx` rebuilt — Today / 7 days /
    30 days / 6 months / 1 year on Manila day boundaries, KPI grid, revenue
    and completed-trip bars (`react-native-svg`, already installed), request
    status split, top routes by revenue and a live network strip. No emoji
    tiles. `getAdminStats` no longer slices a UTC date for "today".
  - **8 · Coastguard console:** six tabs with `WatchList` rows — Overview
    (greeting, tappable waiting/at-sea/alerts counters, weather, previews,
    profile on the header), Fleet (`fleet.tsx`, live map + named boats with
    a freshness dot), Port Queues, Departures (today's accepted trips
    grouped per boat), Routes & Fares, Alerts. `getFleetBoats()` names the
    boats; the drawer lists all six.
  - **9 · Sailing advisory (069 parts 2–3):** `sailing_advisory` (one row),
    `sailing_suspended()`, `set_sailing_advisory()` (cancels TODAY's
    pending/open/accepted trips with no `depart_time`, notifies passengers,
    bangkeros and admins), `maybe_auto_clear_advisory()` (weather-sourced
    rows only, when the strait reads "good"), 6-hour `expires_at` fallback,
    and BEFORE UPDATE triggers that block a trip from becoming `accepted`
    or stamping a departure while suspended. Coastguard Overview carries the
    suspend/resume card; bangkero home shows a red banner; Developer
    Options has the admin "lift suspension" override. `alert_feed()` scrubs
    other boats' SOS messages to severity + port + time for bangkeros; admin
    and coastguard keep full detail.
  - **Next:** run 067 → 068 → **069**, then smoke: open a sailing from Trip
    History (one manifest per accepted trip), the weather verdict on both
    homes, Guide & Tutorial replay, the map at first paint, a padala route
    change, a rental step 1 → step 2, Reports on each range, then the six
    coastguard tabs; suspend sailing (today's un-sailed trips cancel and
    both phones get the banner), try accepting/sailing while suspended
    (blocked), resume from the coastguard and from Developer Options, and
    let a weather-sourced advisory clear itself when the sea reads good.

- **2026-10-27 — Brand system: one boat, three frames (no migration;
  gates: tsc clean, lint 0 errors / 136 warnings, expo-doctor 20/21 — the
  four SDK-57 patch drifts: expo, expo-location, expo-notifications,
  expo-router, all pre-existing; do NOT `expo install --check`).**
  - `src/components/Logo.tsx` (`variant: 'mark' | 'tile' | 'seal'`) plus
    `colors.hull / cream / sun` in `tokens.ts`. The boat geometry is shared
    with `web/assets/img/brand/{mark,tile,seal}.svg` and
    `brand-preview.html` — redraw in all three or not at all.
  - **Welcome screen** swaps the 96px ring + Ionicons `boat` for the seal at
    112px; the title splits `Bangka` + teal `Go`. The bare mark is for light
    grounds only — the navy hull vanishes on `#0A1620`.
  - **Icon / splash / favicon replaced** (were Expo template art): `icon.png`
    is the cream tile, Android foreground + monochrome are the transparent
    boat at 58.6% (inside the 66dp safe circle), `splash-icon.png` is the
    rounded tile at `imageWidth` 140 on `#0A1620`, `adaptiveIcon` is
    `#F7F8F6` with no `backgroundImage` (file deleted).
  - **Web:** landing loader = seal, nav + footer = tile, both dashboard
    sidebars = tile (logo box 80→64px, img 74→56px, teal halo → soft
    shadow), portal login header = seal (it had no logo at all). The kayak
    `logo-BangkaGo.png` copies are deleted, and a real `images/favicon.png`
    now backs the 27 dashboard `<link rel="icon">` tags that 404'd.
  - **Animation is preview-only** (`brand-preview.html` §7, anchored
    `#animation`): A · Moored and B · Under way, CSS keyframes, both stop
    under `prefers-reduced-motion`. Nothing in the app or web moves until
    it is approved; the app would animate the same two groups with
    Reanimated (already installed).
  - **Next:** Expo Go caches the app icon — run `npx expo start -c` and
    relaunch before judging it; check the welcome seal at 112px on the demo
    phone.

- **2026-10-22 — Demo-bug batch 1: fresh manifests, departure gate, no
  holds while sailing, live strait weather (migration 067 PENDING — USER
  MUST RUN, after 066; gates: tsc clean, lint 0 errors / 135 warnings).**
  - **1.1 fresh manifests:** `getActiveManifest` has a date floor; a
    departed manifest survives midnight and `cancelActiveManifests` skips
    departed rows; `stampManifestDeparture()` is a hard gate before En
    Route; named bookers/companions populate manifest rows (no ghost
    passengers or cancelled stubs).
  - **1.2–1.3:** "Start Trip" → "Prepare Departure"; the manifest shows the
    real parcel count.
  - **1.4 no holds at sea (067):** `bangkero_at_sea()` plus exclusions in
    `assign_next_hold` (live-holder gate, demo bypass, FCFS queue) and
    `refresh_holds` sweeps a live hold from a boat that has departed.
    **067 was corrected before its first run:** its `assign_next_hold`
    body is 050's verbatim (keeps `is_dispatchable` for parcel stubs and
    020's advance early-return) + the at-sea checks, with the execute
    grants. The hold is released on departure.
  - **1.5:** Sail is disabled until every same-day booking has an
    `onboardedAt`; "Open departure checklist" stays enabled.
  - **2.1–2.3:** Finalize stays manual; Departure shows live Open-Meteo
    weather at the route midpoint; Weather sits below Checklist; the step
    highlight is scroll-linked (footer = Ready at the bottom).
  - **3.1–3.2:** One shared strait point (10.27, 124.03), explicit WMO
    labels (drizzle/showers/rain split), one-line sailing advice (care at
    25 km/h or 1 m; rough at 40 km/h or 1.5 m), mirrored in web
    `sea-weather.js` + the admin dashboard strip.
  - **Next:** run 067 → 068, then smoke: a second same-day request while
    sailing (no offer to that boat), Sail gated until boarding completes,
    strait weather card, flat island-hop price, rental tier.

- **2026-10-22 — Category 4 pricing batch: whole-boat island hop + flat
  whole-day rentals with capacity tiers (migration 068 PENDING — USER MUST
  RUN, after 067; gates: tsc clean, lint 0 errors / 135 warnings, changed
  web scripts parse, expo-doctor unchanged — only the three known SDK-57
  patch drifts).**
  - **Island hop:** `island_packages.price` is now the whole-boat price —
    `book-package.tsx` no longer multiplies by pax and the catalog/summary
    read "per boat". Pax still rides as the booking's seat count, so
    dispatch/capacity are unchanged. No package rows were reseeded; the
    existing prices now mean per boat (admin keeps editing them).
  - **Rentals:** one flat whole-day charter price per boat instead of
    `hourly_rate × hours`. Migration 068 adds nullable
    `bangkas.standard_price` (positive CHECK, no demo reset). Effective
    price = saved `standard_price`, else the demo capacity tier — under 15
    pax ₱3,500, 15+ ₱7,000 (`tierStandardPrice` in `rental.service`). The
    hours stepper is gone from rental-form; `createRental` re-reads the
    price server-side and records `boat_rentals.hours = CHARTER_HOURS (8)`
    because the column is NOT NULL. Historical rows keep their hours (cards
    show "Whole day" at 8h+, otherwise "Nh"); `hourly_rate` stays for
    history only.
  - **Bangkero desk:** "Save price" writes `standard_price`; the card shows
    the boat's capacity and its tier default. The passenger catalog, rental
    form and My Rentals all read the effective whole-day price.
  - **Web admin Manage Bangka:** the stale Hourly Rate field became
    Standard Price (blank = tier; detail shows "Tier · ₱3,500/₱7,000");
    `bangkas.js` maps/writes `standard_price`, `vessels.js` dropped its dead
    `hourlyRate`. Admin web boat-rentals rows keep `{hours}h`.
  - **Safe to run late:** the app reads `bangkas` with `*`, so before 068
    every boat falls back to its tier; only saving a price errors.
  - **Next:** run 062 → 063 → 064 → 065 → 066 → 067 → **068**, then: book
    an island hop with 3 pax (total = package price, not ×3); charter a
    <15-pax boat (₱3,500) and a 15+ boat (₱7,000); edit a bangkero's
    standard price and confirm the passenger catalog shows it; clear the
    price in web Manage Bangka and confirm the tier shows again.

- **2026-10-21 — Bookings & payments truthfulness batch: guarded admin
  booking cancel, escrow state transitions, combined date-range payment
  report (migration 066 PENDING — USER MUST RUN, after 065; gates: tsc
  clean, lint 0 errors / 133 warnings, all three inline scripts parse,
  expo-doctor unchanged — only the three known SDK-57 patch drifts).**
  - **Migration 066 `066_admin_booking_cancel.sql`:** guarded
    `admin_cancel_booking(booking_id, reason)` RPC. Manage Bookings' old
    Status/Cancel buttons called a service with no admin UPDATE path, so
    they updated 0 rows and still reported success. 066 is admin-only,
    locks the row, allows pending/open/accepted only, refuses departed or
    boarded trips, refuses while a pending/approved downpayment exists
    (refund it first), stamps `cancelled_at`/`cancel_reason`, clears the
    hold, and notifies the passenger. `bookings.js` replaces
    `updateStatus` with `cancel`.
  - **Manage Bookings:** status filter/badges now use the DB vocabulary
    (pending / open / accepted / completed / cancelled) instead of
    "Confirmed"; customer falls back to the joined `users` name/phone;
    trip date is pinned to Asia/Manila and falls back to
    departure/created time; the free-form status modal is gone — only a
    guarded Cancel action remains (disabled, with the reason, for
    departed, boarded, completed, already-cancelled, or escrow-held
    rows); details show the real record id, lifecycle timestamps,
    downpayment state and cancel reason; manifest trip date uses the same
    helper.
  - **Downpayments:** rows are keyed by downpayment id (not the filtered
    index); the review modal shows the real downpayment status, target
    trip/rental status, reviewed timestamp and a "refund due" warning
    when a cancelled trip still holds pending/approved escrow. Approve is
    disabled for a cancelled target; Refund is available for pending and
    approved rows. Approve/refund services now do conditional status
    updates (`.eq('status','pending')` / `.in('status',[pending,
    approved])`) and restore the row if the 020 gate RPC fails, so a
    double-click or two admins cannot double-review. Manage Payments
    deep-links a row here with `?id=`.
  - **Manage Payments:** now a real combined fare + GCash escrow
    transaction list (was a mocked array): booking/rental ref, payer,
    method, target status, Manila date, detail modal, and a status filter
    that distinguishes fare Paid / Pending / Unpaid (completed trip) /
    Void (cancelled trip) / Failed / Refunded from escrow rows. "Generate
    Report" is a real date-range report with count/gross/paid/pending/
    unpaid/void/escrow/refunded totals and a jsPDF table, replacing the
    fake single-row receipt. The raw DB status stays in the detail modal.
  - **Mobile parity:** `src/services/downpayment.service.ts` gets the
    same conditional approve/refund guard and rollback, so the app and
    web cannot double-review or overwrite a concurrent decision.
  - **Next:** run 062 → 063 → 064 → 065 → 066, then with an admin login:
    cancel an open booking and confirm the passenger notification; try
    cancelling one with a pending downpayment (must refuse), refund the
    downpayment on Downpayments, then cancel; approve a pending
    downpayment twice (second must say already reviewed); refund an
    approved row; filter Manage Payments to Void/Unpaid and generate a
    report for a date range containing both fares and downpayments.

- **2026-10-21 — Admin dashboard truthfulness batch: real account suspension,
  derived vessel status, Manage Ports & Routes (migration 065 PENDING — USER
  MUST RUN, after 064; gates: tsc clean, lint 0 errors / 133 warnings;
  expo-doctor reports only three patch-level SDK-57 version drifts, unrelated
  to this batch).**
  - **Migration 065 `065_user_suspension.sql`:** `users.is_suspended BOOLEAN
    NOT NULL DEFAULT false` + `users_guard_suspension` BEFORE UPDATE trigger
    (only admins, or a null-uid SQL-editor/service-role session, may flip it —
    `users_update_own` would otherwise let a suspended user clear their own
    flag). No demo reset; nobody is blocked until an admin suspends them.
    Enforced in the app (`fetchUserDoc` throws; silent revalidation now
    surfaces `deleted|suspended`, so a live session dies on the next realtime
    tick) and on the web (`role()` returns `'suspended'`; the portal signs out
    and explains). Safe to run late: both select `*`, so before 065 the flag
    reads absent; only Suspend errors.
  - **Manage Users:** the status filter/modal now read the enforced flag and
    show Active / Suspended / **Deleted** (a soft-deleted bangkero can never
    sign in even with `is_suspended = false`). The old page read
    `is_verified`, which is false on every app sign-up, so every real user
    looked Suspended and suspending did nothing. Joined is date-only pinned to
    Asia/Manila. Status/role writes are keyed by uid, not the filtered-row
    index. The Suspend deep-link page reads the same rules. Names are
    HTML-escaped.
  - **Manage Bangka:** rebuilt on the real tables (045/047/048/049):
    Capacity and Max Load read/write `bangkas.capacity` / `max_load_kg`;
    Status is derived, not stored — Unverified (no verified, non-deleted
    owner) → Unavailable (`is_active = false`) → On Trip / On Rental (today's
    accepted bookings by `operator_id`, or a live today rental) → Offline
    (owner `is_available = false`) → Available. Current Use shows
    `BGO-… · n pax · Port → Port` or `Rental · nh`. New Edit action fixes
    capacity/max load/fare/owner (photo preserved). Delete calls
    `admin_delete_bangka`, Restore calls `admin_restore_bangka`, and
    Deactivate now keeps the owner (the old code nulled `bangkero_id`) while
    clearing `rental_listed`. Guards: the service refuses unverified/deleted
    owners and a second boat per bangkero (the app reads their boat with
    `maybeSingle`), and deletion is blocked while the owner holds any accepted
    trip — 049 only checks `bookings.bangka_id`, which accepted trips never
    set. Actions are id-keyed and rows are escaped.
  - **Manage Routes → Manage Ports & Routes (label only; URL and
    `data-page` unchanged):** new ports table with add/edit/delete (slug id
    generated from the name and frozen after creation, coordinates, island
    group/name, queue radius 50–5000 m, active) validated against the DB
    CHECKs; Delete explains FK refusals (queues, manifests, schedules, demand)
    and suggests deactivating. Routes gain a Base Fare column and id-keyed
    actions; estimated minutes are required 1–600; stop management prefills
    the next order, rejects duplicate ports/orders and reorders by writing the
    whole order list; route delete relies on `route_stops`' existing cascade
    instead of deleting stops first. Sidebar + both layout-loader topbars
    renamed.
  - **Served-vs-duplicate fix (found on smoke):** the dashboard services are
    loaded from `web/assets/js/services/` (`../../assets/js/services/...`),
    but this batch had edited the stale duplicate copies under
    `web/BangkaGO-WEB/assets/js/services/` — so `manage-users` and
    `suspend-user` threw `setSuspended is not a function`, and Manage Bangka /
    Manage Ports ran on old services. The new `users.js`, `bangkas.js` and
    `portsRoutes.js` now live in the served tree (`users.js` keeps its
    phone-first search, `bangkeros.js` needed no change — the served copy is
    already newer than the duplicate) and the dead duplicate services folder
    is deleted. G6 was a symptom of that duplicate:
    `manage-bangkeros.html` is fine, the served `bangkeros.js` exports
    `listDeleted`/`softDelete`/`restore`. The mobile
    `(admin)/manage-ports.tsx` still creates ports with an empty id
    (tracker G7).
  - **Next:** run 062 → 063 → 064 → 065 → 066 (see the entry above),
    then: suspend a passenger (app
    lands on the suspended screen; portal refuses sign-in), reactivate; try
    deleting a vessel mid-trip (must refuse); deactivate/activate; add a port
    and edit its coordinates; delete a route with trip history (clean
    "set inactive" message).

- **2026-10-21 — Demo-readiness batch: booking rules v3, accept desk rebuild,
  Open-Meteo weather on all six surfaces, input validation, map legibility
  (gates green: tsc clean, lint 0 errors / 133 warnings, expo-doctor 21/21).**
  - **Migrations 062 + 063 + 064 PENDING — USER MUST RUN, in that order,
    after 061.** 064 `admin_parcel_items_read.sql`: admin SELECT on
    `parcel_items` (038 covered `parcels` + `passenger_details` only), so
    the admin trip manifest can list what cargo is aboard; without it the
    item rows read empty and the card just shows the parcel header.
    062 `booking_rules_v3.sql`: drops 027's one-trip-per-bangkero-per-day
    trigger (multiple same-route accepts until the boat is full are the
    point; route + capacity stay enforced by 008 inside
    `accept_booking_hold`), drops 023's one-active-booking-per-passenger
    index, and adds `enforce_passenger_booking_slot()` +
    `trg_bookings_passenger_slot` — one active SAME-DAY booking per
    passenger, advances clash only on the same date AND slot; occupying
    statuses pending/open/accepted. 063 `port_coordinates.sql`: nine real
    Google-Maps coordinates and two renames (`st-vicente` → "Santa Rosa
    Port, Olango Island", `hilotongan` → "Gilutongan Island") — IDs are
    untouched, so routes/packages follow. Both are no-demo-reset. Until
    062 runs, a second same-day accept still raises 027's error.
  - **Accept desk rebuilt (`BangkeroTripSheet`):** accepting no longer jumps
    into the QR scanner. It opens a sheet that keeps the request list
    behind it: boat-load bar (pax/capacity), SOLO and GROUP sections, the
    just-accepted row highlighted, plus Notify passengers / Scan boarding
    QR / Sail. Sail asks first — "Boat not full (x/y). Sail anyway?" when
    capacity is known. Advance bookings show sailing date + slot and no
    scan. The same sheet opens from ACTIVE TRIPS ("Boat load ›") to review
    the whole load.
  - **Notifications that actually ring:** `expo-haptics` + `expo-audio`
    (+ `expo-asset`) and a bundled `assets/sounds/ping.wav` behind
    `alertPing()`. Bangkero home pings on a newly arrived request; the
    passenger layout pings when a booking flips to accepted and on every
    notification insert (so "Boat is ready" rings too). Local
    notifications remain a no-op in Expo Go on Android.
  - **Accept/close rules:** same-day accepts are blocked while a trip is at
    sea (advance accepts stay open); home shows an "ON TRIP · SAILING NOW"
    banner as the way back; en-route absorbs hardware back
    (`useLockBack`, no header back, `gestureEnabled: false`) so departure
    can never be re-entered. Arrived's Complete Trip now asks for
    confirmation, and the `force_complete_trip` fallback only runs with
    `arrival_bypass` on. Old bug: any completion failure silently
    force-completed trips with nobody boarded.
  - **Booking status:** `advanceLocked` was inverted (locked AFTER the
    slot arrived); the boarding scanner is hidden for future-dated trips.
  - **Passenger booking rule mirror:** `getActiveBooking(uid, {scheduledDate,
    scheduledTime})` — one active same-day booking (date NULL or today),
    advances only clash on the same date + slot; book-ride checks with the
    chosen schedule.
  - **Validation everywhere:** `src/utils/validation.ts` (`nameError`
    2+ letters, `addressError`, `textError`) now guards sign-up, the
    companion form (incl. address), both profile saves, padala receiver /
    contact / item names / quantity, and the report-issue email. Password
    fields no longer flip `editable` while submitting and the secure-text
    toggle ignores Android's spurious empty change — that was the "password
    clears / starts over" bug.
  - **Map:** OpenStreetMap tiles are no longer inverted to near-black, and
    the recentre / + / − stack is gone. `showControls`/`controlsOffset` were
    removed from `OSMMap`/`MapContainer`.
  - **Passenger UI:** burger lives on home only (`showDrawer` default false);
    book-ride highlights the departure row and opens its picker when a
    destination is tapped first, same-island ports are hidden from the
    destination list, the footer quotes ₱/passenger and the total no longer
    collapses to "₱…"; fares-info grew a port search with routes grouped by
    origin; contact-bangkero is always tappable (falls back to an
    explanation); profile's redundant email line is gone.
  - **Labels:** one shared `bookingTypeLabel()` (SOLO / GROUP · n pax /
    PADALA · mode / BOAT RENTAL + ISLAND HOPPING + ADVANCE date · slot /
    TODAY · slot) on passenger My Bookings, bangkero My Trips and both
    request cards. Departure trip details read live accepted pax/parcel
    counts before the manifest is finalized.
  - **Weather (Open-Meteo, free for non-commercial use, no key, no billing —
    the CC BY credit line must stay):** `getLiveWeather` (forecast +
    marine wave height, 15-min AsyncStorage/localStorage cache, stale
    fallback) behind `WeatherCard` on passenger home, bangkero home, admin
    home and coastguard home; `web/BangkaGO-WEB/assets/js/sea-weather.js`
    fills the admin dashboard strip and the coastguard dashboard's Weather
    KPI.
  - **Admin console:** profile lost the synthetic `bangkago+<phone>@gmail.com`
    line (it is the auth address, not an inbox); the drawer no longer carries
    a Profile row (`menuFor` skips admin as it already skips bangkero — the
    admin home header icon still opens Profile + Sign Out); "Active Trips" is
    now "Trips" (menu, admin home MANAGE, screen header, profile menu) since
    the list shows completed/open/accepted too; and every trip card opens
    `/(admin)/booking/{id}`, which gained a MANIFEST card — booker + phone,
    `passenger_details` companions (age/sex/contact/address, boarded/no-show)
    and the booking's parcel with receiver, mode, weight and `parcel_items`
    lines (064).
  - **Next:** Expo Go smoke of the accept loop (accept → sheet → accept a
    second → Notify → Sail), a second same-day booking must raise, an
    advance booking must still accept while sailing, and the web
    dashboards' weather strip over venue wifi.

- **2026-10-20 — FrontPage contact messages table (migration 061, PENDING;
  gates green: tsc clean, lint 0 errors / 131 warnings, expo-doctor 21/21).**
  - **Migration 061 (PENDING — current USER MUST RUN, after 060):**
    `migrations/061_frontpage_submissions.sql` — the table the FrontPage
    "Send Message" (Contact Us) and "Join Us" forms insert into as anon,
    and that Admin → Report & Compliance → User Feedback reads back
    (`submission_type = 'contact'`). It had been referenced in code since
    the web merge but no file existed under any number: 050 was already
    taken by parcel_modes_option_b, and the slot first used here (057)
    was subsequently claimed by the parcel-polishing batch — the file is
    now 061, and the stale `050_…` error string in
    report-compliance.html says 061. Append-only from the client
    (INSERT policy with full validation, no UPDATE/DELETE policies),
    admin-only SELECT via the `users.user_role = 'admin'` EXISTS
    pattern; `partner_role` is limited to the three options the form
    actually offers (Passenger / Bangkero / Bangka Operator) — keep it in
    sync with `joinRole` in `web/FrontPage/index.html`. No demo reset.

- **2026-10-20 — Core sailing batch: en-route screen, offline GPS outbox,
  stuck-departure monitor, DEV skip-sailing, passenger surfacing
  (gates green: tsc clean, lint 0 errors / 130 warnings, expo-doctor 21/21).**
  - **Migration 056 (PENDING — current USER MUST RUN, after 055):**
    `sync_track_points(p_bangka_id, p_points jsonb)` — the offline
    outbox's flush target: client timestamps validated (range + 5-min
    future / 24-h past skew), batch 1–500, boat ownership proven
    server-side (008's `report_boat_position` picks the boat with
    `ORDER BY id LIMIT 1` and stamps `now()` — unsafe to replay), then
    port-queue presence synced from the NEWEST point only using 008's
    enter/leave logic. Adds `vessel_tracking (bangka_id, recorded_at
    DESC)` index. Also `cancel_own_booking` RAISEs once
    `depart_time IS NOT NULL` — closes the post-departure cancel hole
    (`'accepted'` persists through sailing, so trip_stat never blocked
    it). No demo reset.
  - **Offline GPS outbox** (`tracking.service` + `useLocationTracking`):
    every fix is written to AsyncStorage FIRST (FIFO, 720 ≈ 2 h @ 10 s,
    drops oldest), then flushed in ≤500-point batches; flush retries on
    every tick and on AppState-active; a DB without 056 falls back to
    the legacy single-point `report_boat_position`, so tracking never
    breaks pre-migration. Chip states: `● RECORDING` /
    `OFFLINE · N points saved`.
  - **NEW `(bangkero)/en-route.tsx`** — the sailing phase that lived
    nowhere before: `departure.tsx` "Ready to Depart" now pushes here
    (it used to push `arrived`, whose mount-stamp made every trip
    teleport departure→arrival in 0 seconds). Screen shows the route
    line + own boat marker (newest of server fix vs local queue wins),
    progress % / remaining distance (`haversineM`), ETA = `depart_time`
    + route estimate × (1 − progress), RECORDING/OFFLINE chip, SOS, and
    **I have arrived** → stamps `stampManifestArrival` then
    `arrived.tsx` (its idempotent mount-stamp remains the offline retry
    path; Complete Trip keeps its existing retry banner).
  - **Stuck-departure monitor** (same screen): 60 s position samples,
    after 4 min with <100 m displacement and <0.5 m/s → prompt
    "Your boat has not moved in 4 minutes. Is there a problem?"
    [we're fine / we need help → SOS]; **no answer in 60 s → auto
    `safety_alerts` insert (severity high)**, re-prompt every 5 min.
    Escalation is suppressed while `arrival_bypass` is on so rehearsals
    don't fill the admin's alerts page (the prompt itself still shows —
    demoable). Offline escalation is swallowed → LAUNCH_DEFERRED B13.
  - **DEV · Skip sailing →** chip on en-route, rendered only while
    `dev_flags.arrival_bypass` is on (reuses the existing switch — no
    new flag, no new migration): runs the exact Arrived handler, so a
    rehearsal goes depart → sail → skip → close-out with one tap. Flip
    it in Admin → Developer Options before the demo.
  - **Passenger surfacing:** trip-en-route rail keys step 1 off
    `depart_time` (was `onboarded_at` — "On the way" used to light up
    while the boat was still moored), status line shows
    "On the way · ETA ~h:mm", a 1 s clock ticker drives "boat last seen
    Xm ago" (warning past 5 min), and the map now draws the
    departure→arrival route line (`from/to` were never passed).
    booking/[id] caches a booking snapshot in AsyncStorage and replays
    it under an offline banner when the fetch fails.
  - `sailing.tsx` is a different, pre-existing screen (per-sailing
    manifest detail from the trips list) — kept as is; the new tracker
    is `en-route.tsx` to match the passenger's `trip-en-route`.
  - Foreground-only at sea stands (B1): the demo story is
    airplane-mode sync, not screen-off tracking.
  - **USER MUST RUN (current): `migrations/056_offline_track_sync.sql`**
    in the SQL editor, after 055. Until then the outbox keeps queueing
    to its 720 cap and reports fall back to the legacy single-point
    path (no data loss, no crash).
  - **Next:** Expo Go smoke — depart → sail (airplane mode: chip counts
    up, flushes on reconnect) → 4-min stuck prompt → DEV skip → arrived →
    close-out; passenger rail + staleness + offline snapshot; cancel a
    departed booking (must raise).
- **2026-10-16 — Web hardening batch: admin audit trail + rating-adjust
  knob (migration 038, APPLIED same day), auto-logout fixed, live OSM
  fleet maps, real manifest + PDF, phone-first users, perf pass
  (gates green: tsc clean, lint 0 errors / 124 warnings, expo-doctor
  21/21, `npm run web` smoke 34 URLs 200).**
  - **Migration 038 (PENDING):** `audit_log` table (SECURITY DEFINER
    trigger fn + triggers on 11 tables — users, bangkeros,
    bangkero_verification, dev_flags, downpayments, bookings,
    boat_rentals, ports, routes, safety_alerts, bangkas; actor id+role
    snapshot, changed columns old→new; bangkero rating/verification
    columns audited regardless of actor so passenger penalties are
    blamed too), realtime publication, admin-only RLS (coastguards
    cannot read audits), `admin_set_bangkero_rating(bangkero, penalty,
    recovery)` RPC (admin-guarded, validated 0–5, returns
    `bangkero_effective_rating()`, self-auditing), plus admin SELECT
    policies on `passenger_details` AND `parcels` — without them the web
    manifest reads 0 rows. SQL-editor writes (no JWT) are not audited —
    accepted limit, see LAUNCH_DEFERRED A6.
  - **Auto-logout root cause fixed:** `role()` (web/supabase-client.js)
    now returns `'unverified'` for can't-verify vs `null` for
    truly-signed-out (3 retries w/ backoff); layout-loader guard retries
    4× and shows a connection banner + auto-retry instead of bouncing a
    signed-in admin to bangkaGo-access.html on a wifi blip; parallel
    config+UMD load. All 9 pages' "Authentication required. Redirecting…"
    catch blocks replaced with connection-error messages.
  - **Vendored, zero CDN:** bootstrap 5.3.3, bootstrap-icons (woff2),
    Leaflet 1.9.4, jsPDF + autoTable, Sora/DM Sans under
    `web/assets/vendor/` (venue-wifi reasoning, same as supabase UMD);
    all 32 pages swapped.
  - **Maps:** `web/assets/js/fleet-map.js` (lazy-loads vendored Leaflet,
    divIcon dots colored by signal, debounced updates) wired to admin
    monitor-fleet, coastguard monitor-fleet and coastguard index —
    `map.jpg` replaced by live `vessel_tracking` data; route pills' ETA
    math stays an age-based estimate (LAUNCH_DEFERRED A7).
  - **Ratings + audit pages:** ratings.html gets the admin adjust knob
    (target slider 0–5★ back-solving the penalty, penalty 0–5/0.1,
    recovery 0–5, live before→after preview, MANDATORY confirm on every
    change) calling `admin_set_bangkero_rating`; single ratings fetch
    (was double). NEW `audit-log.html` + `services/audit.js` (actor/table
    filters, old→new diff, detail modal, live) — sidebar entry added,
    "View Manifest" sidebar entry removed (file kept).
  - **Manage Bookings:** View Manifest now reads THIS booking's real
    booker + `passenger_details` companions (incl. 028 address) +
    parcels/items — not a guessed trip_manifest row; jsPDF A4 export
    (lazy-loaded); trip-date from/to filter; status-modal X can no longer
    submit (was falsely reporting success) and closing with unsaved
    edits asks for confirmation; realtime keeps active filters.
  - **Users/bangkeros:** manage-users phone-first (column, search,
    modals — email was always N/A), LGU removed from role
    dropdowns/badges/alert-recipient allowlist (branding text untouched);
    manage-bangkeros "Applicant"→"Bangkero Name", "Assigned Bangka"→
    "Bangka Name", real doc thumbnails with icon fallback, short IDs
    with full-on-hover; manage-bangka "View"→"Details".
  - **Data-integrity fix found on the way:** filtered-table row actions
    on manage-users/alerts/payments/bookings indexed the UNFILTERED
    array — Status/Resolve/Cancel could hit a different row during a
    search. All keyed by id now.
  - **Perf:** `enrichBangkeros` 2 queries total (was 2/row), bounded
    vessel fetches (1000 global / 500 per-boat, newest-first),
    realtime queue-until-ready + 400ms debounce, `innerHTML +=` →
    `map/join` on every table render, all load spinners paired with
    `showLoading(false)` (boat-rentals' script block was duplicated 7× —
    deduplicated 523→196 lines).
  - **app.json:** `ios.icon` removed — it pointed at the Expo template's
    `assets/expo.icon` directory (expo-symbol art, not BangkaGo); iOS
    falls back to the real `./assets/images/icon.png`. This is what
    restored expo-doctor to 21/21 (doctor is unpinned; latest tightened
    the `.icon`-directory check). The unreferenced `assets/expo.icon/`
    dir is kept for now — deletable.
  - **MIGRATIONS APPLIED 2026-10-16 (user, SQL editor, in order):**
    `036` → `037` → `038_admin_audit_and_rating_adjust.sql`. 036 and 037
    each carried a ⚠ DEMO RESET (036 wiped ALL ratings + penalties; 037
    reset every bangkero to `incomplete` and nulled their 4 doc paths —
    files stayed in storage, gcash_qr_url untouched). Web audit /
    manifest / ratings all read live DB values now.
- **2026-10-16 — Rating rule v2, bangkero `incomplete` status, booking-form
  fixes, admin escrow steps, two new web pages (migrations 036 + 037,
  applied same day — see the batch above).**
  - **Ratings (036 + TS):** effective rating now comes from one SQL RPC
    `bangkero_effective_rating` — smoothing with a four-5★ prior
    (`(sum+20)/(count+4)`), − penalty, + recovery stars; floor 3.0 → 1.0
    (gates_ok/bangkero_rating_ok recreated in 036, same name so
    assign_next_hold/accept_booking_hold pick it up with no body patch);
    while ≤1.0★ a clock runs and after 2 days the bangkero regains +1★
    (`rating_low_since`/`rating_recovery_stars` columns, tick runs inside
    the VOLATILE RPC); `ratings_insert_own` RLS tightened to the booking
    owner + owner check in rate-trip; `getEffectiveRating` is now a thin
    RPC call (local mirror deleted), `MIN_ACCEPT_RATING = 1.0`, copy
    updated (auth friendlyError, home chip/banner, ratings screen).
    `dev_flags.gates_bypass` still lifts everything — unchanged.
  - **Bangkero documents (037 + TS):** new status `'incomplete'`
    (CHECK widened, DEFAULT moved off 'pending'); signup writes it;
    documentsRoute falls through to verify-boat so the upload screen can
    never be skipped; admin document-review queue drops its `?? data[0]`
    fallback (incomplete rows are unreviewable); operators filter chip +
    STATUS_STYLE entries, profile badge "Upload documents", bangkero-home
    "Upload documents" banner; web manage-bangkeros badge "Not submitted".
  - **Mobile fixes:** Start Trip no longer permanently disabled on
    same-day trips (advanceLocked now keys on `scheduledDate > todayIso()`
    only — SchedulePicker clears slots for today); the "Downpayment not
    recorded" fallback row now shows only for advance bookings
    (`isAdvanceDate`); CompanionForm row ✕ → ✏️ edit (prefilled modal,
    Save changes) with a Remove passenger button inside the modal.
  - **Escrow UX:** numbered "How to confirm this downpayment" steps card
    on mobile Admin → Downpayments (+ reminder in the decision modal);
    GCash reference-number input REMOVED from payment.tsx and
    rental-form.tsx (receipt image only, `referenceNum: ''` — admin reads
    the Ref No. off the image; OCR deferred, researched: OCR.space free
    25k/mo, see LAUNCH_DEFERRED B9a).
  - **Web (new pages):** `admin-dashboard/downpayments.html` (escrow
    review: steps card, receipt viewer, Approve/Refund) and
    `admin-dashboard/ratings.html` + `assets/js/services/ratings.js`
    (per-bangkero avg/count/penalty/recovery/effective, Locked pill ≤1.0★,
    per-rating detail modal); sidebar entries (Operations → Downpayments,
    Analytics → Ratings) + topbarMeta keys in the LIVE loader.
    `payments.js` approve/reject rewritten to the REAL flow (row update +
    `review_advance_escrow` RPC + best-effort notifications — the old
    `approve_downpayment`/`reject_downpayment` RPCs never existed).
  - **MIGRATIONS APPLIED 2026-10-16:** `migrations/036_rating_rule_v2.sql`
    then `migrations/037_bangkero_documents_incomplete.sql` (both contain a
    ⚠ DEMO RESET: 036 wiped ALL ratings + penalties; 037 reset every
    bangkero to `incomplete` and nulled their 4 doc paths — files stay in
    storage, gcash_qr_url untouched).
  - **Stored, not built (user decision):** admin Approve guard on
    missing files → LAUNCH_DEFERRED C9.
- **2026-10-10 — Static web merged into `web/` + Supabase login wired.**
  - Source: `insik\BASE-WEB\BangkaGO-WEB` (incheckk/BangkaGO-WEB, PR #11)
    copied as-is into `web/` — layout preserved (relative links span
    `bangkaGo-access.html` → `BangkaGO-WEB/{admin,coastguard}-dashboard/`,
    topbars → `../../bangkaGo-access.html`, landing = `web/FrontPage/`).
  - Wired: `web/config.js` (EXPO_PUBLIC_* URL + anon key, NEVER the
    service-role key), `web/supabase-client.js` (supabase-js 2.112.4 UMD
    from CDN, same version as the app; mirrors `phone.ts` so login takes
    a PH mobile number), real `signInWithPassword` in `bangkaGo-access.html`
    (demo admin/admin123 bypass REMOVED by decision), role guard at the top
    of each dashboard's `layout-loader.js`, topbar Logout now signs out of
    Supabase.
  - Not wired yet (LAUNCH_DEFERRED `[G]`): dashboard page data is still
    mocked HTML arrays; guard is client-side only (RLS is the boundary).
  - Run the web: `npm run web` → http://localhost:3000 (HTTP required —
    partials load via fetch). Landing `/FrontPage/`, portal
    `/bangkaGo-access.html`. Mobile app untouched; gates unaffected.
- **2026-10-08 — Passenger nav cleanup + booking-flow fixes + QR/manifest
  upgrades (gates green: tsc clean, lint 0 errors / 123 warnings,
  expo-doctor 21/21).**
  - Nav: bookings + trip history merged into `bookings.tsx` (filter
    chips active/completed/cancelled/all navigate by status);
    `trips.tsx` and `wallet.tsx` DELETED; Trip History/Wallet removed
    from profile + menu.ts; home drawer no longer lists Home; "See
    all" → bookings. Typed routes regenerated (`expo start` CI).
  - Book-ride: destination chips hidden until a departure is picked
    ("Pick a departure first"); CompanionForm now has keyboard
    avoidance + tap-outside dismiss, format validation (letters-only
    name, age 1-120, `normalizePhone`), a required Address field,
    Reset button, and a confirm alert on Remove — all fields required.
  - Address plumbing: `passenger_details.address` (migration 028),
    createPassengerDetail/mapRow, JSON parse in payment + rental-form,
    shown on the bangkero sailing manifest.
  - QR verify branches on payload SHAPE (PAX* = companion, ref match
    = booker, else reject) with a refetch — a stale companion list no
    longer ticks the booker when a companion's code is scanned.
  - Date strips (SchedulePicker + rental-form) get `ScrollHintBar`
    (edge chevron only while content overflows); boarding pass is an
    accordion (one QR at a time, all collapsed); scanner accepts only
    codes whose centre lands inside the drawn 220×220 square (bounds +
    onLayout, fail-open when the platform reports no bounds).
- **2026-10-07 — Boat Rentals made reachable on bangkero + admin
  (gates green: tsc clean, lint 0 errors / 127 warnings, expo-doctor
  21/21).**
  - Bangkero: Phase 3D removed the header burger and no SideDrawer
    renders on the bangkero stack, so `menuFor('bangkero')` was dead
    code and `/(bangkero)/rentals` had no entry point — added
    "Boat Rentals" to the Profile screen MENU_ITEMS/ROUTE_MAP (the
    profile screen IS the bangkero nav hub).
  - Admin: new read-only `(admin)/boat-rentals.tsx` screen (status
    filter chips, realtime, awaiting_payment rows point to
    Downpayments) + `listAllRentals()` in rental.service.ts + admin
    menu entry above Downpayments. Admin money actions stay in
    Downpayments — no duplication.
  - Lint baseline 126 → 127: one more instance of the known
    demoted `react-hooks/set-state-in-effect` pattern (same
    `useEffect(load)` as downpayments and ~40 screens).
  - Note: `menuFor('bangkero')` still exists in menu.ts but nothing
    renders a bangkero drawer — entries must go through
    `(bangkero)/profile.tsx` MENU_ITEMS.
- **2026-10-07 — Boat rental module completed + whole-day booking
  conflicts (migration 027; gates green: tsc clean, lint 0 errors /
  126 warnings, expo-doctor 21/21).**
  - `bangkas.rental_listed` opt-in: bangkero toggles it from the
    Boat Rentals screen (description card + Switch); passenger
    catalog only lists listed boats (seed lists demo boats).
  - Admin escrow approval now notifies the **bangkero** too (the
    rental only reaches their desk at approval); the premature
    creation-time notification in rental-form was removed.
  - One committed day per bangkero, DB-enforced by triggers (027):
    an accepted booking (ride or island-hop, scheduled_date/NULL=today)
    or a live rental blocks every other ride/package/charter that day
    in `accept_booking_hold`, rental inserts, and `confirmRental`.
    RAISE message surfaces through friendlyError.
  - rental-form dehighlights blocked dates via the
    `bangka_blocked_dates` RPC (SECURITY DEFINER, dates only).
  - departure.tsx now filters accepted trips to today (mirror of
    arrived.tsx) so an advance booking can't wedge "Ready to Depart".
- **2026-10-07 — M1-M6 build complete (all gates green: tsc clean, lint
  0 errors / 126 warnings, expo-doctor 21/21).**
  - **M1** — accept confirmation modals (book-ride accept + booking
    status), sail date/time chip label, clear-old-notifications
    (1-day cutoff, both inboxes), sailReminder banner on the booking
    screen.
  - **M2** — `utils/date.ts` (manilaTodayIso) replaces ad-hoc date
    math; fares-info copy = book up to 14 days ahead; passenger home
    "AI DEMAND TODAY" wired to real `demand_predictions` rows; ML
    pipeline ran end-to-end (RF R² 0.51, cutoff leakage-free),
    evaluate/predict/export_sql under `ml/`, migration 024.
  - **M3** — F screens cleared: manage-ports/manage-routes/reports
    wired into admin menu (PortSelect dropdowns), pending-operators +
    (passenger) booked/find-bangkero/parcel-details deleted;
    trip-en-route entry moved to the accepted-booking card; C1 no-op
    menu items removed; C2 contact-bangkero dials `tel:`.
  - **M4** — coastguard role: `UserRole 'coastguard'`, migration 025,
    `(coastguard)` group (live port queues + routes/fares, read-only),
    AdminScreenHeader role-aware, role redirects in every _layout,
    demo chip + seed account (needs 025 + reseed).
  - **M5** — shared `CompanionForm` (book-ride/package/rental-form);
    rental companions via `passenger_details.boat_rental_id` +
    migration 026 (nullable booking_id, XOR CHECK, RLS rental
    branches); party lists in my-rentals + bangkero rentals; B4
    close-out (arrived completes today's accepted bookings + flips
    manifest to 'completed', trip-summary reads includeCompleted,
    arrival_bypass demo switch = C7 switch 3, force_complete_trip
    RPC); B5 live vessel marker in trip-en-route (useVesselTracking
    via getBangkaIdForBangkero — bookings never carry bangka_id).
  - **M6** — LAUNCH_DEFERRED_FEATURES.txt rewritten (B4/B5/B12/C1/C2/
    C8/F/A4 shipped; D1→SDK 57; D2 pending list; D4 coastguard
    account) + this section.
- **USER MUST RUN:** `migrations/028_passenger_address.sql` (adds
  `passenger_details.address`). Everything else 022 → 023 → 024 →
  `ml/output/sql/insert_predictions.sql` → 025 → seed → 026 → 027 is
  applied (seed succeeded WITH `rental_listed`, which proves 027 is
  in). 028 is the only migration pending.
- **Next:** Expo Go smoke test (coastguard, companions incl. address
  on manifest, close-out, rental listing/escrow-notification/day-block,
  boat-rentals entry points, **merged bookings, QR accordion + scanner
  square, companion-scan ticks the right row**), then merge
  `chore/expo-sdk-57` to main.
- **ML pipeline trained** (feature engineering, aggregation, model
  training under `ml/`). In-app DemandBadge is still a placeholder —
  integration is deferred (B10).
- **Working end to end:** see CLAUDE.md SCOPE ("Working end to end
  today"). Don't regress it.

## Launch-critical debt — must clear before public launch

Digest of `LAUNCH_DEFERRED_FEATURES.txt` (source of truth — keep both in
sync when something is deferred).

**Security (section [E])**
- E1 — bookings RLS lets a passenger edit any column incl. `trip_stat`;
  move state transitions into guarded RPCs / revoke broad UPDATE.
- E2 — wallets and top-ups are client-writable; make them SECURITY
  DEFINER RPCs with server-side validation before real money exists.
- E3 — `trip_manifest` / `manifest_*` SELECT policies have `USING (true)`
  (PII readable by any authenticated user); tighten + re-audit all SELECTs.
- E4 — audit every SECURITY DEFINER RPC for `auth.uid()` guards,
  `search_path`, and REVOKE from PUBLIC/anon (`append_rejected_by` and
  the 002–007-era functions are known suspects).
- E6 — sign-up can leave orphan auth users when the profile insert fails.
- E7 — CLOSED by migration 083: `passenger_details` has owner/operator/admin
  UPDATE policies plus a guard trigger, and removal goes through the atomic
  `remove_passenger_detail()` RPC (no raw DELETE policy).
- E8 — `bookings_one_active_per_passenger` unique index still commented
  out (migrations/007:332); verify legacy rows first.

**Migration discipline**
- **Never re-run 002** (drops and recreates everything) and **never
  re-run 017** (blanket `UPDATE routes SET base_fare = 70` — resets
  every admin-edited fare). 017 is superseded by 021 (₱100).
- Migrations are applied **manually in the SQL editor, in numeric
  order**; they are not automated yet (D2).


**Not built yet, needed at launch**
- B1 — background GPS (Expo Go = foreground only; port queues and
  dispatch fail with the screen off). Needs a dev build.
- B2 — push notifications (offer/hold alerts are realtime chips only;
  sailReminder 3b local reminder is a no-op in Expo Go).
- B9 — real GCash gateway; today payments are marked paid on board with
  an optional manual reference, escrow is settled out of band.
  (B12 coastguard, B4 close-out, B5 en-route tracking: shipped M4/M5.)

**Environment (D5, D2)** — upload a real GCash QR (Admin → GCash QR)
before any downpayment demo; `docs` storage bucket is public — switch to
private + signed URLs at launch.

**Unwired screens (F)** — CLEARED (M3): manage-ports, manage-routes and
reports are wired into the admin menu; pending-operators, booked,
find-bangkero and parcel-details were deleted. If a screen ever shows up
here again, wire or delete it.

**Product rules to revisit (A)** — strict queue-only can stall requests
forever; 3-min hold / 5-min dwell / 3-min freshness are demo numbers;
`bangkas.standard_price` falls back to the capacity tier (₱3,500 under
15 pax, ₱7,000 at 15+); `island_packages.price` now means the whole boat.
(A4 island-hop companion list — shipped M5.)
