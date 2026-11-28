/**
 * BangkaGo TypeScript type definitions.
 * Maps to the ERD schema (migrations/002_create_all_tables.sql).
 * BANKEROS → BANGKEROS typo fix applied.
 */

export type UserRole = 'passenger' | 'bangkero' | 'admin' | 'coastguard';

/**
 * Booking/trip statuses:
 * open      — requested, visible to every available bangkero
 * pending   — advance booking, waiting on the admin's escrow review
 * accepted  — one bangkero took it; first accept wins
 * completed — trip finished, set by the assigned bangkero
 * cancelled — passenger withdrew while still open
 */
export type BookingStatus = 'open' | 'pending' | 'accepted' | 'completed' | 'cancelled';

export type ServiceType = 'passenger' | 'cargo' | 'rental';

export type VerificationStatus = 'incomplete' | 'pending' | 'verified' | 'rejected';

export type BangkaType = 'pump_boat' | 'banca' | 'speed_boat' | 'other';

export type PaymentMethod = 'cash' | 'gcash' | 'maya' | 'bank_transfer';

export type PaymentStatus = 'pending' | 'completed' | 'failed';

export type PassengerType = 'regular' | 'senior' | 'student' | 'child';

export type AlertSeverity = 'low' | 'medium' | 'high' | 'critical';

export type WalletTransactionType = 'credit' | 'debit' | 'withdrawal' | 'top_up';

export type RentalStatus =
  | 'pending'
  | 'awaiting_payment'
  | 'confirmed'
  | 'completed'
  | 'cancelled';

export type ParcelStatus = 'pending' | 'in_transit' | 'delivered' | 'returned';

export type ManifestStatus = 'draft' | 'finalized' | 'completed' | 'cancelled';

/** Inbox accent. Old rows (pre-079) read 'system'. */
export type NotificationCategory =
  | 'booking'
  | 'payment'
  | 'cargo'
  | 'safety'
  | 'account'
  | 'system';

// =============================================================
// Core Doc types (used by hooks and services)
// =============================================================

export interface UserDoc {
  uid: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  email: string | null;
  phone: string; // E.164, e.g. +639171234567
  role: UserRole;
  profilePhoto: string | null;
  isVerified: boolean;
  createdAt: string; // ISO 8601
  /** Manifest details for the booker (079). Null until the user fills them. */
  age: number | null;
  address: string | null;
  /** Gender picked in Profile (101). Null until the user picks one. */
  sex: string | null;
}

export interface BangkeroDoc {
  uid: string;
  govIssuedId: string | null;
  boatRegistrationCert: string | null;
  coastalPermit: string | null;
  brgyClearance: string | null;
  verificationStat: VerificationStatus;
  permitNumber: string | null;
  displayName: string;
  isAvailable: boolean;
  /** Deducted from the 5★ average by incident (missed pickup, false onboard). */
  ratingPenalty: number;
  /** Object path of the bangkero's GCash QR image in the public `docs` bucket. */
  gcashQrUrl: string | null;
  /** GCash account that receives the released downpayment (095). 09XXXXXXXXX. */
  payoutAccountName: string | null;
  payoutAccountNumber: string | null;
  updatedAt: string; // ISO 8601
}

export interface BangkaDoc {
  bangkaId: string;
  bangkaName: string;
  bangkaType: string | null;
  permitNumber: string | null;
  bangkaPhoto: string | null;
  capacity: number;
  maxLoadKg: number | null;
  bangkeroId: string;
  /** Charter price per hour for boat rentals (016, default 500). */
  hourlyRate: number;
}

export interface PortDoc {
  portId: string;
  portName: string;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  sortOrder: number;
  isActive: boolean;
  /** Parcel Padala Phase 0 (034): 'mactan' = mainland, 'olango' = island. NOT NULL in DB. */
  islandGroup: 'mactan' | 'olango';
  /** Parcel Padala Phase 0 (034): display island name. NOT NULL in DB. */
  islandName: string;
  /** GPS perimeter radius around the port, in meters (default 300, admin-tunable). */
  geofenceRadiusM: number;
}

/**
 * One boat's arrival at a port's perimeter (migration 008). leftAt null
 * means it is on the list right now; enteredAt is the FCFS clock.
 */
export interface PortQueueDoc {
  queueId: string;
  portId: string;
  bangkeroId: string;
  enteredAt: string;
  leftAt: string | null;
  /** Joined from bangkeros when the caller asks for it. */
  displayName?: string | null;
  /** Joined from bangkeros — listed-but-offline boats still show on the list. */
  isAvailable?: boolean | null;
}

export interface RouteDoc {
  routeId: string; // `${startPortId}__${endPortId}`
  distanceKm: number | null;
  baseFare: number;
  estimatedMinutes: number;
  isActive: boolean;
  startPortId: string;
  endPortId: string;
}

export interface BookingDoc {
  bookingId: string;
  ref: string; // BGO-A7F2K9
  serviceType: ServiceType;
  numOfPassenger: number;
  status: BookingStatus;
  cancelReason: string | null;
  departTime: string | null;
  arrivalTime: string | null;
  totalPrice: number;
  createdAt: string; // ISO 8601
  userId: string; // Passenger
  bangkaId: string | null;
  routeId: string;
  packageId: string | null;
  // Denormalized fields (kept for prototype simplicity)
  passengerName: string | null;
  passengerPhone: string | null;
  fromPortName: string | null;
  toPortName: string | null;
  operatorId: string | null;
  operatorName: string | null;
  operatorBoatName: string | null;
  rejectedBy: string[];
  /** Whose offer this open request is held for (FCFS dispatch, 008). */
  heldBy: string | null;
  /** When the hold expires and cascades to the next boat in line. */
  holdExpiresAt: string | null;
  acceptedAt: string | null;
  /** Set when the bangkero confirms passengers are on board. */
  onboardedAt: string | null;
  /** Passenger reported "I was NOT on board" after departure (022) — trip continues. */
  disputedAt: string | null;
  /** Booker missed the boat but companions sailed (022 partial no-show). */
  noShowAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  /** Sailing schedule; slot required too when the date is in the future. */
  scheduledDate: string | null; // YYYY-MM-DD
  scheduledTime: string | null; // HH:MM (07:00 | 10:00 | 13:00 | 17:00)
  /** Cargo delivery mode mirrored from the parcel (052); NULL for non-cargo. */
  cargoMode?: 'accompanied' | 'piggyback' | 'batched' | 'solo' | null;
  /** False = parcel-mode stub hidden from FCFS (050). Absent pre-migration. */
  isDispatchable?: boolean;
  /** 071: shared by accepted bookings on one boat + route + sailing day/slot. */
  groupBookingId?: string | null;
}

export interface PassengerDetailDoc {
  passengerId: string;
  firstName: string;
  lastName: string;
  age: number | null;
  sex: string | null;
  contactNumber: string | null;
  passengerType: PassengerType;
  declaredWeightKg: number | null;
  /** Rides (regular/package); null for charter companions (026). */
  bookingId: string | null;
  /** Charters; null for ride companions (026). Exactly one is set. */
  boatRentalId: string | null;
  /** QR payload token (companion payload = 'PAX' + this). */
  qrToken: string;
  boardedAt: string | null;
  noShowAt: string | null;
  /** Home address on the manifest (migration 028); null for legacy rows. */
  address: string | null;
}

export interface PaymentDoc {
  paymentId: string;
  amount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  referenceNum: string | null;
  createdAt: string;
  bookingId: string;
}

export interface IslandPackageDoc {
  packageId: string;
  packageName: string;
  description: string | null;
  price: number;
  durationHours: number;
  /** Ordered port IDs the hop visits; booking resolves stops[0] → stops[last]. */
  stops: string[];
  isActive: boolean;
}

export type DownpaymentStatus = 'pending' | 'approved' | 'refunded' | 'rejected';

export interface DownpaymentDoc {
  downpaymentId: string;
  amount: number;
  referenceNum: string;
  /** Storage path in the `docs` bucket — render with docPublicUrl(). */
  proofUrl: string;
  status: DownpaymentStatus;
  /** 097: why an admin rejected the receipt (the booking stays payable). */
  rejectReason: string | null;
  bookingId: string | null;
  boatRentalId: string | null;
  createdAt: string;
  reviewedAt: string | null;
  /** 079: the held amount left the admin and reached the operator. */
  releasedAt: string | null;
  payoutMethod: 'gcash' | 'cash' | null;
  payoutRef: string | null;
  // ---- 096: the gateway rail. Null on every pre-096 row. ----
  gatewayCheckoutRef: string | null;
  gatewayPayoutRef: string | null;
  /** Whole-fare commission frozen when the payout was claimed. */
  commissionRate: number | null;
  commissionAmount: number | null;
  payoutStatus: 'queued' | 'processing' | 'paid' | 'failed' | null;
  payoutError: string | null;
  // ---- 103: advance-booking refund/forfeiture ledger. ----
  /** Amount owed back to the passenger when the target is cancelled. */
  refundDue: number | null;
  /** Set when the deposit was forfeited (inside cutoff or no-show). */
  forfeitedAt: string | null;
  forfeitReason: string | null;
}

export interface ParcelDoc {
  parcelId: string;
  receiverName: string;
  receiverContact: string | null;
  totalPrice: number;
  status: ParcelStatus;
  createdAt: string;
  userId: string;
  bookingId: string;
  /** 050: accepted booking this parcel actually sails on (batched / solo). */
  carrierBookingId: string | null;
  // Phase 1 (042): mode + batching lifecycle
  deliveryType: 'accompanied' | 'piggyback' | 'batched' | 'solo' | null;
  piggybackBookingId: string | null;
  approvalStatus: 'pending' | 'accepted' | 'rejected' | 'timeout' | null;
  approvalDeadlineAt: string | null;
  totalWeightKg: number | null;
  originIsland: string | null;
  destinationIsland: string | null;
  quotedFare: number | null;
  finalFare: number | null;
  baseFee: number | null;
  excessKgFee: number | null;
  soloSurcharge: number | null;
  // Phase 1 (042): batching fields
  batchingStatus: 'pending_batch' | 'batched' | 'solo' | 'in_transit' |
                  'arrived' | 'delivered' | null;
  batchingStartedAt: string | null;
  batchingDeadlineAt: string | null;
  batchingCycleCount: number | null;
  batchingRouteKey: string | null;
  batchedCountAtSail: number | null;
  scheduledDepartureAt: string | null;
  estimatedArrivalAt: string | null;
  actualArrivalAt: string | null;
  /** 073: checked aboard by the bangkero. NULL = not loaded / returned. */
  loadedAt: string | null;
}

export interface PiggybackCandidate {
  bookingId: string;
  operatorId: string;
  routeId: string;
  scheduledDate: string | null;
  scheduledTime: string | null;
  status: string;
}

export interface ParcelItemDoc {
  itemId: string;
  itemName: string;
  quantity: number;
  kilogram: number;
  parcelId: string;
}

export interface NotificationDoc {
  notificationId: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  userId: string;
  category: NotificationCategory;
}

export interface RatingDoc {
  ratingId: string;
  score: number;
  comment: string | null;
  createdAt: string;
  bookingId: string;
  userId: string;
  bangkeroId: string;
}

export interface WalletDoc {
  walletId: string;
  balance: number;
  bangkeroId: string;
}

export interface WalletTransactionDoc {
  transactionId: string;
  type: WalletTransactionType;
  amount: number;
  walletId: string;
  bookingId: string | null;
  createdAt: string | null;
}

export interface VesselTrackingDoc {
  trackId: string;
  latitude: number;
  longitude: number;
  speed: number | null;
  recordedAt: string;
  bangkaId: string;
}

export interface SafetyAlertDoc {
  alertId: string;
  message: string;
  severity: AlertSeverity;
  isResolved: boolean;
  createdAt: string;
  bangkaId: string | null;
  portId: string | null;
}

export interface BoatRentalDoc {
  rentalId: string;
  eventName: string | null;
  rentalDate: string;
  hours: number;
  totalPrice: number;
  status: RentalStatus;
  userId: string;
  bangkaId: string;
  paymentId: string | null;
  /** 079: the charter's sailing record. */
  startedAt: string | null;
  completedAt: string | null;
}

export interface RouteStopDoc {
  stopId: string;
  stopOrder: number;
  routeId: string;
  portId: string;
}

export interface WeatherDataDoc {
  weatherId: string;
  windSpeed: number | null;
  waveHeight: number | null;
  weatherCondition: string | null;
  isSafe: boolean;
  recordedAt: string;
  portId: string;
}

export interface DemandPredictionDoc {
  predictionId: string;
  predictionDate: string;
  dayOfWeek: string | null;
  hourOfDay: number | null;
  isWeekend: boolean;
  isHoliday: boolean;
  previousDemand: number | null;
  avgDemandLast7Days: number | null;
  avgDemandLast30Days: number | null;
  predictedPassengers: number | null;
  confidenceScore: number | null;
  weatherId: string | null;
  routeId: string | null;
}

export interface TripManifestDoc {
  manifestId: string;
  actualDepartureTime: string | null;
  actualArrivalTime: string | null;
  totalPassengersOnBoard: number;
  totalParcelsOnBoard: number;
  status: ManifestStatus;
  generatedAt: string;
  bangkaId: string;
  bangkeroId: string;
  departurePortId: string;
  arrivalPortId: string;
}

export interface ManifestPassengerDoc {
  manifestPassengerId: string;
  passengerName: string;
  actualWeightKg: number | null;
  boardedAt: string | null;
  manifestId: string;
  bookingId: string;
  passengerId: string | null;
}

export interface ManifestParcelDoc {
  manifestParcelId: string;
  parcelDescription: string;
  weightKg: number | null;
  loadedAt: string | null;
  manifestId: string;
  parcelId: string;
}

export interface BangkeroVerificationDoc {
  verificationId: string;
  status: 'pending' | 'approved' | 'rejected';
  remarks: string | null;
  bangkeroId: string;
  adminId: string | null;
}
