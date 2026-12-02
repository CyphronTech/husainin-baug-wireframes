import { Icon } from "@/lib/icons";
import Link from "next/link";
import { datesBetween, isLive } from "@/lib/booking";
import { getVenues, rows } from "@/lib/data";
import { db } from "@/lib/firebase-admin";
import { addDays } from "@/lib/calendar";
import { displayStatus, fmt, inr, istMidnight, slotSummary, today } from "@/lib/format";
import { requireUser } from "@/lib/session";
import type { Block, Booking, Lock } from "@/lib/types";
import { Badge, Collapsible, type SP } from "@/lib/ui";
import { Availability, availabilityData, weekStart } from "./availability";
import { SectorDashboard } from "./sector-dashboard";

export default async function Dashboard({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const avail = availabilityData(sp); // calendar reads run alongside this page's own reads
  const [user, { dmy, monthStart: monthOf, monthLabel }] = await Promise.all([requireUser(), fmt()]);
  if (user.role !== "admin") return <SectorDashboard user={user} sp={sp} avail={avail} />;

  const t = today();
  const monthStart = t.slice(0, 8) + "01";
  const monthDays = datesBetween(monthStart, new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7), 0)).toISOString().slice(0, 10));
  const in7 = addDays(t, 6);

  const [venues, monthLocks, upcomingLocks, paid, blocks, toApprove, toCancel] = await Promise.all([
    getVenues(),
    db.collection("locks").where("date", ">=", monthStart).where("date", "<=", monthDays.at(-1)).get(),
    db.collection("locks").where("date", ">=", t).where("date", "<=", in7).get(),
    db.collection("bookings").where("payment.paidAt", ">=", istMidnight(monthStart)).get(),
    db.collection("blocks").where("to", ">=", t).get(),
    db.collection("bookings").where("awaitingApproval", "==", true).get(),
    db.collection("bookings").where("cancelRequested", "==", true).get(),
  ]);

  const ml = monthLocks.docs.map((d) => d.data() as Lock).filter((l) => l.kind === "booking" && isLive(l));
  const ul = upcomingLocks.docs.map((d) => d.data() as Lock).filter((l) => l.kind === "booking" && isLive(l));
  const upcomingIds = [...new Set(ul.map((l) => l.refId))];
  // Admin to-do: UPI payments to approve and cancellation requests to decide, soonest event first.
  const actions = [...rows<Booking>(toApprove), ...rows<Booking>(toCancel)].sort((a, b) => a.items[0].date.localeCompare(b.items[0].date));
  const collected = rows<Booking>(paid).filter((b) => b.status === "confirmed").reduce((s, b) => s + b.amount, 0);
  // Miqaat list follows the month picked in the calendar above (Misri or English month, per the user).
  const shownMonth = monthOf(weekStart(sp));
  const nextMonth = monthOf(shownMonth, 1);
  const miqaats = rows<Block>(blocks)
    .filter((b) => b.kind === "miqaat" && b.from < nextMonth && b.to >= shownMonth)
    .sort((a, b) => a.from.localeCompare(b.from));
  const vName = (id: string) => venues.find((v) => v.id === id)?.name ?? id;
  const occ = venues.filter((v) => v.active).map((v) => ({ v, pct: Math.round((ml.filter((l) => l.venueId === v.id).length / (monthDays.length * (v.type === "hall" ? 2 : 1))) * 100) }));
  const busiest = occ.reduce<(typeof occ)[number] | undefined>((a, o) => (!a || o.pct > a.pct ? o : a), undefined);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  // Order of operations: 1 act on what waits for you, 2 see what is coming, 3 check free dates, 4 reference (folded).
  return (
    <>
      <div className="top"><div><h1 className="m0">Admin dashboard</h1><p className="muted m0">{dmy(t)}</p></div></div>

      <section className="card todo" aria-labelledby="todo-h">
        <div className="card-head">
          <h2 id="todo-h">Action required{actions.length > 0 && <span className="count">{actions.length}</span>}</h2>
          {actions.length > 0 && <span className="muted">{plural(toApprove.size, "payment")} to approve · {plural(toCancel.size, "cancellation")} to decide</span>}
        </div>
        {actions.length ? (
          <table>
            <thead><tr><th>Date &amp; slot</th><th>Venue</th><th>Household</th><th>Sector / Mohalla</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {actions.map((b) => {
                const venuesTxt = [...new Set(b.items.map((i) => i.venueName))].join(", ");
                return (
                  <tr key={b.id}>
                    <td><span className="nowrap">{dmy(b.items[0].date)}</span><span className="sub">{slotSummary(b.items)}</span></td>
                    <td><span className="truncate" title={venuesTxt}>{venuesTxt}</span></td>
                    <td><span className="truncate" title={b.household.name}>{b.household.name}</span><span className="sub">HOF {b.household.hof}</span></td>
                    <td>{b.sectorName}</td>
                    <td><Badge s={displayStatus(b)} /></td>
                    <td className="acts"><span className="row-acts"><Link className="act look" href={b.cancelRequested ? `/bookings/${b.id}/cancel` : `/bookings/${b.id}`} aria-label={`Review ${b.no}`}><Icon name="check" size={16} />Review</Link></span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <p className="all-clear"><span><Icon name="check" /></span>All clear. Nothing needs your action.</p>}
      </section>

      <div className="kpis mb-5">
        <div className="card kpi"><div className="muted">Upcoming events · next 7 days</div><div className="stat">{upcomingIds.length}</div></div>
        <div className="card kpi"><div className="muted">Bookings this month</div><div className="stat">{new Set(ml.map((l) => l.refId)).size}</div></div>
        <Link className="card kpi kpi-link" href="/payments"><div className="muted">Collections this month</div><div className="stat">{inr(collected)}</div><Icon name="next" size={18} /></Link>
      </div>

      <Availability sp={sp} data={avail} />

      <section className="card folds" aria-label="More details">
        <Collapsible title={<><h3>Miqaat blocks · {monthLabel(shownMonth)}</h3><span className="badge muted">{miqaats.length}</span></>}>
          {miqaats.length ? (
            <table>
              <thead><tr><th>Miqaat</th><th>Dates</th><th>Venues blocked</th></tr></thead>
              <tbody>{miqaats.map((m) => <tr key={m.id}><td>{m.name}</td><td className="nowrap">{dmy(m.from)}{m.to !== m.from && ` – ${dmy(m.to)}`}</td><td>{m.venueIds.map(vName).join(", ")}</td></tr>)}</tbody>
            </table>
          ) : <p className="muted">No Miqaat blocks in this month.</p>}
          <p><Link href="/miqaats">Manage Miqaat details</Link></p>
        </Collapsible>
        <Collapsible title={<><h3>Occupancy this month</h3>{busiest && <span className="muted">Busiest: {busiest.v.name} {busiest.pct}%</span>}</>}>
          {occ.map(({ v, pct }) => (
            <div key={v.id} className="occ">
              <span>{v.name}</span>
              <div className="bar"><i style={{ width: `${pct}%` }} /></div>
              <span className="muted">{pct}%</span>
            </div>
          ))}
        </Collapsible>
        <Collapsible title={<h3>Shortcuts</h3>}>
          <div className="row">
            <Link className="btn btn-icon" href="/venues?open=block#block"><Icon name="calendarPlus" />Block dates</Link>
            <Link className="btn btn-icon" href="/users"><Icon name="userPlus" />Add user</Link>
            <Link className="btn btn-icon" href="/payments"><Icon name="wallet" />Payments</Link>
          </div>
        </Collapsible>
      </section>
    </>
  );
}
