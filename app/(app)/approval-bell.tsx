"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { pendingApprovals } from "@/app/actions";
import { Icon } from "@/lib/icons";

type Pending = { count: number; dates: string[] };
const HREF = "/my-bookings?status=Awaiting+approval";
const SHOW_MS = 5000;

/** Admin top bar: UPI payments waiting for approval. The layout persists across navigation, so re-check on each page change and every minute.
 *  Right after sign-in (?welcome=1) a toast names the dates for 5 s, then flies into the bell unless Admin clicks it. */
export function ApprovalBell({ initial }: { initial: Pending }) {
  const [p, setP] = useState(initial);
  const [toast, setToast] = useState(false);
  const path = usePathname();
  const bell = useRef<HTMLAnchorElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const check = () => pendingApprovals().then(setP, () => {});
    check();
    const t = setInterval(check, 60_000);
    return () => clearInterval(t);
  }, [path]);

  useEffect(() => {
    const url = new URL(location.href);
    if (!url.searchParams.has("welcome")) return;
    url.searchParams.delete("welcome");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    if (initial.count) setToast(true);
  }, [initial.count]);

  useEffect(() => {
    if (toast) start();
    return () => clearTimeout(timer.current);
  }, [toast]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => { clearTimeout(timer.current); timer.current = setTimeout(fly, SHOW_MS); };
  const pause = () => clearTimeout(timer.current);

  /** Shrink the toast into the bell, then give the bell a little ring. Reduced motion: just fade out. */
  function fly() {
    const el = box.current, b = bell.current;
    if (!el) return setToast(false);
    if (!b || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200 }).onfinish = () => setToast(false);
      return;
    }
    const from = el.getBoundingClientRect(), to = b.getBoundingClientRect();
    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height / 2 - (from.top + from.height / 2);
    el.animate(
      [{ transform: "none", opacity: 1 }, { transform: `translate(${dx * 0.6}px, ${dy * 0.6}px) scale(0.5)`, opacity: 0.9, offset: 0.6 }, { transform: `translate(${dx}px, ${dy}px) scale(0.05)`, opacity: 0 }],
      { duration: 650, easing: "cubic-bezier(0.55, 0, 0.75, 0.2)", fill: "forwards" },
    ).onfinish = () => {
      setToast(false);
      b.animate([{ transform: "scale(1)" }, { transform: "scale(1.18) rotate(-12deg)" }, { transform: "scale(1.1) rotate(10deg)" }, { transform: "scale(1) rotate(0)" }], { duration: 450, easing: "ease-out" });
    };
  }

  const label = `${p.count} payment${p.count > 1 ? "s" : ""} to approve`;
  const shown = p.dates.slice(0, 3).join(", ") + (p.dates.length > 3 ? ` and ${p.dates.length - 3} more` : "");
  return (
    <>
      <span className="sr-only" role="status" aria-atomic="true">{p.count ? label : ""}</span>
      {p.count > 0 && (
        <Link ref={bell} href={HREF} className="bell" aria-label={label} title={label}>
          <Icon name="bell" size={20} />
          <span className="bell-count" aria-hidden="true">{p.count > 99 ? "99+" : p.count}</span>
        </Link>
      )}
      {toast && p.count > 0 && (
        <div ref={box} className="approval-toast" role="region" aria-label="Approvals pending" onMouseEnter={pause} onMouseLeave={start} onFocus={pause} onBlur={start}>
          <span className="approval-toast-icon" aria-hidden="true"><Icon name="bell" size={20} /></span>
          <div>
            <b>{label}</b>
            <p>For {shown}</p>
            <Link href={HREF} className="btn primary" onClick={() => setToast(false)}>Review</Link>
          </div>
          <button type="button" className="approval-toast-x" aria-label="Dismiss" onClick={fly}><Icon name="x" size={16} /></button>
        </div>
      )}
    </>
  );
}
