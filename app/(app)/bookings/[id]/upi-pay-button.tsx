"use client";

import { useState } from "react";

/**
 * One-tap UPI: opens the phone's UPI app with the trust's UPI ID filled in.
 * Demo for now: the amount is editable (blank = payer types it in the app) so testers can try small amounts.
 * Phones only; on desktop the QR above is the way to pay.
 */
export function UpiPayButton({ pa, pn, mc, amount, no }: { pa: string; pn: string; mc: string; amount: number; no: string }) {
  const [am, setAm] = useState(String(amount));
  const n = Number(am);
  const valid = am.trim() === "" || (n > 0 && n <= 100000);
  const q = [["pa", pa], ["pn", pn], ...(mc ? [["mc", mc]] : []), ...(am.trim() && valid ? [["am", n.toFixed(2)]] : []), ["cu", "INR"], ["tn", `Booking ${no}`]];
  const href = "upi://pay?" + q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  const [shareMsg, setShareMsg] = useState("");

  // Shares the trust QR image: the UPI app reads it as a scan, which works where web links get declined.
  async function shareQr() {
    setShareMsg("");
    // Copy first, inside the tap: apps that can't take a shared image (e.g. Paytm) can still pay to the pasted UPI ID.
    const copied = await navigator.clipboard?.writeText(pa).then(() => true, () => false);
    const fallback = copied ? `UPI ID ${pa} copied. If your app can't scan the shared QR, open it, choose "Pay to UPI ID" and paste.` : `If your app can't scan the shared QR, pay to UPI ID ${pa}.`;
    try {
      const blob = await fetch("/upi-qr.jpg").then((r) => (r.ok ? r.blob() : Promise.reject(new Error("QR image missing"))));
      const file = new File([blob], "hussaini-baug-upi-qr.jpg", { type: blob.type || "image/jpeg" });
      if (!navigator.canShare?.({ files: [file] })) {
        setShareMsg(`This browser can't share images. ${fallback}`);
        return;
      }
      setShareMsg(fallback);
      await navigator.share({ files: [file], title: `Pay booking ${no}`, text: `Pay ₹${amount.toLocaleString("en-IN")} for booking ${no}` });
    } catch (e) {
      setShareMsg((e as Error).name === "AbortError" ? fallback : `Could not share. ${fallback}`);
    }
  }

  return (
    <div className="stack">
      <label>Amount to pay (₹), blank = enter in the UPI app
        <input inputMode="decimal" value={am} onChange={(e) => setAm(e.target.value)} aria-invalid={!valid} />
      </label>
      {/* noreferrer: don't tell the UPI app which page opened it (same as sites where this works) */}
      <a className="btn primary" href={valid ? href : undefined} rel="noreferrer" aria-disabled={!valid}>
        Pay {am.trim() && valid ? `₹${n.toLocaleString("en-IN")}` : ""} with UPI app
      </a>
      {!valid && <p className="alert warn m0">Enter an amount above ₹0, or leave it blank.</p>}
      <button type="button" className="btn" onClick={shareQr}>Share QR to UPI app</button>
      <button type="button" className="btn" onClick={() => navigator.clipboard.writeText(pa).then(() => setShareMsg(`Copied ${pa}. Paste it in your UPI app under "Pay to UPI ID".`), () => setShareMsg(`Could not copy. UPI ID: ${pa}`))}>Copy UPI ID ({pa})</button>
      <p className="muted m0">Pick Google Pay, PhonePe or Paytm from the share sheet and type ₹{amount.toLocaleString("en-IN")} there. The UPI ID is also copied, for apps that can't scan a shared QR.</p>
      {shareMsg && <p className="alert warn m0" role="status">{shareMsg}</p>}
      <p className="muted m0">Phone only. Opens Google Pay, PhonePe or Paytm with {pa} filled in.</p>
    </div>
  );
}
