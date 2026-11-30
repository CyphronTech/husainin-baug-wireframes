import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { submitPaymentProofPublic } from "@/app/actions";
import { UpiPayButton } from "@/app/(app)/bookings/[id]/upi-pay-button";
import { PayOnline, ProofForm } from "@/app/(app)/bookings/[id]/proof-form";
import { getBooking } from "@/lib/booking";
import { displayStatus, fmt, inr } from "@/lib/format";
import { Msg, type SP } from "@/lib/ui";
import { UPI } from "@/lib/upi";

export const metadata: Metadata = { title: "Pay booking · Hussaini Baug", robots: { index: false, follow: false } };

const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

/**
 * Public pay page, sent on WhatsApp: no login. The URL holds the random Firestore doc id (not BK-xxxx), so it can't be
 * guessed (same as /r/{id}). Shows only what the household needs; proof goes to Admin for approval.
 */
export default async function PayPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp, { summary }] = await Promise.all([params, searchParams, fmt()]);
  const b = /^[\w-]{10,40}$/.test(id) ? await getBooking(id) : null;
  if (!b) notFound();
  const status = displayStatus(b);

  return (
    <main className="page-narrow">
      <div className="card stack">
        <div>
          <h1 className="m0">Hussaini Baug</h1>
          <p className="muted m0">Booking {b.no} · {b.household.name}</p>
        </div>
        <p className="m0">{summary(b.items)}<br /><b>{inr(b.amount)}</b></p>
        <Msg msg={sp.msg} />

        {status === "On hold" && (
          <>
            <section className="pay-step">
              <h3 className="m0"><span className="pay-n">1</span>Pay {inr(b.amount)} by UPI</h3>
              <UpiPayButton qrSrc={`/pay/${id}/qr`} pa={UPI.pa} pn={UPI.pn} amount={b.amount} no={b.no} />
              <PayOnline id={id} from="public" />
            </section>
            <section className="pay-step">
              <h3 className="m0"><span className="pay-n">2</span>Paid by UPI? Send proof</h3>
              <ProofForm id={id} action={submitPaymentProofPublic} />
            </section>
            <p className="muted m0">Please pay before {hm(b.holdUntil)}. After that the venue is released.</p>
          </>
        )}
        {status === "Awaiting approval" && <p className="alert info m0">Payment details received. Your booking is done. The office will send the confirmation and receipt on WhatsApp within {process.env.PAYMENT_CONFIRM_WITHIN || "24 hours"}.</p>}
        {b.status === "confirmed" && <p className="alert notice m0">Paid and confirmed. <Link href={`/r/${id}`}>View receipt</Link></p>}
        {status === "Expired" && <p className="alert warn m0">This booking hold has expired. Please contact the office.</p>}
        {b.status === "cancelled" && <p className="alert warn m0">This booking is cancelled{b.rejectReason ? `: ${b.rejectReason}` : ""}. Please contact the office.</p>}
      </div>
    </main>
  );
}
