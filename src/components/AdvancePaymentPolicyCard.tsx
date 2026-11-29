import { StyleSheet, Text, View } from 'react-native';

import { advancePolicyCopy } from '@/utils/advance-policy';
import { colors, radii, spacing, typography } from '@/theme/tokens';

/**
 * One rendering of the advance-booking policy (103), shared by the
 * payment, rental and fares screens so the wording cannot drift.
 */
export function AdvancePaymentPolicyCard({
  depositPct,
  cutoffHours,
  compact = false,
}: {
  depositPct?: number | null;
  cutoffHours?: number | null;
  compact?: boolean;
}) {
  const lines = advancePolicyCopy(depositPct, cutoffHours);
  return (
    <View style={[styles.card, compact && styles.compact]}>
      <Text style={styles.title}>ADVANCE BOOKING POLICY</Text>
      {lines.map((line) => (
        <View key={line} style={styles.row}>
          <Text style={styles.dot}>•</Text>
          <Text style={styles.text}>{line}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginTop: spacing.lg,
  },
  compact: { padding: spacing.md },
  title: {
    ...typography.label,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xxs },
  dot: { color: colors.primary, fontSize: 13, lineHeight: 18 },
  text: {
    flex: 1,
    ...typography.caption,
    color: colors.textSecondary,
    lineHeight: 18,
  },
});
