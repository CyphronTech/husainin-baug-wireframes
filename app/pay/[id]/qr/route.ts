import QRCode from "qrcode";
import { getBooking } from "@/lib/booking";
import { upiUri } from "@/lib/upi";

/** Public UPI QR for the pay page: booking amount only (no ?am= override), and only while the booking is unpaid. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const b = /^[\w-]{10,40}$/.test(id) ? await getBooking(id) : null;
  if (!b || b.status !== "pending") return new Response("Not found", { status: 404 });
  const png = await QRCode.toBuffer(upiUri(b.amount, b.no), { errorCorrectionLevel: "M", margin: 4, width: 800 });
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" },
  });
}
