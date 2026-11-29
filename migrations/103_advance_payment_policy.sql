-- =============================================================
-- 103 — Advance-booking payment policy
--
-- One documented policy, one server-side source of truth:
--   * An advance booking (a sailing date after today) pays a deposit
--     (default 50%) through GCash; the remainder is collected onboard.
--   * The deposit is fully refundable when the passenger cancels at
--     least N hours before sailing (default 24). Inside that window,
--     or on a no-show, the deposit is forfeited.
--   * Same-day bookings keep the pay-on-board rule (no deposit).
--   * Gateway checkouts auto-confirm; a manually uploaded GCash
--     receipt is still reviewed by the admin (existing 020 gate).
--
-- The deposit percentage and cutoff live in app_settings so the app,
-- the admin console and the database cannot drift apart. The trigger
-- normalises every downpayment amount to the policy, closing the
-- "edit the amount in the request" hole.
--
-- Run manually in the SQL editor AFTER 101 (and after any teammate's
-- 102 — this migration does not depend on it).
-- Idempotent: safe to re-run.
-- =============================================================

BEGIN;

-- -------------------------------------------------------------
-- 1. Policy settings (admin-editable, public-read like the QR).
-- -------------------------------------------------------------
INSERT INTO public.app_settings (key, value)
VALUES ('advance_deposit_pct', '0.5000')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_settings (key, value)
VALUES ('advance_refund_cutoff_hours', '24')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.set_advance_payment_policy(
  p_pct NUMERIC,
  p_cutoff_hours INTEGER
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF p_pct IS NULL OR p_pct < 0.10 OR p_pct > 0.50 THEN
    RAISE EXCEPTION 'deposit percentage must be between 10%% and 50%%';
  END IF;
  IF p_cutoff_hours IS NULL OR p_cutoff_hours < 1 OR p_cutoff_hours > 168 THEN
    RAISE EXCEPTION 'refund cutoff must be between 1 and 168 hours';
  END IF;

  INSERT INTO public.app_settings (key, value)
  VALUES ('advance_deposit_pct', to_char(p_pct, 'FM0.0000'))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

  INSERT INTO public.app_settings (key, value)
  VALUES ('advance_refund_cutoff_hours', p_cutoff_hours::text)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.set_advance_payment_policy(NUMERIC, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_advance_payment_policy(NUMERIC, INTEGER) TO authenticated;

-- -------------------------------------------------------------
-- 2. Single-source helpers.
-- -------------------------------------------------------------

-- Deposit for a fare: round(fare * pct), default 50%. Whole pesos keep
-- the deposit + remainder equal to the fare and match the app's display.
CREATE OR REPLACE FUNCTION public.advance_deposit_amount(p_fare NUMERIC)
RETURNS NUMERIC
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT round(
    GREATEST(0, COALESCE(p_fare, 0)) *
    COALESCE(
      (SELECT NULLIF(value, '')::numeric
         FROM public.app_settings WHERE key = 'advance_deposit_pct'),
      0.5000
    )
  );
$$;

REVOKE ALL ON FUNCTION public.advance_deposit_amount(NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_deposit_amount(NUMERIC) TO authenticated;

-- Refund cutoff in hours, default 24.
CREATE OR REPLACE FUNCTION public.advance_cutoff_hours()
RETURNS INTEGER
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT NULLIF(value, '')::integer
       FROM public.app_settings WHERE key = 'advance_refund_cutoff_hours'),
    24
  );
$$;

REVOKE ALL ON FUNCTION public.advance_cutoff_hours() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_cutoff_hours() TO authenticated;

-- Deposit that is still refundable for an advance booking:
-- full amount before the cutoff, 0 inside it or on a no-show.
CREATE OR REPLACE FUNCTION public.advance_refund_due(p_booking_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.bookings%ROWTYPE;
  v_deposit NUMERIC;
  v_sailing TIMESTAMPTZ;
BEGIN
  SELECT * INTO v FROM public.bookings WHERE id = p_booking_id;
  IF NOT FOUND OR v.scheduled_date IS NULL THEN
    RETURN 0;
  END IF;

  IF v.no_show_at IS NOT NULL THEN
    RETURN 0;
  END IF;

  SELECT d.amount INTO v_deposit
  FROM public.downpayments d
  WHERE d.booking_id = p_booking_id
    AND d.status IN ('pending', 'approved')
  ORDER BY d.created_at DESC
  LIMIT 1;

  IF v_deposit IS NULL THEN
    RETURN 0;
  END IF;

  v_sailing := (
    v.scheduled_date::timestamp
    + COALESCE(v.scheduled_time::time, TIME '00:00')
  ) AT TIME ZONE 'Asia/Manila';

  IF now() <= v_sailing - make_interval(hours => public.advance_cutoff_hours()) THEN
    RETURN v_deposit;
  END IF;

  RETURN 0;
END;
$$;

REVOKE ALL ON FUNCTION public.advance_refund_due(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_refund_due(UUID) TO authenticated;

-- Same rule for a charter (rental_date has no slot; use local midnight).
CREATE OR REPLACE FUNCTION public.advance_rental_refund_due(p_rental_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.boat_rentals%ROWTYPE;
  v_deposit NUMERIC;
  v_sailing TIMESTAMPTZ;
BEGIN
  SELECT * INTO v FROM public.boat_rentals WHERE id = p_rental_id;
  IF NOT FOUND OR v.rental_date IS NULL THEN
    RETURN 0;
  END IF;

  SELECT d.amount INTO v_deposit
  FROM public.downpayments d
  WHERE d.boat_rental_id = p_rental_id
    AND d.status IN ('pending', 'approved')
  ORDER BY d.created_at DESC
  LIMIT 1;

  IF v_deposit IS NULL THEN
    RETURN 0;
  END IF;

  v_sailing := v.rental_date::timestamp AT TIME ZONE 'Asia/Manila';

  IF now() <= v_sailing - make_interval(hours => public.advance_cutoff_hours()) THEN
    RETURN v_deposit;
  END IF;

  RETURN 0;
END;
$$;

REVOKE ALL ON FUNCTION public.advance_rental_refund_due(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_rental_refund_due(UUID) TO authenticated;

-- -------------------------------------------------------------
-- 3. Ledger columns: what is owed back, and what was forfeited.
-- -------------------------------------------------------------
ALTER TABLE public.downpayments
  ADD COLUMN IF NOT EXISTS refund_due NUMERIC;

ALTER TABLE public.downpayments
  ADD COLUMN IF NOT EXISTS forfeited_at TIMESTAMPTZ;

ALTER TABLE public.downpayments
  ADD COLUMN IF NOT EXISTS forfeit_reason TEXT;

-- -------------------------------------------------------------
-- 4. Normalise the amount on every write. A client can no longer
--    file a deposit that disagrees with the policy.
-- -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_advance_deposit_amount()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fare NUMERIC;
  v_advance BOOLEAN := false;
BEGIN
  -- Only the amount write is policed. Approvals, refunds and payout
  -- stamps must never re-price a row after the policy changed.
  IF TG_OP = 'UPDATE' AND NEW.amount IS NOT DISTINCT FROM OLD.amount THEN
    RETURN NEW;
  END IF;

  IF NEW.booking_id IS NOT NULL THEN
    -- Match the app's isAdvanceDate: a future Manila date only. A today
    -- booking (even with scheduled_date set) pays no deposit.
    SELECT total_price,
           (scheduled_date IS NOT NULL
             AND scheduled_date > (now() AT TIME ZONE 'Asia/Manila')::date)
      INTO v_fare, v_advance
    FROM public.bookings WHERE id = NEW.booking_id;
  ELSIF NEW.boat_rental_id IS NOT NULL THEN
    SELECT total_price, true
      INTO v_fare, v_advance
    FROM public.boat_rentals WHERE id = NEW.boat_rental_id;
  END IF;

  IF v_advance AND v_fare IS NOT NULL THEN
    NEW.amount := public.advance_deposit_amount(v_fare);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_downpayments_advance_amount ON public.downpayments;
CREATE TRIGGER trg_downpayments_advance_amount
  BEFORE INSERT OR UPDATE ON public.downpayments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_advance_deposit_amount();

-- -------------------------------------------------------------
-- 5. Cancellation stamps the refund decision on the escrow row.
--    Body is 020's cancel_own_booking plus the policy stamp.
-- -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_own_booking(
  p_booking_id UUID, p_reason TEXT DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_due NUMERIC;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  UPDATE public.bookings
  SET trip_stat = 'cancelled',
      cancelled_at = now(),
      cancel_reason = p_reason
  WHERE id = p_booking_id
    AND user_id = auth.uid()
    AND trip_stat IN ('open', 'accepted', 'pending');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'this booking was already cancelled or has changed';
  END IF;

  v_due := public.advance_refund_due(p_booking_id);
  UPDATE public.downpayments
  SET refund_due = v_due,
      forfeited_at = CASE
        WHEN v_due <= 0 AND status IN ('pending', 'approved') THEN now()
        ELSE forfeited_at
      END,
      forfeit_reason = CASE
        WHEN v_due <= 0 AND status IN ('pending', 'approved')
          THEN 'Cancelled inside the refund cutoff.'
        ELSE forfeit_reason
      END
  WHERE booking_id = p_booking_id
    AND status IN ('pending', 'approved')
    AND released_at IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_own_booking(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_own_booking(UUID, TEXT) TO authenticated;

-- A no-show forfeits the deposit (007's mark_no_show).
CREATE OR REPLACE FUNCTION public.mark_no_show(
  p_booking_id UUID, p_reason TEXT DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  UPDATE public.bookings
  SET trip_stat = 'cancelled',
      cancelled_at = now(),
      no_show_at = now(),
      cancel_reason = COALESCE(
        p_reason,
        'Passenger(s) did not board — marked no-show by the bangkero.'
      )
  WHERE id = p_booking_id
    AND trip_stat = 'accepted'
    AND operator_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'this trip changed';
  END IF;

  UPDATE public.downpayments
  SET refund_due = 0,
      forfeited_at = COALESCE(forfeited_at, now()),
      forfeit_reason = COALESCE(forfeit_reason, 'Passenger no-show.')
  WHERE booking_id = p_booking_id
    AND status IN ('pending', 'approved')
    AND released_at IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_no_show(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_no_show(UUID, TEXT) TO authenticated;

-- A booker left behind while the party sailed also forfeits (022).
CREATE OR REPLACE FUNCTION public.mark_booker_absent(p_booking_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  UPDATE public.bookings
  SET no_show_at = COALESCE(no_show_at, now()),
      onboarded_at = NULL
  WHERE id = p_booking_id
    AND trip_stat = 'accepted'
    AND operator_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'this trip changed';
  END IF;

  UPDATE public.downpayments
  SET refund_due = 0,
      forfeited_at = COALESCE(forfeited_at, now()),
      forfeit_reason = COALESCE(forfeit_reason, 'Booker no-show.')
  WHERE booking_id = p_booking_id
    AND status IN ('pending', 'approved')
    AND released_at IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_booker_absent(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_booker_absent(UUID) TO authenticated;

-- A cancelled charter stamps the same decision. The app cancels rentals
-- with a plain status update (no RPC), so a trigger is the one hook that
-- covers every path.
CREATE OR REPLACE FUNCTION public.stamp_rental_cancel_refund()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_due NUMERIC;
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    v_due := public.advance_rental_refund_due(NEW.id);
    UPDATE public.downpayments
    SET refund_due = v_due,
        forfeited_at = CASE
          WHEN v_due <= 0 AND status IN ('pending', 'approved') THEN now()
          ELSE forfeited_at
        END,
        forfeit_reason = CASE
          WHEN v_due <= 0 AND status IN ('pending', 'approved')
            THEN 'Cancelled inside the refund cutoff.'
          ELSE forfeit_reason
        END
    WHERE boat_rental_id = NEW.id
      AND status IN ('pending', 'approved')
      AND released_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_boat_rentals_cancel_refund ON public.boat_rentals;
CREATE TRIGGER trg_boat_rentals_cancel_refund
  AFTER UPDATE OF status ON public.boat_rentals
  FOR EACH ROW EXECUTE FUNCTION public.stamp_rental_cancel_refund();

COMMIT;

-- =============================================================
-- VERIFY:
--   SELECT * FROM public.app_settings
--    WHERE key IN ('advance_deposit_pct', 'advance_refund_cutoff_hours');
--   SELECT public.advance_deposit_amount(1000);            -- 500.00
--   SELECT public.advance_cutoff_hours();                  -- 24
--   SELECT proname FROM pg_proc
--    WHERE proname IN ('advance_refund_due', 'advance_rental_refund_due',
--                      'enforce_advance_deposit_amount',
--                      'set_advance_payment_policy');
--   SELECT tgname FROM pg_trigger
--    WHERE tgname IN ('trg_downpayments_advance_amount',
--                     'trg_boat_rentals_cancel_refund');
--   SELECT column_name FROM information_schema.columns
--    WHERE table_name = 'downpayments'
--      AND column_name IN ('refund_due', 'forfeited_at', 'forfeit_reason');
--   -- Then: file an advance downpayment of the wrong amount → the row
--   -- stores round(fare * pct); cancel inside the cutoff → forfeited_at set.
-- =============================================================
