export type Role = "admin" | "sector";
/** M = morning, E = evening, D = full day (both hall slots, or a room day) */
export type Slot = "M" | "E" | "D";

/** Spreadsheet Morning/Evening cells (Y = that slot is blocked). Both blank = full day, so two-column sheets keep working. Y/N on neither = recorded, blocks nothing. */
export function slotFromCells(morning: string, evening: string): { slot: Slot; blocking: boolean } | null {
  const m = morning.trim().toUpperCase();
  const e = evening.trim().toUpperCase();
  if (!m && !e) return { slot: "D", blocking: true };
  if (!["Y", "N"].includes(m) || !["Y", "N"].includes(e)) return null;
  if (m === "N" && e === "N") return { slot: "D", blocking: false };
  return { slot: m === "N" ? "E" : e === "N" ? "M" : "D", blocking: true };
}

export type Venue = {
  id: string;
  name: string;
  code: string;
  type: "hall" | "room";
  capacity: number;
  maxThaal?: number; // halls; unset or 0 = DEFAULT_MAX_THAAL
  ac?: boolean;
  morningTime: string;
  eveningTime: string;
  rates: { morning?: number; evening?: number; fullDay?: number; multiDay?: number; perDay?: number };
  active: boolean;
};

export type Sector = { id: string; name: string; code: string; contactName: string; contactMobile: string; active: boolean };

export type AppUser = { uid: string; name: string; mobile: string; email: string; role: Role; sectorId: string | null; active: boolean; cal?: "hijri" | "en" };

export type Household = { id: string; hof: string; name: string; mobile: string; address: string; sectorId: string; whatsappConsent: boolean };

/** Function for one date: the whole day (D), or only its Morning (M) or Evening (E) session. Missing slot (older bookings) = D. */
export type DayEvent = { date: string; slot?: Slot; purpose: string; thaal: number; guests: number };

export type Item ={ venueId: string; venueName: string; date: string; slot: Slot; rate: number };

export type Booking = {
  id: string;
  no: string;
  sectorId: string;
  sectorName: string;
  createdBy: string;
  createdByName: string;
  household: { name: string; hof: string; mobile: string; whatsappConsent: boolean };
  items: Item[];
  /** Summary of days (purposes joined, largest size). Older bookings have only this. 0 or missing = not given. */
  event: { purpose: string; guests?: number; thaal?: number };
  /** Function details per booked date: each date can be a different function and size. */
  days?: DayEvent[];
  amount: number;
  status: "pending" | "confirmed" | "cancelled";
  /** Pending only: after this the hold lapses and the slots count as free (lazily — no cron). */
  holdUntil: string;
  cancelRequested?: boolean;
  /** Paid after the hold lapsed and someone else took the slot. Admin refunds manually. */
  refundDue?: boolean;
  payment?: { linkId: string; url: string; paymentId?: string; method?: string; paidAt?: string };
  /** UPI QR payment proof: screenshot and/or 12-digit UTR, from staff or the household (pay link). Admin approves (confirms) or rejects (cancels, slots released). */
  proof?: { url?: string; name?: string; utr?: string; at: string; by: string };
  /** Screenshot uploaded, Admin not decided yet. Own field so the dashboard can count it without an index. */
  awaitingApproval?: boolean;
  /** Set when Admin rejected the UPI payment ("" = no reason given). */
  rejectReason?: string;
  receiptNo?: string;
  /** Public B2 link to the receipt PDF (or the app's /r/{id}/pdf fallback). */
  receiptUrl?: string;
  /** Reminders already sent, as days before the first date (5, 2); stops a second send. */
  remindersSent?: number[];
  createdAt: string;
};

/** One doc per venue/date/slot: its existence is the double-booking guard. */
export type Lock = {
  venueId: string;
  date: string;
  slot: Slot;
  kind: "booking" | "block";
  refId: string;
  status: "pending" | "confirmed" | "block";
  sectorId?: string;
  holdUntil?: string;
};

export type Block = {
  id: string;
  kind: "miqaat" | "maintenance";
  name: string;
  from: string;
  to: string;
  slot: Slot;
  venueIds: string[];
  notes: string;
  /** false = Miqaat recorded for information only, venues stay bookable. Missing (older docs) = true. */
  blocking?: boolean;
  lockIds: string[];
  clashes: string[];
};

export const PURPOSES = ["Wedding", "Majlis", "Family function", "Meeting", "Other"];

export const EXPENSE_CATEGORIES = ["Electricity", "Maintenance", "Cleaning", "Repairs", "Other"];

export type Expense = {
  id: string;
  date: string;
  /** "" = All / general (not tied to one venue) */
  venueId: string;
  category: string;
  amount: number;
  paidTo: string;
  notes: string;
  billUrl?: string;
  billName?: string;
  createdBy: string;
  createdAt: string;
};

export type Cancellation = {
  id: string;
  no: string;
  bookingId: string;
  bookingNo: string;
  sectorId: string;
  reason: string;
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  status: "awaiting" | "approved" | "rejected";
  adminComment?: string;
  refund?: { amount: number; date: string; mode: string; reference: string; recordedBy: string };
};
