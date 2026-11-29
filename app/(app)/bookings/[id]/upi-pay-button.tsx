"use client";

import { useState } from "react";

/**
 * UPI QR for this booking: amount and "Booking <no>" are inside the QR, so the payer only confirms in the app.
 * Share sends the QR image to GPay / PhonePe (they read it as a scan; web upi:// links get declined).
 * Demo for now: the amount is editable so testers can pay a small amount.
 */
export function UpiPayButton({ id, pa, amount, no }: { id: string; pa: string; amount: number; no: string }) {
  const [am, setAm] = useState(String(amount));
  const n = Number(am);
  const valid = n > 0 && n <= 100000;
  const pay = valid ? n : amount;
  const src = `/bookings/${id}/qr${pay === amount ? "" : `?am=${pay}`}`;
  const [shareMsg, setShareMsg] = useState("");

  async function shareQr() {
    setShareMsg("");
    // Copy first, inside the tap: apps that can't take a shared image (e.g. Paytm) can still pay to the pasted UPI ID.
    const copied = await navigator.clipboard?.writeText(pa).then(() => true, () => false);
    const fallback = copied ? `UPI ID ${pa} copied. If your app can't scan the shared QR, open it, choose "Pay to UPI ID", paste, and pay ₹${pay.toLocaleString("en-IN")} with note ${no}.` : `If your app can't scan the shared QR, pay ₹${pay.toLocaleString("en-IN")} to UPI ID ${pa}.`;
    try {
      const blob = await fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error("QR image missing"))));
      const file = new File([blob], `hussaini-baug-${no}.png`, { type: "image/png" });
      if (!navigator.canShare?.({ files: [file] })) {
        setShareMsg(`This browser can't share images. ${fallback}`);
        return;
      }
      setShareMsg(fallback);
      await navigator.share({ files: [file], title: `Pay booking ${no}`, text: `Pay ₹${pay.toLocaleString("en-IN")} for booking ${no}` });
    } catch (e) {
      setShareMsg((e as Error).name === "AbortError" ? fallback : `Could not share. ${fallback}`);
    }
  }

  return (
    <div className="stack">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="upi-qr" src={src} alt={`UPI QR to pay ₹${pay.toLocaleString("en-IN")} for booking ${no}`} width={240} height={240} />
      <label>Amount in QR (₹)
        <input inputMode="decimal" value={am} onChange={(e) => setAm(e.target.value)} aria-invalid={!valid} />
      </label>
      {!valid && <p className="alert warn m0">Enter an amount above ₹0. The QR still shows ₹{amount.toLocaleString("en-IN")}.</p>}
      <button type="button" className="btn primary" onClick={shareQr}>Share QR to UPI app</button>
      <button type="button" className="btn" onClick={() => navigator.clipboard.writeText(pa).then(() => setShareMsg(`Copied ${pa}. Paste it in your UPI app under "Pay to UPI ID".`), () => setShareMsg(`Could not copy. UPI ID: ${pa}`))}>Copy UPI ID ({pa})</button>
      <p className="muted m0">Scan the QR, or share it to Google Pay / PhonePe. Amount and booking number are filled in.</p>
      {shareMsg && <p className="alert warn m0" role="status">{shareMsg}</p>}
    </div>
  );
}
