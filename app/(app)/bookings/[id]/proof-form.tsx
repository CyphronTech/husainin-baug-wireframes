import { Icon } from "@/lib/icons";
import { Submit } from "@/lib/submit";
import { fileHref } from "@/lib/b2";
import type { Booking } from "@/lib/types";
import { payOnline } from "@/app/actions";
import { mockPayments } from "@/lib/razorpay";

/** Card / net banking via Razorpay (auto-confirmed by its webhook). Disabled while Razorpay is mocked: mock checkout pays for free. */
export function PayOnline({ id, from }: { id: string; from: "staff" | "public" }) {
  if (mockPayments)
    return (
      <>
        <span className="pay-or" aria-hidden="true">OR</span>
        <div className="pay-online">
          <button type="button" className="btn" disabled>Pay by card / net banking</button>
          <span className="muted">Coming soon. Please pay by UPI for now.</span>
        </div>
      </>
    );
  return (
    <>
      <span className="pay-or" aria-hidden="true">OR</span>
      <form action={payOnline} className="pay-online">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="from" value={from} />
        <Submit className="btn btn-icon">Pay by card / net banking</Submit>
        <span className="muted">Debit card, credit card, net banking. Confirmed automatically, no proof needed.</span>
      </form>
    </>
  );
}

/** UPI payment proof: 12-digit UTR or screenshot, at least one (checked server-side). Staff page and public pay page. */
export function ProofForm({ id, action, label = "Send for approval" }: { id: string; action: (f: FormData) => Promise<void>; label?: string }) {
  return (
    <form action={action} className="stack">
      <input type="hidden" name="id" value={id} />
      <label>UTR / UPI Ref No. (12 digits)
        <input name="utr" inputMode="numeric" pattern="\s*\d{12}\s*" maxLength={16} autoComplete="off" placeholder="e.g. 431298765012" />
      </label>
      <span className="pay-or" aria-hidden="true">OR</span>
      <label>Payment screenshot<input type="file" name="proof" accept="image/*" /></label>
      <Submit className="btn primary btn-icon"><Icon name="check" />{label}</Submit>
    </form>
  );
}

export function ProofView({ proof }: { proof: NonNullable<Booking["proof"]> }) {
  return (
    <>
      {proof.utr && <p className="m0">UTR <b className="mono">{proof.utr}</b></p>}
      {proof.url && (
        <a href={fileHref(proof.url)} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="proof-img" src={fileHref(proof.url)} alt="Payment screenshot" />
        </a>
      )}
    </>
  );
}
