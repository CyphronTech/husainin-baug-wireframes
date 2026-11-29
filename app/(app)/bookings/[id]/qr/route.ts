import QRCode from "qrcode";
import { getBooking } from "@/lib/booking";
import { getUser } from "@/lib/session";
import { upiUri } from "@/lib/upi";

const notFound = () => new Response("Not found", { status: 404 });

/**
 * PNG UPI QR for one booking: amount + booking number baked in. Same access as the booking page.
 * ?am= overrides the amount (demo: lets testers pay a small amount).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUser();
  if (!user) return notFound();
  const b = await getBooking((await params).id);
  if (!b || (user.role !== "admin" && b.sectorId !== user.sectorId)) return notFound();

  const raw = new URL(req.url).searchParams.get("am");
  const amount = raw === null ? b.amount : Number(raw);
  if (!(amount > 0 && amount <= 100000)) return new Response("Bad amount", { status: 400 });

  const png = await QRCode.toBuffer(upiUri(amount, b.no), { errorCorrectionLevel: "M", margin: 4, width: 800 });
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" },
  });
}
