import "./globals.css";

export const metadata = { title: "Hussaini Baug · Hall & Room Booking", description: "Hall and room booking for Hussaini Baug: availability, bookings, payments and receipts." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Table row height chosen in lib/density.tsx, applied before paint. */}
        <script dangerouslySetInnerHTML={{ __html: "try{document.documentElement.dataset.density=localStorage.density||''}catch(e){}" }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
