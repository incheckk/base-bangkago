import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { BangkeroScreenHeader } from '@/components/BangkeroScreenHeader';
import { Icon, type IconName } from '@/components/Icon';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { ErrorState, LoadingState } from '@/components/States';
import {
  CUSTOM_INCLUSION_ICONS,
  CUSTOM_INCLUSION_LABEL_MAX,
  CUSTOM_INCLUSION_LABEL_MIN,
  CUSTOM_INCLUSION_MAX,
  INCLUSION_NOTE_MAX,
  RENTAL_INCLUSIONS,
  sanitizeCustomInclusions,
  type CustomRentalInclusion,
} from '@/config/rentalInclusions';
import { useAuth } from '@/hooks/useAuth';
import { useRealtimeQuery } from '@/hooks/useRealtimeQuery';
import { friendlyError } from '@/services/booking.service';
import {
  type BangkeroRentalRow,
  type OwnBangka,
  confirmRental,
  declineRental,
  getOwnBangkas,
  getRentalsForBangkero,
  rentalDurationLabel,
  setInclusions,
  setRentalListed,
  setStandardPrice,
  tierStandardPrice,
} from '@/services/rental.service';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { RentalStatus } from '@/types/models';

const STATUS_STYLES: Record<RentalStatus, { label: string; fg: string; bg: string }> = {
  pending: { label: 'Pending', fg: colors.warning, bg: colors.warningTint },
  awaiting_payment: { label: 'Awaiting payment', fg: colors.textSecondary, bg: colors.neutralTint },
  confirmed: { label: 'Confirmed', fg: colors.primary, bg: colors.primaryTint },
  completed: { label: 'Completed', fg: colors.success, bg: colors.neutralTint },
  cancelled: { label: 'Cancelled', fg: colors.textSecondary, bg: colors.neutralTint },
};

/**
 * The bangkero's charter desk (Phase 4C): listing toggle + one flat
 * whole-day price per boat, incoming rental requests with Confirm /
 * Decline, confirmed ones to Complete once the day is done (remainder
 * collected in person). A rental day is locked once accepted (027).
 */
export default function BangkeroRentalsScreen() {
  const { user } = useAuth();
  const uid = user?.id ?? null;

  const [rows, setRows] = useState<BangkeroRentalRow[]>([]);
  const [boats, setBoats] = useState<OwnBangka[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rateDraft, setRateDraft] = useState<Record<string, string>>({});
  const [savingRate, setSavingRate] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  // Inclusions (104), drafted per boat exactly like the price: edits stay
  // local until Save, and a realtime refresh never overwrites a draft.
  const [incDraft, setIncDraft] = useState<Record<string, string[]>>({});
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});
  const [customDraft, setCustomDraft] = useState<Record<string, CustomRentalInclusion[]>>({});
  const [savingInc, setSavingInc] = useState<string | null>(null);
  // One boat action at a time: a price save mid-way through an inclusions
  // save would race the same bangkas row.
  const anyBusy = savingRate !== null || togglingId !== null || savingInc !== null;

  const load = useCallback(async () => {
    if (!uid) return;
    try {
      const rentals = await getRentalsForBangkero(uid);
      const own = await getOwnBangkas(uid);
      setRows(rentals);
      setBoats(own);
      setRateDraft((prev) => {
        const next = { ...prev };
        for (const b of own) {
          if (next[b.bangkaId] === undefined) next[b.bangkaId] = String(b.standardPrice);
        }
        return next;
      });
      setIncDraft((prev) => {
        const next = { ...prev };
        for (const b of own) {
          if (next[b.bangkaId] === undefined) next[b.bangkaId] = b.inclusions;
        }
        return next;
      });
      setNoteDraft((prev) => {
        const next = { ...prev };
        for (const b of own) {
          if (next[b.bangkaId] === undefined) next[b.bangkaId] = b.inclusionsNote ?? '';
        }
        return next;
      });
      setCustomDraft((prev) => {
        const next = { ...prev };
        for (const b of own) {
          if (next[b.bangkaId] === undefined) next[b.bangkaId] = b.customInclusions;
        }
        return next;
      });
      setError(null);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    void load();
  }, [load]);

  // Boat rows (price/listing) change the desk too — a price edit from
  // another device must refresh the drafts and totals.
  useRealtimeQuery(load, [{ table: 'boat_rentals' }, { table: 'bangkas' }]);

  const notifyCtx = (row: BangkeroRentalRow) => ({
    rentalId: row.rentalId,
    notifyUserId: row.userId,
    boatName: row.boatName ?? 'your boat',
    rentalDate: row.rentalDate,
    eventName: row.eventName,
  });

  async function act(row: BangkeroRentalRow, fn: (ctx: ReturnType<typeof notifyCtx>) => Promise<void>) {
    if (busyId) return;
    setBusyId(row.rentalId);
    setActionError(null);
    try {
      await fn(notifyCtx(row));
      await load();
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setBusyId(null);
  }

  function askDecline(row: BangkeroRentalRow) {
    Alert.alert(
      'Decline this rental?',
      `${row.renterName ?? 'The passenger'} will be told right away. BangkaGo refunds their escrow downpayment.`,
      [
        { text: 'Go back', style: 'cancel' },
        { text: 'Decline', style: 'destructive', onPress: () => void act(row, declineRental) },
      ]
    );
  }

  function openCharter(row: BangkeroRentalRow) {
    router.push({ pathname: '/(bangkero)/charter/[id]', params: { id: row.rentalId } });
  }

  async function savePrice(boat: OwnBangka) {
    if (savingRate) return;
    // A cleared field reads as Number('') === 0 — stop it here with a
    // clear message instead of letting a ₱0 price reach the service.
    const raw = (rateDraft[boat.bangkaId] ?? '').trim();
    if (!raw) {
      setActionError('Enter a standard price above ₱0.');
      return;
    }
    setSavingRate(boat.bangkaId);
    setActionError(null);
    try {
      await setStandardPrice(boat.bangkaId, Number(raw));
      await load();
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setSavingRate(null);
  }

  function toggleInclusion(bangkaId: string, key: string) {
    setIncDraft((prev) => {
      const cur = prev[bangkaId] ?? [];
      return {
        ...prev,
        [bangkaId]: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key],
      };
    });
  }

  function addCustomInclusion(bangkaId: string, label: string, icon: IconName) {
    setCustomDraft((prev) => ({
      ...prev,
      [bangkaId]: sanitizeCustomInclusions([...(prev[bangkaId] ?? []), { label, icon }]),
    }));
  }

  function removeCustomInclusion(bangkaId: string, index: number) {
    setCustomDraft((prev) => ({
      ...prev,
      [bangkaId]: (prev[bangkaId] ?? []).filter((_, i) => i !== index),
    }));
  }

  async function saveInclusions(boat: OwnBangka) {
    if (savingInc) return;
    setSavingInc(boat.bangkaId);
    setActionError(null);
    try {
      await setInclusions(
        boat.bangkaId,
        incDraft[boat.bangkaId] ?? boat.inclusions,
        noteDraft[boat.bangkaId] ?? boat.inclusionsNote ?? '',
        customDraft[boat.bangkaId] ?? boat.customInclusions
      );
      await load();
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setSavingInc(null);
  }

  async function toggleListing(boat: OwnBangka, listed: boolean) {
    if (togglingId) return;
    setTogglingId(boat.bangkaId);
    setActionError(null);
    try {
      await setRentalListed(boat.bangkaId, listed);
      setBoats((prev) =>
        prev.map((b) => (b.bangkaId === boat.bangkaId ? { ...b, rentalListed: listed } : b))
      );
    } catch (e) {
      setActionError(friendlyError(e));
    }
    setTogglingId(null);
  }

  if (loading) {
    return (
      <ScreenContainer>
        <BangkeroScreenHeader eyebrow="CHARTERS" title="Boat Rentals" />
        <LoadingState label="Loading rentals…" />
      </ScreenContainer>
    );
  }

  if (error) {
    return (
      <ScreenContainer>
        <BangkeroScreenHeader eyebrow="CHARTERS" title="Boat Rentals" />
        <ErrorState message={error} />
      </ScreenContainer>
    );
  }

  const awaiting = rows.filter((r) => r.status === 'awaiting_payment');
  const pending = rows.filter((r) => r.status === 'pending');
  const confirmed = rows.filter((r) => r.status === 'confirmed');
  const history = rows.filter((r) => r.status === 'completed' || r.status === 'cancelled');

  return (
    <ScreenContainer padded={false}>
      <BangkeroScreenHeader
        eyebrow="CHARTERS"
        title="Boat Rentals"
        subtitle={`${pending.length} pending · ${confirmed.length} confirmed${awaiting.length > 0 ? ` · ${awaiting.length} awaiting payment` : ''}`}
      />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {!!actionError && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{actionError}</Text>
          </View>
        )}

        {/* How the rental module works + opt-in listing (027). */}
        <View style={styles.howCard}>
          <Text style={styles.howTitle}>LIST YOUR BOAT</Text>
          <Text style={styles.howBody}>
            Flip the switch to make your boat show up in the passenger Boat Rental catalog.
            Passengers pick a date and pay the GCash escrow downpayment; once BangkaGo approves it,
            the request lands here — Confirm or Decline. A confirmed charter locks that whole
            day: you cannot take rides, island hops, or other charters on the same date.
          </Text>
        </View>

        {/* Whole-day price + catalog visibility — what passengers see and pay. */}
        {boats.map((b) => (
          <View key={b.bangkaId} style={styles.rateCard}>
            <View style={styles.rateHead}>
              <Text style={styles.rateBoat} numberOfLines={1}>{b.bangkaName}</Text>
              <Text style={styles.rateLabel}>per whole day</Text>
            </View>
            <View style={styles.rateRow}>
              <TextInput
                value={rateDraft[b.bangkaId] ?? String(b.standardPrice)}
                onChangeText={(v) => setRateDraft((prev) => ({ ...prev, [b.bangkaId]: v }))}
                keyboardType="numeric"
                placeholder="3500"
                placeholderTextColor={colors.textMuted}
                style={styles.rateInput}
              />
              <PrimaryButton
                label="Save price"
                variant="secondary"
                onPress={() => void savePrice(b)}
                loading={savingRate === b.bangkaId}
                disabled={anyBusy}
                style={styles.rateBtn}
              />
            </View>
            <Text style={styles.rateHint}>
              {b.capacity}-person boat · default for this size is ₱{tierStandardPrice(b.capacity)}.
            </Text>
            <View style={styles.listRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.listLabel}>Visible to passengers</Text>
                <Text style={styles.listHint}>
                  {b.rentalListed ? 'Listed in the rental catalog' : 'Hidden from the catalog'}
                </Text>
              </View>
              <Switch
                value={b.rentalListed}
                onValueChange={(v) => void toggleListing(b, v)}
                disabled={anyBusy}
                trackColor={{ false: colors.borderSubtle, true: colors.primaryTint }}
                thumbColor={b.rentalListed ? colors.primary : colors.surface}
              />
            </View>

            <InclusionsEditor
              selected={incDraft[b.bangkaId] ?? b.inclusions}
              note={noteDraft[b.bangkaId] ?? b.inclusionsNote ?? ''}
              custom={customDraft[b.bangkaId] ?? b.customInclusions}
              savedSelected={b.inclusions}
              savedNote={b.inclusionsNote ?? ''}
              savedCustom={b.customInclusions}
              onToggle={(key) => toggleInclusion(b.bangkaId, key)}
              onNote={(v) => setNoteDraft((prev) => ({ ...prev, [b.bangkaId]: v }))}
              onAddCustom={(label, icon) => addCustomInclusion(b.bangkaId, label, icon)}
              onRemoveCustom={(index) => removeCustomInclusion(b.bangkaId, index)}
              onSave={() => void saveInclusions(b)}
              saving={savingInc === b.bangkaId}
              disabled={anyBusy}
            />
          </View>
        ))}

        <Text style={styles.sectionLabel}>AWAITING PAYMENT</Text>
        {awaiting.length === 0 ? (
          <Text style={styles.emptyLine}>No charters waiting on escrow.</Text>
        ) : (
          <>
            <Text style={styles.escrowHint}>
              These passengers still owe the GCash escrow downpayment — Confirm unlocks
              once BangkaGo approves it.
            </Text>
            {awaiting.map((row) => (
              <RentalCard
                key={row.rentalId}
                row={row}
                busy={busyId === row.rentalId}
              />
            ))}
          </>
        )}

        <Text style={styles.sectionLabel}>INCOMING REQUESTS</Text>
        {pending.length === 0 ? (
          <Text style={styles.emptyLine}>No rental requests waiting.</Text>
        ) : (
          pending.map((row) => (
            <RentalCard
              key={row.rentalId}
              row={row}
              busy={busyId === row.rentalId}
              actions={
                <>
                  <PrimaryButton
                    label="Decline"
                    variant="secondary"
                    onPress={() => askDecline(row)}
                    disabled={busyId !== null}
                    style={styles.actionBtn}
                  />
                  <PrimaryButton
                    label="Confirm"
                    onPress={() => void act(row, confirmRental)}
                    loading={busyId === row.rentalId}
                    disabled={busyId !== null}
                    style={styles.actionBtn}
                  />
                </>
              }
            />
          ))
        )}

        <Text style={styles.sectionLabel}>CONFIRMED</Text>
        {confirmed.length === 0 ? (
          <Text style={styles.emptyLine}>No confirmed charters yet.</Text>
        ) : (
          confirmed.map((row) => (
            <RentalCard
              key={row.rentalId}
              row={row}
              busy={busyId === row.rentalId}
              onOpen={() => openCharter(row)}
            />
          ))
        )}

        {history.length > 0 && (
          <>
            <Text style={styles.sectionLabel}>HISTORY</Text>
            {history.map((row) => (
              <RentalCard key={row.rentalId} row={row} busy={false} />
            ))}
          </>
        )}
      </ScrollView>
    </ScreenContainer>
  );
}

function RentalCard({
  row,
  busy,
  actions,
  onOpen,
}: {
  row: BangkeroRentalRow;
  busy: boolean;
  actions?: React.ReactNode;
  /** Confirmed charters open their sailing-day screen. */
  onOpen?: () => void;
}) {
  const status = STATUS_STYLES[row.status] ?? STATUS_STYLES.pending;
  return (
    <View style={styles.card}>
      <View style={styles.cardTop}>
        <Text style={styles.cardWho} numberOfLines={1}>
          {row.renterName ?? 'Passenger'}
          {row.eventName ? ` · ${row.eventName}` : ''}
        </Text>
        <View style={[styles.chip, { backgroundColor: status.bg }]}>
          <Text style={[styles.chipText, { color: status.fg }]}>{status.label}</Text>
        </View>
      </View>
      <Text style={styles.cardMeta} numberOfLines={1}>
        {row.boatName ?? 'Boat'} · {formatDate(row.rentalDate)} · {rentalDurationLabel(row.hours)} · ₱{row.totalPrice}
      </Text>
      {row.startedAt && (
        <Text style={styles.cardMeta} numberOfLines={1}>
          Started {new Date(row.startedAt).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' })}
          {row.completedAt
            ? ` · finished ${new Date(row.completedAt).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' })}`
            : ''}
        </Text>
      )}
      {!!actions && <View style={styles.actions}>{actions}</View>}
      {onOpen && (
        <View style={styles.actions}>
          <PrimaryButton
            label={row.startedAt ? 'Resume charter' : 'Open charter'}
            onPress={onOpen}
            disabled={busy}
            style={styles.actionBtnFull}
          />
        </View>
      )}
    </View>
  );
}

/**
 * The bangkero's answer to "what does my charter include?" (104 + 107).
 *
 * A fixed checklist so every boat lists its gear the same way — a passenger
 * comparing two charters reads identical words — plus the operator's own
 * items with a picked icon, and one line in their own words for anything
 * the list can't say. Save only lights up when something actually changed,
 * so a stray tap never writes a no-op.
 */
function InclusionsEditor({
  selected,
  note,
  custom,
  savedSelected,
  savedNote,
  savedCustom,
  onToggle,
  onNote,
  onAddCustom,
  onRemoveCustom,
  onSave,
  saving,
  disabled,
}: {
  selected: string[];
  note: string;
  custom: CustomRentalInclusion[];
  savedSelected: string[];
  savedNote: string;
  savedCustom: CustomRentalInclusion[];
  onToggle: (key: string) => void;
  onNote: (v: string) => void;
  onAddCustom: (label: string, icon: IconName) => void;
  onRemoveCustom: (index: number) => void;
  onSave: () => void;
  saving: boolean;
  disabled: boolean;
}) {
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState<IconName>('star');

  const trimmed = label.trim();
  const duplicate = custom.some((i) => i.label.toLowerCase() === trimmed.toLowerCase());
  const atLimit = custom.length >= CUSTOM_INCLUSION_MAX;
  const canAdd =
    !disabled &&
    !atLimit &&
    !duplicate &&
    trimmed.length >= CUSTOM_INCLUSION_LABEL_MIN;
  const dirty =
    !sameKeys(selected, savedSelected) ||
    note.trim() !== savedNote.trim() ||
    !sameCustom(custom, savedCustom);
  const remaining = INCLUSION_NOTE_MAX - note.length;

  function add() {
    if (!canAdd) return;
    onAddCustom(trimmed, icon);
    setLabel('');
  }

  return (
    <View style={styles.incWrap}>
      <Text style={styles.incTitle}>WHAT&apos;S INCLUDED</Text>
      <Text style={styles.incHint}>
        Tap everything your charter comes with. Passengers see this before they pay.
      </Text>

      <View style={styles.incGrid}>
        {RENTAL_INCLUSIONS.map((i) => {
          const on = selected.includes(i.key);
          return (
            <Pressable
              key={i.key}
              onPress={() => onToggle(i.key)}
              disabled={disabled}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled }}
              accessibilityLabel={i.label}
              hitSlop={4}
              style={({ pressed }) => [
                styles.incChip,
                on && styles.incChipOn,
                pressed && styles.incChipPressed,
              ]}
            >
              {/* Icon colour follows the toggle — a second cue besides the
                  border, readable in sunlight on the boat. */}
              <Icon name={i.icon} size={17} color={on ? colors.primary : colors.textMuted} />
              <Text style={[styles.incChipText, on && styles.incChipTextOn]} numberOfLines={1}>
                {i.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {custom.length > 0 && (
        <View style={styles.customList}>
          {custom.map((i, index) => (
            <View key={`${i.label}-${index}`} style={styles.customRow}>
              <Icon name={i.icon} size={17} color={colors.primary} />
              <Text style={styles.customLabel} numberOfLines={1}>{i.label}</Text>
              <Pressable
                onPress={() => onRemoveCustom(index)}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${i.label}`}
                hitSlop={8}
                style={styles.customRemove}
              >
                <Icon name="close" size={16} color={colors.textMuted} />
              </Pressable>
            </View>
          ))}
        </View>
      )}

      <Text style={[styles.incHint, styles.customHeading]}>ADD YOUR OWN</Text>
      <TextInput
        value={label}
        onChangeText={setLabel}
        editable={!disabled}
        maxLength={CUSTOM_INCLUSION_LABEL_MAX}
        placeholder="e.g. Lunch, island entrance fee"
        placeholderTextColor={colors.textMuted}
        style={styles.customInput}
      />
      <View style={styles.iconGrid}>
        {CUSTOM_INCLUSION_ICONS.map((i) => {
          const on = icon === i.icon;
          return (
            <Pressable
              key={i.icon}
              onPress={() => setIcon(i.icon)}
              disabled={disabled}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, disabled }}
              accessibilityLabel={`${i.label} icon`}
              hitSlop={4}
              style={({ pressed }) => [
                styles.iconChip,
                on && styles.iconChipOn,
                pressed && styles.customPressed,
              ]}
            >
              <Icon name={i.icon} size={18} color={on ? colors.primary : colors.textMuted} />
            </Pressable>
          );
        })}
      </View>
      <PrimaryButton
        label="Add inclusion"
        variant="secondary"
        onPress={add}
        disabled={!canAdd}
        style={styles.customAdd}
      />
      <Text style={[styles.incHint, duplicate && styles.customError]}>
        {duplicate
          ? 'Already in your list.'
          : atLimit
            ? `Limit of ${CUSTOM_INCLUSION_MAX} custom items — remove one first.`
            : trimmed.length > 0 && trimmed.length < CUSTOM_INCLUSION_LABEL_MIN
              ? `Type at least ${CUSTOM_INCLUSION_LABEL_MIN} characters.`
              : `${custom.length}/${CUSTOM_INCLUSION_MAX} custom items. Tap Add, then Save inclusions.`}
      </Text>

      <TextInput
        value={note}
        onChangeText={onNote}
        editable={!disabled}
        multiline
        maxLength={INCLUSION_NOTE_MAX}
        // Doubles as the "not included" line without a second field.
        placeholder="Anything else? e.g. lunch not included, up to 3 islands"
        placeholderTextColor={colors.textMuted}
        style={styles.incNote}
      />
      <Text style={[styles.incCount, remaining < 20 && styles.incCountLow]}>
        {remaining} characters left
      </Text>

      <PrimaryButton
        label={dirty ? 'Save inclusions' : 'Inclusions saved'}
        variant="secondary"
        onPress={onSave}
        loading={saving}
        disabled={disabled || !dirty}
        style={styles.incSave}
      />
    </View>
  );
}

/** Same keys regardless of tap order — ['fuel','boatman'] equals ['boatman','fuel']. */
function sameKeys(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(b);
  return a.every((k) => set.has(k));
}

/** Custom items keep their order, so compare label + icon position by position. */
function sameCustom(a: CustomRentalInclusion[], b: CustomRentalInclusion[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, index) => item.label === b[index]?.label && item.icon === b[index]?.icon);
}

function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });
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

  rateCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  rateHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  rateBoat: { flex: 1, flexShrink: 1, ...typography.bodyStrong },
  rateLabel: { ...typography.caption, color: colors.textMuted },
  rateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm },
  rateInput: {
    flex: 1,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    color: colors.text,
    fontSize: 15,
  },
  rateBtn: { minWidth: 110, minHeight: 44 },
  rateHint: { ...typography.caption, color: colors.textMuted, marginTop: spacing.sm },

  howCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  howTitle: { ...typography.label, color: colors.text, marginBottom: spacing.sm },
  howBody: { fontSize: 13, lineHeight: 19, color: colors.textMuted },

  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  listLabel: { fontSize: 13, fontWeight: '600', color: colors.text },
  listHint: { ...typography.caption, color: colors.textMuted, marginTop: 2 },

  incWrap: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  incTitle: { ...typography.label, color: colors.text },
  incHint: { ...typography.caption, color: colors.textMuted, marginTop: 2, lineHeight: 17 },
  incGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  // Two per row on a phone: big enough to hit with a thumb on a moving boat.
  incChip: {
    flexBasis: '47%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surfaceAlt,
  },
  incChipOn: { borderColor: colors.primary, backgroundColor: colors.primaryTint },
  incChipPressed: { opacity: 0.7 },
  incChipText: { flexShrink: 1, fontSize: 13, color: colors.textMuted },
  incChipTextOn: { color: colors.text, fontWeight: '600' },

  customList: { marginTop: spacing.md, gap: spacing.xs },
  customRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 34,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.primaryTint,
  },
  customLabel: { flex: 1, flexShrink: 1, fontSize: 13, fontWeight: '600', color: colors.text },
  customRemove: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  customHeading: { marginTop: spacing.md, marginBottom: spacing.sm },
  customInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    color: colors.text,
    fontSize: 14,
  },
  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  iconChip: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surfaceAlt,
  },
  iconChipOn: { borderColor: colors.primary, backgroundColor: colors.primaryTint },
  customPressed: { opacity: 0.7 },
  customAdd: { marginTop: spacing.sm, minHeight: 44 },
  customError: { color: colors.danger },
  incNote: {
    marginTop: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    minHeight: 64,
    color: colors.text,
    fontSize: 14,
    textAlignVertical: 'top', // Android centres multiline text otherwise
  },
  incCount: { ...typography.caption, color: colors.textMuted, marginTop: 4, textAlign: 'right' },
  incCountLow: { color: colors.warning },
  incSave: { marginTop: spacing.md, minHeight: 44 },

  sectionLabel: { ...typography.label, marginTop: spacing.xl, marginBottom: spacing.md },
  emptyLine: { ...typography.caption, color: colors.textMuted, marginBottom: spacing.sm },
  escrowHint: { ...typography.caption, color: colors.textMuted, marginBottom: spacing.md, lineHeight: 18 },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  cardWho: { flex: 1, flexShrink: 1, color: colors.text, fontSize: 14, fontWeight: '700' },
  chip: { paddingHorizontal: spacing.md, paddingVertical: 3, borderRadius: radii.pill },
  chipText: { fontSize: 10, fontWeight: '700', textTransform: 'uppercase' },
  cardMeta: { flexShrink: 1, ...typography.caption, color: colors.textMuted, marginTop: 4 },

  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  actionBtn: { flex: 1 },
  actionBtnFull: { flex: 1, minHeight: 44 },
});
