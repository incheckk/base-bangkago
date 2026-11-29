import {
  DEFAULT_ADVANCE_CUTOFF_HOURS,
  DEFAULT_ADVANCE_DEPOSIT_PCT,
  type AdvancePaymentPolicy,
} from '../utils/advance-policy';
import { supabase } from './supabase';

// =============================================================
// app_settings — tiny key/value store (migration 015). Holds the
// ADMIN's GCash escrow QR: everyone can read it (passengers need it
// to pay, bangkeros to see where money goes), only admins write it.
// =============================================================

const GCASH_QR_KEY = 'gcash_qr_url';

/** Public URL of the admin's GCash QR, or null before it is uploaded. */
export async function getAdminGcashQr(): Promise<string | null> {
  const { data, error } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', GCASH_QR_KEY)
    .maybeSingle();

  if (error) throw error;
  const value = data?.value?.trim();
  return value ? value : null;
}

/**
 * Admin uploads (or replaces) the escrow QR. The image goes to the
 * same public `docs` bucket as every other app image, under the
 * admin's own folder so the storage policy in 011 passes; the public
 * URL lands in app_settings.
 */
export async function saveAdminGcashQr(localUri: string): Promise<string> {
  const { data: authData } = await supabase.auth.getUser();
  const uid = authData.user?.id;
  if (!uid) throw new Error('You must be signed in to upload the QR.');

  const uriPath = localUri.split(/[?#]/, 1)[0];
  const sourceExt = /\.([a-z0-9]+)$/i.exec(uriPath)?.[1]?.toLowerCase();
  const fileExt = sourceExt === 'png' || sourceExt === 'webp' ? sourceExt : 'jpg';
  let contentType = 'image/jpeg';
  if (fileExt === 'png') contentType = 'image/png';
  else if (fileExt === 'webp') contentType = 'image/webp';
  const path = `${uid}/admin-gcash-qr.${fileExt}`;
  const resp = await fetch(localUri);
  const buf = await resp.arrayBuffer();
  const { error } = await supabase.storage
    .from('docs')
    .upload(path, buf, {
      contentType: contentType,
      upsert: true,
    });
  if (error) throw error;

  const { data: pub } = supabase.storage.from('docs').getPublicUrl(path);
  const url = pub.publicUrl;

  const { error: upsertError } = await supabase
    .from('app_settings')
    .upsert({ key: GCASH_QR_KEY, value: url, updated_at: new Date().toISOString() });
  if (upsertError) throw upsertError;

  return url;
}

/** Admin clears the escrow QR (kept as an empty value — the row is the key). */
export async function clearAdminGcashQr(): Promise<void> {
  const { error } = await supabase
    .from('app_settings')
    .upsert({ key: GCASH_QR_KEY, value: '', updated_at: new Date().toISOString() });
  if (error) throw error;
}

// =============================================================
// Commission (096) — a share of the WHOLE FARE, taken out of the
// downpayment, so the bangkero's payout is `downpayment - commission`.
// Snapshotted onto each downpayment when the payout is claimed, so
// changing the rate never rewrites history.
// =============================================================

export const DEFAULT_COMMISSION_RATE = 0.07;

export async function getCommissionRate(): Promise<number> {
  const { data, error } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', 'commission_rate')
    .maybeSingle();
  // Pre-096 there is no row: the product default applies.
  if (error) return DEFAULT_COMMISSION_RATE;
  const rate = Number(data?.value);
  return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_COMMISSION_RATE;
}

/** Admin-only — the RPC enforces it and the 5%–9% range. */
export async function setCommissionRate(rate: number): Promise<void> {
  const { error } = await supabase.rpc('set_commission_rate', { p_rate: rate });
  if (error) throw error;
}

// =============================================================
// Advance-booking policy (103) — deposit percentage + refund
// cutoff. Public-read like the QR; the admin RPC is the only writer.
// Pre-103 the rows are absent and the product defaults apply.
// =============================================================

export async function getAdvancePaymentPolicy(): Promise<AdvancePaymentPolicy> {
  const { data, error } = await supabase
    .from('app_settings')
    .select('key, value')
    .in('key', ['advance_deposit_pct', 'advance_refund_cutoff_hours']);

  if (error) {
    return {
      depositPct: DEFAULT_ADVANCE_DEPOSIT_PCT,
      cutoffHours: DEFAULT_ADVANCE_CUTOFF_HOURS,
    };
  }

  const byKey = new Map((data ?? []).map((row) => [row.key, row.value]));
  const pct = Number(byKey.get('advance_deposit_pct'));
  const cutoff = Number(byKey.get('advance_refund_cutoff_hours'));

  return {
    depositPct:
      Number.isFinite(pct) && pct > 0 && pct <= 1 ? pct : DEFAULT_ADVANCE_DEPOSIT_PCT,
    cutoffHours:
      Number.isFinite(cutoff) && cutoff > 0
        ? Math.round(cutoff)
        : DEFAULT_ADVANCE_CUTOFF_HOURS,
  };
}

/** Admin-only — the RPC enforces 10%–50% and a 1–168 hour cutoff. */
export async function setAdvancePaymentPolicy(
  depositPct: number,
  cutoffHours: number
): Promise<void> {
  const { error } = await supabase.rpc('set_advance_payment_policy', {
    p_pct: depositPct,
    p_cutoff_hours: cutoffHours,
  });
  if (error) throw error;
}
