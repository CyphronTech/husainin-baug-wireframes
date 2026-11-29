"use client";

import { useState } from "react";

// Launch the app itself (no payment link: web upi:// links get declined). Android only; Chrome sends to Play Store if missing.
const APPS = [
  ["GPay", "com.google.android.apps.nbu.paisa.user"],
  ["PhonePe", "com.phonepe.app"],
  ["Paytm", "net.one97.paytm"],
] as const;
const launch = (pkg: string) => `intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${pkg};end`;

/**
 * UPI QR for a booking (amount + booking number inside). Share sends the image to GPay / PhonePe (read as a scan);
 * Copy UPI ID then offers the UPI apps, for apps that can't take a shared image (Paytm).
 * editable: staff demo, amount can be changed (qrSrc?am=); the public pay page passes false.
 */
export function UpiPayButton({ qrSrc, pa, amount, no, editable }: { qrSrc: string; pa: string; amount: number; no: string; editable?: boolean }) {
  const [am, setAm] = useState(String(amount));
  const valid = Number(am) > 0 && Number(am) <= 100000;
  const pay = editable && valid ? Number(am) : amount;
  const src = pay === amount ? qrSrc : `${qrSrc}?am=${pay}`;
  const rs = `₹${pay.toLocaleString("en-IN")}`;
  const [msg, setMsg] = useState("");
  const [apps, setApps] = useState(false);

  const copy = () =>
    (navigator.clipboard?.writeText(pa) ?? Promise.reject()).then(() => true, () => false).then((ok) => {
      setApps(true); // offer the apps even if copying failed: the ID is in the message to type
      setMsg(ok ? `${pa} copied. Open your UPI app, choose "Pay to UPI ID", paste, pay ${rs}, note ${no}.` : `Pay ${rs} to UPI ID ${pa}, note ${no}.`);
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
      <button type="button" className="btn primary" onClick={share}>Share QR to UPI app</button>
      <span className="pay-or" aria-hidden="true">OR</span>
      <button type="button" className="btn" onClick={copy}>Copy UPI ID</button>
      {apps && (
        <div className="upi-apps" role="group" aria-label="Open a UPI app">
          {APPS.map(([name, pkg]) => <a key={pkg} className="btn" href={launch(pkg)}>{name}</a>)}
        </div>
      )}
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
