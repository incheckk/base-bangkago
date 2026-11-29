import { createNotification } from './notification.service';
import { base64ToBytes } from './documents.service';
import { supabase } from './supabase';
import type { DownpaymentDoc, DownpaymentStatus } from '../types/models';

// =============================================================
// GCash escrow downpayments (migration 015). The passenger pays the policy share
// to the admin's QR outside the app, then files reference + screenshot
// here. Since 020 the review GATES the trip: approving flips an advance
// booking pending → open and a rental awaiting_payment → pending
// (review_advance_escrow), refunding cancels it — so approvals notify
// the payer AND, for rentals, the bangkero (who only ever sees the
// request after approval). Deliberately a SEPARATE table from
// `payments` so the Phase 3 stack (maybeSingle lookups, mark_paid, the
// departure/sailing Record collapse) never sees a second row per booking.
// =============================================================

function mapRow(row: any): DownpaymentDoc {
  return {
    downpaymentId: row.id,
    amount: Number(row.amount),
    referenceNum: row.reference_num ?? '',
    proofUrl: row.proof_url ?? '',
    status: row.status,
    rejectReason: row.reject_reason ?? null,
    bookingId: row.booking_id,
    boatRentalId: row.boat_rental_id,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    releasedAt: row.released_at ?? null,
    payoutMethod: row.payout_method ?? null,
    payoutRef: row.payout_ref ?? null,
    gatewayCheckoutRef: row.gateway_checkout_ref ?? null,
    gatewayPayoutRef: row.gateway_payout_ref ?? null,
    commissionRate: row.commission_rate == null ? null : Number(row.commission_rate),
    commissionAmount: row.commission_amount == null ? null : Number(row.commission_amount),
    payoutStatus: row.payout_status ?? null,
    payoutError: row.payout_error ?? null,
    refundDue: row.refund_due == null ? null : Number(row.refund_due),
    forfeitedAt: row.forfeited_at ?? null,
    forfeitReason: row.forfeit_reason ?? null,
  };
}

export interface CreateDownpaymentArgs {
  amount: number;
  referenceNum: string;
  /** Storage path in the `docs` bucket (upload BEFORE calling this). */
  proofUrl: string;
  bookingId?: string;
  boatRentalId?: string;
}

/**
 * Upload the GCash proof screenshot to the `docs` bucket under the
 * payer's own folder (storage policy in 011 keys on folder[1] = auth.uid).
 * Call BEFORE createDownpayment — only the path travels with the row.
 */
export async function uploadDownpaymentProof(base64Data: string): Promise<string> {
  try {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    const uid = authData.user?.id;
    if (!uid) throw new Error('You must be signed in to upload proof.');

    console.log('1. Starting base64 conversion');
    const bytes = base64ToBytes(base64Data);
    if (bytes.byteLength === 0) throw new Error('The selected receipt image is empty.');
    const arrayBuffer = new Uint8Array(bytes).buffer;
    console.log('2. Converted to ArrayBuffer');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const path = `${uid}/downpayment-${stamp}.jpg`;
    console.log('3. Starting Supabase upload');

    const { data, error } = await supabase.storage
      .from('docs')
      .upload(path, arrayBuffer, {
        contentType: 'image/jpeg',
        upsert: true,
      });
    if (error) throw error;
    console.log('UPLOAD SUCCESS:', { path: data.path });
    return path;
  } catch (error) {
    console.error('PASSENGER RECEIPT UPLOAD FAILED:', error);
    throw error;
  }
}

export async function createDownpayment(args: CreateDownpaymentArgs): Promise<DownpaymentDoc> {
  if (!args.bookingId && !args.boatRentalId) {
    throw new Error('A downpayment needs a booking or a rental.');
  }

  // 019 allows ONE escrow row per booking/rental, so a retry must finish
  // that row instead of inserting a second one (23505
  // downpayments_one_per_*). Rejected receipts reopen the same row (099).
  const target = args.bookingId
    ? { column: 'booking_id', id: args.bookingId }
    : { column: 'boat_rental_id', id: args.boatRentalId as string };
  const { data: existing, error: lookupError } = await supabase
    .from('downpayments')
    .select('id, status, proof_url')
    .eq(target.column, target.id)
    .maybeSingle();
  if (lookupError) throw lookupError;

  if (existing) {
    if (existing.status === 'approved') {
      throw new Error('This downpayment is already approved.');
    }
    if (existing.status === 'refunded') {
      throw new Error('This downpayment was refunded — please book again.');
    }
    if (existing.status === 'rejected') {
      if (!args.proofUrl) throw new Error('Attach your GCash receipt first.');
      await attachDownpaymentProof(existing.id, args.referenceNum, args.proofUrl);
    } else if (!existing.proof_url && args.proofUrl) {
      // 097: a gateway checkout died before any receipt existed.
      await attachDownpaymentProof(existing.id, args.referenceNum, args.proofUrl);
    }

    const { data, error } = await supabase
      .from('downpayments')
      .select()
      .eq('id', existing.id)
      .single();
    if (error) throw error;
    return mapRow(data);
  }

  const { data, error } = await supabase
    .from('downpayments')
    .insert({
      amount: args.amount,
      payment_method: 'gcash',
      reference_num: args.referenceNum.trim(),
      proof_url: args.proofUrl,
      booking_id: args.bookingId ?? null,
      boat_rental_id: args.boatRentalId ?? null,
    })
    .select()
    .single();

  if (error) throw error;
  return mapRow(data);
}

/**
 * 097: finish a gateway row by hand. The switch to GCash is chosen before
 * any row exists, but a checkout that dies after the insert would otherwise
 * leave a pending row with no receipt and no way to pay it.
 */
export async function attachDownpaymentProof(
  downpaymentId: string,
  referenceNum: string,
  proofUrl: string
): Promise<void> {
  const { error } = await supabase.rpc('attach_downpayment_proof', {
    p_downpayment_id: downpaymentId,
    p_ref: referenceNum,
    p_proof: proofUrl,
  });
  if (error) throw error;
}

/** Newest escrow row for a booking — the passenger's booking screen. */
export async function getDownpaymentByBooking(bookingId: string): Promise<DownpaymentDoc | null> {
  const { data, error } = await supabase
    .from('downpayments')
    .select('*')
    .eq('booking_id', bookingId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data ? mapRow(data) : null;
}

/** Newest escrow row for a rental request — passenger and bangkero sides. */
export async function getDownpaymentByRental(boatRentalId: string): Promise<DownpaymentDoc | null> {
  const { data, error } = await supabase
    .from('downpayments')
    .select('*')
    .eq('boat_rental_id', boatRentalId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data ? mapRow(data) : null;
}

/**
 * Escrow rows for a set of bookings at once — the bangkero's sailing
 * payment card, so the crew sees what the admin already holds instead
 * of trying to collect it again. RLS: booking-operator policy (015).
 */
export async function getDownpaymentsForBookings(
  bookingIds: string[]
): Promise<DownpaymentDoc[]> {
  if (bookingIds.length === 0) return [];
  const { data, error } = await supabase
    .from('downpayments')
    .select('*')
    .in('booking_id', bookingIds);

  if (error) throw error;
  return (data ?? []).map(mapRow);
}

/**
 * supabase.functions.invoke throws "Edge Function returned a non-2xx status
 * code" and hides what the function actually said. The gateway answers with
 * an actionable sentence (unrun 096, missing GATEWAY_SECRET, unknown boat),
 * so read the response body before giving up.
 */
async function invokeGateway(body: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase.functions.invoke('gateway', { body });
  if (!error) return data;

  const response = (error as { context?: Response }).context;
  const payload = response ? await response.json().catch(() => null) : null;
  const detail = payload?.error ?? payload?.message;
  if (detail) throw new Error(String(detail));
  // A missing deployment is a network failure — that message is honest.
  throw error;
}

/**
 * Starts the provider's checkout for a pending downpayment (096).
 *
 * Sandbox hands back the details for the in-app sheet: Supabase rewrites
 * `text/html` to `text/plain` on the function's own domain, so a hosted
 * checkout page can never render. Live hands back the provider's URL.
 */
export type GatewayCheckout =
  | { kind: 'browser'; url: string }
  | { kind: 'sandbox'; ref: string; amount: number; label: string }
  | { kind: 'settled'; status: string };

export async function startGatewayCheckout(downpaymentId: string): Promise<GatewayCheckout> {
  const data = await invokeGateway({ action: 'create-checkout', downpayment_id: downpaymentId });
  if (data?.already) return { kind: 'settled', status: String(data.status ?? 'settled') };
  if (data?.sandbox) {
    return {
      kind: 'sandbox',
      ref: String(data.sandbox.ref ?? ''),
      amount: Number(data.sandbox.amount ?? 0),
      label: String(data.sandbox.label ?? ''),
    };
  }
  if (!data?.url) throw new Error(data?.error ?? 'The checkout could not be started.');
  return { kind: 'browser', url: String(data.url) };
}

/**
 * The sandbox "provider" approving a payment. Runs the same server-side
 * confirmation a real webhook would; the row flips there, not here.
 */
export async function confirmSandboxCheckout(downpaymentId: string): Promise<void> {
  await invokeGateway({ action: 'sandbox-authorize', downpayment_id: downpaymentId });
}

/**
 * Sends every completed, unpaid downpayment this bangkero is owed (096).
 * Called right after a trip closes out - batched per bangkero, so three
 * bookings on one sailing is one payout with one provider ref. Returns the
 * amount paid; 0 means there was nothing queued.
 */
export async function requestPayout(bangkeroId: string): Promise<number> {
  const data = await invokeGateway({ action: 'payout', bangkero_id: bangkeroId });
  return Number(data?.paid ?? 0);
}

/** A released escrow row, as the bangkero's earnings screen shows it. */
export interface PayoutRow {
  downpaymentId: string;
  /** The downpayment held (the "gross" the bangkero sees). */
  amount: number;
  /** What actually reached them: amount − the frozen commission. */
  released: number;
  releasedAt: string;
  payoutMethod: 'gcash' | 'cash';
  payoutRef: string | null;
  label: string;
}

/**
 * What the admin already paid out to this bangkero (079). RLS: the
 * booking-operator / rental-bangkero select policies (015) expose only
 * rows this boat earned.
 */
export async function getReleasedPayouts(bangkeroUid: string): Promise<PayoutRow[]> {
  const { data, error } = await supabase
    .from('downpayments')
    .select('*, booking:bookings(ref, from_port_name, to_port_name), rental:boat_rentals(event_name)')
    .eq('released_to', bangkeroUid)
    .not('released_at', 'is', null)
    .order('released_at', { ascending: false });

  if (error) throw error;
  return (data ?? []).map((row: any) => {
    const amount = Number(row.amount);
    const commission = row.commission_amount == null ? 0 : Number(row.commission_amount);
    return {
      downpaymentId: row.id,
      amount,
      released: Math.max(0, amount - commission),
      releasedAt: row.released_at,
      payoutMethod: row.payout_method === 'cash' ? 'cash' : 'gcash',
      payoutRef: row.payout_ref ?? null,
      label: row.booking
        ? `${row.booking.ref ?? 'Trip'} · ${row.booking.from_port_name ?? ''} → ${row.booking.to_port_name ?? ''}`.trim()
        : row.rental?.event_name ?? 'Boat rental',
    };
  });
}

/** What the admin's review screen needs to render one escrow row. */
export interface AdminDownpaymentRow extends DownpaymentDoc {
  /** Booking ref, or the rental's event name. */
  label: string;
  /** One-line service summary (route or rental details). */
  serviceLabel: string;
  /** Whom to notify on approve/refund. */
  notifyUserId: string | null;
  /** passenger_name for bookings; resolved via users for rentals. */
  payerName: string | null;
  /** Owner of the chartered boat — notified when a rental escrow clears. */
  rentalBangkeroId: string | null;
  rentalBoatName: string | null;
  /** 079: who receives the held half once the trip is completed. */
  operatorId: string | null;
  operatorName: string | null;
  /** Object path of the operator's GCash QR (bangkeros.gcash_qr_url). */
  operatorQrUrl: string | null;
  /** True when the booking/rental already reached 'completed'. */
  targetCompleted: boolean;
  /** 097: whole fare, so the release box can show the exact net payout. */
  fare: number | null;
}

function humanDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * All escrow rows, newest first, with enough joined context to review
 * without opening the booking. RLS: admin select policy (015).
 */
export async function listDownpayments(
  status?: DownpaymentStatus
): Promise<AdminDownpaymentRow[]> {
  let query = supabase
    .from('downpayments')
    .select(`
      *,
      booking:bookings(id, ref, passenger_name, user_id, from_port_name, to_port_name, service_type, num_of_passenger, operator_id, trip_stat, total_price),
      rental:boat_rentals(id, event_name, rental_date, hours, total_price, user_id, status, bangka_id,
        bangkas(bangka_name, bangkero_id))
    `)
    .order('created_at', { ascending: false });

  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as any[];

  // Rentals don't carry a denormalized name — resolve renters in one query.
  const renterIds = [...new Set(
    rows.filter((r) => r.rental?.user_id).map((r) => r.rental.user_id as string)
  )];
  const nameById = new Map<string, string>();
  if (renterIds.length) {
    const { data: users, error: usersError } = await supabase
      .from('users')
      .select('id, first_name, last_name')
      .in('id', renterIds);
    if (usersError) throw usersError;
    for (const u of users ?? []) {
      nameById.set(u.id, `${u.first_name ?? ''} ${u.last_name ?? ''}`.trim());
    }
  }

  // The release step pays the operator, so carry their name + GCash QR.
  const operatorIds = [...new Set(
    rows.map((r) => r.booking?.operator_id ?? r.rental?.bangkas?.bangkero_id)
      .filter((id): id is string => !!id)
  )];
  const operatorById = new Map<string, { name: string; qr: string | null }>();
  if (operatorIds.length) {
    const { data: operators, error: opError } = await supabase
      .from('bangkeros')
      .select('id, display_name, gcash_qr_url')
      .in('id', operatorIds);
    if (opError) throw opError;
    for (const o of operators ?? []) {
      operatorById.set(o.id, { name: o.display_name, qr: o.gcash_qr_url ?? null });
    }
  }

  return rows.map((row) => {
    const base = mapRow(row);
    const booking = row.booking ?? null;
    const rental = row.rental ?? null;

    const label = booking?.ref ?? rental?.event_name ?? 'Boat rental';
    const serviceLabel = booking
      ? `${booking.from_port_name ?? '—'} → ${booking.to_port_name ?? '—'}`
      : rental
        ? `${humanDate(rental.rental_date)} · ${rental.hours}h`
        : '—';
    const operatorId = booking?.operator_id ?? rental?.bangkas?.bangkero_id ?? null;
    const operator = operatorId ? operatorById.get(operatorId) : undefined;

    return {
      ...base,
      label,
      serviceLabel,
      notifyUserId: booking?.user_id ?? rental?.user_id ?? null,
      payerName: booking?.passenger_name
        ?? (rental?.user_id ? nameById.get(rental.user_id) ?? null : null),
      rentalBangkeroId: rental?.bangkas?.bangkero_id ?? null,
      rentalBoatName: rental?.bangkas?.bangka_name ?? null,
      operatorId,
      operatorName: operator?.name ?? null,
      operatorQrUrl: operator?.qr ?? null,
      targetCompleted: booking
        ? booking.trip_stat === 'completed'
        : rental
          ? rental.status === 'completed'
          : false,
      fare: booking?.total_price != null
        ? Number(booking.total_price)
        : rental?.total_price != null
          ? Number(rental.total_price)
          : null,
    };
  });
}

/**
 * Admin approves the escrow row: the booking flips pending → open (it
 * appears on bangkero desks) and a rental awaiting_payment → pending
 * (the bangkero's first sighting of it). One update + one RPC + best-
 * effort notifications to payer and — for rentals — the bangkero; the
 * approval itself must not roll back over a notification hiccup.
 */
export async function approveDownpayment(row: AdminDownpaymentRow): Promise<void> {
  // Only a still-pending row moves: a double-tap or a second admin
  // cannot approve the same downpayment twice.
  const { data: updated, error } = await supabase
    .from('downpayments')
    .update({ status: 'approved', reviewed_at: new Date().toISOString() })
    .eq('id', row.downpaymentId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!updated) throw new Error('This downpayment was already reviewed. Refresh the page.');

  // Opens the gate (020). FALSE = row was already reviewed/cancelled —
  // don't announce a release that never happened.
  const { data: flipped, error: gateError } = await supabase.rpc(
    'review_advance_escrow',
    {
      p_booking_id: row.bookingId ?? null,
      p_rental_id: row.boatRentalId ?? null,
      p_approve: true,
    }
  );
  if (gateError) {
    // Restore the escrow row so the page can retry the gate.
    await supabase
      .from('downpayments')
      .update({ status: 'pending', reviewed_at: null })
      .eq('id', row.downpaymentId)
      .eq('status', 'approved');
    throw gateError;
  }

  if (flipped && row.notifyUserId) {
    await createNotification(
      row.notifyUserId,
      'Downpayment confirmed',
      `Your GCash downpayment of ₱${row.amount} for ${row.label} has been confirmed. It is now visible to bangkeros.`,
      'payment'
    ).catch(() => {});
  }

  // The rental reaches the bangkero's desk only NOW (awaiting_payment →
  // pending), so this is the moment they must hear about it.
  if (flipped && row.boatRentalId && row.rentalBangkeroId) {
    await createNotification(
      row.rentalBangkeroId,
      'New boat rental request',
      `${row.payerName ?? 'A passenger'} wants to rent ${row.rentalBoatName ?? 'your boat'} (${row.serviceLabel}). The downpayment is approved — confirm or decline.`,
      'booking'
    ).catch(() => {});
  }
}

/**
 * The admin pays the held downpayment to the operator once the trip/rental is
 * completed. GCash uses the operator's own QR (079 RPC verifies it is on
 * file); cash is handed over at the port. The RPC stamps the ledger and
 * notifies the operator — the client never chooses who gets paid.
 */
export async function releaseDownpayment(
  row: AdminDownpaymentRow,
  method: 'gcash' | 'cash',
  payoutRef?: string
): Promise<void> {
  const { error } = await supabase.rpc('release_downpayment', {
    p_downpayment_id: row.downpaymentId,
    p_method: method,
    p_ref: payoutRef?.trim() || null,
  });
  if (error) throw error;
}

/**
 * Admin returns the escrow row as refunded (e.g. cancelled trip, or the
 * advance booking is still sitting in review and the passenger backed
 * out). A row that never passed review cancels with it.
 */
export async function refundDownpayment(row: AdminDownpaymentRow): Promise<void> {
  if (row.releasedAt) {
    throw new Error('This downpayment was already released to the bangkero — it cannot be refunded.');
  }
  const previousStatus = row.status;
  const previousReviewedAt = row.reviewedAt ?? null;

  // Pending and approved rows can be refunded once. The status guard
  // makes a double-tap harmless and stops a refund overwriting a
  // concurrent approval.
  const { data: updated, error } = await supabase
    .from('downpayments')
    .update({ status: 'refunded', reviewed_at: new Date().toISOString() })
    .eq('id', row.downpaymentId)
    .in('status', ['pending', 'approved'])
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!updated) throw new Error('This downpayment was already refunded or changed. Refresh the page.');

  // Cancels the still-unopened booking/rental alongside (020); FALSE
  // when it was already open or already gone — nothing to close.
  const { error: gateError } = await supabase.rpc('review_advance_escrow', {
    p_booking_id: row.bookingId ?? null,
    p_rental_id: row.boatRentalId ?? null,
    p_approve: false,
  });
  if (gateError) {
    await supabase
      .from('downpayments')
      .update({ status: previousStatus, reviewed_at: previousReviewedAt })
      .eq('id', row.downpaymentId)
      .eq('status', 'refunded');
    throw gateError;
  }

  if (row.notifyUserId) {
    await createNotification(
      row.notifyUserId,
      'Downpayment refunded',
      `Your GCash downpayment of ₱${row.amount} for ${row.label} has been refunded.`,
      'payment'
    ).catch(() => {});
  }
}

/**
 * 097: the receipt is wrong and no money arrived. Unlike a refund this
 * leaves the booking pending and payable, and the passenger is told why
 * (the RPC writes the notification) so they can send a good receipt.
 */
export async function rejectDownpayment(
  row: AdminDownpaymentRow,
  reason: string
): Promise<void> {
  const { error } = await supabase.rpc('reject_downpayment', {
    p_downpayment_id: row.downpaymentId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}
