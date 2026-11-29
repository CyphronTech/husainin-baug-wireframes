/** Trust UPI account, from its RBL Bank merchant QR. Env overrides for another account. */
export const UPI = {
  pa: process.env.UPI_VPA || "HUSAINIBAUG@rbl",
  pn: process.env.UPI_NAME || "HUSAINI BAUG",
  mc: process.env.UPI_MC ?? "8661",
};

/**
 * Payload for a booking's QR: the trust QR plus amount, with the booking number (BK-0007) as the payment note.
 * Tested Nov 2026: GPay accepts am + tn on this merchant QR when scanned (not when opened as a web link).
 */
export function upiUri(amount: number, no: string) {
  const q: [string, string][] = [["pa", UPI.pa], ["pn", UPI.pn], ...(UPI.mc ? [["mc", UPI.mc] as [string, string]] : []), ["am", amount.toFixed(2)], ["cu", "INR"], ["tn", no]];
  // keep @ raw, as in the bank's own QR
  return "upi://pay?" + q.map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%40/g, "@")}`).join("&");
}
