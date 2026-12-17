"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

export function Toast({ children, className = "", toastKey = "", duration = 6000, role = "status", ariaLabel = "Dismiss notification" }) {
  const currentKey = String(toastKey);
  const [dismissedKey, setDismissedKey] = useState(null);

  useEffect(() => {
    setDismissedKey(null);
    if (!currentKey) return undefined;
    const timer = window.setTimeout(() => setDismissedKey(currentKey), duration);
    return () => window.clearTimeout(timer);
  }, [currentKey, duration]);

  if (dismissedKey === currentKey) return null;

  return <div className={`toast ${className}`.trim()} role={role} aria-live={role === "alert" ? "assertive" : "polite"}>
    {children}
    <button className="toast-dismiss" type="button" onClick={() => setDismissedKey(currentKey)} aria-label={ariaLabel} title={ariaLabel}><X size={16} /></button>
  </div>;
}
