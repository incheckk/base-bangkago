import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';

import { AdminScreenHeader } from '@/components/AdminScreenHeader';
import { FilterChips } from '@/components/FilterChips';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { useRealtimeQuery } from '@/hooks/useRealtimeQuery';
import {
  DEFAULT_COMMISSION_RATE, getAdvancePaymentPolicy, getCommissionRate,
  setAdvancePaymentPolicy, setCommissionRate,
} from '@/services/app-settings.service';
import { friendlyError } from '@/services/booking.service';
import { docPublicUrl } from '@/services/documents.service';
import {
  type AdminDownpaymentRow,
  approveDownpayment,
  listDownpayments,
  refundDownpayment,
  rejectDownpayment,
  releaseDownpayment,
  requestPayout,
} from '@/services/downpayment.service';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { DEFAULT_ADVANCE_POLICY } from '@/utils/advance-policy';

const FILTERS = [
  { key: 'pending', label: 'Pending' },
  { key: 'release', label: 'To release' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'refunded', label: 'Refunded' },
  { key: 'all', label: 'All' },
];

function createdLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** The row's real state: 'approved' is the escrow state, release is its own. */
function rowState(
  row: AdminDownpaymentRow
): 'pending' | 'due' | 'waiting' | 'released' | 'refunded' | 'rejected' {
  if (row.releasedAt) return 'released';
  if (row.status === 'refunded') return 'refunded';
  if (row.status === 'rejected') return 'rejected';
  if (row.status !== 'approved') return 'pending';
  return row.targetCompleted ? 'due' : 'waiting';
}

const STATE_LABEL: Record<ReturnType<typeof rowState>, string> = {
  pending: 'Awaiting review',
  waiting: 'Approved · waiting for trip',
  due: 'To release',
  released: 'Released',
  refunded: 'Refunded',
  rejected: 'Rejected · new receipt needed',
};

/** The gateway's payout leg (096), shown beside the escrow state. */
function payoutLabel(row: AdminDownpaymentRow): string | null {
  if (row.releasedAt || row.payoutStatus === 'paid') return null;
  if (row.payoutStatus === 'processing') return 'Payout sending…';
  if (row.payoutStatus === 'failed') return `Payout failed — ${row.payoutError ?? 'retry it below'}`;
  if (row.payoutStatus === 'queued') return 'Payout queued';
  return null;
}

/**
 * Escrow review (migration 015/020): passengers file a GCash RECEIPT
 * screenshot when they book an island hop or boat rental (no manual
 * reference number — the admin reads the Ref No. off the image and
 * confirms the money in their own GCash before approving); refund
 * here if it never arrived. Approval RELEASES the trip — advance
 * booking pending → open, rental awaiting_payment → pending — so
 * payer and (for rentals) the bangkero are notified either way.
 */

const STEPS = [
  'Open your GCash app → Transaction History.',
  'Read the Ref No. on the attached receipt (e.g. 0045749610827) and search it — or match the amount and date/time.',
  'Confirm the money landed in YOUR GCash number (the one on Admin → GCash QR) and the sender matches this passenger.',
  'Money found with the right amount → tap Approve. Not found, wrong amount or a reused screenshot → Reject receipt (the booking stays payable). Money arrived but must go back → Mark as refunded.',
];
export default function AdminDownpaymentsScreen() {
  const [rows, setRows] = useState<AdminDownpaymentRow[]>([]);
  const [filter, setFilter] = useState('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminDownpaymentRow | null>(null);
  // 097: rejecting keeps the booking payable, so it needs a reason the
  // passenger can act on.
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<'gcash' | 'cash'>('gcash');
  const [payoutRef, setPayoutRef] = useState('');
  // 096: commission rate, edited here and snapshotted onto each payout.
  const [rate, setRate] = useState(DEFAULT_COMMISSION_RATE);
  const [rateBusy, setRateBusy] = useState(false);
  // 103: advance-booking deposit share + refund cutoff.
  const [policy, setPolicy] = useState(DEFAULT_ADVANCE_POLICY);
  const [policyBusy, setPolicyBusy] = useState(false);

  useEffect(() => {
    getCommissionRate().then(setRate).catch(() => {});
    getAdvancePaymentPolicy().then(setPolicy).catch(() => {});
  }, []);

  async function savePolicy(depositPct: number, cutoffHours: number) {
    if (policyBusy) return;
    setPolicyBusy(true);
    setActionError(null);
    try {
      await setAdvancePaymentPolicy(depositPct, cutoffHours);
      setPolicy({ depositPct, cutoffHours });
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setPolicyBusy(false);
  }

  async function saveRate(next: number) {
    if (rateBusy) return;
    setRateBusy(true);
    setActionError(null);
    try {
      await setCommissionRate(next);
      setRate(next);
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setRateBusy(false);
  }

  async function retryPayout(row: AdminDownpaymentRow) {
    if (busyId || !row.operatorId) return;
    setBusyId(row.downpaymentId);
    setActionError(null);
    try {
      await requestPayout(row.operatorId);
      await load();
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setBusyId(null);
  }

  const load = useCallback(async () => {
    try {
      const data = await listDownpayments();
      setRows(data);
      setError(null);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  // Escrow rows arrive while this screen is open (015 put downpayments
  // into the realtime publication) — no pull-to-refresh needed.
  useRealtimeQuery(load, [{ table: 'downpayments' }]);

  const visible = rows.filter((r) => {
    if (filter === 'all') return true;
    if (filter === 'release') return rowState(r) === 'due';
    // Approved is the escrow row itself; a completed trip's row belongs in
    // "To release" instead, so the two tabs never show the same money.
    if (filter === 'approved') return r.status === 'approved' && rowState(r) !== 'due';
    return r.status === filter;
  });
  // The header answers "how many are in the tab I am looking at" — the
  // global pending/release counts used to leak into every tab.
  const subtitle =
    filter === 'pending'
      ? `${visible.length} awaiting review`
      : filter === 'release'
        ? `${visible.length} to release`
        : filter === 'approved'
          ? `${visible.length} approved`
          : filter === 'rejected'
            ? `${visible.length} rejected · passenger must pay again`
            : filter === 'refunded'
              ? `${visible.length} refunded`
              : `${visible.length} total`;

  async function doApprove(row: AdminDownpaymentRow) {
    if (busyId) return;
    setBusyId(row.downpaymentId);
    setActionError(null);
    try {
      await approveDownpayment(row);
      setDetail(null);
      await load();
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setBusyId(null);
  }

  async function doRefund(row: AdminDownpaymentRow) {
    if (busyId) return;
    setBusyId(row.downpaymentId);
    setActionError(null);
    try {
      await refundDownpayment(row);
      setDetail(null);
      await load();
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setBusyId(null);
  }

  /**
   * 097: the money never arrived or the receipt is wrong. The booking stays
   * pending and payable — that is the whole difference from a refund — so a
   * reason is required and the passenger is notified by the RPC.
   */
  async function doReject(row: AdminDownpaymentRow) {
    if (busyId) return;
    if (!rejectReason.trim()) {
      setActionError('Say why the receipt was rejected so the passenger can fix it.');
      return;
    }
    setBusyId(row.downpaymentId);
    setActionError(null);
    try {
      await rejectDownpayment(row, rejectReason);
      setDetail(null);
      await load();
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setBusyId(null);
  }

  /**
   * 097: the same rule release_downpayment applies — commission is a share
   * of the WHOLE fare and comes out of the downpayment. The admin must see
   * the exact amount to send BEFORE sending it.
   */
  function netFor(row: AdminDownpaymentRow): { commission: number | null; net: number } {
    const commission = row.commissionAmount
      ?? (row.fare == null ? null : Math.round(row.fare * rate * 100) / 100);
    return { commission, net: Math.max(0, row.amount - (commission ?? 0)) };
  }

  function doRelease(row: AdminDownpaymentRow) {
    if (busyId) return;
    const { commission, net } = netFor(row);
    const via = payoutMethod === 'gcash'
      ? `GCash${payoutRef.trim() ? ` (ref ${payoutRef.trim()})` : ''}`
      : 'cash at the port';
    Alert.alert(
      'Release this downpayment?',
      `₱${net} goes to ${row.operatorName ?? 'the bangkero'} via ${via}` +
        (commission != null ? ` — ₱${commission} of the ₱${row.amount} held is BangkaGo commission.` : '.') +
        ' This cannot be undone — only confirm after the money has actually been sent.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Release',
          onPress: () => {
            void (async () => {
              setBusyId(row.downpaymentId);
              setActionError(null);
              try {
                await releaseDownpayment(row, payoutMethod, payoutRef);
                setDetail(null);
                await load();
              } catch (e) {
                setActionError(friendlyError(e));
              }
              setBusyId(null);
            })();
          },
        },
      ]
    );
  }

  const proofUrl = detail ? docPublicUrl(detail.proofUrl) : null;
  const operatorQrUrl = detail ? docPublicUrl(detail.operatorQrUrl) : null;
  const due = detail ? netFor(detail) : { commission: null, net: 0 };
  // A dead storage path renders a blank white box without this — swap to
  // the dashed "unavailable" state instead of a silent failure.
  const [proofFailed, setProofFailed] = useState(false);
  const [qrFailed, setQrFailed] = useState(false);
  useEffect(() => {
    setProofFailed(false);
    setQrFailed(false);
    setPayoutRef('');
    setRejectMode(false);
    setRejectReason('');
    setPayoutMethod(detail?.operatorQrUrl ? 'gcash' : 'cash');
  }, [detail?.downpaymentId, detail?.operatorQrUrl]);

  return (
    <ScreenContainer padded={false}>
      <AdminScreenHeader
        eyebrow="PAYMENTS"
        title="Downpayments"
        subtitle={subtitle}
      />
      <FilterChips filters={FILTERS} active={filter} onChange={setFilter} />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* The checklist the money check happens against — always visible,
            restated in the modal right where Approve is tapped. */}
        <View style={styles.stepsCard}>
          <Text style={styles.stepsTitle}>HOW TO CONFIRM THE MONEY IS IN YOUR GCASH</Text>
          {STEPS.map((s, i) => (
            <Text key={i} style={styles.stepsText}>
              {i + 1}. {s}
            </Text>
          ))}
        </View>

        {/* 096 — commission is a share of the WHOLE FARE, taken out of the
            downpayment, so the bangkero is paid downpayment − commission. */}
        <View style={styles.commissionCard}>
          <View style={styles.commissionHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.stepsTitle}>COMMISSION · WHOLE FARE</Text>
              <Text style={styles.stepsText}>
                {Math.round(rate * 100)}% of the fare, deducted from the downpayment. A ₱1,000
                fare at {Math.round(rate * 100)}% pays the bangkero ₱{500 - Math.round(1000 * rate)} of
                the ₱500 downpayment.
              </Text>
            </View>
            <Text style={styles.commissionValue}>{Math.round(rate * 100)}%</Text>
          </View>
          <View style={styles.commissionRow}>
            {[5, 6, 7, 8, 9].map((pct) => (
              <Pressable
                key={pct}
                onPress={() => void saveRate(pct / 100)}
                disabled={rateBusy}
                style={[styles.rateChip, Math.round(rate * 100) === pct && styles.rateChipOn]}
                accessibilityRole="radio"
                accessibilityState={{ selected: Math.round(rate * 100) === pct }}
              >
                <Text style={[styles.rateText, Math.round(rate * 100) === pct && styles.rateTextOn]}>
                  {pct}%
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* 103 — the one advance-booking policy: deposit share + refund
            cutoff. The trigger enforces the amount; this sets the numbers. */}
        <View style={styles.commissionCard}>
          <View style={styles.commissionHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.stepsTitle}>ADVANCE BOOKING POLICY</Text>
              <Text style={styles.stepsText}>
                {Math.round(policy.depositPct * 100)}% deposit, refundable in full until{' '}
                {policy.cutoffHours}h before sailing. Inside the cutoff or on a no-show the
                deposit is forfeited. Same-day bookings pay no deposit.
              </Text>
            </View>
            <Text style={styles.commissionValue}>
              {Math.round(policy.depositPct * 100)}% · {policy.cutoffHours}h
            </Text>
          </View>
          <Text style={styles.policyRowLabel}>DEPOSIT SHARE</Text>
          <View style={styles.commissionRow}>
            {[10, 20, 30, 40, 50].map((pct) => (
              <Pressable
                key={pct}
                onPress={() => void savePolicy(pct / 100, policy.cutoffHours)}
                disabled={policyBusy}
                style={[
                  styles.rateChip,
                  Math.round(policy.depositPct * 100) === pct && styles.rateChipOn,
                ]}
                accessibilityRole="radio"
                accessibilityState={{ selected: Math.round(policy.depositPct * 100) === pct }}
              >
                <Text
                  style={[
                    styles.rateText,
                    Math.round(policy.depositPct * 100) === pct && styles.rateTextOn,
                  ]}
                >
                  {pct}%
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.policyRowLabel}>REFUND CUTOFF</Text>
          <View style={styles.commissionRow}>
            {[12, 24, 48, 72].map((hours) => (
              <Pressable
                key={hours}
                onPress={() => void savePolicy(policy.depositPct, hours)}
                disabled={policyBusy}
                style={[styles.rateChip, policy.cutoffHours === hours && styles.rateChipOn]}
                accessibilityRole="radio"
                accessibilityState={{ selected: policy.cutoffHours === hours }}
              >
                <Text
                  style={[styles.rateText, policy.cutoffHours === hours && styles.rateTextOn]}
                >
                  {hours}h
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {!!actionError && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{actionError}</Text>
          </View>
        )}

        {loading ? (
          <LoadingState label="Loading downpayments…" />
        ) : error ? (
          <ErrorState message={error} onRetry={() => { setLoading(true); void load(); }} />
        ) : visible.length === 0 ? (
          <EmptyState
            icon="receipt"
            title="No downpayments found"
            message={
              filter === 'pending'
                ? 'No downpayments are waiting for review.'
                : filter === 'release'
                  ? 'Nothing is due — released rows show under Approved.'
                  : `No ${filter} downpayments yet.`
            }
          />
        ) : (
          visible.map((row) => (
            <Pressable
              key={row.downpaymentId}
              onPress={() => setDetail(row)}
              style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
              accessibilityRole="button"
              accessibilityLabel={`Downpayment ${row.amount} pesos, ${row.status}`}
            >
              <View style={styles.cardTop}>
                <Text style={styles.cardWho} numberOfLines={1}>
                  {row.payerName ?? 'Passenger'} · {row.label}
                </Text>
                <Text style={styles.cardAmount}>₱{row.amount}</Text>
              </View>
              <Text style={styles.cardMeta} numberOfLines={1}>
                {row.serviceLabel} · {createdLabel(row.createdAt)}
              </Text>
              {!!payoutLabel(row) && (
                <Text style={styles.cardPayout} numberOfLines={2}>
                  {payoutLabel(row)}
                </Text>
              )}
              {row.forfeitedAt ? (
                <Text style={styles.cardPayout} numberOfLines={2}>
                  Deposit forfeited{row.forfeitReason ? ` — ${row.forfeitReason}` : ''}
                </Text>
              ) : row.refundDue != null && row.refundDue > 0 ? (
                <Text style={styles.cardPayout} numberOfLines={2}>
                  Refund due ₱{row.refundDue}
                </Text>
              ) : null}
              <View style={styles.cardBottom}>
                <Text style={styles.cardRef} numberOfLines={1}>
                  {row.proofUrl ? 'GCash receipt attached — open to verify' : 'No receipt attached'}
                </Text>
                <View
                  style={[
                    styles.statusChip,
                    rowState(row) === 'pending' && styles.statusPending,
                    rowState(row) === 'due' && styles.statusDue,
                    rowState(row) === 'waiting' && styles.statusApproved,
                    rowState(row) === 'released' && styles.statusApproved,
                    rowState(row) === 'refunded' && styles.statusRefunded,
                    rowState(row) === 'rejected' && styles.statusRejected,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusText,
                      rowState(row) === 'pending' && styles.statusTextPending,
                      rowState(row) === 'due' && styles.statusTextDue,
                      rowState(row) === 'waiting' && styles.statusTextApproved,
                      rowState(row) === 'released' && styles.statusTextApproved,
                      rowState(row) === 'refunded' && styles.statusTextRefunded,
                      rowState(row) === 'rejected' && styles.statusTextRejected,
                    ]}
                  >
                    {STATE_LABEL[rowState(row)]}
                  </Text>
                </View>
              </View>
            </Pressable>
          ))
        )}
      </ScrollView>

      <Modal
        visible={!!detail}
        transparent
        animationType="fade"
        onRequestClose={() => setDetail(null)}
      >
        <View style={styles.modalBg}>
          <Pressable
            onPress={() => setDetail(null)}
            style={styles.modalClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <Text style={styles.modalCloseText}>✕</Text>
          </Pressable>

          <ScrollView contentContainerStyle={styles.modalBody}>
            <Text style={styles.modalTitle}>
              ₱{detail?.amount} · {detail ? STATE_LABEL[rowState(detail)] : ''}
            </Text>
            <Text style={styles.modalSub}>
              {detail?.payerName ?? 'Passenger'} · {detail?.label}
            </Text>
            <Text style={styles.modalSub}>{detail?.serviceLabel}</Text>
            <Text style={styles.modalSub}>
              {detail?.referenceNum ? `GCash ref: ${detail.referenceNum} · ` : ''}
              filed {detail ? createdLabel(detail.createdAt) : ''}
            </Text>
            {detail?.commissionAmount != null && (
              <Text style={styles.modalSub}>
                Commission ₱{detail.commissionAmount.toFixed(2)} of the ₱
                {detail.amount + detail.commissionAmount} fare ·{' '}
                {(detail.amount - detail.commissionAmount).toFixed(2)} to the bangkero
              </Text>
            )}
            {detail?.gatewayPayoutRef && (
              <Text style={styles.modalSub}>Payout ref: {detail.gatewayPayoutRef}</Text>
            )}
            {detail?.forfeitedAt ? (
              <Text style={styles.modalSub}>
                Deposit forfeited{detail.forfeitReason ? ` — ${detail.forfeitReason}` : ''}. No
                refund is owed.
              </Text>
            ) : detail?.refundDue != null && detail.refundDue > 0 ? (
              <Text style={styles.modalSub}>
                Refund due ₱{detail.refundDue} — the passenger cancelled before the cutoff.
              </Text>
            ) : null}

            {proofUrl && !proofFailed ? (
              <Image
                source={{ uri: proofUrl }}
                style={styles.modalImg}
                resizeMode="contain"
                onError={() => setProofFailed(true)}
              />
            ) : (
              <View style={styles.modalImgMissing}>
                <Text style={styles.modalImgMissingText}>Proof screenshot unavailable</Text>
              </View>
            )}

            {detail && rowState(detail) === 'pending' ? (
              <>
                <Text style={styles.modalSteps}>
                  Check the Ref No. on this receipt in your GCash → Transaction History
                  first: money in, right amount, right date — then Approve.
                </Text>
                <PrimaryButton
                  label="Approve downpayment"
                  onPress={() => void doApprove(detail)}
                  loading={busyId === detail.downpaymentId}
                  disabled={busyId !== null}
                  style={styles.modalBtn}
                />
                {rejectMode ? (
                  <View style={styles.rejectBox}>
                    <Text style={styles.releaseTitle}>WHY IS THE RECEIPT WRONG?</Text>
                    <Text style={styles.releaseWho}>
                      The booking stays open and payable — the passenger reads this and sends
                      a new receipt.
                    </Text>
                    <TextInput
                      value={rejectReason}
                      onChangeText={setRejectReason}
                      placeholder="e.g. Ref No. not found in GCash"
                      placeholderTextColor={colors.textMuted}
                      multiline
                      style={[styles.refInput, styles.rejectInput]}
                      accessibilityLabel="Rejection reason"
                    />
                    <PrimaryButton
                      label="Send rejection"
                      variant="danger"
                      onPress={() => void doReject(detail)}
                      loading={busyId === detail.downpaymentId}
                      disabled={busyId !== null || !rejectReason.trim()}
                      style={styles.modalBtn}
                    />
                    <PrimaryButton
                      label="Never mind"
                      variant="secondary"
                      onPress={() => setRejectMode(false)}
                      disabled={busyId !== null}
                      style={styles.modalBtn}
                    />
                  </View>
                ) : (
                  <PrimaryButton
                    label="Reject receipt · not found"
                    variant="secondary"
                    onPress={() => setRejectMode(true)}
                    disabled={busyId !== null}
                    style={styles.modalBtn}
                  />
                )}
                <PrimaryButton
                  label="Mark as refunded"
                  variant="secondary"
                  onPress={() => void doRefund(detail)}
                  loading={busyId === detail.downpaymentId}
                  disabled={busyId !== null || !!detail.forfeitedAt}
                  style={styles.modalBtn}
                />
              </>
            ) : detail && rowState(detail) === 'due' ? (
              <View style={styles.releaseBox}>
                <Text style={styles.releaseTitle}>RELEASE THE HELD DOWNPAYMENT</Text>
                <Text style={styles.releaseWho}>
                  {detail.operatorName ?? 'The bangkero'} completed this trip. Send ₱{due.net}
                  {due.commission != null ? ` (₱${detail.amount} held − ₱${due.commission} commission)` : ''}{' '}
                  and record it here — the app does not move money.
                </Text>

                <View style={styles.methodRow}>
                  <Pressable
                    onPress={() => setPayoutMethod('gcash')}
                    disabled={!detail.operatorQrUrl}
                    style={[
                      styles.methodChip,
                      payoutMethod === 'gcash' && styles.methodChipOn,
                      !detail.operatorQrUrl && styles.methodChipOff,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: payoutMethod === 'gcash', disabled: !detail.operatorQrUrl }}
                  >
                    <Text style={[styles.methodText, payoutMethod === 'gcash' && styles.methodTextOn]}>
                      GCash
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setPayoutMethod('cash')}
                    style={[styles.methodChip, payoutMethod === 'cash' && styles.methodChipOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: payoutMethod === 'cash' }}
                  >
                    <Text style={[styles.methodText, payoutMethod === 'cash' && styles.methodTextOn]}>
                      Cash
                    </Text>
                  </Pressable>
                </View>

                {payoutMethod === 'gcash' ? (
                  operatorQrUrl && !qrFailed ? (
                    <View style={styles.qrWrap}>
                      <Image
                        source={{ uri: operatorQrUrl }}
                        style={styles.qrImg}
                        resizeMode="contain"
                        onError={() => setQrFailed(true)}
                      />
                      <Text style={styles.qrHint}>Scan this in GCash and send ₱{due.net}.</Text>
                    </View>
                  ) : (
                    <Text style={styles.releaseWarn}>
                      This bangkero has no GCash QR on file. Switch to cash, or ask them to
                      upload one in Profile → GCash QR.
                    </Text>
                  )
                ) : (
                  <Text style={styles.qrHint}>
                    Hand ₱{due.net} to {detail.operatorName ?? 'the bangkero'} at the port.
                  </Text>
                )}

                <TextInput
                  value={payoutRef}
                  onChangeText={setPayoutRef}
                  placeholder="GCash ref no. (optional)"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="characters"
                  style={styles.refInput}
                  accessibilityLabel="Payout reference number"
                />
                {!!payoutLabel(detail) && (
                  <>
                    <Text style={styles.releaseWarn}>{payoutLabel(detail)}</Text>
                    <PrimaryButton
                      label="Retry payout"
                      variant="secondary"
                      onPress={() => void retryPayout(detail)}
                      loading={busyId === detail.downpaymentId}
                      disabled={busyId !== null || !detail.operatorId}
                      style={styles.modalBtn}
                    />
                  </>
                )}
                <PrimaryButton
                  label="Record release"
                  onPress={() => doRelease(detail)}
                  loading={busyId === detail.downpaymentId}
                  disabled={busyId !== null || (payoutMethod === 'gcash' && !detail.operatorQrUrl)}
                  style={styles.modalBtn}
                />
              </View>
            ) : detail && rowState(detail) === 'waiting' ? (
              <Text style={styles.modalDone}>
                Approved — the held ₱{detail.amount} is released to the bangkero once the trip
                is completed. Nothing to do yet.
              </Text>
            ) : detail && rowState(detail) === 'released' ? (
              <Text style={styles.modalDone}>
                ₱{detail.amount} released {detail.releasedAt ? createdLabel(detail.releasedAt) : ''}{' '}
                via {detail.payoutMethod === 'cash' ? 'cash' : 'GCash'}
                {detail.payoutRef ? ` · ref ${detail.payoutRef}` : ''}. The bangkero was notified.
              </Text>
            ) : detail && rowState(detail) === 'rejected' ? (
              <>
                <Text style={styles.modalDone}>
                  Rejected {detail.reviewedAt ? createdLabel(detail.reviewedAt) : ''} — no money
                  was accepted and the booking is still payable.
                </Text>
                {!!detail.rejectReason && (
                  <Text style={styles.releaseWarn}>Reason sent: {detail.rejectReason}</Text>
                )}
              </>
            ) : (
              <Text style={styles.modalDone}>
                Reviewed {detail?.reviewedAt ? createdLabel(detail.reviewedAt) : ''} — the
                passenger was notified.
              </Text>
            )}
          </ScrollView>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: spacing.xl, paddingBottom: spacing.huge, paddingTop: spacing.sm },

  banner: {
    backgroundColor: colors.dangerTint,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  bannerText: { flexShrink: 1, color: colors.danger, fontSize: 13, lineHeight: 18 },

  stepsCard: {
    backgroundColor: colors.primaryTint,
    borderColor: colors.primary,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  stepsTitle: { ...typography.label, color: colors.primary, marginBottom: spacing.sm },
  stepsText: { color: colors.text, fontSize: 13, lineHeight: 20, marginBottom: 2 },

  commissionCard: {
    backgroundColor: colors.surface,
    borderColor: colors.borderSubtle,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  commissionHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  commissionValue: { color: colors.primary, fontSize: 22, fontWeight: '700' },
  commissionRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  rateChip: {
    flex: 1,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  rateChipOn: { backgroundColor: colors.primaryTint, borderColor: colors.primary },
  rateText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  rateTextOn: { color: colors.primary },
  policyRowLabel: {
    ...typography.label,
    color: colors.textMuted,
    marginTop: spacing.md,
  },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  cardPressed: { borderColor: colors.primary, backgroundColor: colors.surfaceAlt },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  cardWho: { flex: 1, flexShrink: 1, color: colors.text, fontSize: 14, fontWeight: '700' },
  cardAmount: { flexShrink: 1, color: colors.primary, fontSize: 17, fontWeight: '700' },
  cardMeta: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  cardPayout: { ...typography.caption, color: colors.warning, marginTop: 2, fontSize: 11 },
  cardBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  cardRef: { flex: 1, ...typography.caption, color: colors.textSecondary, fontSize: 11 },

  statusChip: {
    backgroundColor: colors.warningTint,
    paddingHorizontal: spacing.md,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  statusPending: { backgroundColor: colors.warningTint },
  statusDue: { backgroundColor: colors.accentTintSoft },
  statusApproved: { backgroundColor: colors.primaryTint },
  statusRefunded: { backgroundColor: colors.neutralTint },
  statusRejected: { backgroundColor: colors.dangerTint },
  statusText: { fontSize: 10, fontWeight: '700', color: colors.warning, textTransform: 'uppercase' },
  statusTextPending: { color: colors.warning },
  statusTextDue: { color: colors.accent },
  statusTextApproved: { color: colors.primary },
  statusTextRefunded: { color: colors.textSecondary },
  statusTextRejected: { color: colors.danger },

  rejectBox: {
    marginTop: spacing.md,
    backgroundColor: colors.dangerTint,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.danger,
    padding: spacing.md,
  },
  rejectInput: { minHeight: 64, textAlignVertical: 'top' },

  releaseBox: {
    marginTop: spacing.lg,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  releaseTitle: { ...typography.label, color: colors.primary, marginBottom: spacing.sm },
  releaseWho: { color: '#fff', fontSize: 14, lineHeight: 20 },
  methodRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  methodChip: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  methodChipOn: { backgroundColor: colors.primaryTint, borderColor: colors.primary },
  methodChipOff: { opacity: 0.4 },
  methodText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  methodTextOn: { color: colors.primary },
  qrWrap: { alignItems: 'center', marginTop: spacing.md },
  qrImg: {
    width: 200,
    height: 200,
    borderRadius: radii.md,
    backgroundColor: '#fff',
  },
  qrHint: {
    ...typography.caption,
    color: 'rgba(255,255,255,0.85)',
    marginTop: spacing.sm,
    textAlign: 'center',
    lineHeight: 18,
  },
  releaseWarn: {
    color: colors.warning,
    fontSize: 13,
    lineHeight: 18,
    marginTop: spacing.md,
  },
  refInput: {
    marginTop: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    color: '#fff',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 14,
  },

  modalBg: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    paddingTop: spacing.huge,
  },
  modalClose: {
    position: 'absolute',
    top: spacing.xl,
    right: spacing.xl,
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  modalCloseText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  modalBody: { paddingHorizontal: spacing.xl, paddingBottom: spacing.huge, alignItems: 'stretch' },
  modalTitle: { ...typography.h2, color: '#fff', marginBottom: spacing.sm, marginRight: 56 },
  modalSub: { ...typography.caption, color: 'rgba(255,255,255,0.85)', lineHeight: 18 },
  modalImg: {
    width: '100%',
    height: 320,
    marginTop: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: '#fff',
  },
  modalImgMissing: {
    height: 120,
    marginTop: spacing.lg,
    borderRadius: radii.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(255,255,255,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalImgMissingText: { color: 'rgba(255,255,255,0.7)', fontSize: 13 },
  modalBtn: { marginTop: spacing.lg },
  modalSteps: {
    ...typography.caption,
    color: 'rgba(255,255,255,0.85)',
    lineHeight: 18,
    marginTop: spacing.md,
  },
  modalDone: {
    ...typography.caption,
    color: 'rgba(255,255,255,0.85)',
    textAlign: 'center',
    marginTop: spacing.xl,
    lineHeight: 18,
  },
});
