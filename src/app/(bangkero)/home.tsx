import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { BangkeroScreenHeader } from '@/components/BangkeroScreenHeader';
import { BangkeroTripSheet } from '@/components/BangkeroTripSheet';
import { CapacityPicker } from '@/components/PassengerInfoFields';
import { DemandBadge } from '@/components/DemandBadge';
import { CoachOverlay, useCoachRects, useCoachTarget, type CoachStep } from '@/components/CoachMark';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { TextField } from '@/components/TextField';
import { Icon } from '@/components/Icon';
import { sailsLabel, slotLabel, todayIso } from '@/components/SchedulePicker';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { WeatherCard } from '@/components/WeatherCard';
import { StatusPill } from '@/components/StatusPill';
import { useAuth } from '@/hooks/useAuth';
import { useGroupReadiness } from '@/hooks/useGroupReadiness';
import { useOnboarding } from '@/hooks/useOnboarding';
import { useNotifications } from '@/hooks/useNotifications';
import { useBangkeroParcels } from '@/hooks/useBangkeroParcels';
import { useRealtimeQuery, useRefetchOnFocus } from '@/hooks/useRealtimeQuery';
import { useSailingAdvisory } from '@/hooks/useSailingAdvisory';
import {
  useAcceptedBookings, useBangkero, useDevFlags, useMyPortQueue, useMyTrips, useOpenRequests, usePorts,
} from '@/hooks/useSupabase';
import {
  acceptBooking, completeBooking, friendlyError, rejectBooking, setAvailability,
} from '@/services/booking.service';
import { getRouteDemandSummary, type RouteDemandSummary } from '@/services/demand.service';
import { getIslandPackages } from '@/services/island-package.service';
import { savePayoutAccount } from '@/services/documents.service';
import { createNotification, scheduleLocalNotification } from '@/services/notification.service';
import {
  DWELL_MS, endPortOf, formatDistance, getMyLastFix, haversineM, startPortOf,
} from '@/services/queue.service';
import { MIN_ACCEPT_RATING, getEffectiveRating } from '@/services/rating.service';
import { getMyBoat, updateBoat, type MyBoat } from '@/services/profile.service';
import { acceptPiggybackRequest, rejectPiggyback } from '@/services/parcel-piggyback.service';
import { type BangkeroRentalRow, getRentalsForBangkero } from '@/services/rental.service';
import { STRAIT_POINT } from '@/services/weather.service';
import { manilaTodayIso } from '@/utils/date';
import { colors, elevation, radii, spacing, touchTarget, typography } from '@/theme/tokens';
import type { BookingDoc, ParcelDoc } from '@/types/models';
import { formatPhone } from '@/utils/phone';
import { alertPing } from '@/utils/feedback';
import { bookingTypeLabel } from '@/utils/booking-label';
import { nameError, payoutNumberError, capacityError } from '@/utils/validation';
import { passengerSeats } from '@/utils/seats';
import { groupAcceptedBookings, type TripGroup } from '@/utils/trip-groups';

/** 45000 → "0:45" — the hold and dwell countdowns. */
const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Future-dated trip → escrow + admin gate; today stays the fast same-day flow. */
const isAdvance = (b: BookingDoc) => !!b.scheduledDate && b.scheduledDate > todayIso();

/** Today's top three, worst → calmest. Ranking, not absolute pax: one day's
 *  per-route totals are small, so >100 would label everything Low. */
const DEMAND_RANKS = ['high', 'steady', 'low'] as const;

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Oct 5" from a YYYY-MM-DD string, local day. */
function shortDate(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${MONTHS_SHORT[(m ?? 1) - 1]} ${d}`;
}

/** Category chip: padala/charter type, then package / advance slot / same-day. */
function categoryLabel(b: BookingDoc, pkgName?: string): string | null {
  return bookingTypeLabel(b, pkgName) || null;
}


/** Three taps on the controls a bangkero actually needs on day one. */
const BANGKERO_COACH: CoachStep[] = [
  {
    target: 'b.status',
    title: 'Go online to get work',
    body: 'Flip this switch to start receiving requests. While you are offline nothing reaches you, and it locks itself during an active trip so you cannot disappear mid-sail.',
  },
  {
    target: 'b.gates',
    title: 'What you need cleared',
    // These rows are a readout, not controls — the copy used to say "tap any
    // red one to fix it", which promised something GateRow cannot do. The
    // actual way out of a red Documents row is the button below this card.
    body: 'Documents, rating, boat and GPS. All four must pass before you can accept a trip. A red row blocks you, and the button to fix it appears below this card.',
  },
  {
    // Was the earnings row, which reads zero for a new bangkero — a final
    // step pointing at an empty figure teaches nothing. The profile button
    // is always there and is where the rest of the app lives, since this
    // role has no side menu.
    target: 'b.profile',
    title: 'Everything else is here',
    body: 'Your trips, earnings, boat documents, ratings and the SOS alert all live in your profile. That is the whole app — tap Got it and go online.',
  },
];

export default function BangkeroHome() {
  const { user, profile } = useAuth();
  const tour = useOnboarding(user?.id ?? null);
  const coachRects = useCoachRects();
  const tStatus = useCoachTarget('b.status');
  const tGates = useCoachTarget('b.gates');
  const tProfile = useCoachTarget('b.profile');
  const uid = user?.id ?? null;

  const notifications = useNotifications(uid);
  const bangkero = useBangkero(uid);
  const requests = useOpenRequests(uid);

  // 095 — a payout needs an account number, not the QR image. Asked once
  // after the walkthrough (same pattern as the passenger age/address prompt),
  // and never blocks accepting: a seeded demo account must still sail.
  const hasPayoutAccount =
    !!bangkero.data?.payoutAccountName && !!bangkero.data?.payoutAccountNumber;
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payoutName, setPayoutName] = useState('');
  const [payoutNumber, setPayoutNumber] = useState('');
  const [savingPayout, setSavingPayout] = useState(false);
  const [payoutError, setPayoutError] = useState<string | null>(null);

  function finishTour() {
    tour.dismiss();
    // The boat first: without capacity the bangkero cannot accept a single
    // trip, while the payout account only decides where the money lands.
    if (boatChecked && (!boatNamed || myCapacity === null)) {
      openBoat();
      return;
    }
    afterCapacity();
  }

  async function savePayout() {
    if (!uid || savingPayout) return;
    const invalid = nameError(payoutName) ?? payoutNumberError(payoutNumber);
    if (invalid) {
      setPayoutError(invalid);
      return;
    }
    setSavingPayout(true);
    setPayoutError(null);
    try {
      await savePayoutAccount(uid, payoutName, payoutNumber);
      setPayoutOpen(false);
    } catch (e) {
      setPayoutError(friendlyError(e));
    }
    setSavingPayout(false);
  }

  // 081's fits_booking reads coalesce(capacity,0), so a boat with no capacity
  // can never accept a booking - and nothing on this screen offered to set
  // one. Asked whenever it is missing, not only after the tour.
  // Read with the SAME selector updateBoat writes with: filtering is_active
  // made a just-saved capacity read back as "missing" on the next mount.
  const [myBoat, setMyBoat] = useState<MyBoat | null>(null);
  const [boatChecked, setBoatChecked] = useState(false);
  const myCapacity = myBoat?.capacity ?? null;
  // What dispatch actually checks against since 106: capacity minus the
  // bangkero and crew. Every "is the boat full?" on this screen uses this,
  // so the screen never says a request fits that Accept will then refuse.
  // myCapacity stays for one job only — knowing whether a boat is set at all.
  const mySeats = myCapacity !== null ? passengerSeats(myCapacity, myBoat?.crewCount ?? 1) : null;
  const boatNamed = !!myBoat?.bangkaName && myBoat.bangkaName !== 'My Bangka';

  const loadBoat = useCallback(async () => {
    if (!uid) return;
    try {
      setMyBoat(await getMyBoat(uid));
    } catch {
      // keep the last known boat
    } finally {
      setBoatChecked(true);
    }
  }, [uid]);
  useEffect(() => { void loadBoat(); }, [loadBoat]);
  useRealtimeQuery(loadBoat, [{ table: 'bangkas' }]);

  const [boatOpen, setBoatOpen] = useState(false);
  const [boatNameValue, setBoatNameValue] = useState('');
  const [capacityValue, setCapacityValue] = useState('');
  const [savingBoat, setSavingBoat] = useState(false);
  const [boatError, setBoatError] = useState<string | null>(null);

  function openBoat() {
    // "My Bangka" is the placeholder a blank signup leaves behind — asking
    // for a real name means showing an empty field, not the placeholder.
    setBoatNameValue(boatNamed ? myBoat?.bangkaName ?? '' : '');
    setCapacityValue(myCapacity !== null ? String(myCapacity) : '');
    setBoatError(null);
    setBoatOpen(true);
  }

  /** Both prompts live in the same exit path: capacity blocks work, the
   *  payout account only blocks getting paid. */
  function afterCapacity() {
    if (hasPayoutAccount) return;
    setPayoutName(bangkero.data?.payoutAccountName ?? `${profile?.firstName ?? ''} ${profile?.lastName ?? ''}`.trim());
    setPayoutNumber(bangkero.data?.payoutAccountNumber ?? '');
    setPayoutError(null);
    setPayoutOpen(true);
  }

  async function saveBoat() {
    if (!uid || savingBoat) return;
    const invalid = nameError(boatNameValue) ?? capacityError(capacityValue);
    if (invalid) {
      setBoatError(invalid);
      return;
    }
    setSavingBoat(true);
    setBoatError(null);
    try {
      await updateBoat({ uid, boatName: boatNameValue, capacity: capacityValue });
      // Read it back before closing: what this screen says on the next
      // mount must be what the database actually holds.
      setMyBoat(await getMyBoat(uid));
      setBoatOpen(false);
      afterCapacity();
    } catch (e) {
      setBoatError(e instanceof Error ? e.message : 'Could not save your boat.');
    }
    setSavingBoat(false);
  }

  /** Ping for a request that just arrived — the first load is the baseline. */
  const seenRequests = useRef<Set<string>>(new Set());
  useEffect(() => {
    const ids = requests.data.map((r) => r.bookingId);
    const baseline = seenRequests.current.size === 0;
    const fresh = ids.filter((id) => !seenRequests.current.has(id));
    ids.forEach((id) => seenRequests.current.add(id));
    if (!baseline && fresh.length > 0) alertPing();
  }, [requests.data]);
  // Island-package catalogue (static) — just the names behind the chips.
  const [pkgNames, setPkgNames] = useState<Record<string, string>>({});
  useEffect(() => {
    getIslandPackages()
      .then((rows) => setPkgNames(Object.fromEntries(rows.map((r) => [r.packageId, r.packageName]))))
      .catch(() => {});
  }, []);
  // Today's route demand, the same rows Admin → Analyze Demand shows for
  // today: the service scopes to the Manila date and breaks ties by route id,
  // so the phone's top three matches the console's table order.
  const [demandSummary, setDemandSummary] = useState<RouteDemandSummary[]>([]);
  const loadDemand = useCallback(async () => {
    try {
      setDemandSummary(await getRouteDemandSummary());
    } catch {
      // keep the last known prediction
    }
  }, []);
  useEffect(() => { void loadDemand(); }, [loadDemand]);
  useRealtimeQuery(loadDemand, [{ table: 'demand_predictions' }]);
  const topDemand = demandSummary.slice(0, 3);
  const trips = useMyTrips(uid);
  // The working set (accepted only, no 10-row cap) drives active trips and
  // the offline gate; `trips` stays for earnings history.
  const accepted = useAcceptedBookings(uid);
  // Option B (045): the parcel rows tell us which cargo bookings are
  // non-accompanied stubs — the pre-045 fallback for the filter below.
  const parcels = useBangkeroParcels(uid);

  // Upcoming charter (079): a confirmed rental keeps the whole day, so the
  // home screen has to be the way back into it — and the bangkero must see
  // it BEFORE the day starts, not only once they open Boat Rentals. A
  // pending request (admin approved the escrow) needs an answer, so it wins
  // the banner over a confirmed one.
  const [todayCharter, setTodayCharter] = useState<BangkeroRentalRow | null>(null);
  const loadCharter = useCallback(async () => {
    if (!uid) return;
    const today = manilaTodayIso();
    try {
      const rows = await getRentalsForBangkero(uid);
      setTodayCharter(
        rows
          .filter((r) => (r.status === 'pending' || r.status === 'confirmed') && r.rentalDate >= today)
          .sort((a, b) =>
            a.status === b.status
              ? a.rentalDate.localeCompare(b.rentalDate)
              : a.status === 'pending' ? -1 : 1
          )[0] ?? null
      );
    } catch {
      // no banner rather than a wrong one
    }
  }, [uid]);
  useEffect(() => { void loadCharter(); }, [loadCharter]);
  useRealtimeQuery(loadCharter, [{ table: 'boat_rentals' }]);

  const [pending, setPending] = useState<string | null>(null);
  /**
   * Bookings already acted on in this session. Realtime removes the row a
   * moment after the write lands, and in that gap `pending` has already been
   * cleared — leaving Accept / Decline / Mark completed live on a booking that
   * is no longer actionable. This keeps them disabled until the row leaves.
   */
  const [acted, setActed] = useState<Set<string>>(new Set());
  const markActed = (id: string) => setActed((prev) => new Set(prev).add(id));
  const [actionError, setActionError] = useState<string | null>(null);
  /** Booking shown in the accept sheet (null = boat-load view, no focus). */
  const [sheetBooking, setSheetBooking] = useState<BookingDoc | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [notifying, setNotifying] = useState(false);

  /**
   * Availability flips locally the instant the switch moves; the server value
   * catches up through realtime. The override is dropped as soon as the two
   * agree (or the write fails, which reverts the switch immediately).
   */
  const [availOverride, setAvailOverride] = useState<boolean | null>(null);
  const serverAvailable = bangkero.data?.isAvailable ?? false;
  const available = availOverride ?? serverAvailable;

  useEffect(() => {
    if (availOverride !== null && availOverride === serverAvailable) setAvailOverride(null);
  }, [availOverride, serverAvailable]);

  /** Booking id → its parcel, so the Active Trips filter can read delivery_type. */
  const parcelsByBookingId = useMemo(() => {
    const map = new Map<string, ParcelDoc>();
    for (const p of parcels.data) {
      if (p.bookingId) map.set(p.bookingId, p);
    }
    return map;
  }, [parcels.data]);

  /** 077: every batched booking owns a synthetic 1-pax cargo stub. */
  const batchedBookingIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of parcels.data) {
      if (p.deliveryType === 'batched' && p.carrierBookingId && p.bookingId) {
        ids.add(p.bookingId);
      }
    }
    return ids;
  }, [parcels.data]);

  /** Passenger ride id → approved piggyback parcels riding along. */
  const piggybackByRideId = useMemo(() => {
    const map = new Map<string, ParcelDoc[]>();
    for (const p of parcels.data) {
      if (p.piggybackBookingId && p.approvalStatus === 'accepted') {
        const list = map.get(p.piggybackBookingId);
        if (list) list.push(p);
        else map.set(p.piggybackBookingId, [p]);
      }
    }
    return map;
  }, [parcels.data]);

  /**
   * Cargo stub booking id → its pending piggyback parcel. 044 RLS only
   * returns parcels whose passenger ride this operator owns, so this map is
   * also the visibility gate for piggyback cards in Incoming Requests.
   */
  const pendingPiggybackByBookingId = useMemo(() => {
    const map = new Map<string, ParcelDoc>();
    for (const p of parcels.data) {
      if (p.deliveryType === 'piggyback' && p.approvalStatus === 'pending' && p.bookingId) {
        map.set(p.bookingId, p);
      }
    }
    return map;
  }, [parcels.data]);

  /**
   * Active Trips: only an unassigned batched parcel still waiting for its
   * batching window is a stub. Accompanied / piggyback / solo cargo and
   * anything this bangkero already owns are real trips — never hide them.
   */
  const isCargoStub = useCallback(
    (b: BookingDoc) => {
      // 1. If the bangkero owns it, it's a real trip. Never hide it.
      if (b.operatorId === uid) return false;

      // 2. Check if the booking has a linked parcel.
      const linkedParcel = parcelsByBookingId.get(b.bookingId);

      if (linkedParcel) {
        // 3. ONLY hide if it's a batched parcel waiting for the batching
        //    window to close.
        if (
          linkedParcel.deliveryType === 'batched' &&
          linkedParcel.batchingStatus === 'pending_batch'
        ) {
          return true;
        }
      }

      // 4. Otherwise it's not a stub (piggyback, solo, accompanied, ...).
      return false;
    },
    [uid, parcelsByBookingId],
  );

  const activeTrips = useMemo(
    () => accepted.data.filter((b) => !isCargoStub(b)),
    [accepted.data, isCargoStub],
  );
  const activeGroups = useMemo(
    () => groupAcceptedBookings(activeTrips),
    [activeTrips],
  );
  // Hook rules: the gate runs once for every member of every group — a map
  // callback cannot call hooks. Each card resolves its own members below.
  const groupMembers = useMemo(
    () => activeGroups.flatMap((g) => g.bookings),
    [activeGroups],
  );
  const { resolvedByBookingId } = useGroupReadiness(groupMembers);
  const hasActiveTrip = activeTrips.length > 0;
  /** The trip currently at sea — departed, not yet arrived. A completed
   *  trip keeps its depart stamp forever, so arrival must be checked too or
   *  the home screen claims "SAILING NOW" on every past trip. */
  const sailingTrip = activeTrips.find((b) => !!b.departTime && !b.arrivalTime) ?? null;

  // Port-queue presence + the clocks the chips tick against. `now`
  // advances every second; the boat's own fix is re-read every 15s so
  // the distance badge tracks the boat as it moves.
  const ports = usePorts();
  /** `mactan__pandanon` → "Mactan → Pandanon" for the demand list. */
  const demandRouteName = (routeId: string) => {
    const [from, to] = routeId.split('__');
    const nameOf = (id?: string) => ports.data.find((p) => p.portId === id)?.portName ?? id ?? '';
    return `${nameOf(from)} → ${nameOf(to)}`;
  };
  const myQueue = useMyPortQueue(uid);
  // Admin demo switches: 009 lifts the queue/dwell/route/capacity
  // rules; 010 lifts the verification + rating gates. Independent.
  const devFlags = useDevFlags();
  const bypass = devFlags.data.dispatchBypass;
  const gatesBypass = devFlags.data.gatesBypass;
  const { advisory, active: advisoryActive } = useSailingAdvisory();
  const [now, setNow] = useState(() => Date.now());
  const [myFix, setMyFix] = useState<{ latitude: number; longitude: number; recordedAt: string } | null>(null);
  const lastFixFetchRef = useRef(0);
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
      if (uid && Date.now() - lastFixFetchRef.current > 15_000) {
        lastFixFetchRef.current = Date.now();
        getMyLastFix(uid)
          .then((f) => setMyFix(f ? { latitude: f.latitude, longitude: f.longitude, recordedAt: f.recordedAt } : null))
          .catch(() => {});
      }
    }, 1000);
    return () => clearInterval(id);
  }, [uid]);
  // The server gate is 3 minutes (008/081). Say the real age instead of
  // calling any old row a "live fix" - that mismatch is what made a blocked
  // Accept look like a bug.
  const fixAgeMs = myFix ? now - new Date(myFix.recordedAt).getTime() : null;
  const myFixLive = fixAgeMs !== null && fixAgeMs < 3 * 60_000;
  const fixAgeLabel = fixAgeMs === null
    ? 'no fix yet'
    : !myFixLive
      ? `fix is ${Math.max(1, Math.round(fixAgeMs / 60_000))} min old`
      : 'live fix';

  // Client-side fit-check chip: this boat's capacity vs. everything
  // already accepted (mirrors fits_booking in 008). `boatChecked`
  // separates "no boat yet" from "not fetched yet" so the gate row and
  // the switch don't flash red while the lookup is in flight.
  // Cargo stubs (piggyback/batched/solo before promotion) carry a synthetic
  // 1 pax; only accompanied cargo actually boards a person. 077 batch
  // members are accepted with is_dispatchable = true, so exclude them by
  // their batched parcel as well.
  // Today's load only: an advance trip for next week must never make the
  // boat look full today (server-side fits_booking is date-scoped in 081).
  const todayTrips = activeTrips.filter((t) => !isAdvance(t));
  const acceptedLoad = todayTrips.reduce(
    (sum, t) =>
      sum +
      (t.serviceType === 'cargo' &&
      (t.isDispatchable === false || batchedBookingIds.has(t.bookingId))
        ? 0
        : t.numOfPassenger),
    0
  );
  // Destinations of trips already accepted — the route lock (008). Only
  // today's sailings lock the route; an advance trip does not.
  const activeDests = [...new Set(todayTrips.map((t) => endPortOf(t.routeId)))];

  // Effective rating = smoothed passenger average − penalties + recovery
  // stars (rule v2, 036); the accept gate enforces the same floor
  // server-side. Re-read on focus so a fresh penalty or a regained
  // star never lingers on screen after navigating back.
  const [effectiveRating, setEffectiveRating] = useState<number | null>(null);
  const loadRating = useCallback(() => {
    if (!uid) return;
    getEffectiveRating(uid)
      .then(setEffectiveRating)
      .catch(() => {});
  }, [uid]);
  useEffect(() => { loadRating(); }, [loadRating]);
  useRefetchOnFocus(loadRating);
  const ratingBlocked =
    !gatesBypass && effectiveRating !== null && effectiveRating <= MIN_ACCEPT_RATING;

  // The bangkero gates (010): verified documents + a registered boat to
  // go online; documents + rating to receive or accept offers. All
  // lifted while the admin gates-bypass switch is ON.
  const verified = bangkero.data?.verificationStat === 'verified';
  const docsBlocked =
    !gatesBypass && !bangkero.loading && !!bangkero.data && !verified;
  const boatBlocked = !gatesBypass && boatChecked && myCapacity === null;
  const gatesLocked = docsBlocked || boatBlocked;

  /**
   * One request card's dispatch state — a client mirror of the gates
   * accept_booking_hold enforces (008). The server is authoritative;
   * this only decides what the chip says and whether Accept is armed.
   */
  function chipFor(b: BookingDoc): {
    text: string; tone: 'live' | 'wait' | 'block'; canAccept: boolean; distance: string | null;
  } {
    const depPort = startPortOf(b.routeId);
    const destPort = endPortOf(b.routeId);
    const dep = ports.data.find((p) => p.portId === depPort);
    const distance =
      myFix && dep?.latitude != null && dep.longitude != null
        ? formatDistance(haversineM(myFix.latitude, myFix.longitude, dep.latitude, dep.longitude))
        : null;

    // Piggyback add-on: the parcel rides on a passenger trip this operator
    // already accepted (044 scopes the parcel to our own rides). It adds no
    // passenger seat, so queue, route-lock, capacity and sailing checks do
    // not apply — only the account gates. Accept groups it with that trip.
    const piggyback = pendingPiggybackByBookingId.get(b.bookingId);
    if (piggyback) {
      const carrier = accepted.data.find(
        (t) => t.bookingId === piggyback.piggybackBookingId
      );
      const ridesWith = carrier ? ` · rides with ${carrier.ref}` : '';
      if (!available) {
        return { text: 'Offline — turn on to accept', tone: 'block', canAccept: false, distance };
      }
      if (docsBlocked) {
        return {
          text: 'Documents not approved — finish verification to accept',
          tone: 'block', canAccept: false, distance,
        };
      }
      if (ratingBlocked) {
        return {
          text: 'Rating too low — must be above 1.0★',
          tone: 'block', canAccept: false, distance,
        };
      }
      return {
        text: `Piggyback${ridesWith} — Accept to load`,
        tone: 'live', canAccept: true, distance,
      };
    }

    // ponytail: advance trips are accepted free — no queue, dwell, route
    // lock or offer hold (accept_booking_hold skips them too via v_advance).
    // The gates below (online, docs, rating, capacity) still apply.
    const advance = isAdvance(b);

    // fits_booking (081) reads coalesce(capacity,0), so a boat with no
    // capacity is refused as "not enough space" on every trip. Say the real
    // reason; the readiness row below opens the form.
    if (boatBlocked) {
      return { text: 'Set your boat capacity first', tone: 'block', canAccept: false, distance };
    }

    // A boat at sea cannot take another same-day booking (the trip must
    // close first). Advance bookings are a different day — still allowed.
    if (!advance && sailingTrip) {
      return {
        text: 'You are sailing — finish this trip first',
        tone: 'block', canAccept: false, distance,
      };
    }

    // Route lock: one destination at a time (and a mixed legacy set
    // locks the boat out entirely until those trips clear).
    if (
      !advance &&
      !bypass &&
      (activeDests.length > 1 || (activeDests.length === 1 && activeDests[0] !== destPort))
    ) {
      return {
        text: 'Locked to your current destination — finish those trips first',
        tone: 'block', canAccept: false, distance,
      };
    }

    const entry = myQueue.data.entry;
    if (!advance && !bypass && entry?.portId !== depPort) {
      return {
        text: `Not queued at ${b.fromPortName ?? 'this port'}`,
        tone: 'block', canAccept: false, distance,
      };
    }
    if (!advance && !bypass && entry) {
      const dwellLeft = DWELL_MS - (now - new Date(entry.enteredAt).getTime());
      if (dwellLeft > 0) {
        return { text: `Entering queue… ${clock(dwellLeft)}`, tone: 'wait', canAccept: false, distance };
      }
    }
    if (!available) {
      return { text: 'Offline — turn on to accept', tone: 'block', canAccept: false, distance };
    }
    if (docsBlocked) {
      return {
        text: 'Documents not approved — finish verification to accept',
        tone: 'block', canAccept: false, distance,
      };
    }
    if (ratingBlocked) {
      return {
        text: 'Rating too low — must be above 1.0★',
        tone: 'block', canAccept: false, distance,
      };
    }
    // Advance trips are checked per-date by fits_booking (081) — comparing
    // them against today's load wrongly refused an otherwise fine advance.
    if (
      !bypass &&
      !advance &&
      b.serviceType !== 'rental' &&
      mySeats !== null &&
      b.numOfPassenger + acceptedLoad > mySeats
    ) {
      return {
        text: `Boat full — ${acceptedLoad + b.numOfPassenger}/${mySeats} seats`,
        tone: 'block', canAccept: false, distance,
      };
    }

    if (advance) {
      return {
        text: `Advance · ${shortDate(b.scheduledDate as string)}${b.scheduledTime ? ` · ${slotLabel(b.scheduledTime)}` : ''}`,
        tone: 'live', canAccept: true, distance,
      };
    }

    const holdLeft = b.holdExpiresAt ? new Date(b.holdExpiresAt).getTime() - now : null;
    if (b.heldBy === uid) {
      if (holdLeft !== null && holdLeft > 0) {
        return { text: `Offered to you · ${clock(holdLeft)} left`, tone: 'live', canAccept: true, distance };
      }
      return { text: 'Offer expired — waiting for the next boat', tone: 'wait', canAccept: false, distance };
    }
    if (b.heldBy) {
      // The holder's 3-minute window is public to the queue: the bangkero
      // needs to know when the offer frees up, not just that it is elsewhere.
      const wait = holdLeft !== null && holdLeft > 0 ? ` · ${clock(holdLeft)} left` : '';
      return { text: `Offered to another boat${wait}`, tone: 'wait', canAccept: false, distance };
    }
    // No holder: first tap on Accept runs the server cascade, which may
    // hand this very boat the offer — the button is genuinely live, so
    // the copy must not read as "wait for an offer".
    return { text: 'Open request — Accept to take it', tone: 'live', canAccept: true, distance };
  }

  /** The queue line under the availability switch. */
  const qEntry = myQueue.data.entry;
  const qPortName = qEntry
    ? ports.data.find((p) => p.portId === qEntry.portId)?.portName ?? 'the port'
    : null;
  const queueLabel = bypass
    ? 'DEMO: dispatch bypass active — port queue rules are lifted.'
    : !qEntry
      ? 'Not in any port queue — park inside a port perimeter to line up for requests.'
      : (() => {
          const dwellLeft = DWELL_MS - (now - new Date(qEntry.enteredAt).getTime());
          const rank = myQueue.data.rank ? `#${myQueue.data.rank}` : '';
          if (dwellLeft > 0) return `${rank} at ${qPortName} — joining the list in ${clock(dwellLeft)}`;
          return `${rank} of ${myQueue.data.total} at ${qPortName}${available ? '' : ' · listed but offline'}`;
        })();

  async function toggle(next: boolean) {
    if (!uid) return;
    // Blocked while a trip is accepted — the server-side guard repeats this.
    if (!next && hasActiveTrip) {
      setActionError('You have an active trip. You cannot go offline until it completes.');
      return;
    }
    setActionError(null);
    setAvailOverride(next);
    try {
      await setAvailability(uid, next);
    } catch (e) {
      setAvailOverride(null);
      setActionError(friendlyError(e));
    }
  }

  async function accept(b: BookingDoc) {
    if (!uid || !bangkero.data) return;
    setPending(b.bookingId);
    setActionError(null);
    // Piggyback rides on a passenger trip this boat already accepted.
    // accept_booking_hold refuses non-dispatchable stubs, so the parcel is
    // approved and the stub is merged into that trip's group instead.
    const piggyback = pendingPiggybackByBookingId.get(b.bookingId);
    if (piggyback) {
      try {
        await acceptPiggybackRequest(piggyback.parcelId);
        markActed(b.bookingId);
      } catch (e) {
        setActionError(friendlyError(e));
      }
      setPending(null);
      return;
    }
    try {
      await acceptBooking(b.bookingId, {
        uid,
        displayName: bangkero.data.displayName,
      });
      // Accepted work requires the operator reachable — force online in the
      // same flow so a stale switch can never leave passengers hanging.
      // A failed force-online must surface, not vanish: with an active trip
      // the switch is locked, so stay here showing the error.
      if (!available) {
        try {
          await setAvailability(uid, true);
        } catch (e) {
          setActionError(
            `Trip accepted, but going online failed: ${friendlyError(e)} Stay online from this screen — the passenger was notified.`
          );
          setPending(null);
          return;
        }
      }
      markActed(b.bookingId);
      // The phone may be face-down in a pocket — a local ping is the fastest
      // way to say "people are standing at the pier right now".
      const sails = sailsLabel(b.scheduledDate, b.scheduledTime);
      scheduleLocalNotification(
        isAdvance(b) ? 'Advance trip confirmed' : 'Passengers are waiting',
        isAdvance(b) && sails
          ? `Your boat sails ${sails} — ${b.fromPortName} → ${b.toPortName}.`
          : `Your passengers are waiting at ${b.fromPortName}. Stay online to reach them.`
      ).catch(() => {});
      createNotification(
        b.userId,
        'Booking Accepted',
        `Your trip ${b.ref} (${b.fromPortName} → ${b.toPortName}) was accepted by ${bangkero.data.displayName}.${sails ? ` Sails ${sails}.` : ''}`,
        'booking'
      ).catch(() => {});
      // Keep it in MY inbox too — the local ping is transient, and an
      // advance trip sails days later when nobody remembers accepting it.
      if (uid) {
        createNotification(
          uid,
          isAdvance(b) && sails ? 'Advance trip confirmed' : 'Trip accepted',
          isAdvance(b) && sails
            ? `${b.ref} · ${b.fromPortName} → ${b.toPortName} sails ${sails}.`
            : `${b.ref} · ${b.fromPortName} → ${b.toPortName}.`,
          'booking'
        ).catch(() => {});
      }
      // Stay on the list: the sheet shows this booking while the bangkero
      // keeps accepting more same-route bookings until the boat is full.
      setSheetBooking(b);
      setSheetOpen(true);
    } catch (e) {
      setActionError(
        friendlyError(e) === 'You do not have permission to do that.'
          ? 'Another bangkero already took that trip.'
          : friendlyError(e)
      );
    }
    setPending(null);
  }

  async function decline(b: BookingDoc) {
    setPending(b.bookingId);
    setActionError(null);
    try {
      // A piggyback decline belongs to the parcel (the sender is told and
      // the stub is not a dispatchable offer); everything else cascades
      // the FCFS offer to the next boat in line.
      const piggyback = pendingPiggybackByBookingId.get(b.bookingId);
      if (piggyback) {
        await rejectPiggyback(piggyback.parcelId);
      } else {
        await rejectBooking(b.bookingId);
      }
      markActed(b.bookingId);
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setPending(null);
  }

  async function complete(b: BookingDoc): Promise<boolean> {
    setPending(b.bookingId);
    setActionError(null);
    try {
      await completeBooking(b.bookingId);
      markActed(b.bookingId);
      createNotification(
        b.userId,
        'Trip Completed',
        `Your trip ${b.ref} has been completed. Safe travels!`,
        'booking'
      ).catch(() => {});
      return true;
    } catch (e) {
      setActionError(friendlyError(e));
      return false;
    } finally {
      setPending(null);
    }
  }

  /** 071: a group card completes every member, stopping on the first error. */
  async function completeGroup(g: TripGroup) {
    for (const b of g.bookings) {
      if (acted.has(b.bookingId)) continue;
      const ok = await complete(b);
      if (!ok) return;
    }
  }

  /** Accepted trips plus the just-accepted row (realtime can lag a second). */
  const sheetTrips = useMemo(() => {
    if (!sheetBooking) return activeTrips;
    return activeTrips.some((t) => t.bookingId === sheetBooking.bookingId)
      ? activeTrips
      : [...activeTrips, sheetBooking];
  }, [activeTrips, sheetBooking]);

  /** Bangkero → everyone boarding today: the boat is ready. */
  async function notifyPassengers() {
    setNotifying(true);
    setActionError(null);
    try {
      await Promise.all(
        activeTrips
          .filter((t) => !isAdvance(t))
          .map((t) =>
            createNotification(
              t.userId,
              'Boat is ready',
              `Your bangkero is at ${t.fromPortName} and ready to board trip ${t.ref}. Head to the pier now.`,
              'booking'
            )
          )
      );
      alertPing();
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setNotifying(false);
  }

  /** Sail gate: confirm whether the bangkero realises the boat is not full. */
  function askSail() {
    const dayTrips = activeTrips.filter((t) => !isAdvance(t));
    // Sail is gated on boarding — same rule the sheet's disabled button and
    // Departure's "Ready to Depart" enforce.
    if (dayTrips.some((t) => !t.onboardedAt)) {
      closeSheet();
      router.push('/(bangkero)/departure');
      return;
    }
    const load = dayTrips.reduce((sum, t) => sum + t.numOfPassenger, 0);
    const full = mySeats !== null && load >= mySeats;
    Alert.alert(
      full ? 'Ready to sail?' : 'Boat not full',
      full
        ? `Your boat is full (${load}/${mySeats} seats). Start the trip now?`
        : `${load}/${mySeats ?? '—'} seats taken. Do you still want to sail?`,
      [
        { text: 'Not yet', style: 'cancel' },
        {
          text: 'Sail',
          onPress: () => {
            setSheetBooking(null);
            setSheetOpen(false);
            router.push('/(bangkero)/departure');
          },
        },
      ]
    );
  }

  function openScan(b: BookingDoc) {
    setSheetBooking(null);
    setSheetOpen(false);
    router.push({
      pathname: '/(bangkero)/booking-status',
      params: { bookingId: b.bookingId },
    });
  }

  function closeSheet() {
    setSheetBooking(null);
    setSheetOpen(false);
  }

  /** Boarding lives on the departure checklist — the sheet only links to it. */
  function openDepartureChecklist() {
    closeSheet();
    router.push('/(bangkero)/departure');
  }

  // Two groups so an operator can tell tomorrow's commitments from
  // people standing at the pier right now. Batched stubs are represented
  // by their promoted master (071 demotes superseded members instead of
  // cancelling them). A piggyback stub shows only when this operator's
  // pending piggyback parcel arrived (044 scopes that read to our rides),
  // and it is accepted as an add-on to the carrier trip, never via FCFS.
  const visibleRequests = requests.data.filter((b) => {
    if (b.serviceType !== 'cargo' || b.isDispatchable !== false) return true;
    if (b.cargoMode === 'batched') return false;
    if (b.cargoMode === 'piggyback') return pendingPiggybackByBookingId.has(b.bookingId);
    return true;
  });
  const advanceReqs = visibleRequests.filter(isAdvance);
  const todayReqs = visibleRequests.filter((b) => !isAdvance(b));

  const renderRequest = (b: BookingDoc) => {
    const chip = chipFor(b);
    const category = categoryLabel(b, b.packageId ? pkgNames[b.packageId] : undefined);
    return (
      <View key={b.bookingId} style={styles.request}>
        <RequestBody booking={b} category={category} />
        {/* Dispatch state (008): whose offer it is, why Accept
            may be locked, and how far the boat still is. */}
        <View style={styles.chipRow}>
          <View
            style={[
              styles.holdChip,
              chip.tone === 'live' && styles.holdChipLive,
              chip.tone === 'block' && styles.holdChipBlock,
            ]}
          >
            <Text
              style={[
                styles.holdChipText,
                chip.tone === 'live' && styles.holdChipTextLive,
                chip.tone === 'block' && styles.holdChipTextBlock,
              ]}
              numberOfLines={2}
            >
              {chip.text}
            </Text>
          </View>
          {chip.distance && <Text style={styles.chipDistance}>{chip.distance}</Text>}
        </View>
        {/* Accept is the intended action and carries twice the width;
            giving a decline equal weight makes operators hesitate. */}
        <View style={styles.actions}>
          <PrimaryButton
            label="Decline"
            variant="secondary"
            onPress={() => decline(b)}
            disabled={pending === b.bookingId || acted.has(b.bookingId) || ratingBlocked || docsBlocked || !chip.canAccept}
            style={styles.declineBtn}
          />
          <PrimaryButton
            label="Accept"
            onPress={() => accept(b)}
            loading={pending === b.bookingId}
            disabled={acted.has(b.bookingId) || ratingBlocked || docsBlocked || !chip.canAccept}
            style={styles.acceptBtn}
          />
        </View>
      </View>
    );
  };

  return (
    <ScreenContainer padded={false}>
      <BangkeroScreenHeader
        eyebrow="BANGKERO"
        title={profile ? `Kumusta, ${profile.firstName}` : 'Kumusta'}
        showBack={false}
        right={
          <View style={styles.headerRight}>
            <Pressable
              onPress={() => router.push('/(bangkero)/notifications')}
              accessibilityRole="button"
              accessibilityLabel={
                notifications.unreadCount > 0
                  ? `Notifications, ${notifications.unreadCount} unread`
                  : 'Notifications'
              }
              style={({ pressed }) => [styles.iconBtn, pressed && styles.iconBtnPressed]}
            >
              <Icon name="bell" size={20} color={colors.text} />
              {notifications.unreadCount > 0 && (
                <View style={styles.notifBadge}>
                  <Text style={styles.notifBadgeText}>
                    {notifications.unreadCount > 9 ? '9+' : notifications.unreadCount}
                  </Text>
                </View>
              )}
            </Pressable>
            <View {...tProfile}>
              <Pressable
                onPress={() => router.replace('/(bangkero)/profile')}
                accessibilityRole="button"
                accessibilityLabel="Profile"
                style={({ pressed }) => [styles.iconBtn, pressed && styles.iconBtnPressed]}
              >
                <Icon name="profile" size={20} color={colors.text} />
              </Pressable>
            </View>
          </View>
        }
      />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {/* Availability is the control the whole screen depends on, so it reads
            as the primary object and changes colour with its state — you can
            tell across a room whether this operator is receiving work. */}
        <View style={[styles.statusCard, available && styles.statusCardOn]}>
          <View style={styles.statusTop}>
            <View style={[styles.statusDot, available ? styles.statusDotOn : styles.statusDotOff]} />
            <Text style={[styles.statusWord, available && styles.statusWordOn]}>
              {available ? 'ONLINE' : 'OFFLINE'}
            </Text>
            <View style={styles.statusSpacer} />
            {/* The coach mark rings the switch, not the card around it: the
                step says "flip this switch", so anything wider would point
                at the wrong thing. Switch has its own ref type, hence the
                wrapper. */}
            <View {...tStatus}>
              <Switch
                value={available}
                onValueChange={toggle}
                disabled={bangkero.loading || !bangkero.data || hasActiveTrip || gatesLocked}
                trackColor={{ false: colors.border, true: colors.primaryDark }}
                thumbColor={available ? colors.primary : colors.textMuted}
              />
            </View>
          </View>

          <Text style={styles.statusHint}>
            {hasActiveTrip
              ? 'You have an active trip — stay online until it is completed.'
              : docsBlocked
                ? 'Your documents must be verified by BangkaGo before you can go online.'
                : boatBlocked
                  ? 'Set your boat capacity to go online — tap Boat below.'
                  : available
                    ? 'You are receiving booking requests.'
                    : 'Turn on to start receiving booking requests.'}
          </Text>

          {/* FCFS place in line (008) — the whole dispatch model in one row. */}
          <View style={styles.queueWrap}>
            <Text style={[styles.queueText, (qEntry || bypass) && styles.queueTextOn]} numberOfLines={2}>
              {myQueue.loading && !bypass ? 'Checking the port queue…' : queueLabel}
            </Text>
            {!myFixLive && !myQueue.loading && !bypass && (
              <Text style={styles.queueGps}>
                {myFix
                  ? `Last GPS fix is ${Math.max(1, Math.round((fixAgeMs ?? 0) / 60_000))} min old — dispatch cannot offer you trips until the app reports a fresh one.`
                  : 'No GPS fix yet — keep location on so your boat can join a port queue.'}
              </Text>
            )}
          </View>

          <View style={styles.boatRow}>
            <Icon name="boat" size={18} color={colors.textSecondary} />
            <Text style={styles.boatName} numberOfLines={1}>
              {myBoat?.bangkaName || bangkero.data?.displayName || 'No boat name set'}
            </Text>
            {bangkero.data?.verificationStat === 'verified' ? (
              <View style={styles.verifiedPill}>
                <Icon name="check" size={12} color={colors.success} />
                <Text style={styles.verifiedText}>Verified</Text>
              </View>
            ) : (
              <View style={styles.pendingPill}>
                <Text style={styles.pendingText}>Pending</Text>
              </View>
            )}
          </View>

          {/* The four gates the server enforces (010): documents + boat
              decide whether the switch can move, documents + rating
              decide whether offers and Accept unlock. Rows always show
              the real state — bypass changes behaviour, not the truth. */}
          <View {...tGates} style={styles.gateWrap}>
            <Text style={styles.gateTitle}>READINESS</Text>
            <GateRow
              ok={gatesBypass || verified}
              label="Documents"
              detail={verified ? 'verified' : gatesBypass ? 'bypass' : 'not approved'}
            />
            <GateRow
              ok={gatesBypass || !ratingBlocked}
              label="Rating"
              detail={effectiveRating === null ? '…' : `${effectiveRating.toFixed(1)}★`}
            />
            <GateRow
              ok={gatesBypass || !boatBlocked}
              label="Boat"
              detail={
                !boatChecked
                  ? '…'
                  : myCapacity === null
                    ? 'missing — tap to set'
                    : boatNamed
                      ? `${mySeats} seats`
                      : 'unnamed — tap to set'
              }
              onPress={boatChecked ? openBoat : undefined}
            />
            <GateRow ok={!!myFixLive} label="GPS" detail={fixAgeLabel} />
            {gatesBypass && (
              <Text style={styles.gateNote}>
                Demo mode: verification and rating gates are lifted.
              </Text>
            )}
          </View>
        </View>

        {/* The boat is at sea — the app stays browsable, but this is the way
            back to the live trip (same-day accepts are blocked meanwhile). */}
        {sailingTrip && (
          <Pressable
            onPress={() => router.push('/(bangkero)/en-route')}
            accessibilityRole="button"
            accessibilityLabel="Open the live sailing trip"
            style={({ pressed }) => [styles.tripBanner, pressed && styles.requestPressed]}
          >
            <View style={styles.tripBannerDot} />
            <View style={styles.tripBannerText}>
              <Text style={styles.tripBannerTitle}>ON TRIP · SAILING NOW</Text>
              <Text style={styles.tripBannerRoute} numberOfLines={1}>
                {sailingTrip.fromPortName} → {sailingTrip.toPortName}
              </Text>
            </View>
            <Text style={styles.tripBannerAction}>Open ›</Text>
          </Pressable>
        )}

        {/* A confirmed charter owns the whole day (027/079) — it belongs on
            the home screen, not only inside the rentals list, and it shows
            up as soon as it is confirmed so the day is never a surprise.
            A pending one is a request the operator still has to answer. */}
        {todayCharter && (
          <Pressable
            onPress={() =>
              todayCharter.status === 'pending'
                ? router.push('/(bangkero)/rentals')
                : router.push({
                    pathname: '/(bangkero)/charter/[id]',
                    params: { id: todayCharter.rentalId },
                  })
            }
            accessibilityRole="button"
            accessibilityLabel={
              todayCharter.status === 'pending'
                ? 'Open the pending charter request'
                : 'Open the confirmed charter'
            }
            style={({ pressed }) => [styles.tripBanner, styles.charterBanner, pressed && styles.requestPressed]}
          >
            <View style={[styles.tripBannerDot, styles.charterBannerDot]} />
            <View style={styles.tripBannerText}>
              <Text style={[styles.tripBannerTitle, styles.charterBannerTitle]}>
                {todayCharter.status === 'pending'
                  ? 'CHARTER REQUEST · RESPOND'
                  : todayCharter.startedAt
                    ? 'CHARTER · UNDER WAY'
                    : todayCharter.rentalDate === manilaTodayIso()
                      ? 'CHARTER TODAY'
                      : `CHARTER · ${new Date(`${todayCharter.rentalDate}T00:00:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }).toUpperCase()}`}
              </Text>
              <Text style={styles.tripBannerRoute} numberOfLines={1}>
                {todayCharter.eventName || 'Boat charter'} · {todayCharter.boatName ?? 'your boat'}
              </Text>
            </View>
            <Text style={styles.tripBannerAction}>
              {todayCharter.status === 'pending' ? 'Respond ›' : 'Open ›'}
            </Text>
          </Pressable>
        )}

        <View style={styles.weatherWrap}>
          <WeatherCard latitude={STRAIT_POINT.lat} longitude={STRAIT_POINT.lon} variant="bar" />
        </View>

        {/* The coastguard's call outranks every other state on this screen. */}
        {advisoryActive && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              Sailing is suspended: {advisory?.reason ?? 'coastguard advisory'}. You cannot
              accept new trips or sail until the coastguard resumes sailing.
            </Text>
          </View>
        )}

        {!!actionError && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{actionError}</Text>
          </View>
        )}

        {ratingBlocked && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              Your effective rating is {effectiveRating?.toFixed(1)}★ — 1.0 or below, so you
              cannot accept new bookings right now. It lifts automatically after 2 days,
              or sooner once passengers rate your trips back up.
            </Text>
          </View>
        )}

        {/* Document state banners — the practical face of the gates. */}
        {!gatesBypass && bangkero.data?.verificationStat === 'incomplete' && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              Upload your four documents to start sailing — you stay offline until
              BangkaGo approves them.
            </Text>
            <PrimaryButton
              label="Upload documents"
              variant="secondary"
              onPress={() => router.push('/(bangkero)/verify-boat')}
              style={styles.bannerBtn}
            />
          </View>
        )}
        {!gatesBypass && bangkero.data?.verificationStat === 'pending' && (
          <View style={styles.bannerInfo}>
            <Text style={styles.bannerInfoText}>
              Your documents are under review. You can go online once BangkaGo approves them.
            </Text>
          </View>
        )}
        {!gatesBypass && bangkero.data?.verificationStat === 'rejected' && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              BangkaGo rejected your documents — upload them again to continue.
            </Text>
            <PrimaryButton
              label="Re-upload documents"
              variant="secondary"
              onPress={() => router.push('/(bangkero)/verify-boat')}
              style={styles.bannerBtn}
            />
          </View>
        )}

        {!!bangkero.data && !hasPayoutAccount && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              Add your payout account so BangkaGo can send your share.
            </Text>
            <PrimaryButton
              label="Add payout account"
              variant="secondary"
              onPress={() => router.push('/(bangkero)/qr-code')}
              style={styles.bannerBtn}
            />
          </View>
        )}

        {/* Work first: requests hold for only 3 minutes, so they sit
            directly under the status card — demand/earnings can wait. */}
        <View style={styles.sectionHead}>
          <Text style={styles.sectionLabelInline}>INCOMING REQUESTS</Text>
          {available && visibleRequests.length > 0 && (
            <View style={[styles.countPill, styles.countPillLive]}>
              <Text style={styles.countPillTextLive}>{visibleRequests.length}</Text>
            </View>
          )}
        </View>

        {!available ? (
          <View style={styles.offlineBox}>
            <View style={styles.offlineIconRing}>
              <Icon name="boat" size={24} color={colors.textMuted} />
            </View>
            <Text style={styles.offlineTitle}>You are offline</Text>
            <Text style={styles.offlineText}>
              Turn on availability above to start receiving booking requests.
            </Text>
          </View>
        ) : requests.loading ? (
          <View style={styles.stateBox}><LoadingState label="Listening for requests…" /></View>
        ) : requests.error ? (
          <View style={styles.stateBox}><ErrorState message={requests.error} /></View>
        ) : visibleRequests.length === 0 ? (
          <View style={styles.stateBox}>
            <EmptyState
              icon="bell"
              title="No requests right now"
              message="New bookings appear here the moment a passenger sends one."
            />
          </View>
        ) : (
          <>
            {advanceReqs.length > 0 && (
              <>
                <View style={styles.groupHead}>
                  <Text style={styles.groupLabel}>ADVANCE BOOKINGS</Text>
                  <View style={styles.countPill}>
                    <Text style={styles.countPillText}>{advanceReqs.length}</Text>
                  </View>
                </View>
                {advanceReqs.map(renderRequest)}
              </>
            )}
            {todayReqs.length > 0 && (
              <>
                <View style={styles.groupHead}>
                  <Text style={styles.groupLabel}>TODAY&apos;S BOOKINGS</Text>
                  <View style={styles.countPill}>
                    <Text style={styles.countPillText}>{todayReqs.length}</Text>
                  </View>
                </View>
                {todayReqs.map(renderRequest)}
              </>
            )}
          </>
        )}

        {activeGroups.length > 0 && (
          <>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionLabelInline}>ACTIVE TRIPS</Text>
              <View style={styles.sectionHeadRight}>
                <Pressable
                  onPress={() => {
                    setSheetBooking(null);
                    setSheetOpen(true);
                  }}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel="Boat load, all accepted trips"
                >
                  <Text style={styles.sectionAction}>Boat load ›</Text>
                </Pressable>
                <View style={styles.countPill}>
                  <Text style={styles.countPillText}>{activeGroups.length}</Text>
                </View>
              </View>
            </View>
            {activeGroups.map((g) => {
              const lead = g.bookings[0];
              if (!lead) return null;
              const allResolved = g.bookings.every((b) => resolvedByBookingId[b.bookingId]);
              const allActed = g.bookings.every((b) => acted.has(b.bookingId));
              const groupLoading = g.bookings.some((b) => pending === b.bookingId);
              // A trip can only be completed once the boat has actually
              // sailed (`depart_time` is stamped on departure). Before that
              // the card offers the boarding scan / the checklist, never
              // "Mark completed" — that used to complete unsailed trips.
              const advance = isAdvance(lead);
              const departed = g.bookings.some((b) => !!b.departTime);
              const ridingAlong = g.bookings.flatMap(
                (b) => piggybackByRideId.get(b.bookingId) ?? []
              );
              // The piggyback stub is a member of g.bookings, so its fare is
              // already inside g.totalPrice — adding the stub parcels' fares
              // here double-counts it.
              const groupTotal = g.totalPrice;
              return (
                <Pressable
                  key={g.key}
                  onPress={() => router.push({
                    pathname: '/(bangkero)/booking-status',
                    params: { bookingId: lead.bookingId },
                  })}
                  style={({ pressed }) => [styles.request, styles.activeTrip, pressed && styles.requestPressed]}
                >
                  <RequestBody
                    booking={lead}
                    category={categoryLabel(lead, lead.packageId ? pkgNames[lead.packageId] : undefined)}
                    ridingAlong={ridingAlong}
                    totalOverride={g.bookings.length > 1 ? groupTotal : undefined}
                  />
                  {g.bookings.length > 1 && (
                    <View style={styles.groupSummary}>
                      <Text style={styles.groupSummaryTitle}>
                        GROUP BOOKING · {g.bookings.length} BOOKINGS
                      </Text>
                      <Text style={styles.groupSummaryText} numberOfLines={2}>
                        {g.refs.join(' · ')} · {g.pax} pax
                        {g.cargoCount > 0 ? ` · ${g.cargoCount} padala` : ''} · ₱{groupTotal}
                      </Text>
                    </View>
                  )}
                  {/* Advance trips sail another day: no boarding scan and
                      no completion now, just the booking. While moored the
                      card drives the scan / checklist; "Mark completed"
                      only appears once the boat has departed. */}
                  <PrimaryButton
                    label={
                      advance
                        ? 'View booking'
                        : allActed
                          ? 'Completed'
                          : !departed
                            ? allResolved
                              ? 'Ready to depart'
                              : 'Scan Boarding QR'
                            : allResolved
                              ? 'Mark completed'
                              : 'Scan Boarding QR'
                    }
                    onPress={() => {
                      if (allActed) return;
                      if (advance) {
                        router.push({
                          pathname: '/(bangkero)/booking-status',
                          params: { bookingId: lead.bookingId },
                        });
                        return;
                      }
                      if (allResolved && !departed) {
                        openDepartureChecklist();
                        return;
                      }
                      if (allResolved) {
                        void completeGroup(g);
                      } else {
                        openScan(lead);
                      }
                    }}
                    loading={groupLoading}
                    disabled={allActed}
                    style={{ marginTop: spacing.md }}
                  />
                </Pressable>
              );
            })}
          </>
        )}

        {topDemand.length > 0 && (
          <>
            <Text style={styles.sectionLabel}>TODAY&apos;S PREDICTION</Text>
            <View style={styles.demandList}>
              {topDemand.map((row, i) => {
                const pax = Math.round(row.totalPredicted);
                return (
                  <View key={row.routeId} style={styles.demandRow}>
                    <Text style={styles.demandRoute} numberOfLines={1}>
                      {demandRouteName(row.routeId)}
                    </Text>
                    <DemandBadge level={DEMAND_RANKS[i] ?? 'low'} predictedPassengers={pax} />
                  </View>
                );
              })}
            </View>
          </>
        )}
      </ScrollView>

      <BangkeroTripSheet
        visible={sheetOpen}
        trips={sheetTrips}
        focusId={sheetBooking?.bookingId ?? null}
        // Seats, so the sheet's load bar and "boat full" agree with dispatch (106).
        capacity={mySeats}
        notifying={notifying}
        onClose={closeSheet}
        onNotify={notifyPassengers}
        onScan={openScan}
        onOpenDeparture={openDepartureChecklist}
        onSail={askSail}
      />

      {/* 081's fits_booking treats a missing capacity as zero seats, so this
          is the difference between "cannot accept anything" and working.
          The name rides along: a fresh account's boat is otherwise stuck as
          "My Bangka", and nothing else in the app writes it. */}
      <Modal
        visible={boatOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setBoatOpen(false)}
      >
        <View style={styles.payoutBackdrop}>
          <View style={styles.payoutCard}>
            <Text style={styles.payoutTitle}>Your bangka</Text>
            <Text style={styles.payoutBody}>
              Passengers and the Coast Guard see this name. Dispatch only offers
              trips your boat has room for, so a boat with no capacity on file
              cannot accept a booking. You can change both later in Profile.
            </Text>
            <TextField
              label="Bangka name"
              value={boatNameValue}
              onChangeText={setBoatNameValue}
              placeholder="e.g. MB San Roque"
              autoCapitalize="words"
              maxLength={60}
            />
            <CapacityPicker value={capacityValue} onChange={setCapacityValue} />
            {!!boatError && <Text style={styles.payoutError}>{boatError}</Text>}
            <PrimaryButton
              label="Save boat"
              onPress={() => void saveBoat()}
              loading={savingBoat}
              disabled={savingBoat || !boatNameValue.trim() || !capacityValue}
            />
            <Pressable
              onPress={() => {
                setBoatOpen(false);
                afterCapacity();
              }}
              style={styles.payoutLater}
              accessibilityRole="button"
            >
              <Text style={styles.payoutLaterText}>Later</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Tutorial exit (095): a payout needs an account number, and the
          bangkero is already here signing up. */}
      <Modal
        visible={payoutOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPayoutOpen(false)}
      >
        <View style={styles.payoutBackdrop}>
          <View style={styles.payoutCard}>
            <Text style={styles.payoutTitle}>Where should we send your share?</Text>
            <Text style={styles.payoutBody}>
              After each completed trip BangkaGo releases your downpayment share to
              this GCash account. You can change it later in Payout &amp; GCash QR.
            </Text>
            <TextField
              label="GCash account name"
              value={payoutName}
              onChangeText={setPayoutName}
              placeholder="Name on the GCash account"
              autoCapitalize="words"
              maxLength={60}
            />
            <TextField
              label="GCash number"
              value={payoutNumber}
              onChangeText={setPayoutNumber}
              placeholder="09XX XXX XXXX"
              keyboardType="phone-pad"
              maxLength={16}
            />
            {!!payoutError && <Text style={styles.payoutError}>{payoutError}</Text>}
            <PrimaryButton
              label="Save payout account"
              onPress={() => void savePayout()}
              loading={savingPayout}
              disabled={savingPayout || !payoutName.trim() || !payoutNumber.trim()}
            />
            <Pressable
              onPress={() => setPayoutOpen(false)}
              style={styles.payoutLater}
              accessibilityRole="button"
            >
              <Text style={styles.payoutLaterText}>Later</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* First run only — see the passenger home for the keying rationale. */}
      <CoachOverlay
        visible={tour.show}
        steps={BANGKERO_COACH}
        rects={coachRects}
        onDone={finishTour}
      />
    </ScreenContainer>
  );
}

/** One readiness row: icon + label + the concrete value behind it. */
function GateRow({
  ok,
  label,
  detail,
  onPress,
}: {
  ok: boolean;
  label: string;
  detail: string;
  onPress?: () => void;
}) {
  const row = (
    <View style={styles.gateRow}>
      <Icon name={ok ? 'check' : 'close'} size={14} color={ok ? colors.success : colors.danger} />
      <Text style={styles.gateLabel}>{label}</Text>
      <Text style={[styles.gateDetail, { color: ok ? colors.success : colors.danger }]}>
        {detail}
      </Text>
    </View>
  );
  if (!onPress) return row;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${detail}`}>
      {row}
    </Pressable>
  );
}

function RequestBody({
  booking,
  category,
  ridingAlong = [],
  totalOverride,
}: {
  booking: BookingDoc;
  category?: string | null;
  ridingAlong?: ParcelDoc[];
  /** Group cards show the whole group's total; absent → the booking's own. */
  totalOverride?: number;
}) {
  // Passenger fare plus the cargo fares riding along on this trip. A cargo
  // booking never carries piggyback parcels, so this is a no-op for them.
  const cargoTotal = ridingAlong.reduce((sum, p) => sum + (p.totalPrice || 0), 0);
  const totalEarnings = totalOverride ?? booking.totalPrice + cargoTotal;
  const showCargoBreakdown = booking.serviceType !== 'cargo' && cargoTotal > 0;
  return (
    <>
      <View style={styles.requestTop}>
        <Text style={styles.requestRef}>{booking.ref}</Text>
        <StatusPill status={booking.status} />
      </View>

      {/* Which of the three desks this row came from — island package,
          advance slot, or a walk-up same-day ride. */}
      {!!category && (
        <View style={styles.catChip}>
          <Text style={styles.catChipText}>{category}</Text>
        </View>
      )}

      {/* Same origin/destination rail the passenger sees, so both sides of the
          demo describe a trip the same way. */}
      <View style={styles.routeRow}>
        <View style={styles.rail}>
          <View style={styles.railDot} />
          <View style={styles.railLine} />
          <View style={[styles.railDot, styles.railDotEnd]} />
        </View>
        <View style={styles.routeText}>
          <Text style={styles.routePort} numberOfLines={1}>{booking.fromPortName}</Text>
          <Text style={[styles.routePort, styles.routePortTo]} numberOfLines={1}>
            {booking.toPortName}
          </Text>
        </View>
        <View style={styles.fareWrap}>
          <Text style={styles.fare}>₱{totalEarnings}</Text>
          <Text style={styles.fareUnit}>
            {booking.serviceType === 'cargo' && booking.cargoMode !== 'accompanied'
              ? 'parcel'
              : `${booking.numOfPassenger} pax`}
          </Text>
          {showCargoBreakdown && (
            <Text style={styles.fareUnit} numberOfLines={1}>
              ₱{booking.totalPrice} fare + ₱{cargoTotal} cargo
            </Text>
          )}
        </View>
      </View>

      <View style={styles.passengerRow}>
        <Icon name="profile" size={14} color={colors.textMuted} />
        <Text style={styles.passenger} numberOfLines={1}>
          {booking.passengerName}
          {booking.passengerPhone ? ` · ${formatPhone(booking.passengerPhone)}` : ''}
        </Text>
      </View>

      {/* Option B (045): piggyback parcels attached to this passenger ride. */}
      {ridingAlong.length > 0 && (
        <View style={styles.parcelBadge}>
          <Icon name="parcel" size={12} color={colors.primary} />
          <Text style={styles.parcelBadgeText}>
            {ridingAlong.length} parcel{ridingAlong.length > 1 ? 's' : ''} riding along
          </Text>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({

  scroll: { paddingHorizontal: spacing.xl, paddingBottom: spacing.huge },

  // ---------- header ----------
  iconBtn: {
    width: touchTarget, height: touchTarget,
    alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill,
  },
  iconBtnPressed: { backgroundColor: colors.surface },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  notifBadge: {
    position: 'absolute', top: 1, right: 1,
    backgroundColor: colors.danger, borderRadius: radii.pill,
    minWidth: 18, height: 18, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    borderWidth: 2, borderColor: colors.bg,
  },
  notifBadgeText: { flexShrink: 1, ...typography.micro, fontSize: 10 },

  // ---------- availability hero ----------
  statusCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg,
    ...elevation.e2,
  },
  statusCardOn: { borderColor: colors.primary, backgroundColor: colors.primaryTint },
  tripBanner: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    marginTop: spacing.md, padding: spacing.lg,
    borderRadius: radii.lg, borderWidth: 1, borderColor: colors.warning,
    backgroundColor: colors.surface,
  },
  tripBannerDot: { width: 10, height: 10, borderRadius: radii.pill, backgroundColor: colors.warning },
  charterBanner: { borderColor: colors.primaryBorder, backgroundColor: colors.primaryTint },
  charterBannerDot: { backgroundColor: colors.primary },
  charterBannerTitle: { color: colors.primary },
  tripBannerText: { flex: 1, minWidth: 0 },
  tripBannerTitle: { ...typography.label, color: colors.warning, fontSize: 11 },
  tripBannerRoute: { ...typography.bodyStrong, marginTop: 2 },
  tripBannerAction: { ...typography.caption, color: colors.textSecondary, fontWeight: '700' },
  weatherWrap: { marginTop: spacing.md },  statusTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statusDot: { width: 10, height: 10, borderRadius: radii.pill },
  statusDotOn: { backgroundColor: colors.primary },
  statusDotOff: { backgroundColor: colors.textMuted },
  statusWord: { flexShrink: 1, ...typography.label, color: colors.textMuted, fontSize: 13 },
  statusWordOn: { color: colors.primary },
  statusSpacer: { flex: 1 },
  statusHint: { flexShrink: 1, ...typography.caption, color: colors.textSecondary, marginTop: spacing.sm },

  // ---------- port-queue chip (008) ----------
  queueWrap: {
    marginTop: spacing.md, paddingTop: spacing.md,
    borderTopWidth: 1, borderTopColor: colors.borderSubtle,
    gap: spacing.xxs,
  },
  queueText: { flexShrink: 1, ...typography.caption, color: colors.textMuted, lineHeight: 18 },
  queueTextOn: { color: colors.primary, fontWeight: '600' },
  queueGps: { flexShrink: 1, ...typography.micro, color: colors.warning, lineHeight: 16 },

  boatRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    marginTop: spacing.lg, paddingTop: spacing.lg,
    borderTopWidth: 1, borderTopColor: colors.borderSubtle,
  },
  boatName: { ...typography.bodyStrong, flex: 1 },
  verifiedPill: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xxs,
    backgroundColor: colors.successTint, borderRadius: radii.pill,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs,
  },
  verifiedText: { ...typography.label, color: colors.success, letterSpacing: 0 },
  pendingPill: {
    backgroundColor: colors.warningTint, borderRadius: radii.pill,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs,
  },
  pendingText: { ...typography.label, color: colors.warning, letterSpacing: 0 },

  // ---------- readiness gates (010) ----------
  gateWrap: {
    marginTop: spacing.lg, paddingTop: spacing.lg,
    borderTopWidth: 1, borderTopColor: colors.borderSubtle,
    gap: spacing.sm,
  },
  gateTitle: { ...typography.label },
  gateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  gateLabel: { ...typography.caption, color: colors.textSecondary, flex: 1 },
  gateDetail: { ...typography.label, letterSpacing: 0 },
  gateNote: { ...typography.micro, color: colors.warning, lineHeight: 16 },

  // ---------- error banner ----------
  banner: {
    marginTop: spacing.lg,
    backgroundColor: colors.dangerTint,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  bannerText: { flexShrink: 1, ...typography.caption, color: colors.danger, lineHeight: 18 },
  bannerInfo: {
    marginTop: spacing.lg,
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  bannerInfoText: {
    flexShrink: 1, ...typography.caption, color: colors.textSecondary, lineHeight: 18,
  },
  bannerBtn: { marginTop: spacing.md, alignSelf: 'flex-start' },

  payoutBackdrop: {
    flex: 1,
    backgroundColor: colors.backdrop,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  payoutCard: {
    width: '100%',
    backgroundColor: colors.bgElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    ...elevation.e3,
  },
  payoutTitle: { ...typography.title, marginBottom: spacing.sm },
  payoutBody: {
    ...typography.caption,
    color: colors.textSecondary,
    lineHeight: 18,
    marginBottom: spacing.lg,
  },
  payoutError: { color: colors.danger, fontSize: 12, marginBottom: spacing.md },
  payoutLater: { alignSelf: 'center', paddingVertical: spacing.md },
  payoutLaterText: { ...typography.caption, color: colors.textMuted },

  // ---------- sections ----------
  sectionLabel: { ...typography.label, marginTop: spacing.huge, marginBottom: spacing.md },
  sectionHead: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    marginTop: spacing.huge, marginBottom: spacing.md,
  },
  sectionLabelInline: { ...typography.label },
  sectionHeadRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sectionAction: { ...typography.caption, color: colors.primary, fontWeight: '700' },
  groupHead: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    marginTop: spacing.lg, marginBottom: spacing.sm,
  },
  groupLabel: { ...typography.label, color: colors.textMuted },
  countPill: {
    minWidth: 20, height: 20, borderRadius: radii.pill,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs,
  },
  countPillText: { flexShrink: 1, ...typography.label, color: colors.textSecondary, letterSpacing: 0 },
  countPillLive: { backgroundColor: colors.primary },
  countPillTextLive: { flexShrink: 1, ...typography.label, color: colors.primaryText, letterSpacing: 0 },

  demandList: { gap: spacing.md },
  demandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  demandRoute: { ...typography.body, flex: 1, color: colors.text },

  // ---------- offline ----------
  offlineBox: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1, borderColor: colors.borderSubtle,
    borderStyle: 'dashed',
    padding: spacing.xl,
    alignItems: 'center',
  },
  offlineIconRing: {
    width: 56, height: 56, borderRadius: radii.pill,
    borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center',
    marginBottom: spacing.md,
  },
  offlineTitle: { ...typography.bodyStrong, color: colors.textSecondary, marginBottom: spacing.xs },
  offlineText: { ...typography.caption, color: colors.textMuted, textAlign: 'center' },

  stateBox: { minHeight: 200 },

  // ---------- request cards ----------
  request: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1, borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...elevation.e1,
  },
  activeTrip: { borderColor: colors.primary, backgroundColor: colors.surfaceAlt },
  requestPressed: { borderColor: colors.primary, backgroundColor: colors.surfaceAlt },
  requestTop: {
    flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', marginBottom: spacing.md, gap: spacing.sm,
  },
  requestRef: { flexShrink: 1, ...typography.label, color: colors.textMuted, letterSpacing: 0.5 },
  catChip: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primaryTint,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs,
    marginBottom: spacing.md,
  },
  catChipText: { flexShrink: 1, ...typography.label, color: colors.primary, letterSpacing: 0.5 },
  groupSummary: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1, borderTopColor: colors.borderSubtle,
    gap: spacing.xxs,
  },
  groupSummaryTitle: { ...typography.label, color: colors.primary },
  groupSummaryText: { ...typography.caption, color: colors.textSecondary },

  routeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rail: { alignItems: 'center' },
  railDot: { width: 8, height: 8, borderRadius: radii.pill, backgroundColor: colors.primary },
  railDotEnd: { borderRadius: radii.xs, backgroundColor: colors.textSecondary },
  railLine: { width: 2, height: 18, backgroundColor: colors.border, marginVertical: spacing.xxs },
  routeText: { flex: 1 },
  routePort: { flexShrink: 1, ...typography.bodyStrong },
  routePortTo: { marginTop: spacing.md },
  fareWrap: { alignItems: 'flex-end' },
  fare: { flexShrink: 1, ...typography.h2, color: colors.primary },
  fareUnit: { flexShrink: 1, ...typography.label, letterSpacing: 0, fontSize: 10 },

  passengerRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    marginTop: spacing.lg, paddingTop: spacing.md,
    borderTopWidth: 1, borderTopColor: colors.borderSubtle,
  },
  passenger: { ...typography.caption, color: colors.textMuted, flex: 1 },

  parcelBadge: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    alignSelf: 'flex-start',
    backgroundColor: colors.primaryTint,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs,
    marginTop: spacing.sm,
  },
  parcelBadgeText: { flexShrink: 1, ...typography.label, color: colors.primary },

  // ---------- dispatch chips (008) ----------
  chipRow: {
    flexDirection: 'row', alignItems: 'center',
    gap: spacing.sm, marginTop: spacing.md, flexWrap: 'wrap',
  },
  holdChip: {
    flexShrink: 1,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.pill,
    borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: spacing.md, paddingVertical: spacing.xxs,
  },
  holdChipLive: { backgroundColor: colors.successTint, borderColor: colors.success },
  holdChipBlock: { backgroundColor: colors.dangerTint, borderColor: colors.danger },
  holdChipText: { flexShrink: 1, ...typography.label, color: colors.textSecondary, letterSpacing: 0 },
  holdChipTextLive: { color: colors.success },
  holdChipTextBlock: { color: colors.danger },
  chipDistance: { flexShrink: 1, ...typography.label, color: colors.textMuted, letterSpacing: 0 },

  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  declineBtn: { flex: 1 },
  acceptBtn: { flex: 2 },
});
