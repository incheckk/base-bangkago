import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { CompanionForm, type Companion } from '@/components/CompanionForm';
import { PassengerScreenHeader } from '@/components/PassengerScreenHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { SchedulePicker, todayIso } from '@/components/SchedulePicker';
import { ScreenContainer } from '@/components/ScreenContainer';
import { ErrorState, LoadingState } from '@/components/States';
import { useAuth } from '@/hooks/useAuth';
import { usePorts } from '@/hooks/useSupabase';
import { getAdvancePaymentPolicy } from '@/services/app-settings.service';
import {
  friendlyError, getActiveBooking, getBookingBan, getMaxFleetSeats,
} from '@/services/booking.service';
import { getIslandPackage } from '@/services/island-package.service';
import type { IslandPackageDoc } from '@/types/models';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import {
  DEFAULT_ADVANCE_POLICY, depositAmount, remainderAmount,
} from '@/utils/advance-policy';

/**
 * Package booking: companions are named right here (shared form) so the
 * bangkero's manifest shows who is sailing; pax = 1 booker + companions.
 * The itinerary's first→last ports become the booking's route, so
 * nothing downstream changes. Money (081 decision): island_packages.price
 * is PER PERSON — total = price × pax — policy-share GCash escrow for advance
 * dates, rest onboard.
 */
export default function BookPackage() {
  const { profile } = useAuth();
  const params = useLocalSearchParams<{ packageId?: string }>();
  const ports = usePorts();

  const [pkg, setPkg] = useState<IslandPackageDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [companions, setCompanions] = useState<Companion[]>([]);
  const pax = 1 + companions.length;
  const [scheduledDate, setScheduledDate] = useState(todayIso());
  const [scheduledTime, setScheduledTime] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // 103: the deposit share comes from the one advance-booking policy.
  const [policy, setPolicy] = useState(DEFAULT_ADVANCE_POLICY);
  // Group ceiling: seats on the biggest boat in the fleet (106). null while
  // loading or if the lookup fails — the list then stays uncapped and the
  // database is still the backstop, as it was before this existed.
  const [maxPax, setMaxPax] = useState<number | null>(null);
  const atCap = maxPax !== null && pax >= maxPax;

  useEffect(() => {
    let alive = true;
    getMaxFleetSeats()
      .then((n) => { if (alive) setMaxPax(n); })
      .catch(() => { /* keep uncapped; fits_booking still refuses an oversize group */ });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    getAdvancePaymentPolicy()
      .then((next) => {
        if (alive) setPolicy(next);
      })
      .catch(() => {
        // Pre-103 or offline: the product defaults stay in effect.
      });
    (async () => {
      try {
        const pkgId = params.packageId;
        if (!pkgId) throw new Error('Missing package. Go back and pick one.');
        const row = await getIslandPackage(pkgId);
        if (!alive) return;
        if (!row) throw new Error('That package no longer exists.');
        setPkg(row);
        setCompanions([]);
        setLoadError(null);
      } catch (e) {
        if (alive) setLoadError(friendlyError(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [params.packageId]);

  const portName = (id: string) =>
    ports.data.find((p) => p.portId === id)?.portName ?? id;

  const total = pkg ? pkg.price * pax : 0;
  const down = depositAmount(total, policy.depositPct);
  const remainder = remainderAmount(total, policy.depositPct);
  // Escrow follows the date (020): same-day hop = pay onboard like any
  // ride; future hop = policy share by GCash, gated until they clear it.
  const advance = scheduledDate > todayIso();

  async function proceed() {
    if (!pkg || checking) return;
    const first = pkg.stops[0];
    const last = pkg.stops[pkg.stops.length - 1];
    if (pkg.stops.length < 2 || !first || !last || first === last) {
      setNotice('This package has no route yet. Go back and pick another.');
      return;
    }
    if (advance && !scheduledTime) {
      setNotice('Pick a departure time for your sailing date.');
      return;
    }
    // The list stops adding at the ceiling, but companions added before it
    // finished loading could already be over it.
    if (maxPax !== null && pax > maxPax) {
      setNotice(`Your group is ${pax}, but the biggest boat seats ${maxPax}. Remove ${pax - maxPax} to continue.`);
      return;
    }

    // One active booking at a time + no-show ban — same pre-check as
    // book-ride; createBooking is the backstop at the pay step.
    if (profile) {
      setChecking(true);
      setNotice(null);
      try {
        const [active, banInfo] = await Promise.all([
          getActiveBooking(profile.uid, { scheduledDate, scheduledTime }),
          getBookingBan(profile.uid),
        ]);
        if (banInfo) {
          setNotice(
            `You were marked as a no-show. You can book again in ${banInfo.minutesLeft} minute${banInfo.minutesLeft === 1 ? '' : 's'}.`
          );
          setChecking(false);
          return;
        }
        if (active) {
          setNotice('You already have a pending booking.');
          setChecking(false);
          return;
        }
      } catch {
        // network hiccup — the payment step's createBooking is the backstop
      }
      setChecking(false);
    }

    router.push({
      pathname: '/(passenger)/payment',
      params: {
        fromId: first,
        fromName: portName(first),
        toId: last,
        toName: portName(last),
        count: String(pax),
        serviceType: 'passenger',
        fare: String(total),
        packageId: pkg.packageId,
        packageName: pkg.packageName,
        companionsJson: JSON.stringify(companions),
        scheduledDate,
        scheduledTime: scheduledTime ?? '',
        ...(advance ? { downAmount: String(down), remainder: String(remainder) } : {}),
      },
    });
  }

  if (loading || ports.loading) {
    return (
      <ScreenContainer>
        <PassengerScreenHeader title="Book Island Hop" />
        <LoadingState label="Loading package…" />
      </ScreenContainer>
    );
  }
  if (loadError || ports.error || !pkg) {
    return (
      <ScreenContainer>
        <PassengerScreenHeader title="Book Island Hop" />
        <ErrorState message={loadError ?? ports.error ?? 'Could not load this package.'} />
      </ScreenContainer>
    );
  }

  const bookerName = profile ? `${profile.firstName} ${profile.lastName}`.trim() : 'You';

  return (
    <ScreenContainer padded={false}>
      <PassengerScreenHeader title="Book Island Hop" />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.card}>
          <View style={styles.cardTop}>
            <Text style={styles.pkgName} numberOfLines={2}>{pkg.packageName}</Text>
            <View style={styles.priceWrap}>
              <Text style={styles.price}>₱{pkg.price}</Text>
              <Text style={styles.priceUnit}>per person</Text>
            </View>
          </View>
          {!!pkg.description && <Text style={styles.pkgDesc}>{pkg.description}</Text>}
          <View style={styles.metaRow}>
            <Text style={styles.meta}>⏱ {pkg.durationHours} hrs</Text>
          </View>
        </View>

        <Text style={styles.sectionLabel}>ITINERARY</Text>
        <View style={styles.card}>
          {pkg.stops.map((stopId, i) => (
            <View key={`${stopId}-${i}`} style={styles.stopRow}>
              <View style={styles.stopIndexWrap}>
                <Text style={styles.stopIndex}>{i + 1}</Text>
              </View>
              <View style={styles.stopBody}>
                <Text style={styles.stopName} numberOfLines={1}>{portName(stopId)}</Text>
                {i < pkg.stops.length - 1 && <View style={styles.stopLine} />}
              </View>
            </View>
          ))}
        </View>

        <Text style={styles.sectionLabel}>SAILING DATE</Text>
        <View style={styles.availabilityNote}>
          <Text style={styles.availabilityText}>
            BangkaGo assigns a boat and bangkero for this hop — no boat needed to book.
          </Text>
        </View>
        <SchedulePicker
          date={scheduledDate}
          time={scheduledTime}
          onDate={setScheduledDate}
          onTime={setScheduledTime}
        />

        <Text style={styles.sectionLabel}>PASSENGERS</Text>
        <CompanionForm
          companions={companions}
          onChange={setCompanions}
          bookerName={bookerName}
          maxCount={maxPax ?? undefined}
          // Same wording pattern as the ride form, so the two read alike.
          hint={
            maxPax === null
              ? 'Add everyone sailing with you — the boat is assigned when a bangkero accepts.'
              : atCap
                ? `Seat limit reached — ${maxPax} seats on the biggest boat in the fleet.`
                : `Up to ${maxPax} seats — the biggest boat in the fleet. The boat is assigned when a bangkero accepts.`
          }
        />

        <Text style={styles.sectionLabel}>PAYMENT SUMMARY</Text>
        <View style={styles.card}>
          <View style={styles.sumRow}>
            <Text style={styles.sumLabel}>Total (₱{pkg.price} × {pax} pax)</Text>
            <Text style={styles.sumValue}>₱{total}</Text>
          </View>
          {advance ? (
            <>
              <View style={styles.sumDivider} />
              <View style={styles.sumRow}>
                <View style={styles.sumLabelWrap}>
                  <Text style={styles.sumLabelStrong}>
                    GCash downpayment ({Math.round(policy.depositPct * 100)}%)
                  </Text>
                  <Text style={styles.sumHint}>Paid now to BangkaGo&apos;s QR · held in escrow</Text>
                </View>
                <Text style={styles.sumDown}>₱{down}</Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabelStrong}>Remaining, collected onboard</Text>
                <Text style={styles.sumValue}>₱{remainder}</Text>
              </View>
            </>
          ) : (
            <View style={styles.sumRow}>
              <View style={styles.sumLabelWrap}>
                <Text style={styles.sumLabelStrong}>Collected onboard</Text>
                <Text style={styles.sumHint}>Same-day hop — no downpayment needed</Text>
              </View>
            </View>
          )}
        </View>

        {!!notice && (
          <View style={styles.notice}>
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        )}

        <View style={styles.footer}>
          <PrimaryButton
            label={advance ? 'Proceed to Downpayment' : 'Proceed to Payment'}
            onPress={proceed}
            loading={checking}
            disabled={checking || !profile || (advance && !scheduledTime)}
          />
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: spacing.xl, paddingBottom: spacing.huge },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  pkgName: { flex: 1, ...typography.title, fontSize: 16 },
  priceWrap: { alignItems: 'flex-end' },
  price: { ...typography.h2, color: colors.primary },
  priceUnit: { ...typography.label, letterSpacing: 0, fontSize: 10 },
  pkgDesc: { ...typography.caption, color: colors.textMuted, marginTop: spacing.sm },
  metaRow: { flexDirection: 'row', gap: spacing.lg, marginTop: spacing.md },
  meta: { ...typography.caption, color: colors.textMuted, fontSize: 11 },

  sectionLabel: { ...typography.label, marginTop: spacing.xl, marginBottom: spacing.md },

  stopRow: { flexDirection: 'row', gap: spacing.md },
  stopIndexWrap: { alignItems: 'center', width: 24 },
  stopIndex: {
    width: 24, height: 24, borderRadius: 12,
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border,
    textAlign: 'center', lineHeight: 22, fontSize: 12, fontWeight: '700',
    color: colors.primary,
  },
  stopBody: { flex: 1 },
  stopName: { ...typography.bodyStrong, lineHeight: 24 },
  stopLine: { width: 2, height: 14, backgroundColor: colors.border, marginVertical: 2, marginLeft: 11 },

  sumRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing.md, paddingVertical: spacing.xs,
  },
  sumLabelWrap: { flex: 1 },
  sumLabel: { ...typography.caption, flex: 1 },
  sumLabelStrong: { ...typography.caption, color: colors.text, fontWeight: '700', flexShrink: 1 },
  sumHint: { ...typography.caption, color: colors.textMuted, fontSize: 11, marginTop: 2 },
  sumDivider: { height: 1, backgroundColor: colors.borderSubtle, marginVertical: spacing.sm },
  sumValue: { ...typography.bodyStrong, flexShrink: 1 },
  sumDown: { ...typography.bodyStrong, color: colors.primary, flexShrink: 1 },

  notice: {
    backgroundColor: colors.dangerTint, borderColor: colors.danger, borderWidth: 1,
    borderRadius: radii.md, padding: spacing.md, marginTop: spacing.lg,
  },
  noticeText: { color: colors.danger, fontSize: 13, lineHeight: 18 },
  availabilityNote: {
    borderRadius: radii.md,
    backgroundColor: colors.primaryTint,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  availabilityText: { ...typography.caption, color: colors.primary, fontWeight: '600' },

  footer: { marginTop: spacing.xl },
});
