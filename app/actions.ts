"use server";

import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { attachProof, audit, cancelPending, extendHold, decidePayment, createBooking, decideCancellation, deleteBlock, getBooking, markPaid, notify, requestCancellation, roomType, saveBlock } from "@/lib/booking";
import { displayStatus, fmt } from "@/lib/format";
import { invalidate, readSectors as getSectors, readVenues as getVenues } from "@/lib/data";
import { db } from "@/lib/firebase-admin";
import { dateToIso } from "@/lib/misri";
import { b2Enabled, uploadPublic } from "@/lib/b2";
import { createPaymentLink, mockPayments } from "@/lib/razorpay";
import { endSession, requireAdmin, requireUser, startSession } from "@/lib/session";
import { EXPENSE_CATEGORIES, slotFromCells, type AppUser, type Block, type Booking, type Household, type Slot } from "@/lib/types";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const n = (f: FormData, k: string) => (s(f, k) === "" ? undefined : Number(s(f, k)));
const mobile10 = (m: string) => {
  const d = m.replace(/\D/g, "").slice(-10);
  if (d.length !== 10) throw new Error("Mobile must be 10 digits");
  return d;
};
const HOF = /^\d{8,10}$/;
const USERNAME = /^[A-Za-z0-9._-]{3,40}$/;
/** Run, then redirect back with ?msg= on failure. redirect() throws, so it must stay outside try. */
async function run(back: string, fn: () => Promise<string | void>) {
  let to = back;
  try {
    to = (await fn()) || back;
  } catch (e) {
    // Firestore/gRPC errors carry a `code` and internal paths: log them, show a plain message instead.
    const internal = (e as { code?: unknown }).code !== undefined;
    if (internal) console.error(e);
    const msg = internal ? "Something went wrong. Please try again." : (e as Error).message;
    to = `${back}${back.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`;
  }
  redirect(to);
}

// ── Login ───────────────────────────────────────────────────────────────────

/** Stored as scrypt$salt$hash. Older plain-text passwords still sign in once and are re-saved hashed. */
const hashPassword = (p: string) => {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(p, salt, 64).toString("hex")}`;
};
function checkPassword(stored: string, p: string) {
  if (!stored.startsWith("scrypt$")) return stored !== "" && stored === p;
  const [, salt, hash] = stored.split("$");
  const want = Buffer.from(hash ?? "", "hex");
  return want.length === 64 && timingSafeEqual(scryptSync(p, salt, 64), want);
}

// shortcut: failed-login counter lives in this process (fine with maxInstances: 1). More instances → keep it in Firestore.
const failed = new Map<string, { n: number; until: number }>();
const MAX_FAILS = 5;

export async function login(f: FormData) {
  await run("/login", async () => {
    const username = s(f, "username");
    const password = String(f.get("password") ?? "");
    const prev = failed.get(username);
    const live = prev && prev.until > Date.now() ? prev : undefined;
    if (live && live.n >= MAX_FAILS) throw new Error("Too many attempts. Try again in 15 minutes");
    const u = USERNAME.test(username) ? (await db.doc(`users/${username}`).get()).data() : undefined;
    if (!u || !u.active || !checkPassword(String(u.password ?? ""), password)) {
      if (failed.size > 10_000) failed.clear(); // stay bounded under a flood of made-up usernames
      failed.set(username, { n: (live?.n ?? 0) + 1, until: Date.now() + 15 * 60_000 });
      throw new Error("Wrong username or password");
    }
    failed.delete(username);
    if (!String(u.password).startsWith("scrypt$")) await db.doc(`users/${username}`).update({ password: hashPassword(password) });
    await startSession(username, f.get("remember") === "on");
    return "/?welcome=1"; // the admin approval toast shows once, right after sign-in
  });
}

export async function logout() {
  await endSession();
  redirect("/login");
}

// ── Bookings ────────────────────────────────────────────────────────────────

export async function bookFromWizard(f: FormData) {
  const user = await requireUser();
  const state = new URLSearchParams({ c: s(f, "c"), ev: s(f, "ev"), d: s(f, "d"), h: s(f, "h") });
  await run(`/book/slots?${state}`, async () => {
    if (!HOF.test(s(f, "h"))) throw new Error("Select a household");
    const hh = (await db.doc(`households/${s(f, "h")}`).get()).data() as Household | undefined;
    if (!hh || (user.role !== "admin" && hh.sectorId !== user.sectorId)) throw new Error("Select a household");
    const sector = (await getSectors()).find((x) => x.id === hh.sectorId)!;
    const id = await createBooking(user, {
      cart: s(f, "c"), // cart and days are validated in createBooking
      days: s(f, "ev"),
      sectorId: sector.id,
      sectorName: sector.name,
      household: { name: hh.name, hof: hh.hof, mobile: hh.mobile, whatsappConsent: hh.whatsappConsent },
    });
    // Payment link goes only when staff ask for it (booking page); UPI QR is the default.
    return `/bookings/${id}`;
  });
}

/** (Re)send the public pay page (/pay/{id}: UPI QR + proof upload, no login) on WhatsApp while the hold is live; hold → 15 min. */
async function sendLink(user: AppUser, id: string) {
  const b = (await getBooking(id))!;
  if (displayStatus(b) !== "On hold") throw new Error("Hold has expired — create a new booking");
  await notify({ ...b, holdUntil: await extendHold(user, id) }, "hold");
}

/** Sector users may only touch their own sector's bookings, whatever id they post. */
async function scoped(user: AppUser, id: string) {
  const b = await getBooking(id);
  if (!b || (user.role !== "admin" && b.sectorId !== user.sectorId)) throw new Error("Not found");
}

export async function resendLink(f: FormData) {
  const id = s(f, "id");
  const user = await requireUser(); // outside run(): its login redirect must not be caught there
  await run(`/bookings/${id}`, async () => {
    await scoped(user, id);
    await sendLink(user, id);
    return `/bookings/${id}?msg=${encodeURIComponent("Payment link sent. The venue is held for 15 minutes.")}`;
  });
}

/** UPI payment proof from the form: 12-digit UTR and/or screenshot (at least one). Uploads the screenshot. */
async function proofFrom(f: FormData, id: string, by: string) {
  const utr = s(f, "utr").replace(/\s+/g, "");
  const file = f.get("proof") as File | null;
  const hasFile = !!file?.size;
  if (!utr && !hasFile) throw new Error("Enter the 12-digit UTR or attach the payment screenshot");
  if (utr && !/^\d{12}$/.test(utr)) throw new Error("UTR must be 12 digits (UPI app: payment details → UTR / UPI Ref No.)");
  const proof: NonNullable<Booking["proof"]> = { ...(utr && { utr }), at: new Date().toISOString(), by };
  if (hasFile) {
    if (!file!.type.startsWith("image/")) throw new Error("The screenshot must be a photo or image");
    if (file!.size > 10 * 1024 * 1024) throw new Error("Screenshot must be under 10 MB");
    if (!b2Enabled()) throw new Error("Screenshot upload needs the B2 keys in .env.local");
    // shortcut: same public B2 bucket as receipts and bills; the path holds the random booking id, so it can't be guessed.
    proof.url = await uploadPublic(`payments/${id}/${Date.now()}-${file!.name.replace(/[^\w.-]+/g, "_")}`, Buffer.from(await file!.arrayBuffer()), file!.type);
    proof.name = file!.name;
  }
  return proof;
}

/**
 * Card / net banking: open the booking's Razorpay Payment Link (created once). Its webhook confirms the booking, no proof.
 * Live keys only: mock checkout marks bookings paid without money, so it must never be reachable from the public page.
 */
export async function payOnline(f: FormData) {
  const id = s(f, "id");
  const back = s(f, "from") === "staff" ? `/bookings/${id}` : `/pay/${id}`;
  await run(back, async () => {
    if (mockPayments) throw new Error("Card / net banking is not available yet. Please pay by UPI.");
    const b = /^[\w-]{10,40}$/.test(id) ? await getBooking(id) : null;
    if (!b) throw new Error("Booking not found");
    if (displayStatus(b) !== "On hold") throw new Error("This booking is no longer waiting for payment");
    if (b.payment?.url) return b.payment.url;
    const link = await createPaymentLink(b);
    await db.doc(`bookings/${id}`).update({ payment: { linkId: link.id, url: link.url } });
    return link.url;
  });
}

const PROOF_SENT = "Payment details sent. The venue stays held until Admin approves the payment.";

/** UPI QR payment: staff send the household's UTR or screenshot; Admin then approves or rejects it. An admin's own upload counts as approved. */
export async function uploadPaymentProof(f: FormData) {
  const id = s(f, "id");
  const user = await requireUser();
  await run(`/bookings/${id}`, async () => {
    await scoped(user, id);
    await attachProof(user, id, await proofFrom(f, id, user.name));
    if (user.role === "admin") {
      await decidePayment(user, id, true, "");
      return `/bookings/${id}?msg=${encodeURIComponent("Payment approved. Receipt sent to the household.")}`;
    }
    await notify((await getBooking(id))!, "received");
    return `/bookings/${id}?msg=${encodeURIComponent(PROOF_SENT)}`;
  });
}

/** Same, from the public pay page: the household itself, no login. attachProof only accepts a live hold. */
export async function submitPaymentProofPublic(f: FormData) {
  const id = s(f, "id");
  await run(`/pay/${id}`, async () => {
    if (!/^[\w-]{10,40}$/.test(id) || !(await getBooking(id))) throw new Error("Booking not found");
    await attachProof(null, id, await proofFrom(f, id, "Household (pay link)"));
    await notify((await getBooking(id))!, "received");
    return `/pay/${id}?msg=${encodeURIComponent(PROOF_SENT)}`;
  });
}

/** Admin top-bar notification: UPI payments waiting for approval, and the event dates they are for. */
export async function pendingApprovals() {
  await requireAdmin();
  const [snap, { dmy }] = await Promise.all([db.collection("bookings").where("awaitingApproval", "==", true).get(), fmt()]);
  const dates = [...new Set(snap.docs.map((d) => (d.data() as Booking).items[0].date))].sort();
  return { count: snap.size, dates: dates.map((d) => dmy(d)) };
}

export async function decidePaymentAction(f: FormData) {
  const id = s(f, "id");
  const admin = await requireAdmin();
  await run(`/bookings/${id}`, async () => {
    const approve = s(f, "decision") === "approve";
    await decidePayment(admin, id, approve, s(f, "reason"));
    return `/bookings/${id}?msg=${encodeURIComponent(approve ? "Payment approved. Receipt sent to the household." : "Payment rejected. The venue is released and the household has been told.")}`;
  });
}

export async function releaseBooking(f: FormData) {
  const id = s(f, "id");
  const user = await requireUser();
  await run(`/bookings/${id}`, async () => {
    await scoped(user, id);
    await cancelPending(user, id);
  });
}

export async function requestCancel(f: FormData) {
  const id = s(f, "id");
  const user = await requireUser();
  await run(`/bookings/${id}/cancel`, async () => {
    await scoped(user, id);
    if (f.get("informed") !== "on") throw new Error("Confirm the household has been informed about the refund policy");
    await requestCancellation(user, id, [s(f, "reason"), s(f, "details")].filter(Boolean).join(": "));
    return `/bookings/${id}/cancel`;
  });
}

export async function mockPay(f: FormData) {
  if (!mockPayments) throw new Error("Mock payments disabled");
  const user = await requireUser();
  const linkId = s(f, "linkId");
  const found = await db.collection("bookings").where("payment.linkId", "==", linkId).limit(1).get();
  if (found.empty) throw new Error("Not found");
  await scoped(user, found.docs[0].id); // sector users pay only their own sector's bookings
  await markPaid(linkId, `pay_mock_${Date.now()}`, s(f, "method"));
  redirect(`/r/${found.docs[0].id}`);
}

// ── Admin: cancellations ────────────────────────────────────────────────────

export async function decideCancel(f: FormData) {
  const admin = await requireAdmin();
  await run(`/bookings/${s(f, "bookingId")}/cancel`, async () => {
    await decideCancellation(
      admin,
      s(f, "id"),
      s(f, "decision") === "approve",
      s(f, "comment"),
      n(f, "refundAmount") ? { amount: n(f, "refundAmount")!, date: s(f, "refundDate"), mode: s(f, "refundMode"), reference: s(f, "refundRef") } : undefined,
    );
    return "/my-bookings?status=Cancellation+requested";
  });
}

// ── Admin: venues ───────────────────────────────────────────────────────────

export async function saveVenue(f: FormData) {
  const admin = await requireAdmin();
  // On an error, reopen the popup the form was in.
  await run(`/venues?${s(f, "id") ? new URLSearchParams({ edit: s(f, "id") }) : "add=hall"}`, async () => {
    const id = s(f, "id");
    const type = s(f, "type") as "hall" | "room";
    // One rate per session; evening only when it differs; full day defaults to both sessions.
    const morning = n(f, "session") ?? n(f, "morning");
    const evening = n(f, "evening") ?? morning;
    const rates =
      type === "hall"
        ? { morning, evening, fullDay: n(f, "fullDay") ?? (morning != null && evening != null ? morning + evening : undefined), multiDay: n(f, "multiDay") }
        : { perDay: n(f, "perDay") };
    const data = {
      name: s(f, "name"),
      code: s(f, "code").toUpperCase(),
      type,
      capacity: n(f, "capacity") ?? 0,
      maxThaal: n(f, "maxThaal") ?? 0,
      ac: f.get("ac") === "on",
      morningTime: s(f, "morningTime"),
      eveningTime: s(f, "eveningTime"),
      rates: JSON.parse(JSON.stringify(rates)), // drop undefined (Firestore rejects it)
      active: f.get("active") === "on",
    };
    if (!data.name || !data.code) throw new Error("Enter the name and code");
    if (type !== "hall" && type !== "room") throw new Error("Pick hall or room");
    const bad = (x: unknown) => typeof x !== "number" || !Number.isFinite(x) || x < 0;
    if (bad(data.capacity) || bad(data.maxThaal) || Object.values(data.rates).some(bad)) throw new Error("Capacity, max thaal and rates must be 0 or more");
    if ((await getVenues()).some((v) => v.code === data.code && v.id !== id)) throw new Error(`Code ${data.code} is already used`);
    const ref = id ? db.doc(`venues/${id}`) : db.collection("venues").doc();
    // Bookings snapshot their rate per item at creation, so changing rates here never touches existing bookings.
    await db.runTransaction(async (tx) => {
      const before = (await tx.get(ref)).data();
      tx.set(ref, data);
      audit(tx, admin, id ? "venue.update" : "venue.create", { venueId: ref.id, before: before?.rates ?? null, after: data.rates });
    });
    invalidate("venues");
    return "/venues"; // saved: popup closed
  });
}

/**
 * A room type ("Deluxe Room") edited once for all its rooms: name, persons, rate and how many rooms are open.
 * Rooms are numbered "<type> 1…n". Lowering the count turns the highest-numbered rooms off (never deletes: they may have bookings);
 * raising it turns them back on first, then adds new rooms.
 */
export async function saveRoomType(f: FormData) {
  const admin = await requireAdmin();
  const oldType = s(f, "oldType");
  await run(`/venues?${oldType ? new URLSearchParams({ roomType: oldType }) : "add=room"}`, async () => {
    const name = s(f, "name").replace(/\s+/g, " ");
    const count = n(f, "count");
    const perDay = n(f, "perDay");
    const capacity = n(f, "capacity");
    const on = f.get("active") === "on";
    if (!name || /\d$/.test(name) || name.length > 40) throw new Error("Enter the room type name without a number, e.g. Deluxe Room");
    if (count == null || !Number.isInteger(count) || count < 0 || count > 50) throw new Error("Number of rooms must be 0 to 50");
    const bad = (x: number | undefined) => x == null || !Number.isFinite(x) || x < 0;
    if (bad(perDay) || bad(capacity)) throw new Error("Persons and rate must be 0 or more");
    const all = await getVenues();
    const num = (v: { name: string }) => Number(v.name.match(/(\d+)$/)?.[1] ?? 0);
    const rooms = oldType ? all.filter((v) => v.type === "room" && roomType(v) === oldType).sort((a, b) => num(a) - num(b)) : [];
    if (oldType && !rooms.length) throw new Error("Room type not found");
    if (name !== oldType && all.some((v) => v.type === "room" && roomType(v) === name)) throw new Error(`${name} already exists`);
    const prefix = rooms.length ? rooms[0].code.replace(/\d+$/, "") : s(f, "code").toUpperCase();
    if (!/^[A-Z]{2,6}$/.test(prefix)) throw new Error("Code: 2–6 letters, e.g. DLX");
    if (!oldType && all.some((v) => v.code.replace(/\d+$/, "") === prefix)) throw new Error(`Code ${prefix} is already used`);

    let next = rooms.length ? num(rooms.at(-1)!) : 0;
    const added = Array.from({ length: Math.max(0, count - rooms.length) }, () => {
      next += 1;
      return { id: `${prefix.toLowerCase()}${next}`, n: next };
    });
    if (added.some((a) => all.some((v) => v.id === a.id || v.code === a.id.toUpperCase()))) throw new Error("A room code is already used. Change the code");
    await db.runTransaction(async (tx) => {
      rooms.forEach((v, i) => tx.update(db.doc(`venues/${v.id}`), { name: `${name} ${num(v)}`, capacity, rates: { perDay }, active: on && i < count }));
      for (const a of added)
        tx.set(db.doc(`venues/${a.id}`), { code: a.id.toUpperCase(), name: `${name} ${a.n}`, type: "room", capacity, rates: { perDay }, morningTime: "", eveningTime: "", ac: false, active: on });
      audit(tx, admin, oldType ? "roomtype.update" : "roomtype.create", { oldType, name, count, perDay, capacity, active: on, added: added.map((a) => a.id) });
    });
    invalidate("venues");
    return "/venues";
  });
}

/** On/off switch in the venues list: one hall, or every room of a type. */
export async function setVenuesActive(f: FormData) {
  const admin = await requireAdmin();
  await run("/venues", async () => {
    const ids = s(f, "ids").split(",").filter(Boolean);
    const on = s(f, "active") === "1";
    const all = await getVenues();
    if (!ids.length || ids.some((id) => !all.some((v) => v.id === id))) throw new Error("Hall or room not found");
    await db.runTransaction(async (tx) => {
      for (const id of ids) tx.update(db.doc(`venues/${id}`), { active: on });
      audit(tx, admin, on ? "venue.on" : "venue.off", { ids });
    });
    invalidate("venues");
  });
}

function blockFrom(f: FormData, kind: Block["kind"]) {
  return {
    kind,
    name: s(f, "name"),
    from: s(f, "from"),
    to: s(f, "to") || s(f, "from"),
    slot: (s(f, "slot") || "D") as Slot,
    venueIds: f.getAll("venueIds").map(String),
    notes: s(f, "notes"),
    blocking: kind === "maintenance" || f.get("blocking") === "on",
  };
}

const clashMsg = (c: string[]) => (c.length ? `Saved. Skipped (already booked): ${c.join(", ")}` : "");

export async function saveBlockAction(f: FormData) {
  const admin = await requireAdmin();
  const kind = s(f, "kind") as Block["kind"];
  const back = kind === "miqaat" ? "/miqaats" : "/venues?open=block";
  await run(back, async () => {
    const c = await saveBlock(admin, s(f, "id") || null, blockFrom(f, kind));
    if (c.length) throw new Error(clashMsg(c));
  });
}

export async function deleteBlockAction(f: FormData) {
  const admin = await requireAdmin();
  await run(s(f, "back") === "/venues" ? "/venues?open=block" : "/miqaats", () => deleteBlock(admin, s(f, "id"))); // never redirect to a posted URL
}

/** One spreadsheet row: Date (DD/MM/YYYY), Reason, Morning (Y/N), Evening (Y/N). Blocks those slots on every active hall. */
export type BlockRow = { date: string; reason: string; morning: string; evening: string };

async function rowToBlock(kind: Block["kind"], r: BlockRow) {
  const date = dateToIso(r.date);
  if (!date) throw new Error("date must be DD/MM/YYYY");
  if (!r.reason) throw new Error("reason missing");
  const slots = slotFromCells(r.morning, r.evening);
  if (!slots) throw new Error("Morning and Evening must be Y or N");
  if (kind === "maintenance" && !slots.blocking) throw new Error("maintenance must block a slot");
  const venueIds = (await getVenues()).filter((v) => v.active && v.type === "hall").map((v) => v.id);
  return { kind, name: r.reason, from: date, to: date, venueIds, notes: "", ...slots };
}

/** Import preview: validates each row and checks clashes without writing anything. */
export async function previewBlocks(kind: Block["kind"], rows: BlockRow[]) {
  const admin = await requireAdmin();
  return Promise.all(
    rows.map(async (r) => {
      try {
        const clashes = await saveBlock(admin, null, await rowToBlock(kind, r), true);
        return clashes.length ? `Clash: ${clashes.join(", ")}` : "OK";
      } catch (e) {
        return `Error: ${(e as Error).message}`;
      }
    }),
  );
}

/** Imports the rows the preview passed. Clashes are re-checked inside each transaction (someone may have booked since). */
export async function importBlocks(f: FormData) {
  const admin = await requireAdmin();
  const kind = s(f, "kind") as Block["kind"];
  await run(kind === "miqaat" ? "/miqaats" : "/venues?open=block", async () => {
    const rows = JSON.parse(s(f, "rows")) as BlockRow[];
    const report: string[] = [];
    for (const r of rows) {
      try {
        const c = await saveBlock(admin, null, await rowToBlock(kind, r));
        if (c.length) report.push(`${r.reason}: skipped ${c.join(", ")}`);
      } catch (e) {
        report.push(`${r.reason}: ${(e as Error).message}`);
      }
    }
    throw new Error(`Imported ${rows.length - report.length} of ${rows.length} rows${report.length ? ` — ${report.join(" | ")}` : ""}`);
  });
}

// ── Admin: sectors & users ──────────────────────────────────────────────────

export async function saveSector(f: FormData) {
  const admin = await requireAdmin();
  await run("/venues?open=sectors", async () => {
    const id = s(f, "id");
    const ref = id ? db.doc(`sectors/${id}`) : db.collection("sectors").doc();
    const data = { name: s(f, "name").toUpperCase(), code: s(f, "code").toUpperCase(), contactName: s(f, "contactName"), contactMobile: s(f, "contactMobile"), active: f.get("active") === "on" };
    if (!data.name || !data.code) throw new Error("Enter the name and code");
    if ((await getSectors()).some((x) => x.code === data.code && x.id !== id)) throw new Error(`Code ${data.code} is already used`);
    await db.runTransaction(async (tx) => {
      tx.set(ref, data);
      audit(tx, admin, id ? "sector.update" : "sector.create", { sectorId: ref.id, ...data });
    });
    invalidate("sectors");
  });
}

/** Username is the users/{username} doc id: unique, and fixed once created. */
export async function saveUser(f: FormData) {
  const admin = await requireAdmin();
  // On an error, reopen the popup the form was in.
  await run(`/users?${s(f, "id") ? new URLSearchParams({ edit: s(f, "id") }) : "add=1"}`, async () => {
    const editing = s(f, "id");
    const username = editing || s(f, "username");
    if (!USERNAME.test(username)) throw new Error("Username: 3–40 letters, digits, . _ -");
    const ref = db.doc(`users/${username}`);
    const role = s(f, "role") as "admin" | "sector";
    if (role !== "admin" && role !== "sector") throw new Error("Pick a role");
    const password = String(f.get("password") ?? "");
    const data = {
      username,
      name: s(f, "name"),
      mobile: mobile10(s(f, "mobile")),
      email: s(f, "email").toLowerCase(),
      role,
      sectorId: role === "admin" ? null : s(f, "sectorId"),
      active: f.get("active") === "on",
      ...(password && { password: hashPassword(password) }), // blank on edit = keep current password
    };
    if (role === "sector" && !data.sectorId) throw new Error("Select a Sector / Mohalla");
    if (editing === admin.uid && (!data.active || role !== "admin")) throw new Error("You can't deactivate or demote your own account");
    await db.runTransaction(async (tx) => {
      const exists = (await tx.get(ref)).exists;
      if (!editing && exists) throw new Error(`Username ${username} is taken`);
      if (!editing && !password) throw new Error("Set a password");
      tx.set(ref, data, { merge: true });
      const { password: _, ...logged } = data;
      audit(tx, admin, editing ? "user.update" : "user.create", { uid: username, ...logged });
    });
    invalidate(`user:${username}`);
    return "/users"; // saved: popup closed
  });
}

// ── Households ──────────────────────────────────────────────────────────────

type HouseholdInput = Omit<Household, "id">;

/** Back to the Households page; Admin stays on the sector being worked on. */
const householdsUrl = (user: AppUser, f: FormData, back = "") => {
  const q = new URLSearchParams({ ...(user.role === "admin" && s(f, "sectorId") && { sector: s(f, "sectorId") }), ...(back && { back }) }).toString();
  return q ? `/households?${q}` : "/households";
};

/** HOF ID is the doc id: unique across all sectors. A HOF registered to another sector is never overwritten. */
// ── On/off switches in lists ────────────────────────────────────────────────

export async function setUserActive(f: FormData) {
  const admin = await requireAdmin();
  await run("/users", async () => {
    const id = s(f, "id");
    const on = s(f, "active") === "1";
    if (!USERNAME.test(id)) throw new Error("User not found");
    if (id === admin.uid && !on) throw new Error("You can't deactivate your own account");
    const ref = db.doc(`users/${id}`);
    await db.runTransaction(async (tx) => {
      if (!(await tx.get(ref)).exists) throw new Error("User not found");
      tx.update(ref, { active: on });
      audit(tx, admin, on ? "user.on" : "user.off", { uid: id });
    });
    invalidate(`user:${id}`);
  });
}

export async function setSectorActive(f: FormData) {
  const admin = await requireAdmin();
  await run("/venues?open=sectors", async () => {
    const id = s(f, "id");
    const on = s(f, "active") === "1";
    if (!(await getSectors()).some((x) => x.id === id)) throw new Error("Sector / Mohalla not found");
    await db.runTransaction(async (tx) => {
      tx.update(db.doc(`sectors/${id}`), { active: on });
      audit(tx, admin, on ? "sector.on" : "sector.off", { sectorId: id });
    });
    invalidate("sectors");
  });
}

/** WhatsApp consent switch on the households list. Sector users only for their own sector's households. */
export async function setHouseholdConsent(f: FormData) {
  const user = await requireUser();
  const back = s(f, "back");
  await run(back.startsWith("/households") ? back : "/households", async () => {
    const hof = s(f, "id");
    const on = s(f, "active") === "1";
    if (!HOF.test(hof)) throw new Error("Household not found");
    const ref = db.doc(`households/${hof}`);
    await db.runTransaction(async (tx) => {
      const h = (await tx.get(ref)).data() as Household | undefined;
      if (!h || (user.role !== "admin" && h.sectorId !== user.sectorId)) throw new Error("Household not found");
      tx.update(ref, { whatsappConsent: on });
      audit(tx, user, "household.consent", { hof, whatsappConsent: on });
    });
    invalidate("households:");
  });
}

async function upsertHousehold(user: AppUser, h: HouseholdInput) {
  if (!HOF.test(h.hof)) throw new Error(`HOF ID must be 8–10 digits (${h.hof || "blank"})`);
  if (!h.name) throw new Error(`Name missing for HOF ${h.hof}`);
  if (user.role !== "admin" && h.sectorId !== user.sectorId) throw new Error("Not your Sector / Mohalla");
  h.mobile = mobile10(h.mobile);
  const ref = db.doc(`households/${h.hof}`);
  await db.runTransaction(async (tx) => {
    const existing = (await tx.get(ref)).data() as Household | undefined;
    if (existing && existing.sectorId !== h.sectorId) throw new Error(`HOF ${h.hof} belongs to another Sector / Mohalla`);
    tx.set(ref, h);
    audit(tx, user, existing ? "household.update" : "household.create", { hof: h.hof });
  });
  invalidate("households:");
}

const householdFrom = (user: AppUser, f: FormData): HouseholdInput => ({
  hof: s(f, "hof"),
  name: s(f, "name"),
  mobile: s(f, "mobile"),
  address: s(f, "address"),
  sectorId: user.role === "admin" ? s(f, "sectorId") : user.sectorId!,
  whatsappConsent: f.get("whatsappConsent") === "on",
});

export async function saveHousehold(f: FormData) {
  const user = await requireUser();
  const back = s(f, "back");
  const list = householdsUrl(user, f, back);
  // On an error, reopen the popup the form was in (add, or edit of that household).
  const open = /^(add=1|edit=\d{8,10})$/.test(s(f, "open")) ? s(f, "open") : "";
  await run(open ? `${list}${list.includes("?") ? "&" : "?"}${open}` : list, async () => {
    const h = householdFrom(user, f);
    await upsertHousehold(user, h);
    // Came from the booking wizard: return there with the new household selected.
    if (/^\/book[/?]/.test(back)) return `${back}${back.includes("?") ? "&" : "?"}h=${h.hof}`;
    return list; // saved: back to the list, popup closed
  });
}

/** Rows were parsed and previewed in the browser; everything is validated again here. */
export async function importHouseholds(f: FormData) {
  const user = await requireUser();
  await run(householdsUrl(user, f), async () => {
    const rows = JSON.parse(s(f, "rows")) as Omit<HouseholdInput, "sectorId">[];
    const sectorId = user.role === "admin" ? s(f, "sectorId") : user.sectorId!;
    if (!sectorId) throw new Error("Select a Sector / Mohalla");
    const errors: string[] = [];
    // Copy known fields only: the posted JSON could carry extra keys that would otherwise be stored.
    const pick = (r: Record<string, unknown>) => ({ hof: String(r.hof ?? ""), name: String(r.name ?? ""), mobile: String(r.mobile ?? ""), address: String(r.address ?? ""), whatsappConsent: r.whatsappConsent === true });
    for (const r of rows) await upsertHousehold(user, { ...pick(r), sectorId }).catch((e) => errors.push((e as Error).message));
    throw new Error(`Imported ${rows.length - errors.length} of ${rows.length} rows${errors.length ? ` — ${errors.join("; ")}` : ""}`);
  });
}

// ── Admin: expenses ─────────────────────────────────────────────────────────

/** Create, or update when `id` is posted. On update the existing bill stays unless a new one is uploaded. */
export async function saveExpense(f: FormData) {
  const admin = await requireAdmin();
  const id = s(f, "id");
  const list = `/expenses?${new URLSearchParams({ month: s(f, "date") })}`;
  // On an error, reopen the popup the form was in.
  await run(`${list}&${id ? new URLSearchParams({ edit: id }) : "add=1"}`, async () => {
    const amount = n(f, "amount");
    if (!amount || amount <= 0) throw new Error("Enter the amount");
    if (!EXPENSE_CATEGORIES.includes(s(f, "category"))) throw new Error("Pick a category");
    if (!dateToIso(s(f, "date"))) throw new Error("Pick the expense date");
    const ref = id ? db.doc(`expenses/${id}`) : db.collection("expenses").doc();
    const bill = f.get("bill") as File | null;
    let billUrl: string | undefined;
    if (bill && bill.size) {
      if (!b2Enabled()) throw new Error("Bill upload needs the B2 keys in .env.local");
      // shortcut: same public B2 bucket as receipts; the path holds the random expense id, so it can't be guessed.
      billUrl = await uploadPublic(`bills/${ref.id}/${bill.name.replace(/[^\w.-]+/g, "_")}`, Buffer.from(await bill.arrayBuffer()), bill.type || "application/octet-stream");
    }
    const data = {
      date: s(f, "date"),
      venueId: s(f, "venueId"),
      category: s(f, "category"),
      amount,
      paidTo: s(f, "paidTo"),
      notes: s(f, "notes"),
      ...(billUrl && { billUrl, billName: bill!.name }),
      ...(id ? { updatedBy: admin.uid, updatedAt: new Date().toISOString() } : { createdBy: admin.uid, createdAt: new Date().toISOString() }),
    };
    await db.runTransaction(async (tx) => {
      if (id && !(await tx.get(ref)).exists) throw new Error("Expense not found");
      tx.set(ref, data, { merge: true });
      audit(tx, admin, id ? "expense.update" : "expense.create", { expenseId: ref.id, ...data });
    });
    return list; // saved: popup closed
  });
}

// shortcut: the uploaded bill file stays in B2 after delete (only the record goes). Upgrade: b2_delete_file_version.
export async function deleteExpense(f: FormData) {
  const admin = await requireAdmin();
  await run(`/expenses?month=${s(f, "month")}`, async () => {
    const ref = db.doc(`expenses/${s(f, "id")}`);
    await db.runTransaction(async (tx) => {
      const e = (await tx.get(ref)).data();
      if (!e) throw new Error("Expense not found");
      tx.delete(ref);
      audit(tx, admin, "expense.delete", { expenseId: ref.id, ...e }); // audit keeps the full record
    });
  });
}
