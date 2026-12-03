import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { PassengerScreenHeader } from '@/components/PassengerScreenHeader';
import { allInclusions } from '@/config/rentalInclusions';
import { ScreenContainer } from '@/components/ScreenContainer';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { useRealtimeQuery } from '@/hooks/useRealtimeQuery';
import { friendlyError } from '@/services/booking.service';
import { getRentableBangkas, type RentableBangka } from '@/services/rental.service';
import { colors, elevation, radii, spacing, typography } from '@/theme/tokens';
import { bangkaTypeLabel } from '@/utils/bangka-label';

/**
 * Boat Rental catalog (Phase 4C): every verified operator's boat with
 * its flat whole-day charter price (016/068). Tapping a boat opens the
 * rental form; "My Rentals" is where filed requests and their escrow
 * status live.
 */
export default function BoatRentalScreen() {
  const [boats, setBoats] = useState<RentableBangka[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await getRentableBangkas();
      setBoats(rows);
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
  useRealtimeQuery(load, [{ table: 'bangkas' }]);

  if (loading) {
    return (
      <ScreenContainer>
        <PassengerScreenHeader title="Boat Rental" />
        <LoadingState label="Loading boats…" />
      </ScreenContainer>
    );
  }

  if (error) {
    return (
      <ScreenContainer>
        <PassengerScreenHeader title="Boat Rental" />
        <ErrorState message={error} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer padded={false}>
      <PassengerScreenHeader
        title="Boat Rental"
        subtitle="Charter a boat for the whole day — a GCash downpayment holds your date."
      />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Pressable
          onPress={() => router.push('/(passenger)/my-rentals')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.myRentals, pressed && styles.myRentalsPressed]}
        >
          <Icon name="rental" size={18} color={colors.primary} />
          <Text style={styles.myRentalsText}>My Rentals</Text>
          <Icon name="forward" size={16} color={colors.textMuted} />
        </Pressable>

        <Text style={styles.sectionLabel}>RENTABLE BOATS</Text>

        {boats.length === 0 ? (
          <EmptyState
            icon="🚤"
            title="No boats yet"
            message="Verified bangkeros' boats will appear here once they are registered."
          />
        ) : (
          <View style={styles.list}>
            {boats.map((b) => (
              <Pressable
                key={b.bangkaId}
                // The card opens the boat's profile (panel note 3); renting
                // happens from there, after the passenger has seen the net
                // capacity and what's included.
                onPress={() =>
                  router.push({
                    pathname: '/(passenger)/boat/[id]',
                    params: { id: b.bangkaId },
                  })
                }
                accessibilityRole="button"
                accessibilityLabel={`${b.bangkaName}, ${b.seats} passenger seats, ${b.standardPrice} pesos for the whole day. Opens the boat profile.`}
                style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
              >
                <View style={styles.cardTop}>
                  <View style={styles.cardTitleWrap}>
                    <Text style={styles.cardName} numberOfLines={1}>{b.bangkaName}</Text>
                    <Text style={styles.cardOperator} numberOfLines={1}>by {b.displayName}</Text>
                  </View>
                  <View style={styles.priceWrap}>
                    <Text style={styles.price}>₱{b.standardPrice}</Text>
                    <Text style={styles.priceUnit}>per whole day</Text>
                  </View>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.meta}>👥 {b.seats} passenger seats</Text>
                  {!!bangkaTypeLabel(b.bangkaType) && (
                    <Text style={styles.meta}>{bangkaTypeLabel(b.bangkaType)}</Text>
                  )}
                </View>

                {/* What the whole-day price covers. Four chips is as much
                    as fits one line on a small Android screen; the rest is
                    counted, and the rental form lists every item in full. */}
                {(() => {
                  const inc = allInclusions(b.inclusions, b.customInclusions);
                  if (inc.length === 0) {
                    return (
                      <Text style={styles.noInclusions}>
                        Inclusions not listed — ask the operator
                      </Text>
                    );
                  }
                  const shown = inc.slice(0, 4);
                  const rest = inc.length - shown.length;
                  return (
                    <View style={styles.chipRow}>
                      {shown.map((i) => (
                        <View key={i.key} style={[styles.chip, styles.chipWithIcon]}>
                          <Icon name={i.icon} size={13} color={colors.primary} />
                          <Text style={styles.chipText} numberOfLines={1}>{i.label}</Text>
                        </View>
                      ))}
                      {rest > 0 && (
                        <View style={styles.chip}>
                          <Text style={styles.chipText}>+{rest} more</Text>
                        </View>
                      )}
                    </View>
                  );
                })()}
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: spacing.xl, paddingBottom: spacing.huge },

  myRentals: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    paddingHorizontal: spacing.lg,
    minHeight: 52,
    ...elevation.e1,
  },
  myRentalsPressed: { borderColor: colors.primary, backgroundColor: colors.surfaceAlt },
  myRentalsText: { flex: 1, ...typography.bodyStrong, color: colors.primary },

  sectionLabel: { ...typography.label, marginTop: spacing.xl, marginBottom: spacing.md },
  list: { gap: spacing.md },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    ...elevation.e1,
  },
  cardPressed: { borderColor: colors.primary, backgroundColor: colors.surfaceAlt },

  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  cardTitleWrap: { flex: 1, minWidth: 0 },
  cardName: { ...typography.title, fontSize: 16, flexShrink: 1 },
  cardOperator: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  priceWrap: { alignItems: 'flex-end' },
  price: { ...typography.h2, color: colors.primary },
  priceUnit: { ...typography.label, letterSpacing: 0, fontSize: 10 },

  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, marginTop: spacing.md },
  meta: { ...typography.caption, color: colors.textMuted, fontSize: 11 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.md },
  chip: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    maxWidth: '100%',
  },
  // Icon and label side by side, centred on one baseline — the point of
  // dropping emoji, which never sat level with the text beside them.
  chipWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  chipText: { ...typography.caption, color: colors.text, fontSize: 11 },
  // An unlisted boat must not read as a boat with nothing on board.
  noInclusions: {
    ...typography.caption,
    color: colors.textMuted,
    fontSize: 11,
    marginTop: spacing.md,
    fontStyle: 'italic',
  },
});
