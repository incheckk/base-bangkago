import type { BangkeroDoc, PassengerDetailDoc, PortDoc, RouteDoc, UserDoc } from '../types/models';
import { manilaTodayIso } from '../utils/date';
import { passengerSeats } from '../utils/seats';
import { friendlyAuthError } from './auth.service';
import { getIslandPackage } from './island-package.service';
import { mapRouteRow } from './mappers';
import { createNotification } from './notification.service';
import { calculateParcelFare, type DeliveryType } from './parcel-pricing.service';
import { validateParcelItems } from './parcel.service';
import { requirePersonalDetails } from './profile.service';
import { supabase } from './supabase';

/** Supabase speaks in error objects; screens need sentences. */
export const friendlyError = friendlyAuthError;

export const routeIdFor = (startPortId: string, endPortId: string) =>
  `${startPortId}__${endPortId}`;

/** Fare lookup by route ID. */
export async function fetchRoute(
  startPortId: string,
  endPortId: string
): Promise<RouteDoc | null> {
  const { data, error } = await supabase
    .from('routes')
    .select('*')
    .eq('id', routeIdFor(startPortId, endPortId))
    .maybeSingle();

  if (error) throw error;
  return data ? mapRouteRow(data) : null;
}

export interface CreateBookingResult {
  bookingId: string;
  ref: string;
  /** Server-recomputed fare stored on the booking. */
  totalPrice: number;
  /** True when this call returned an already-created booking (087 retry). */
  reused?: boolean;
}

/**
 * The live booking that conflicts with the one about to be made.
 *
 * Rule (062): a passenger may hold ONE active same-day booking, plus any
 * number of advance bookings — advances only clash when they share the
 * same date AND sailing slot. Same-day rows carry scheduled_date = NULL.
 */
export async function getActiveBooking(
  passengerUid: string,
  opts?: { scheduledDate?: string | null; scheduledTime?: string | null }
): Promise<{ bookingId: string; ref: string } | null> {
  const advance = isAdvanceDate(opts?.scheduledDate);

  let q = supabase
    .from('bookings')
    .select('id, ref')
    .eq('user_id', passengerUid)
    .in('trip_stat', ['pending', 'open', 'accepted']);

  if (advance) {
    q = q.eq('scheduled_date', opts?.scheduledDate)
      .eq('scheduled_time', opts?.scheduledTime ?? '');
  } else {
    // Same-day rows carry either NULL or today's date.
    q = q.or(`scheduled_date.is.null,scheduled_date.eq.${manilaTodayIso()}`);
  }

  const { data, error } = await q
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;

  const rows = (data ?? []) as { id: string; ref: string }[];
  if (rows.length === 0) return null;

  // 071: a consolidated batched stub is still open, but it is not a real
  // trip for this sender — the promoted master carries their parcel. Do
  // not let that stub block the sender's next booking.
  const { data: parcelRows, error: parcelErr } = await supabase
    .from('parcels')
    .select('booking_id, carrier_booking_id, batching_status')
    .in('booking_id', rows.map((r) => r.id))
    .eq('batching_status', 'batched');

  if (parcelErr) {
    // If we cannot verify, keep the old conservative behaviour and block.
    if (__DEV__) {
      console.warn('[booking] consolidated stub check skipped:', parcelErr.message);
    }
    return { bookingId: rows[0].id, ref: rows[0].ref };
  }

  const consolidated = new Set(
    ((parcelRows ?? []) as {
      booking_id: string;
      carrier_booking_id: string | null;
      batching_status: string | null;
    }[])
      .filter((p) => p.carrier_booking_id && p.carrier_booking_id !== p.booking_id)
      .map((p) => p.booking_id),
  );

  const active = rows.find((r) => !consolidated.has(r.id));
  return active ? { bookingId: active.id, ref: active.ref } : null;
}

export interface BookingBan {
  until: Date;
  minutesLeft: number;
}

const BAN_FIRST_MS = 30 * 60 * 1000;
const BAN_REPEAT_MS = 60 * 60 * 1000;
const BAN_REPEAT_WINDOW_MS = 30 * 86400000;

/**
 * The no-show ban: read the 2 newest no_show_at stamps for this
 * passenger. First offense is 30 minutes; a repeat no-show within 30
 * days of the previous one stretches the ban to 60 minutes. Returns
 * null when no ban is active.
 */
export async function getBookingBan(passengerUid: string): Promise<BookingBan | null> {
  const { data, error } = await supabase
    .from('bookings')
    .select('no_show_at')
    .eq('user_id', passengerUid)
    .not('no_show_at', 'is', null)
    .order('no_show_at', { ascending: false })
    .limit(2);
  if (error) throw error;

  const stamps = (data ?? [])
    .map((r) => new Date(r.no_show_at as string))
    .filter((d) => !Number.isNaN(d.getTime()));
  if (stamps.length === 0) return null;

  const latest = stamps[0].getTime();
  const prior = stamps[1]?.getTime();
  const durationMs =
    prior !== undefined && latest - prior <= BAN_REPEAT_WINDOW_MS
      ? BAN_REPEAT_MS
      : BAN_FIRST_MS;
  const untilMs = latest + durationMs;
  const now = Date.now();
  if (now >= untilMs) return null;
  return {
    until: new Date(untilMs),
    minutesLeft: Math.max(1, Math.ceil((untilMs - now) / 60000)),
  };
}

interface CreateArgs {
  passenger: UserDoc;
  fromPort: Pick<PortDoc, 'portId' | 'portName'>;
  toPort: Pick<PortDoc, 'portId' | 'portName'>;
  passengerCount: number;
  serviceType?: 'passenger' | 'cargo';
  /** Cargo only: validated lines, used to recompute the fare server-side. */
  items?: { itemName: string; quantity: number; kilogram: number }[];
  /** Cargo only: pricing mode for the recomputed fare. */
  deliveryType?: DeliveryType;
  /** Island-hopping package the booking belongs to (stored for itinerary display). */
  packageId?: string;
  /** Sailing date (YYYY-MM-DD) and slot; future dates escrow first (020). */
  scheduledDate?: string;
  scheduledTime?: string;
  /**
   * Option B (045): false = parcel-mode stub (piggyback/batched/solo) —
   * hidden from FCFS holds and accept gates. Defaults true so every
   * pre-045 caller behaves unchanged.
   */
  isDispatchable?: boolean;
  /**
   * One id per payment screen (087). A retry after a lost response returns
   * the booking that already exists instead of double-booking the passenger.
   */
  clientRef?: string;
}

/** Advance = sailing date after today (Manila). Needs the advance escrow. */
export function isAdvanceDate(scheduledDate?: string | null): boolean {
  if (!scheduledDate) return false;
  return scheduledDate > manilaTodayIso();
}

/**
 * Fare stopgap (TODO: move the whole create path into an RPC): the payment
 * screen's URL params are display-only. Rides reprice from the route,
 * packages from the live package row, and cargo from the validated item
 * lines plus the ports' island groups.
 */
async function computeBookingFare(args: {
  serviceType: 'passenger' | 'cargo';
  route: RouteDoc;
  pax: number;
  packageId?: string;
  items?: { itemName: string; quantity: number; kilogram: number }[];
  deliveryType: DeliveryType;
  fromPortId: string;
  toPortId: string;
}): Promise<number> {
  if (args.serviceType === 'cargo') {
    const items = args.items ?? [];
    validateParcelItems(items);
    const totalKg = items.reduce((sum, item) => sum + item.kilogram, 0);

    const { data, error } = await supabase
      .from('ports')
      .select('id, island_group')
      .in('id', [args.fromPortId, args.toPortId]);
    if (error) throw error;

    const groupById = new Map<string, 'mactan' | 'olango'>();
    for (const row of data ?? []) {
      groupById.set(row.id, row.island_group === 'olango' ? 'olango' : 'mactan');
    }
    const fromGroup = groupById.get(args.fromPortId);
    const toGroup = groupById.get(args.toPortId);
    if (!fromGroup || !toGroup) throw new Error('Port details could not be loaded.');

    const result = calculateParcelFare({
      fromPort: { portId: args.fromPortId, islandGroup: fromGroup },
      toPort: { portId: args.toPortId, islandGroup: toGroup },
      totalKg,
      deliveryType: args.deliveryType,
    });
    if (result.blockedReason) throw new Error(result.blockedReason);
    return result.fare;
  }

  if (args.packageId) {
    const pkg = await getIslandPackage(args.packageId);
    if (!pkg) throw new Error('That package no longer exists.');
    return pkg.price;
  }

  return Math.round(args.route.baseFare * args.pax);
}

/**
 * The booking this intent already created (087), if any. A pre-087 schema
 * has no client_ref column: the select errors and returns null, and the
 * normal insert path runs unchanged.
 */
async function findByClientRef(
  userId: string,
  clientRef: string
): Promise<CreateBookingResult | null> {
  const { data } = await supabase
    .from('bookings')
    .select('id, ref, total_price')
    .eq('user_id', userId)
    .eq('client_ref', clientRef)
    .maybeSingle();
  return data
    ? {
        bookingId: data.id,
        ref: data.ref,
        totalPrice: Number(data.total_price),
        reused: true,
      }
    : null;
}

/**
 * Creates a booking. id and ref are filled by the set_booking_ref trigger.
 * The fare is recomputed here from the route, package or parcel lines — the
 * screen's quote is advisory and is never trusted. A future sailing date
 * lands the row in 'pending' until the admin clears the escrow (020).
 */
export async function createBooking({
  passenger, fromPort, toPort, passengerCount, serviceType = 'passenger', items, deliveryType,
  packageId, scheduledDate, scheduledTime, isDispatchable, clientRef,
}: CreateArgs): Promise<CreateBookingResult> {
  await requirePersonalDetails(passenger.uid);
  if (fromPort.portId === toPort.portId) {
    throw new Error('Pick two different ports.');
  }

  // A lost insert response must not make the retry look like a duplicate
  // booking: the same intent returns the row it already created.
  if (clientRef) {
    const existing = await findByClientRef(passenger.uid, clientRef);
    if (existing) return existing;
  }

  const route = await fetchRoute(fromPort.portId, toPort.portId);
  if (!route) throw new Error('No route runs between those two ports.');
  if (!route.isActive) throw new Error('That route is not running right now.');

  const pax = Number.isFinite(passengerCount) ? Math.max(1, Math.floor(passengerCount)) : 1;

  const active = await getActiveBooking(passenger.uid, { scheduledDate, scheduledTime });
  if (active) {
    throw new Error(
      isAdvanceDate(scheduledDate)
        ? 'You already have a booking for that sailing date and time.'
        : 'You already have a same-day booking. Finish or cancel it first.'
    );
  }

  const ban = await getBookingBan(passenger.uid);
  if (ban) {
    throw new Error(
      `You were marked as a no-show. You can book again in ${ban.minutesLeft} minute${ban.minutesLeft === 1 ? '' : 's'}.`
    );
  }

  const advance = isAdvanceDate(scheduledDate);
  if (advance && !scheduledTime) {
    throw new Error('Pick a departure time for your sailing date.');
  }

  const totalPrice = await computeBookingFare({
    serviceType,
    route,
    pax,
    packageId,
    items,
    deliveryType: deliveryType ?? 'accompanied',
    fromPortId: fromPort.portId,
    toPortId: toPort.portId,
  });

  const bookingFields: Record<string, unknown> = {
    user_id: passenger.uid,
    passenger_name: `${passenger.firstName} ${passenger.lastName}`.trim(),
    passenger_phone: passenger.phone,
    from_port_name: fromPort.portName,
    to_port_name: toPort.portName,
    num_of_passenger: pax,
    total_price: totalPrice,
    route_id: route.routeId,
    service_type: serviceType,
    trip_stat: advance ? 'pending' : 'open',
    scheduled_date: scheduledDate ?? null,
    scheduled_time: advance ? scheduledTime : (scheduledTime ?? null),
    ...(packageId ? { package_id: packageId } : {}),
  };

  // Option B (045): parcel-mode stubs insert is_dispatchable=false; every
  // other booking (incl. pre-045 callers) defaults to the real crossing.
  const intent = clientRef ? { client_ref: clientRef } : {};
  let { data, error } = await supabase
    .from('bookings')
    .insert({ ...bookingFields, ...intent, is_dispatchable: isDispatchable ?? true })
    .select('id, ref')
    .single();

  // A pre-045 schema has no is_dispatchable column — PostgREST rejects the
  // insert. Retry without it so booking creation still works.
  if (error && (error.code === 'PGRST204' || /is_dispatchable/i.test(error.message ?? ''))) {
    if (__DEV__) {
      console.warn(
        '[booking] is_dispatchable column missing (pre-045). Booking continues without it.'
      );
    }
    ({ data, error } = await supabase
      .from('bookings')
      .insert({ ...bookingFields, ...intent })
      .select('id, ref')
      .single());
  }

  // Same for client_ref on a pre-087 schema.
  if (error && (error.code === 'PGRST204' || /client_ref/i.test(error.message ?? ''))) {
    ({ data, error } = await supabase
      .from('bookings')
      .insert({ ...bookingFields, is_dispatchable: isDispatchable ?? true })
      .select('id, ref')
      .single());
  }

  // Two fast taps can both pass the lookup above; the unique index keeps one
  // row and the loser returns it instead of an error.
  if (error?.code === '23505' && clientRef) {
    const raced = await findByClientRef(passenger.uid, clientRef);
    if (raced) return raced;
  }

  if (error) throw error;
  // `.single()` can still surface null on an empty result; `let` also drops
  // the response-union narrowing, so pin it explicitly.
  if (!data) throw new Error('Booking could not be created.');

  // FCFS dispatch: hand the request its first 3-minute hold (008).
  // Skipped for advance rows — no hold exists until the admin flips
  // them open. Result ignored on purpose — pre-migration the RPC is
  // simply missing and the booking itself must still be created.
  if (!advance) {
    await supabase.rpc('assign_next_hold', { p_booking_id: data.id });
  }

  return { bookingId: data.id, ref: data.ref, totalPrice };
}

/** Booker age/address for a manifest (079). */
export interface BookerDetails {
  age: number | null;
  address: string | null;
}

/**
 * Companions carry their own details (passenger_details); the booker's age
 * and address live on the users row. The operator can read it through
 * users_select_booking_operator (079); an admin reads every row already.
 */
export async function getBookersForBookings(
  userIds: string[]
): Promise<Record<string, BookerDetails>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return {};
  const { data, error } = await supabase
    .from('users')
    .select('id, age, address')
    .in('id', ids);
  if (error) throw error;
  return Object.fromEntries(
    (data ?? []).map((row: any) => [
      row.id as string,
      { age: row.age ?? null, address: row.address ?? null },
    ])
  );
}

/**
 * Passenger withdraws — plain cancel, the 10-minute escape, or a dispute.
 * One atomic RPC write: status, timestamp and reason land together, and a
 * row that is already cancelled (double-tap, lost race) raises instead of
 * silently succeeding.
 */
export async function cancelBooking(bookingId: string, reason?: string): Promise<void> {
  const { error } = await supabase.rpc('cancel_own_booking', {
    p_booking_id: bookingId,
    p_reason: reason ?? null,
  });
  if (error) {
    if (error.message.includes('already merged into a batch')) {
      throw new Error(
        'This parcel is already merged into a batch. You cannot cancel it directly.',
      );
    }
    throw error;
  }
}

export async function markBatchParcelPaid(parcelId: string): Promise<void> {
  const { error } = await supabase.rpc('mark_batch_parcel_paid', {
    p_parcel_id: parcelId,
  });
  if (error) throw error;
}

/**
 * First eligible boat in the port queue wins — the hold check, queue
 * membership, route lock, fit-check and the bangkero gates (documents
 * + rating, 010) all live in the accept_booking_hold RPC. A row that
 * lost any of those races raises a sentence the screen can show
 * instead of a 0-row silence.
 */
export async function acceptBooking(
  bookingId: string,
  bangkero: Pick<BangkeroDoc, 'uid' | 'displayName'>
): Promise<void> {
  // Solo parcel stubs are minted non-dispatchable (050) so they never enter
  // the FCFS pool. RLS blocks the bangkero from reading the parcel pre-accept,
  // so we blindly ask the SECURITY DEFINER RPC to claim it: it safely verifies
  // the booking and raises for anything that is not a solo parcel, which we
  // swallow before running the normal accept flow.
  try {
    if (__DEV__) console.log('[booking] Attempting solo claim for:', bookingId);
    const { error: soloError } = await supabase.rpc('bangkero_claim_solo', {
      p_booking_id: bookingId,
    });
    if (soloError && __DEV__) {
      console.log('[booking] Not a solo parcel (expected for others):', soloError.message);
    }
  } catch (e) {
    if (__DEV__) console.warn('[booking] Solo claim exception:', e);
  }

  // Documents + rating are enforced inside the RPC (010) so the admin
  // gates-bypass switch applies; the sentence arrives mapped through
  // friendlyError ("rating is too low", "documents are not approved").
  const { error } = await supabase.rpc('accept_booking_hold', {
    p_booking_id: bookingId,
    p_operator_name: bangkero.displayName,
  });
  if (error) throw error;
}

/**
 * A decline appends the caller's own uid and cascades the offer to
 * the next boat in line — one RPC (008).
 */
export async function rejectBooking(bookingId: string): Promise<void> {
  const { error } = await supabase.rpc('decline_booking_hold', {
    p_booking_id: bookingId,
  });
  if (error) throw error;
}

type AttachedParcelRow = {
  id: string;
  delivery_type: string | null;
  approval_status?: string | null;
  status: string | null;
  /** Missing on a pre-073 database; null means intentionally not loaded. */
  loaded_at?: string | null;
};

/** Parcels on this booking via piggyback, carrier, or accompanied cargo. */
async function getAttachedParcelRows(bookingId: string): Promise<AttachedParcelRow[]> {
  const combined = await supabase
    .from('parcels')
    .select('*')
    .or(
      `piggyback_booking_id.eq.${bookingId},carrier_booking_id.eq.${bookingId},and(booking_id.eq.${bookingId},delivery_type.eq.accompanied)`
    );

  if (!combined.error) {
    return (combined.data ?? []) as AttachedParcelRow[];
  }

  if (__DEV__) {
    console.warn('[booking] Attached parcel lookup retried:', combined.error.message);
  }

  // Pre-050 has no carrier_booking_id column — retry on the keys that
  // always exist so accompanied and piggyback parcels still close out.
  const fallback = await supabase
    .from('parcels')
    .select('*')
    .or(
      `piggyback_booking_id.eq.${bookingId},and(booking_id.eq.${bookingId},delivery_type.eq.accompanied)`
    );

  if (fallback.error) {
    if (__DEV__) {
      console.warn('[booking] Attached parcel lookup skipped:', fallback.error.message);
    }
    return [];
  }

  return (fallback.data ?? []) as AttachedParcelRow[];
}

/** Checked cargo sails; pre-073 or already-under-way rows keep old behavior. */
function parcelSails(row: AttachedParcelRow): boolean {
  if (row.delivery_type === 'piggyback' && row.approval_status !== 'accepted') {
    return false;
  }
  return row.delivery_type === 'accompanied'
    || row.loaded_at === undefined
    || row.loaded_at !== null
    || row.status === 'in_transit';
}

/**
 * Only the assigned bangkero can complete — and only once every
 * passenger is confirmed aboard. The complete_trip RPC enforces both
 * (007) and raises a sentence the screen can show.
 */
export async function completeBooking(bookingId: string): Promise<void> {
  const { error } = await supabase.rpc('complete_trip', { p_booking_id: bookingId });
  if (error) throw error;

  // Best-effort: auto-deliver the cargo that actually sailed. Unchecked
  // parcels stay behind; accompanied cargo always rides with its sender.
  // Never blocks completion — a parcel-sync failure is only logged.
  const deliveredAt = new Date().toISOString();
  try {
    const rows = await getAttachedParcelRows(bookingId);
    const deliverIds = rows
      .filter(
        (row) =>
          parcelSails(row)
          && (row.status === null || row.status === 'pending' || row.status === 'in_transit')
      )
      .map((row) => row.id);

    if (deliverIds.length > 0) {
      const { error: parcelError } = await supabase
        .from('parcels')
        .update({ status: 'delivered', actual_arrival_at: deliveredAt })
        .in('id', deliverIds);

      if (parcelError && __DEV__) {
        console.warn('[booking] Parcel delivery sync failed:', parcelError.message);
      }
    }

    // Delivery only flips `parcels.status`; the sender's cargo stub keeps
    // trip_stat='accepted' (piggyback) or 'open' (batched), so
    // getActiveBooking() would keep refusing their next booking and the home
    // banner would keep advertising a finished delivery. The stub is not ours
    // (user_id = sender), so RLS blocks a direct UPDATE — close it through the
    // SECURITY DEFINER RPC (057). Best-effort: never blocks completion.
    const { error: stubError } = await supabase.rpc('close_delivered_cargo_stubs', {
      p_carrier_booking_id: bookingId,
    });
    if (stubError && __DEV__) {
      console.warn('[booking] Cargo stub close skipped:', stubError.message);
    }
  } catch (e) {
    if (__DEV__) console.warn('[booking] Parcel delivery sync failed:', e);
  }
}

/**
 * Arrival-bypass fallback (026): complete_trip refuses bookings that
 * were never marked onboarded; this RPC skips that one check — but ONLY
 * while the admin's dev_flags.arrival_bypass switch is on, and still
 * only for the assigned bangkero. The RPC raises when the flag is off.
 */
export async function forceCompleteBooking(bookingId: string): Promise<void> {
  const { error } = await supabase.rpc('force_complete_trip', { p_booking_id: bookingId });
  if (error) throw error;
}

/**
 * C8: the operator stamps the actual departure time (the 004 UPDATE
 * policy blocks partial writes on an accepted row, hence the RPC).
 */
export async function stampBookingDepart(bookingId: string): Promise<void> {
  const { error } = await supabase.rpc('stamp_booking_depart', {
    p_booking_id: bookingId,
  });
  if (error) throw error;

  // Best-effort: only the cargo checked aboard moves under way. Unchecked
  // parcels stay at the pier. A parcel-sync failure must never stop the
  // boat from sailing — it is only logged.
  try {
    const rows = await getAttachedParcelRows(bookingId);
    const moveIds = rows
      .filter((row) => parcelSails(row) && row.status === 'pending')
      .map((row) => row.id);

    if (moveIds.length > 0) {
      const { error: parcelError } = await supabase
        .from('parcels')
        .update({ status: 'in_transit' })
        .in('id', moveIds);

      if (parcelError && __DEV__) {
        console.warn('[booking] Parcel in_transit sync failed:', parcelError.message);
      }
    }
  } catch (e) {
    if (__DEV__) console.warn('[booking] Parcel in_transit sync failed:', e);
  }
}

/**
 * Bangkero confirms (or un-confirms) that the whole party is aboard.
 * Column-scoped RPC — writes ONLY onboarded_at, nothing else.
 */
export async function setOnboarded(bookingId: string, boarded: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_booking_boarded', {
    p_booking_id: bookingId,
    p_boarded: boarded,
  });
  if (error) throw error;
}

/**
 * Bangkero scans a boarding QR ('PAX'+token for a companion, the ref for
 * the booker). The RPC resolves the row, stamps the checklist and returns
 * the passenger's name for the toast; a code from another trip raises.
 */
export async function verifyBoardingQr(token: string): Promise<string> {
  const { data, error } = await supabase.rpc('verify_boarding_qr', {
    p_token: token,
  });
  if (error) throw error;
  return data as string;
}

/** Manual checklist tick for one companion row (or undo with 'pending'). */
export async function setPassengerBoarded(
  detailId: string,
  state: 'boarded' | 'not_boarded' | 'pending'
): Promise<void> {
  const { error } = await supabase.rpc('set_passenger_boarded', {
    p_detail_id: detailId,
    p_state: state,
  });
  if (error) throw error;
}

/**
 * The bangkero's no-show valve: the boat leaves with whoever is aboard.
 * One RPC write stamps cancelled + no_show_at + reason atomically, then
 * the passenger is notified with how long their booking ban lasts.
 * No refund — the fare is collected on board, so nothing was charged.
 */
export async function noShowPassenger(booking: {
  bookingId: string;
  ref: string;
  userId: string;
  fromPortName: string | null;
}): Promise<void> {
  const { error } = await supabase.rpc('mark_no_show', {
    p_booking_id: booking.bookingId,
    p_reason: 'Passenger(s) did not board — marked no-show by the bangkero.',
  });
  if (error) throw error;

  const ban = await getBookingBan(booking.userId).catch(() => null);
  const mins = ban?.minutesLeft;
  createNotification(
    booking.userId,
    'You were marked as a no-show',
        `The boat for ${booking.ref} left ${booking.fromPortName ?? 'the port'} after you were told to board.` +
      (mins ? ` You can't book again for ${mins} minute${mins === 1 ? '' : 's'}.` : ''),
    'booking'
  ).catch(() => {});
}

/**
 * Passenger group dispute (022): the reporter is marked NOT aboard —
 * trip_stat is untouched, so the rest of the party sails and the trip
 * still completes. Solo bookings cancel instead (call site decides).
 */
export async function disputeBoarding(bookingId: string): Promise<void> {
  const { error } = await supabase.rpc('dispute_boarding', {
    p_booking_id: bookingId,
  });
  if (error) throw error;
}

/**
 * Bangkero marks the booker absent while companions sail (022):
 * no_show_at without cancelling — feeds the ban, trip stays accepted.
 */
export async function markBookerAbsent(bookingId: string): Promise<void> {
  const { error } = await supabase.rpc('mark_booker_absent', {
    p_booking_id: bookingId,
  });
  if (error) throw error;
}

/**
 * Per-passenger no-show (088). The bangkero ticks who missed the boat;
 * everyone else in the party is marked aboard, because the boat is leaving
 * with them.
 *
 *  - nobody aboard and every unboarded passenger ticked → the booking is
 *    cancelled as a whole (mark_no_show: ban + passenger notification);
 *  - otherwise only the ticked passengers are marked absent — the booker
 *    via mark_booker_absent, companions via set_passenger_boarded — and the
 *    trip continues with the rest of the party.
 *
 * Siblings are untouched: another accepted booking on the same boat keeps
 * its seats, hold and manifest rows.
 */
export const BOOKER_KEY = 'booker';

export async function markPartyNoShow(
  booking: {
    bookingId: string;
    ref: string;
    userId: string;
    fromPortName: string | null;
    onboardedAt: string | null;
  },
  companions: PassengerDetailDoc[],
  missing: string[]
): Promise<'cancelled' | 'partial'> {
  const picked = new Set(missing);
  const open = companions.filter((c) => !c.boardedAt && !c.noShowAt);
  const bookerMissing = picked.has(BOOKER_KEY) && !booking.onboardedAt;
  // The booker sails unless ticked; an unticked companion sails too.
  const anyoneAboard =
    !bookerMissing ||
    companions.some((c) => !!c.boardedAt) ||
    open.some((c) => !picked.has(c.passengerId));

  if (!anyoneAboard) {
    await noShowPassenger(booking);
    return 'cancelled';
  }

  if (bookerMissing) await markBookerAbsent(booking.bookingId);
  else if (!booking.onboardedAt) await setOnboarded(booking.bookingId, true);

  // Ticked → absent. Unticked → they are on the boat (088 refuses to
  // board after departure, so this can only happen beforehand).
  for (const c of open) {
    await setPassengerBoarded(c.passengerId, picked.has(c.passengerId) ? 'not_boarded' : 'boarded');
  }

  const ban = await getBookingBan(booking.userId).catch(() => null);
  const mins = ban?.minutesLeft;
  createNotification(
    booking.userId,
    'Some passengers did not board',
    `The boat for ${booking.ref} left ${booking.fromPortName ?? 'the port'} without the passengers who missed boarding - the rest of the booking continues.` +
      (mins ? ` The booker can't book again for ${mins} minute${mins === 1 ? '' : 's'}.` : ''),
    'booking'
  ).catch(() => {});
  return 'partial';
}

export async function setAvailability(
  bangkeroUid: string,
  isAvailable: boolean
): Promise<void> {
  // Going offline mid-trip would strand accepted passengers; the UI blocks it
  // too, but this is the backstop if the trip list is stale or out of order.
  if (!isAvailable) {
    const { data, error } = await supabase
      .from('bookings')
      .select('id')
      .eq('operator_id', bangkeroUid)
      .eq('trip_stat', 'accepted')
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (data) throw new Error('You have an active trip. You cannot go offline until it completes.');
  }
  const { error } = await supabase
    .from('bangkeros')
    .update({ is_available: isAvailable, updated_at: new Date().toISOString() })
    .eq('id', bangkeroUid);
  if (error) throw error;

  // Offline write landed — re-check for an accept that raced in while it was
  // in flight, and flip back online if one appeared.
  if (!isAvailable) {
    const { data: raced } = await supabase
      .from('bookings')
      .select('id')
      .eq('operator_id', bangkeroUid)
      .eq('trip_stat', 'accepted')
      .limit(1)
      .maybeSingle();
    if (raced) {
      await supabase
        .from('bangkeros')
        .update({ is_available: true, updated_at: new Date().toISOString() })
        .eq('id', bangkeroUid);
      throw new Error('You just accepted a trip — you are staying online.');
    }
  }
}

/**
 * Seats the biggest online boat can take — the booking form's pax ceiling.
 *
 * Seats, not capacity (106): dispatch now offers a request only to a boat
 * with enough passenger seats, so a ceiling read off raw capacity would let
 * a passenger pick a group no boat can ever accept.
 */
export async function getMaxOnlineBangkaCapacity(): Promise<number | null> {
  const { data, error } = await supabase
    .from('bangkas')
    // `*` rather than naming crew_count, so this still reads on a DB
    // without 105 — crew_count is then absent and falls back to 1 below.
    .select('*, bangkeros!inner(is_available, is_deleted)')
    .eq('bangkeros.is_available', true)
    .eq('bangkeros.is_deleted', false)
    .eq('is_active', true);
  if (error) throw error;
  const seats = (data ?? [])
    .filter((row: { capacity: number | null }) => Number.isFinite(Number(row.capacity)) && Number(row.capacity) > 1)
    .map((row: { capacity: number; crew_count?: number | null }) =>
      passengerSeats(Number(row.capacity), row.crew_count != null ? Number(row.crew_count) : 1)
    );
  return seats.length ? Math.max(...seats) : null;
}

/**
 * The island-hop group ceiling: the most passenger seats on any boat in the
 * verified fleet.
 *
 * Not "online right now", as rides use: an island hop is usually booked for
 * a later date, when a different set of boats will be out. The biggest boat
 * in the fleet is the true hard limit — a group larger than this can never
 * be accepted on any day, by anyone (fits_booking, 106). A group within it
 * still waits for a bangkero with that much room on the date.
 */
export async function getMaxFleetSeats(): Promise<number | null> {
  const { data, error } = await supabase
    .from('bangkas')
    // `*` so this still reads on a DB without 105's crew_count.
    .select('*, bangkeros!inner(verification_stat, is_deleted)')
    .eq('bangkeros.verification_stat', 'verified')
    .eq('bangkeros.is_deleted', false)
    .eq('is_active', true)
    .is('deleted_at', null);
  if (error) throw error;
  const seats = (data ?? [])
    .filter((row: { capacity: number | null }) => Number.isFinite(Number(row.capacity)) && Number(row.capacity) > 1)
    .map((row: { capacity: number; crew_count?: number | null }) =>
      passengerSeats(Number(row.capacity), row.crew_count != null ? Number(row.crew_count) : 1)
    );
  return seats.length ? Math.max(...seats) : null;
}
