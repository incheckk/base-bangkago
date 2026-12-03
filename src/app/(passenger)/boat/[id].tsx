import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { PassengerScreenHeader } from '@/components/PassengerScreenHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { allInclusions } from '@/config/rentalInclusions';
import { useRealtimeQuery } from '@/hooks/useRealtimeQuery';
import { friendlyError } from '@/services/booking.service';
import { getBangkaProfile, type RentableBangka } from '@/services/rental.service';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { bangkaTypeLabel } from '@/utils/bangka-label';
import { BANGKERO_ABOARD } from '@/utils/seats';

/**
 * A boat's public profile (panel notes 3 and 5).
 *
 * The catalog card is a summary; this is what a passenger reads before they
 * commit a downpayment. It leads with NET capacity — passenger seats, the
 * number they can actually book — and shows the crew and the weight limit
 * next to it, so "up to 10" is never mistaken for "10 including the crew".
 */
export default function BoatProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [boat, setBoat] = useState<RentableBangka | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setBoat(await getBangkaProfile(id));
      setError(null);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // The bangkero may change seats, crew or inclusions while this is open.
  useRealtimeQuery(load, [{ table: 'bangkas' }]);

  if (loading) {
    return (
      <ScreenContainer>
        <PassengerScreenHeader eyebrow="BOAT PROFILE" title="Loading…" />
        <LoadingState label="Loading boat…" />
      </ScreenContainer>
    );
  }

  if (error) {
    return (
      <ScreenContainer>
        <PassengerScreenHeader eyebrow="BOAT PROFILE" title="Boat" />
        <ErrorState message={error} onRetry={() => { setLoading(true); void load(); }} />
      </ScreenContainer>
    );
  }

  // Unlisted, deactivated, or operator no longer verified — not a crash, the
  // boat simply isn't for rent any more.
  if (!boat) {
    return (
      <ScreenContainer>
        <PassengerScreenHeader eyebrow="BOAT PROFILE" title="Boat" />
        <EmptyState
          icon="⚓"
          title="This boat isn't available"
          message="It may have been taken off the rental catalog. Go back to see the boats you can rent."
        />
      </ScreenContainer>
    );
  }

  const typeLabel = bangkaTypeLabel(boat.bangkaType);
  const inclusions = allInclusions(boat.inclusions, boat.customInclusions);

  function rent() {
    if (!boat) return;
    router.push({
      pathname: '/(passenger)/rental-form',
      params: {
        bangkaId: boat.bangkaId,
        boatName: boat.bangkaName,
        operatorName: boat.displayName,
        bangkeroId: boat.bangkeroId,
        rate: String(boat.standardPrice),
        // Both travel: capacity for the price tier (boat size), seats for
        // the passenger limit. Sending only capacity is what let a rental
        // name more people than the boat has seats for.
        capacity: String(boat.capacity),
        seats: String(boat.seats),
        inclusions: boat.inclusions.join(','),
        customInclusions: JSON.stringify(boat.customInclusions),
        inclusionsNote: boat.inclusionsNote ?? '',
      },
    });
  }

  return (
    // padded={false}: the ScrollView owns the side padding, as on the
    // catalog and the rental form — otherwise the content is inset twice.
    <ScreenContainer padded={false}>
      <PassengerScreenHeader eyebrow="BOAT PROFILE" title={boat.bangkaName} />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Who and what */}
        <View style={styles.card}>
          <Text style={styles.name} numberOfLines={2}>{boat.bangkaName}</Text>
          <Text style={styles.operator} numberOfLines={1}>by {boat.displayName}</Text>
          <View style={styles.pillRow}>
            {!!typeLabel && (
              <View style={styles.pill}>
                <Icon name="boat" size={14} color={colors.textMuted} />
                <Text style={styles.pillText}>{typeLabel}</Text>
              </View>
            )}
            {/* The catalog only lists verified operators, so this is always true here. */}
            <View style={[styles.pill, styles.pillVerified]}>
              <Icon name="check" size={14} color={colors.primary} />
              <Text style={[styles.pillText, { color: colors.primary }]}>Verified operator</Text>
            </View>
          </View>
        </View>

        {/* Net capacity leads: it is the number a passenger can book. */}
        <Text style={styles.sectionLabel}>CAPACITY</Text>
        <View style={styles.card}>
          <View style={styles.netRow}>
            <Text style={styles.netNumber}>{boat.seats}</Text>
            <View style={styles.netLabelWrap}>
              <Text style={styles.netLabel}>passenger seats</Text>
              <Text style={styles.netSub}>net capacity — what you can book</Text>
            </View>
          </View>

          <View style={styles.rule} />

          <Fact icon="boat" label="Boat capacity" value={`${boat.capacity} people`} />
          <Fact
            icon="crew"
            label="Bangkero & crew"
            value={boat.crewCount === 0 ? 'Bangkero only' : `Bangkero + ${boat.crewCount} crew`}
          />
          <Fact
            icon="weight"
            label="Max load"
            value={boat.maxLoadKg != null ? `${boat.maxLoadKg.toLocaleString('en-PH')} kg` : 'Not listed'}
            muted={boat.maxLoadKg == null}
          />

          {/* Shows the subtraction rather than just its result, so the
              passenger sees where the seat number came from. */}
          <Text style={styles.footnote}>
            The boat carries {boat.capacity}. The bangkero
            {boat.crewCount > 0 ? ` and ${boat.crewCount} crew` : ''} take
            {' '}{BANGKERO_ABOARD + boat.crewCount} of those places, leaving {boat.seats} seats for
            passengers.
          </Text>
        </View>

        <Text style={styles.sectionLabel}>WHAT&apos;S INCLUDED</Text>
        <View style={styles.card}>
          {inclusions.length === 0 ? (
            <Text style={styles.muted}>
              This operator hasn&apos;t listed what the charter includes. Ask them before you pay.
            </Text>
          ) : (
            inclusions.map((i) => (
              <View key={i.key} style={styles.incRow}>
                <Icon name={i.icon} size={18} color={colors.primary} />
                <Text style={styles.incLabel}>{i.label}</Text>
              </View>
            ))
          )}
          {!!boat.inclusionsNote && <Text style={styles.note}>{boat.inclusionsNote}</Text>}
        </View>

        <View style={[styles.card, styles.priceCard]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.price}>₱{boat.standardPrice.toLocaleString('en-PH')}</Text>
            <Text style={styles.priceUnit}>for the whole day</Text>
          </View>
          <PrimaryButton label="Rent this boat" onPress={rent} style={styles.rentBtn} />
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}

function Fact({
  icon, label, value, muted,
}: { icon: IconName; label: string; value: string; muted?: boolean }) {
  return (
    <View style={styles.factRow}>
      <Icon name={icon} size={18} color={colors.textMuted} />
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={[styles.factValue, muted && styles.factMuted]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: spacing.xl, paddingBottom: spacing.huge },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  sectionLabel: { ...typography.label, marginTop: spacing.lg, marginBottom: spacing.md },

  name: { ...typography.h2 },
  operator: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surfaceAlt,
  },
  pillVerified: { borderColor: colors.primary, backgroundColor: colors.primaryTint },
  pillText: { fontSize: 12, fontWeight: '600', color: colors.textMuted },

  netRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  netNumber: { fontSize: 44, fontWeight: '800', color: colors.primary, lineHeight: 50 },
  netLabelWrap: { flex: 1 },
  netLabel: { ...typography.bodyStrong },
  netSub: { ...typography.caption, color: colors.textMuted, marginTop: 2 },

  rule: { height: 1, backgroundColor: colors.borderSubtle, marginVertical: spacing.md },

  factRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 6 },
  factLabel: { ...typography.body, flex: 1 },
  factValue: { ...typography.bodyStrong, flexShrink: 1 },
  factMuted: { color: colors.textMuted, fontWeight: '400' },
  footnote: { ...typography.caption, color: colors.textMuted, marginTop: spacing.md, lineHeight: 18 },

  incRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 6 },
  incLabel: { ...typography.body, flexShrink: 1 },
  note: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    lineHeight: 18,
  },
  muted: { ...typography.caption, color: colors.textMuted, lineHeight: 18 },

  priceCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md },
  price: { ...typography.h2, color: colors.primary },
  priceUnit: { ...typography.caption, color: colors.textMuted },
  rentBtn: { minWidth: 150, minHeight: 48 },
});
