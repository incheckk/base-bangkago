import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';

import { BangkeroScreenHeader } from '@/components/BangkeroScreenHeader';
import { CapacityPicker, CrewPicker } from '@/components/PassengerInfoFields';
import { Icon, type IconName } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/hooks/useAuth';
import { useRefetchOnFocus } from '@/hooks/useRealtimeQuery';
import { useBangkero } from '@/hooks/useSupabase';
import { friendlyAuthError, signOut } from '@/services/auth.service';
import { documentsRoute } from '@/services/documents.service';
import {
  friendlyError as profileFriendlyError, getMyBoat, updateBoat, updateName,
} from '@/services/profile.service';
import { getAverageRating, getEffectiveRating } from '@/services/rating.service';
import { colors, radii, spacing, touchTarget, typography } from '@/theme/tokens';
import { formatPhone } from '@/utils/phone';
import { passengerSeats } from '@/utils/seats';
import { maxLoadError, nameError } from '@/utils/validation';

/**
 * Vector icons, not emoji.
 *
 * Emoji are drawn by the OS, so this menu rendered differently on the demo
 * Android phone than on iOS, carried their own colours against the palette,
 * and sat on a text baseline that never lined up with the label beside them.
 * The drawer menus for the other roles already went through this.
 */
const MENU_ITEMS: { key: string; label: string; icon: IconName; danger?: true }[] = [
  { key: 'earnings', label: 'Earnings', icon: 'cash' },
  { key: 'manage-bookings', label: 'Manage Bookings', icon: 'bookings' },
  { key: 'trips', label: 'Trip History', icon: 'history' },
  { key: 'rentals', label: 'Boat Rentals', icon: 'rental' },
  { key: 'ratings', label: 'My Ratings', icon: 'star' },
  { key: 'documents', label: 'Documents', icon: 'document' },
  { key: 'qr', label: 'Payout & GCash QR', icon: 'qr' },
  { key: 'guide', label: 'Quick Guide', icon: 'guide' },
  { key: 'report-issue', label: 'Report Issue', icon: 'warning' },
  // The header burger is gone (3D) — SOS still has to be one tap away, and
  // it is the one row here that should not look like the others.
  { key: 'sos', label: 'SOS Alert', icon: 'sos', danger: true },
];

const ROUTE_MAP: Record<string, string> = {
  earnings: '/(bangkero)/earnings',
  'manage-bookings': '/(bangkero)/manage-bookings',
  trips: '/(bangkero)/trips',
  rentals: '/(bangkero)/rentals',
  ratings: '/(bangkero)/ratings',
  documents: '/(bangkero)/verify-boat',
  qr: '/(bangkero)/qr-code',
  guide: '/(bangkero)/quick-guide',
  'report-issue': '/(bangkero)/report-issue',
  sos: '/(bangkero)/sos-alert',
};

export default function BangkeroProfileScreen() {
  const { user, profile } = useAuth();
  const bangkero = useBangkero(user?.id ?? null);

  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [boatName, setBoatName] = useState('');
  const [bangkaName, setBangkaName] = useState('');
  const [capacity, setCapacity] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [saved, setSaved] = useState<{ first: string; last: string; boat: string } | null>(null);
  const [bangkaCapacity, setBangkaCapacity] = useState<string | null>(null);
  // Net-capacity fields (105). Saved values for the info card, drafts for
  // the editor — the same split as capacity above.
  const [bangkaCrew, setBangkaCrew] = useState('1');
  const [bangkaMaxLoad, setBangkaMaxLoad] = useState('');
  const [crew, setCrew] = useState('');
  const [maxLoad, setMaxLoad] = useState('');

  const op = bangkero.data;
  const uid = user?.id ?? null;

  // Passenger average, accumulated penalty, and the effective number the
  // accept gate actually uses.
  const [avgRating, setAvgRating] = useState<number | null>(null);
  const [effectiveRating, setEffectiveRating] = useState<number | null>(null);

  const loadRatings = useCallback(async () => {
    if (!uid) return;
    try {
      const [avg, effective] = await Promise.all([
        getAverageRating(uid),
        getEffectiveRating(uid),
      ]);
      setAvgRating(avg);
      setEffectiveRating(effective);
    } catch {
      // keep the last known numbers
    }
  }, [uid]);

  useEffect(() => { void loadRatings(); }, [loadRatings]);
  useRefetchOnFocus(loadRatings);

  const loadBangka = useCallback(async () => {
    if (!uid) return;
    try {
      // Same selector updateBoat writes with — one boat, deleted rows out.
      const boat = await getMyBoat(uid);
      if (boat) {
        setBangkaCapacity(boat.capacity != null ? String(boat.capacity) : '');
        setBangkaName(boat.bangkaName);
        setBangkaCrew(String(boat.crewCount));
        setBangkaMaxLoad(boat.maxLoadKg != null ? String(boat.maxLoadKg) : '');
      }
    } catch {
      // keep the last known capacity
    }
  }, [uid]);

  useEffect(() => { void loadBangka(); }, [loadBangka]);
  useRefetchOnFocus(loadBangka);

  const initials = profile
    ? `${profile.firstName.charAt(0)}${profile.lastName.charAt(0)}`
    : '??';

  function startEdit() {
    if (!profile) return;
    setFirstName(profile.firstName);
    setLastName(profile.lastName);
    setBoatName(bangkaName || op?.displayName || '');
    setCapacity(bangkaCapacity ?? '');
    setCrew(bangkaCrew);
    setMaxLoad(bangkaMaxLoad);
    setError(null);
    setEditing(true);
  }

  async function saveProfile() {
    if (!profile || !uid) return;
    const firstErr = nameError(firstName);
    const lastErr = nameError(lastName);
    const invalid = firstErr ? `First name: ${firstErr}` : lastErr ? `Last name: ${lastErr}` : null;
    if (invalid) {
      setError(invalid);
      return;
    }
    // Checked before the name write, so a bad load never half-saves.
    const loadErr = maxLoadError(maxLoad);
    if (loadErr) {
      setError(loadErr);
      return;
    }
    // Only fields the bangkero actually changed are sent. A capacity-only
    // save must not touch crew_count — on a DB without 105 that column
    // doesn't exist and the whole boat write would fail.
    const crewChanged = crew !== bangkaCrew;
    const loadChanged = maxLoad.trim() !== bangkaMaxLoad.trim();
    setSavingProfile(true);
    setError(null);
    // Two writes, no shared transaction (RPC change deferred): if the boat
    // half fails after the name half landed, say exactly that and stay in
    // edit mode so retry only re-runs the boat write.
    let nameSaved = false;
    try {
      await updateName({
        uid,
        firstName,
        lastName,
        isBangkero: true,
      });
      nameSaved = true;
      await updateBoat({
        uid,
        // The boat name is read-only; send it back unchanged so the
        // service's "dirty field" logic only ever writes capacity.
        boatName: '',
        capacity,
        crewCount: crewChanged ? crew : undefined,
        maxLoadKg: loadChanged ? maxLoad : undefined,
      });
      setSaved({ first: firstName.trim(), last: lastName.trim(), boat: boatName });
      if (capacity.trim()) setBangkaCapacity(capacity.trim());
      if (crewChanged) setBangkaCrew(crew);
      if (loadChanged) setBangkaMaxLoad(maxLoad.trim());
      setEditing(false);
    } catch (e) {
      setError(
        nameSaved
          ? `Name saved, but the boat update failed: ${profileFriendlyError(e)} Fix the boat fields and save again — your name is safe.`
          : profileFriendlyError(e)
      );
    }
    setSavingProfile(false);
  }

  async function handleSignOut() {
    setSigningOut(true);
    setError(null);
    try {
      await signOut();
    } catch (e) {
      setError(friendlyAuthError(e));
      setSigningOut(false);
    }
  }

  const displayFirst = saved?.first ?? profile?.firstName ?? '';
  const displayLast = saved?.last ?? profile?.lastName ?? '';
  const displayBoat = saved?.boat || bangkaName;

  return (
    <ScreenContainer padded={false}>
      <BangkeroScreenHeader title="Profile" showDrawer={false} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        <View style={styles.header}>
          <View style={styles.avatar}>
            <Text style={styles.initials}>{initials}</Text>
          </View>
          <Text style={styles.name} numberOfLines={1}>
            {profile ? `${displayFirst} ${displayLast}` : 'Loading…'}
          </Text>
          <Text style={styles.phone}>
            {profile ? formatPhone(profile.phone) : ''}
          </Text>
          {op && (
            <Text style={styles.boatName}>{displayBoat}</Text>
          )}
          {/* Verification state and the number the accept gate uses — the
              breakdown stays down in the info card. */}
          <View style={styles.badgeRow}>
            <View style={[
              styles.badge,
              op?.verificationStat === 'verified' ? styles.badgeVerified : styles.badgePending,
            ]}>
              <Text style={[
                styles.badgeText,
                op?.verificationStat === 'verified' ? styles.badgeTextVerified : styles.badgeTextPending,
              ]}>
                {op?.verificationStat === 'verified'
                  ? '✓ Verified'
                  : op?.verificationStat === 'incomplete'
                    ? 'Upload documents'
                    : 'Pending Verification'}
              </Text>
            </View>
            {/* Always beside the verified badge — falls back to a
                "No ratings yet" chip until the first rating lands. */}
            {avgRating !== null && (
              <View style={[styles.badge, styles.badgeRating]}>
                <Text
                  style={[
                    styles.badgeRatingText,
                    avgRating === 0 && { color: colors.textMuted },
                  ]}
                >
                  {avgRating > 0 ? `${avgRating.toFixed(1)} ★` : 'No ratings yet'}
                </Text>
              </View>
            )}
          </View>
        </View>

        {editing ? (
          <View style={styles.editCard}>
            <TextField
              label="First Name"
              value={firstName}
              onChangeText={setFirstName}
              autoCapitalize="words"
            />
            <TextField
              label="Last Name"
              value={lastName}
              onChangeText={setLastName}
              autoCapitalize="words"
            />
            <TextField
              label="Boat Name"
              value={boatName}
              onChangeText={setBoatName}
              editable={false}
              placeholder="Set by BangkaGo"
            />
            <CapacityPicker value={capacity} onChange={setCapacity} />
            <CrewPicker value={crew} onChange={setCrew} />
            <TextField
              label="Max load (kg) — optional"
              value={maxLoad}
              onChangeText={setMaxLoad}
              keyboardType="numeric"
              placeholder="e.g. 1200"
              maxLength={5}
            />
            {/* Shows the subtraction live, so the bangkero sees exactly how
                many seats passengers will be offered before saving. */}
            <Text style={styles.netHint}>
              Capacity counts everyone aboard — you and your crew included.
              {/* crew '' means not picked yet; '0' is a real answer (sailing alone). */}
              {Number(capacity) > 0 && crew !== ''
                ? ` ${capacity} − you − ${crew} crew = ${passengerSeats(Number(capacity), Number(crew))} passenger seats.`
                : ''}
            </Text>
            <View style={styles.editActions}>
              <PrimaryButton
                label="Cancel"
                variant="secondary"
                onPress={() => setEditing(false)}
                style={styles.editActionBtn}
              />
              <PrimaryButton
                label="Save"
                onPress={saveProfile}
                loading={savingProfile}
                disabled={savingProfile || !firstName.trim() || !lastName.trim()}
                style={styles.editActionBtn}
              />
            </View>
          </View>
        ) : (
          <View style={styles.editWrap}>
            <PrimaryButton
              label="Edit Profile"
              variant="secondary"
              onPress={startEdit}
            />
          </View>
        )}

        {op && !editing && (
          <View style={styles.infoCard}>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Boat Name</Text>
              <Text style={styles.infoValue}>{displayBoat}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Boat capacity</Text>
              <Text style={styles.infoValue} numberOfLines={1}>
                {bangkaCapacity ? `${bangkaCapacity} (crew included)` : '—'}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Crew</Text>
              <Text style={styles.infoValue} numberOfLines={1}>{bangkaCrew}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Passenger seats</Text>
              <Text style={styles.infoValue} numberOfLines={1}>
                {bangkaCapacity
                  ? passengerSeats(Number(bangkaCapacity), Number(bangkaCrew))
                  : '—'}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Max load</Text>
              <Text style={styles.infoValue} numberOfLines={1}>
                {bangkaMaxLoad ? `${bangkaMaxLoad} kg` : 'Not set'}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Permit Number</Text>
              <Text style={styles.infoValue}>{op.permitNumber ?? '—'}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Status</Text>
              <Text style={[styles.infoValue, op.isAvailable ? styles.statusOnline : styles.statusOffline]}>
                {op.isAvailable ? 'Online' : 'Offline'}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Rating</Text>
              <View style={styles.ratingWrap}>
                <Text style={styles.infoValue}>
                  {avgRating === null
                    ? '…'
                    : avgRating === 0
                      ? 'No ratings yet'
                      : `${avgRating.toFixed(1)} ★`}
                </Text>
                {op.ratingPenalty > 0 && (
                  <Text style={styles.penaltyNote}>
                    −{op.ratingPenalty}★ penalty · effective {effectiveRating?.toFixed(1)} ★
                  </Text>
                )}
              </View>
            </View>
          </View>
        )}

        <Text style={styles.sectionLabel}>MENU</Text>
        <View style={styles.menuCard}>
          {MENU_ITEMS.map((item, i) => {
            // Documents land on the screen matching the CURRENT state:
            // editable upload while pending, locked view when verified,
            // remarks + re-upload when rejected.
            const route = item.key === 'documents'
              ? documentsRoute(op?.verificationStat)
              : ROUTE_MAP[item.key];
            return (
              <Pressable
                key={item.key}
                onPress={() => router.push(route as any)}
                style={({ pressed }) => [
                  styles.menuItem,
                  i < MENU_ITEMS.length - 1 && styles.menuBorder,
                  pressed && styles.menuPressed,
                ]}
              >
                <View style={[styles.menuIcon, item.danger && styles.menuIconDanger]}>
                  <Icon
                    name={item.icon}
                    size={18}
                    color={item.danger ? colors.danger : colors.primary}
                  />
                </View>
                <Text
                  style={[styles.menuLabel, item.danger && styles.menuLabelDanger]}
                  numberOfLines={1}
                >
                  {item.label}
                </Text>
                <Icon name="forward" size={16} color={colors.textMuted} />
              </Pressable>
            );
          })}
        </View>

        {!!error && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{error}</Text>
          </View>
        )}

        <View style={styles.footer}>
          <PrimaryButton
            label="Sign Out"
            variant="danger"
            onPress={handleSignOut}
            loading={signingOut}
          />
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: spacing.xl, paddingBottom: spacing.xxl },

  header: {
    alignItems: 'center',
    marginBottom: spacing.xl,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.primaryDark,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  initials: { flexShrink: 1,
    color: colors.text,
    fontSize: 24,
    fontWeight: '700',
  },
  name: { flexShrink: 1,
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: spacing.xs,
  },
  phone: { flexShrink: 1,
    ...typography.body,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  boatName: { flexShrink: 1,
    ...typography.caption,
    color: colors.textMuted,
    marginBottom: spacing.sm,
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  badge: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
  },
  badgeVerified: { backgroundColor: colors.primaryTint },
  badgePending: { backgroundColor: colors.warningTint },
  badgeRating: { backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.borderSubtle },
  badgeRatingText: { fontSize: 12, fontWeight: '700', color: colors.warning },
  badgeText: { fontSize: 12, fontWeight: '700' },
  badgeTextVerified: { color: colors.primary },
  badgeTextPending: { color: colors.warning },

  infoCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginBottom: spacing.xl,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
  },
  infoLabel: { color: colors.textSecondary, fontSize: 14 },
  infoValue: { flexShrink: 1, color: colors.text, fontSize: 14, fontWeight: '600' },
  statusOnline: { color: colors.primary },
  statusOffline: { color: colors.textMuted },
  ratingWrap: { flexShrink: 1, alignItems: 'flex-end' },
  penaltyNote: { color: colors.warning, fontSize: 11, marginTop: 2, textAlign: 'right' },
  divider: { height: 1, backgroundColor: colors.borderSubtle },

  sectionLabel: { ...typography.label, marginBottom: spacing.md },

  editWrap: { marginBottom: spacing.xl },
  editCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginBottom: spacing.xl,
  },
  editActions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm },
  editActionBtn: { flex: 1 },
  netHint: { ...typography.caption, color: colors.textMuted, lineHeight: 18, marginBottom: spacing.md },

  menuCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    overflow: 'hidden',
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    // A menu row is a tap target, so it clears 44pt on its own rather than
    // depending on whatever height its contents happen to come out at.
    minHeight: touchTarget,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  menuBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  menuPressed: { backgroundColor: colors.bgElevated },
  // A fixed tinted square, so every label starts on the same vertical line —
  // emoji are all different widths, which left the old list ragged.
  menuIcon: {
    width: 32, height: 32,
    borderRadius: radii.sm,
    backgroundColor: colors.primaryTint,
    alignItems: 'center', justifyContent: 'center',
  },
  menuIconDanger: { backgroundColor: colors.dangerTint },
  menuLabel: { flex: 1, minWidth: 0, ...typography.bodyStrong },
  menuLabelDanger: { color: colors.danger },

  banner: {
    backgroundColor: colors.dangerTint,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  bannerText: { flexShrink: 1, color: colors.danger, fontSize: 13, lineHeight: 18 },

  footer: { marginTop: spacing.xxl },
});
