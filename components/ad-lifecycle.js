import { useCallback, useEffect, useRef, useState } from "react";

export const AD_REFRESH_INTERVAL_MS = 60_000;
export const AD_RENDER_TIMEOUT_MS = 15_000;
export const AD_LAZY_LOAD_VIEWPORTS = 3;

export function useAdLifecycle(enabled = true) {
  const slotRef = useRef(null);
  const [shouldRender, setShouldRender] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [status, setStatus] = useState("idle");
  const markLoaded = useCallback(() => setStatus("loaded"), []);
  const markLoading = useCallback(() => {
    setStatus("loading");
    setLoadAttempt((value) => value + 1);
  }, []);
  const markEmpty = useCallback(() => setStatus("empty"), []);

  useEffect(() => {
    if (!enabled) return undefined;

    const slot = slotRef.current;
    if (!slot) return undefined;

    let ready = false;
    let observer;
    const viewportHeight = () => window.innerHeight || document.documentElement.clientHeight || 0;
    const markReady = () => {
      if (ready) return;
      ready = true;
      setStatus("loading");
      setShouldRender(true);
      observer?.disconnect();
    };
    const checkPosition = () => {
      const rect = slot.getBoundingClientRect();
      const height = viewportHeight();
      // Pending/empty ad slots intentionally collapse to zero height. Their
      // position is still enough to decide whether they are within the lazy
      // loading window, so do not require a non-zero height here.
      if (!rect.width || !height) return;
      if (rect.top < height && rect.bottom > 0) {
        markReady();
      } else if (rect.top <= height * AD_LAZY_LOAD_VIEWPORTS && rect.bottom >= -height) {
        markReady();
      }
    };

    checkPosition();
    if (!ready && "IntersectionObserver" in window) {
      try {
        observer = new IntersectionObserver((entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          markReady();
        }, { rootMargin: `${Math.max(1, Math.ceil(viewportHeight() * AD_LAZY_LOAD_VIEWPORTS))}px 0px` });
        observer.observe(slot);
      } catch {
        // Some embedded/mobile browsers can expose IntersectionObserver but
        // reject its options. Scroll/resize checks below remain a safe fallback.
        observer = undefined;
      }
    }
    window.addEventListener("scroll", checkPosition, { passive: true });
    window.addEventListener("resize", checkPosition);

    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", checkPosition);
      window.removeEventListener("resize", checkPosition);
    };
  }, [enabled]);

  useEffect(() => {
    if (!shouldRender || status !== "loading") return undefined;
    const timeout = window.setTimeout(() => setStatus((current) => current === "loading" ? "empty" : current), AD_RENDER_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [loadAttempt, refreshToken, shouldRender, status]);

  useEffect(() => {
    if (!shouldRender) return undefined;

    const refreshIfInViewport = () => {
      const slot = slotRef.current;
      if (!slot) return;
      const rect = slot.getBoundingClientRect();
      const height = window.innerHeight || document.documentElement.clientHeight || 0;
      if (rect.bottom >= 0 && rect.top <= height) {
        setStatus("loading");
        setRefreshToken((value) => value + 1);
      }
    };
    const timer = window.setInterval(refreshIfInViewport, AD_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [shouldRender]);

  return {
    slotRef,
    shouldRender,
    // The lifecycle mounts the iframe up to three viewports ahead. This keeps
    // lazy slots reliable when mobile browsers jump between sections instead
    // of scrolling through every intermediate position.
    // Start it immediately then; native iframe lazy loading would add a second,
    // browser-dependent delay after our own lazy-load gate.
    refreshToken,
    status,
    markLoading,
    markLoaded,
    markEmpty,
  };
}
