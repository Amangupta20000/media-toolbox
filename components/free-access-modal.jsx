"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Design2OverlayStyles } from "./design2-page.jsx";
import { Check, Copy, Gift, X } from "lucide-react";
import { FREE_ACCESS_ACTIVATION_DURATION_MS, FREE_ACCESS_CODE, FREE_ACCESS_EXPIRY_LABEL, hasActiveAuthorizedLicense } from "../lib/free-access.js";
import { PRODUCT_NAME } from "../lib/site-metadata.js";
import { pushAnalyticsEvent } from "../lib/analytics.js";

const SESSION_COOKIE = "media_toolbox_free_access_seen";
const SESSION_COOKIE_MAX_AGE_SECONDS = 30 * 60;

function hasSessionCookie() {
  return document.cookie.split(";").some((part) => part.trim().startsWith(`${SESSION_COOKIE}=`));
}

function markSessionCookie() {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${SESSION_COOKIE}=1; Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const input = document.createElement("textarea");
  input.value = value;
  input.setAttribute("readonly", "");
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.appendChild(input);
  input.select();
  const copied = document.execCommand("copy");
  input.remove();
  if (!copied) throw new Error("Copy is unavailable. Select the code and copy it manually.");
}

export function FreeAccessModal({ pathname, localAgentStatus }) {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const offerViewTrackedRef = useRef(false);
  const dialogRef = useRef(null);
  const previousFocusRef = useRef(null);
  const authorizedLicenseActive = hasActiveAuthorizedLicense(localAgentStatus);
  const localAgentStatusResolved = localAgentStatus !== null;

  useEffect(() => {
    const suppressedPath = ["/admin", "/license-admin", "/offers"].includes(pathname);
    if (!localAgentStatusResolved || authorizedLicenseActive || suppressedPath) {
      setVisible(false);
      return undefined;
    }
    const showOnScroll = () => {
      if (window.scrollY <= 0 || hasSessionCookie()) return;
      markSessionCookie();
      setVisible(true);
    };
    window.addEventListener("scroll", showOnScroll, { passive: true });
    // A browser can restore a previously scrolled position before the agent
    // status probe resolves. Treat that as the scroll trigger once eligibility
    // is known, without ever bypassing the cookie check.
    if (window.scrollY > 0) showOnScroll();
    return () => window.removeEventListener("scroll", showOnScroll);
  }, [authorizedLicenseActive, localAgentStatusResolved, pathname]);

  useEffect(() => {
    if (!visible) return undefined;
    const trackView = () => {
      if (offerViewTrackedRef.current) return;
      if (pushAnalyticsEvent("offer_viewed", { offer_id: "freeforall" })) offerViewTrackedRef.current = true;
    };
    trackView();
    const handleConsent = (event) => {
      if (event.detail?.value === "granted") trackView();
    };
    window.addEventListener("media-toolbox-analytics-consent", handleConsent);
    previousFocusRef.current = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFirstControl = () => dialogRef.current?.querySelector("button, a[href]")?.focus();
    const focusableSelector = "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex=\"-1\"])";
    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        setVisible(false);
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = [...dialogRef.current.querySelectorAll(focusableSelector)];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const frame = window.requestAnimationFrame(focusFirstControl);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("media-toolbox-analytics-consent", handleConsent);
      document.removeEventListener("keydown", closeOnEscape);
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      previousFocusRef.current?.focus?.();
    };
  }, [visible]);

  if (!visible || authorizedLicenseActive) return null;

  const close = () => setVisible(false);
  const copy = async () => {
    setCopyError("");
    try {
      await copyText(FREE_ACCESS_CODE);
      setCopied(true);
      // Redemption happens in the Local agent; the website only knows that
      // the visitor copied the public offer code.
      pushAnalyticsEvent("offer_redeemed", { offer_id: "freeforall", result: "code_copied" });
      window.setTimeout(() => setCopied(false), 2200);
    } catch (error) {
      setCopyError(error.message || "The code could not be copied.");
    }
  };

  const expiryText = FREE_ACCESS_EXPIRY_LABEL;
  return <><Design2OverlayStyles /><div className="free-access-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section ref={dialogRef} className="free-access-dialog design2-free-access-modal" role="dialog" aria-modal="true" aria-labelledby="free-access-title" aria-describedby="free-access-description">
      <button className="free-access-close" type="button" aria-label="Close launch offer" title="Close" onClick={close}><X size={18} /></button>
      <div className="free-access-icon"><Gift size={23} /></div>
      <span className="free-access-kicker">A launch thank-you <span className="free-access-celebration" aria-hidden="true">🎉</span></span>
      <h2 id="free-access-title">Try {PRODUCT_NAME} free until {expiryText}</h2>
      <p id="free-access-description">New here? Use our launch code to explore the toolbox on your desktop. No account is needed, and the Local agent keeps your files on your own computer.</p>
      <div className="free-access-code-row"><code>{FREE_ACCESS_CODE}</code><button className="primary-button" type="button" onClick={copy}>{copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Copied" : "Copy code"}</button></div>
      <p className="free-access-note">Each activation gives {FREE_ACCESS_ACTIVATION_DURATION_MS / (24 * 60 * 60 * 1000)} days. You can redeem the code unlimited times until {expiryText}.</p>
      {copyError && <p className="free-access-copy-error" role="status">{copyError}</p>}
      <div className="free-access-actions"><Link className="text-link" href="/local-agent" onClick={close}>Open Local agent setup</Link><button className="secondary-button" type="button" onClick={close}>Maybe later</button></div>
    </section>
  </div></>;
}
