-- =============================================================
-- 106 — Rides and island hops are capped by passenger seats
--
-- ALREADY APPLIED to the hosted DB on 2026-11-29 and verified there:
-- both functions use bangka_passenger_seats(), and fits_booking refuses
-- one passenger over a boat's seats while still accepting a 1-pax ride.
--
-- Panel note 1: "the bangka can have the capacity".
--
-- 105 (crew and load) made bangkas.capacity mean everyone the boat carries,
-- the bangkero and crew included. Rentals already cap at the seats left
-- after them. Rides and island hops did not: both go through the same two
-- checks below, and both compared passengers to the FULL capacity — so a
-- 10-capacity boat with 1 crew could accept 10 passengers into 8 seats.
--
--   seats = capacity − 1 (the bangkero) − crew_count
--
-- Two functions change, nothing else:
--   fits_booking                       — who a request is offered to, and
--                                        the accept RPC's space check (081)
--   enforce_bangka_capacity_on_accept  — the BEFORE trigger that refuses an
--                                        accept that would overfill the boat,
--                                        under an advisory lock (080)
--
-- Both bodies are 081/080 VERBATIM except the capacity lookup. Before this
-- was written, the live definitions were fingerprinted (md5 of prosrc) and
-- matched 081/080 exactly once normalised to CRLF line endings — so this
-- replaces exactly what is deployed, and undoes nothing.
--
-- Already-accepted trips are not re-checked: the trigger returns early for a
-- booking that was accepted before, so a boat over its new seat count today
-- keeps its passengers and simply takes no more.
--
-- The seat formula also lives in src/utils/seats.ts. Change both together.
--
-- Run manually in the SQL editor, AFTER 105 (crew_count must exist).
-- Idempotent: safe to re-run. No demo reset.
-- =============================================================

-- -------------------------------------------------------------
-- 1. One definition of a seat, shared by both checks
-- -------------------------------------------------------------
-- NULL capacity stays NULL: both callers treat "no boat on file" specially,
-- and GREATEST would otherwise turn a missing boat into 1 seat.
create or replace function public.bangka_passenger_seats(p_capacity integer, p_crew integer)
returns integer
language sql
immutable
as $$
  select case
    when p_capacity is null then null
    else greatest(p_capacity - 1 - coalesce(p_crew, 1), 1)
  end
$$;

-- -------------------------------------------------------------
-- 2. fits_booking — 081, capacity → seats
-- -------------------------------------------------------------
-- Same signature, parameter names and default as 081, so this replaces it
-- in place and every existing caller (assign_next_hold, the accept RPC)
-- picks it up unchanged.
create or replace function fits_booking(
  p_bangkero uuid,
  p_service text,
  p_pax int,
  p_date date default null
) returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_day date := coalesce(p_date, v_today);
  v_capacity integer;
  v_taken integer;
begin
  -- A rental is a whole-boat charter, not a seat sale.
  if p_service = 'rental' then
    return true;
  end if;

  -- Seats, not capacity: the bangkero and crew sail in the same boat (106).
  select bangka_passenger_seats(capacity, crew_count) into v_capacity
  from bangkas
  where bangkero_id = p_bangkero
    and is_active
    and deleted_at is null
  order by id
  limit 1;

  select coalesce(sum(b.num_of_passenger), 0) into v_taken
  from bookings b
  where b.operator_id = p_bangkero
    and b.trip_stat = 'accepted'
    and b.service_type <> 'cargo'
    and coalesce(b.scheduled_date, v_today) = v_day;

  return coalesce(v_capacity, 0) >= p_pax + v_taken;
end;
$$;

revoke all on function fits_booking(uuid, text, int, date) from public, anon;
grant execute on function fits_booking(uuid, text, int, date) to authenticated, service_role;

-- -------------------------------------------------------------
-- 3. enforce_bangka_capacity_on_accept — 080, capacity → seats
-- -------------------------------------------------------------
-- The trigger trg_bookings_capacity is bound by name, so replacing the
-- function body is enough; the trigger itself is not recreated.
create or replace function enforce_bangka_capacity_on_accept()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today    date := (now() at time zone 'Asia/Manila')::date;
  v_day      date := coalesce(new.scheduled_date, v_today);
  v_capacity integer;
  v_taken    integer;
begin
  -- Only a trip that is (or becomes) accepted occupies seats.
  if new.trip_stat <> 'accepted' or new.operator_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.trip_stat = 'accepted' then
    return new;
  end if;
  -- Parcel stubs carry a synthetic 1 pax and do not ride in a seat.
  if new.service_type = 'cargo' then
    return new;
  end if;

  -- Serialise every accept for this boat. Same key for every transaction,
  -- so the second one blocks here until the first commits.
  perform pg_advisory_xact_lock(hashtext('bangka-capacity:' || new.operator_id::text));

  -- Seats, not capacity: the bangkero and crew sail in the same boat (106).
  select bangka_passenger_seats(capacity, crew_count) into v_capacity
  from bangkas
  where bangkero_id = new.operator_id
    and deleted_at is null
  order by bangka_passenger_seats(capacity, crew_count) desc
  limit 1;

  -- No boat on file yet: never block the demo on missing master data.
  if v_capacity is null then
    return new;
  end if;

  select coalesce(sum(b.num_of_passenger), 0) into v_taken
  from bookings b
  where b.operator_id = new.operator_id
    and b.trip_stat = 'accepted'
    and b.service_type <> 'cargo'
    and b.id <> new.id
    and coalesce(b.scheduled_date, v_today) = v_day;

  if v_taken + new.num_of_passenger > v_capacity then
    raise exception
      'This boat is full: % of % seats are already taken on that date.',
      v_taken, v_capacity;
  end if;

  return new;
end;
$$;

revoke all on function enforce_bangka_capacity_on_accept() from public, anon;
grant execute on function enforce_bangka_capacity_on_accept() to authenticated, service_role;

NOTIFY pgrst, 'reload schema';
