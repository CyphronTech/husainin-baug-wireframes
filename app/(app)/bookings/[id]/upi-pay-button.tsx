"use client";

import { useState } from "react";

/** UPI apps cap a shared / gallery QR to this trust ID at under ₹2,000 per payment (seen Nov 2026): no Share above it. */
const SHARE_LIMIT = 2000;

/**
 * UPI QR for a booking (amount + booking number inside). Share sends the image to GPay / PhonePe (read as a scan);
 * Copy UPI ID copies it, then opens the phone's UPI app chooser (bare upi://pay link, no amount): if the app declines
 * the prefilled payee, the payer still has the ID to paste under "Pay to UPI ID".
 * editable: staff demo, amount can be changed (qrSrc?am=); the public pay page passes false.
 */
export function UpiPayButton({ qrSrc, pa, pn, amount, no, editable }: { qrSrc: string; pa: string; pn: string; amount: number; no: string; editable?: boolean }) {
  const [am, setAm] = useState(String(amount));
  const valid = Number(am) > 0 && Number(am) <= 100000;
  const pay = editable && valid ? Number(am) : amount;
  const src = pay === amount ? qrSrc : `${qrSrc}?am=${pay}`;
  const rs = `₹${pay.toLocaleString("en-IN")}`;
  const [msg, setMsg] = useState("");
  const canShare = pay < SHARE_LIMIT;

  const copy = () =>
    (navigator.clipboard?.writeText(pa) ?? Promise.reject()).then(() => true, () => false).then((ok) => {
      setMsg(ok ? `${pa} copied. In your UPI app pay ${rs} with note ${no}; if it asks, choose "Pay to UPI ID" and paste.` : `Pay ${rs} to UPI ID ${pa}, note ${no}.`);
      // Android shows its "Open with" list of UPI apps for upi:// links.
      location.href = `upi://pay?pa=${encodeURIComponent(pa).replace(/%40/g, "@")}&pn=${encodeURIComponent(pn)}&cu=INR`;
    });

  async function share() {
    setMsg("");
    try {
      const blob = await fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error("QR not available"))));
      const file = new File([blob], `hussaini-baug-${no}.png`, { type: "image/png" });
      if (!navigator.canShare?.({ files: [file] })) return setMsg("This browser can't share images. Use Copy UPI ID below.");
      await navigator.share({ files: [file], title: `Pay booking ${no}`, text: `Pay ${rs} for booking ${no}` });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setMsg(`Could not share (${(e as Error).message}). Use Copy UPI ID below.`);
    }
  }

  return (
    <div className="upi-pay">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="upi-qr" src={src} alt={`UPI QR to pay ${rs} for booking ${no}`} width={240} height={240} />
      <p className="muted m0 center">Scan with any UPI app. {rs} and note {no} are filled in.<br />UPI ID: {pa}</p>
      {canShare && (
        <>
          <button type="button" className="btn primary" onClick={share}>Share QR to UPI app</button>
          <span className="pay-or" aria-hidden="true">OR</span>
        </>
      )}
      <button type="button" className={canShare ? "btn" : "btn primary"} onClick={copy}>Copy UPI ID &amp; open UPI app</button>
      {msg && <p className="alert notice m0" role="status">{msg}</p>}
      {editable && (
        <details className="upi-amount">
          <summary>Change amount (testing)</summary>
          <label>Amount in QR (₹)<input inputMode="decimal" value={am} onChange={(e) => setAm(e.target.value)} aria-invalid={!valid} /></label>
          {!valid && <p className="alert warn m0">Enter an amount above ₹0. The QR keeps ₹{amount.toLocaleString("en-IN")}.</p>}
        </details>
      )}
    </div>
  );
}
