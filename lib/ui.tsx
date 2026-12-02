import { Fragment, type ComponentProps, type ReactNode } from "react";
import { Icon, type IconName } from "@/lib/icons";

/** Native details/summary: keyboard and screen-reader support built in, works in server components. */
export const Collapsible = ({ title, className = "", children, ...props }: { title: ReactNode } & Omit<ComponentProps<"details">, "title">) => (
  <details className={`collapsible ${className}`} {...props}>
    <summary>{title}</summary>
    {children}
  </details>
);

export function Msg({ msg }: { msg?: string }) {
  return msg ? <p className="alert notice" role="status">{msg}</p> : null;
}

const OK = ["confirmed", "paid", "approved", "active"];
const WARN = ["on hold", "pending", "awaiting", "awaiting approval", "cancellation requested", "refund due"];
const BAD = ["cancelled", "payment rejected", "rejected", "failed"];
/** Shorter words on the pill only; filters and links keep the full status. */
const SHORT: Record<string, string> = { "payment rejected": "Rejected", "awaiting approval": "Awaiting" };
const ICON: Record<string, IconName> = { "refund due": "wallet", "cancellation requested": "x", completed: "check" };
/** Tone comes from the status word; anything unlisted (expired, completed, …) is muted. Icon + word + tint, like the row action pills. */
export const Badge = ({ s }: { s: string }) => {
  const k = s.toLowerCase();
  const tone = OK.includes(k) ? "ok" : WARN.includes(k) ? "warn" : BAD.includes(k) ? "bad" : "muted";
  const icon = ICON[k] ?? ({ ok: "check", warn: "clock", bad: "x", muted: "clock" } as const)[tone];
  const text = SHORT[k] ?? s[0].toUpperCase() + s.slice(1);
  return <span className={`badge ${tone}`} title={text !== s ? s : undefined}><Icon name={icon} size={14} />{text}</span>;
};
export type SP = Promise<Record<string, string | undefined>>;

const STEPS = ["Household", "Date & halls"];
export const Steps = ({ on }: { on: number }) => (
  <div className="card steps">
    {STEPS.map((label, i) => (
      <Fragment key={label}>{i > 0 && <i />}<span data-n={i + 1} className={i + 1 < on ? "done" : i + 1 === on ? "on" : ""}>{label}</span></Fragment>
    ))}
  </div>
);
