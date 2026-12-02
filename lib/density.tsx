"use client";

import { useEffect, useState } from "react";

const MODES = [["compact", "Compact"], ["", "Default"], ["comfortable", "Comfortable"]] as const;
type Mode = (typeof MODES)[number][0];

/** Table row height: compact 40, default 48, comfortable 56 (globals.css --row-h). One setting for every table, kept in localStorage;
 *  app/layout.tsx applies it before first paint so rows don't jump. */
export function Density() {
  const [mode, setMode] = useState<Mode>("");
  useEffect(() => setMode((document.documentElement.dataset.density ?? "") as Mode), []);
  const pick = (m: Mode) => {
    setMode(m);
    document.documentElement.dataset.density = m;
    try { localStorage.density = m; } catch {}
  };
  return (
    <div className="seg" role="group" aria-label="Row height">
      {MODES.map(([m, label]) => (
        <button key={label} type="button" aria-pressed={mode === m} onClick={() => pick(m)}>{label}</button>
      ))}
    </div>
  );
}
