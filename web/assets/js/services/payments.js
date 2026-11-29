/**
 * Payments & Downpayments service for web dashboards.
 * Mirrors mobile payment operations.
 */
(function() {
  'use strict';
  var svc = window.bangkagoServices;

  function fullName(user) {
    return user ? [user.first_name, user.last_name].filter(Boolean).join(' ') : '';
  }

  function mapPayment(row) {
    var booking = row.booking ?? null;
    return {
      paymentId: row.id,
      type: 'fare',
      amount: Number(row.amount),
      paymentMethod: row.payment_method,
      paymentStatus: row.payment_status,
      referenceNum: row.reference_num ?? '',
      createdAt: row.created_at,
      bookingId: row.booking_id,
      bookingRef: booking?.ref ?? null,
      targetStatus: booking?.trip_stat ?? null,
      serviceLabel: booking
        ? `${booking.from_port_name ?? '—'} → ${booking.to_port_name ?? '—'}`
        : null,
      payerName: booking?.passenger_name || fullName(booking?.user) || 'Unknown',
      user: booking?.user ?? null
    };
  }

  function oneRelation(value) {
    return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
  }

  function mapDownpayment(row, operatorById) {
    row = row || {};
    var isBoatRental = Boolean(row.boat_rental_id ?? row.boatRentalId);
    var booking = isBoatRental ? null : oneRelation(row.bookings ?? row.booking);
    var rental = isBoatRental ? oneRelation(row.boat_rentals ?? row.boatRental) : null;
    var rentalFallback = rental?.id ? 'Charter ' + String(rental.id).slice(0, 6).toUpperCase() : 'Boat rental';
    var islandPackage = booking?.island_packages ?? null;
    var operatorId = isBoatRental
      ? rental?.bangka?.bangkero_id ?? null
      : booking?.operator_id ?? null;
    var operator = operatorId && operatorById ? operatorById.get(operatorId) : null;
    return {
      downpaymentId: row.id,
      type: 'downpayment',
      amount: Number(row.amount ?? booking?.total_price ?? rental?.total_price ?? 0),
      paymentMethod: row.payment_method ?? 'gcash',
      paymentStatus: row.status,
      referenceNum: row.reference_num ?? '',
      proofUrl: row.proof_url,
      status: row.status,
      bookingId: isBoatRental ? null : (row.booking_id ?? row.bookingId ?? null),
      boatRentalId: isBoatRental ? (row.boat_rental_id ?? row.boatRentalId) : null,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
      user: booking?.user ?? rental?.user ?? null,
      // Context for the escrow review page (mirrors AdminDownpaymentRow).
      label: isBoatRental
        ? rental?.event_name ?? rentalFallback
        : booking?.ref ?? 'Booking',
      bookingRef: booking?.ref ?? null,
      serviceType: booking?.service_type ?? null,
      packageName: islandPackage?.package_name ?? null,
      serviceLabel: booking
        ? `${booking.from_port_name ?? '—'} → ${booking.to_port_name ?? '—'}`
        : rental
          ? `${rental.rental_date ?? ''}${rental.hours ? ' · ' + rental.hours + 'h' : ''}`
          : '—',
      payerName: booking?.passenger_name || fullName(booking?.user ?? rental?.user) || 'Unknown',
      notifyUserId: booking?.user_id ?? rental?.user_id ?? null,
      rentalBangkeroId: rental?.bangka?.bangkero_id ?? null,
      rentalBoatName: rental?.bangka?.bangka_name ?? null,
      operatorId: operatorId,
      operatorName: operator?.name ?? null,
      operatorQrUrl: operator?.qr ?? null,
      rentalStatus: rental?.status ?? null,
      targetStatus: isBoatRental ? rental?.status ?? null : booking?.trip_stat ?? null,
      // 096 — the gateway rail. Read-only here; the retry button lives on
      // Admin → Downpayments in the app.
      commissionAmount: row.commission_amount == null ? null : Number(row.commission_amount),
      commissionRate: row.commission_rate == null ? null : Number(row.commission_rate),
      payoutStatus: row.payout_status ?? null,
      payoutRef: row.gateway_payout_ref ?? row.payout_ref ?? null,
      payoutError: row.payout_error ?? null,
      // 079/097: the manual release ledger. payout_status stays the gateway
      // rail (096); a manual release is tracked by released_at.
      releasedAt: row.released_at ?? null,
      releasedTo: row.released_to ?? null,
      payoutMethod: row.payout_method ?? null,
      fare: booking?.total_price != null
        ? Number(booking.total_price)
        : rental?.total_price != null
          ? Number(rental.total_price)
          : null,
      // 097: why a receipt was refused (the booking stays payable).
      rejectReason: row.reject_reason ?? null,
      // 103: advance-booking refund/forfeiture ledger.
      refundDue: row.refund_due == null ? null : Number(row.refund_due),
      forfeitedAt: row.forfeited_at ?? null,
      forfeitReason: row.forfeit_reason ?? null
    };
  }

  async function listPayments(filters) {
    filters = filters || {};
    var c = svc.getClient(); if (!c) throw new Error('No client');
    var q = c.from('payments').select('*, booking:bookings(ref, passenger_name, total_price, trip_stat, from_port_name, to_port_name, user:users!bookings_user_id_fkey(first_name, last_name))');
    if (filters.status) q = q.eq('payment_status', filters.status);
    if (filters.bookingId) q = q.eq('booking_id', filters.bookingId);
    q = q.order('created_at', { ascending: false });
    if (filters.limit) q = q.limit(filters.limit);
    var r = await q; if (r.error) throw r.error;
    return (r.data || []).map(mapPayment);
  }

  async function listDownpayments(filters) {
    filters = filters || {};
    var c = svc.getClient(); if (!c) throw new Error('No client');
    // The leading * selects downpayments.created_at; nested relation dates are not used for ordering.
    var q = c.from('downpayments').select('*, bookings(id, ref, service_type, from_port_name, to_port_name, trip_stat, passenger_name, user_id, operator_id, total_price, package_id, island_packages(package_name), user:users!bookings_user_id_fkey(first_name, last_name)), boat_rentals(id, event_name, rental_date, hours, status, user_id, total_price, user:users!boat_rentals_user_id_fkey(first_name, last_name), bangka:bangkas(bangka_name, bangkero_id))');
    if (filters.status) q = q.eq('status', filters.status);
    // Order by the root downpayments.created_at for both relation types.
    q = q.order('created_at', { ascending: false });
    if (filters.limit) q = q.limit(filters.limit);
    var r = await q; if (r.error) throw r.error;
    var rows = (r.data || []).filter(Boolean);

    // The release step pays the operator, so carry their name + GCash QR
    // (the same context the mobile admin screen resolves).
    var operatorIds = [...new Set(rows.map(function(row) {
      if (row.boat_rental_id) {
        return oneRelation(row.boat_rentals ?? row.boatRental)?.bangka?.bangkero_id ?? null;
      }
      return oneRelation(row.bookings ?? row.booking)?.operator_id ?? null;
    }).filter(Boolean))];
    var operatorById = new Map();
    if (operatorIds.length) {
      try {
        var op = await c.from('bangkeros')
          .select('id, display_name, gcash_qr_url')
          .in('id', operatorIds);
        if (!op.error) {
          (op.data || []).forEach(function(o) {
            operatorById.set(o.id, { name: o.display_name, qr: o.gcash_qr_url ?? null });
          });
        }
      } catch (e) { /* release still works; GCash just needs a QR on file */ }
    }

    return rows.map(function(row) { return mapDownpayment(row, operatorById); });
  }

  /** Best-effort — a bell ping must never fail the money action. */
  async function notify(userId, title, message) {
    if (!userId) return;
    var c = svc.getClient(); if (!c) return;
    try {
      await c.from('notifications').insert({ user_id: userId, title: title, message: message, is_read: false });
    } catch (e) { /* realtime refresh covers the demo */ }
  }

  /**
   * Approve escrow: only a still-pending row moves, so a double-click
   * cannot approve twice. If the gate RPC fails, the row is restored
   * before the error surfaces.
   */
  async function approveDownpayment(row) {
    var c = svc.getClient(); if (!c) throw new Error('No client');
    if (row.targetStatus === 'cancelled') {
      throw new Error('This trip is already cancelled. Refund the downpayment instead of approving it.');
    }

    var r = await c.from('downpayments')
      .update({ status: 'approved', reviewed_at: new Date().toISOString() })
      .eq('id', row.downpaymentId)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) throw new Error('This downpayment was already reviewed. Refresh the page.');

    var g = await c.rpc('review_advance_escrow', {
      p_booking_id: row.bookingId ?? null,
      p_rental_id: row.boatRentalId ?? null,
      p_approve: true,
    });
    if (g.error) {
      await c.from('downpayments')
        .update({ status: 'pending', reviewed_at: null })
        .eq('id', row.downpaymentId)
        .eq('status', 'approved');
      throw g.error;
    }

    if (g.data) {
      await notify(row.notifyUserId, 'Downpayment confirmed',
        `Your GCash downpayment of ₱${row.amount} for ${row.label} has been confirmed. It is now visible to bangkeros.`);
      if (row.boatRentalId && row.rentalBangkeroId) {
        await notify(row.rentalBangkeroId, 'New boat rental request',
          `${row.payerName ?? 'A passenger'} wants to rent ${row.rentalBoatName ?? 'your boat'} (${row.serviceLabel}). The downpayment is approved — confirm or decline.`);
      }
    }
  }

  /**
   * 079/097: release the held downpayment to the operator. The RPC is the
   * authority — it refuses before completion, refuses a second release,
   * deducts the same commission as the gateway rail, stamps the ledger and
   * notifies the operator. Never write payout_status here: 096's CHECK has
   * no 'released' value, and a manual release is tracked by released_at.
   */
  async function releaseDownpayment(row, method, ref) {
    var c = svc.getClient(); if (!c) throw new Error('No client');
    if (!row || !row.downpaymentId) throw new Error('No downpayment selected.');
    if (method !== 'gcash' && method !== 'cash') throw new Error('Choose GCash or cash.');
    var r = await c.rpc('release_downpayment', {
      p_downpayment_id: row.downpaymentId,
      p_method: method,
      p_ref: ref ? (String(ref).trim() || null) : null
    });
    if (r.error) throw r.error;
  }

  /**
   * Refund escrow. Pending and approved rows can be refunded once;
   * an approved row whose trip already left review only flips the
   * escrow record (the booking itself is cancelled separately).
   */
  async function refundDownpayment(row) {
    var c = svc.getClient(); if (!c) throw new Error('No client');
    if (row.releasedAt) {
      throw new Error('This downpayment was already released to the bangkero — it cannot be refunded.');
    }
    if (row.forfeitedAt) {
      throw new Error('This deposit was forfeited — there is no refund to return.');
    }
    if (row.status !== 'pending' && row.status !== 'approved') {
      throw new Error('This downpayment is already refunded.');
    }
    var previousStatus = row.status;
    var previousReviewedAt = row.reviewedAt ?? null;

    var r = await c.from('downpayments')
      .update({ status: 'refunded', reviewed_at: new Date().toISOString() })
      .eq('id', row.downpaymentId)
      .in('status', ['pending', 'approved'])
      .select('id')
      .maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) throw new Error('This downpayment was already refunded or changed. Refresh the page.');

    var g = await c.rpc('review_advance_escrow', {
      p_booking_id: row.bookingId ?? null,
      p_rental_id: row.boatRentalId ?? null,
      p_approve: false,
    });
    if (g.error) {
      await c.from('downpayments')
        .update({ status: previousStatus, reviewed_at: previousReviewedAt })
        .eq('id', row.downpaymentId)
        .eq('status', 'refunded');
      throw g.error;
    }

    await notify(row.notifyUserId, 'Downpayment refunded',
      `Your GCash downpayment of ₱${row.amount} for ${row.label} has been refunded.`);
  }

  /**
   * 097: the receipt is wrong and no money arrived. Unlike a refund this
   * leaves the booking pending and payable — the RPC marks the row
   * 'rejected', stores the reason and notifies the passenger, who can file
   * a new receipt from the booking.
   */
  async function rejectDownpayment(row, reason) {
    var c = svc.getClient(); if (!c) throw new Error('No client');
    var text = String(reason || '').trim();
    if (!text) throw new Error('Give the passenger a reason.');
    if (row.status !== 'pending') {
      throw new Error('Only a pending downpayment can be rejected.');
    }
    var r = await c.rpc('reject_downpayment', {
      p_downpayment_id: row.downpaymentId,
      p_reason: text
    });
    if (r.error) throw r.error;
  }

  /**
   * 096: the commission rate the release/gateway rails use. Read-only here;
   * the guarded setter lives in stats.js / the mobile admin screen.
   */
  async function getCommissionRate() {
    var c = svc.getClient(); if (!c) return 0.07;
    var r = await c.from('app_settings').select('value').eq('key', 'commission_rate').maybeSingle();
    if (r.error) return 0.07;
    var rate = Number(r.data && r.data.value);
    return Number.isFinite(rate) ? rate : 0.07;
  }

  /**
   * 103: the one advance-booking policy. The guarded RPC updates both keys
   * atomically and validates 10–50% / 1–168h. The upsert fallback only runs
   * when 103 is missing (or partially applied) so the editor stays usable.
   */
  async function getAdvancePaymentPolicy() {
    var c = svc.getClient(); if (!c) throw new Error('No client');
    var r = await c.from('app_settings')
      .select('key, value')
      .in('key', ['advance_deposit_pct', 'advance_refund_cutoff_hours']);
    if (r.error) throw r.error;

    var byKey = {};
    (r.data || []).forEach(function(row) { byKey[row.key] = row.value; });
    var installed = byKey.advance_deposit_pct != null && byKey.advance_refund_cutoff_hours != null;
    var pct = Number(byKey.advance_deposit_pct);
    var hours = Number(byKey.advance_refund_cutoff_hours);
    return {
      installed: installed,
      depositPct: Number.isFinite(pct) && pct > 0 ? pct : 0.5,
      cutoffHours: Number.isFinite(hours) && hours > 0 ? hours : 24
    };
  }

  async function setAdvancePaymentPolicy(depositPct, cutoffHours) {
    var c = svc.getClient(); if (!c) throw new Error('No client');
    var pct = Number(depositPct);
    var hours = Number(cutoffHours);
    if (!Number.isFinite(pct) || pct < 0.10 || pct > 0.50) {
      throw new Error('Deposit percentage must be between 10% and 50%.');
    }
    if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
      throw new Error('Refund cutoff must be between 1 and 168 hours.');
    }

    var r = await c.rpc('set_advance_payment_policy', {
      p_pct: pct,
      p_cutoff_hours: Math.round(hours)
    });
    if (!r.error) return;

    // Pre-103 / partially migrated database: the RPC is missing. Keep the
    // same two rows in sync, still validating the same ranges above.
    if (!/could not find the function|function .* does not exist|PGRST202/i.test(r.error.message || '')) {
      throw r.error;
    }
    var up = await c.from('app_settings').upsert([
      { key: 'advance_deposit_pct', value: pct.toFixed(4), updated_at: new Date().toISOString() },
      { key: 'advance_refund_cutoff_hours', value: String(Math.round(hours)), updated_at: new Date().toISOString() }
    ], { onConflict: 'key' });
    if (up.error) throw up.error;
  }

  window.bangkagoPayments = {
    listPayments,
    listDownpayments,
    approveDownpayment,
    releaseDownpayment,
    refundDownpayment,
    rejectDownpayment,
    getCommissionRate,
    getAdvancePaymentPolicy,
    setAdvancePaymentPolicy
  };
})();
