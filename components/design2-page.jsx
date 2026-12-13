import React from "react";

/**
 * Design 2 is intentionally scoped to secondary pages. The shared shell still
 * owns the page structure, while this layer gives public/support content the
 * same dark, warm, high-contrast visual language as the redesigned workspace.
 */
export function Design2PageStyles() {
  return <style jsx global>{`
    :root {
      --design2-ink: #f4efe4;
      --design2-muted: #bbb8ad;
      --design2-gold: #d8b46f;
      --design2-lime: #efff4f;
      --design2-mint: #9ed6bd;
      --design2-deep: #101513;
      --design2-surface: #1d211e;
      --design2-surface-raised: #272b27;
      --design2-border: rgba(216, 180, 111, 0.38);
      --design2-border-soft: rgba(244, 239, 228, 0.18);
    }

    .app-shell:has(.design2-page) {
      color: var(--design2-ink) !important;
      background: #0b1719 !important;
    }

    .app-shell:has(.design2-page) .content-wrap {
      background: transparent !important;
    }

    .design2-page {
      width: min(1240px, calc(100% - 7vw));
      margin: 0 auto;
      padding: clamp(2.25rem, 5vw, 5.5rem) 0 clamp(3rem, 7vw, 7rem);
      color: var(--design2-ink);
      font-family: "DM Sans", system-ui, sans-serif;
    }

    /* The shared SEO/FAQ components have a narrower legacy width by default.
       On Design 2 pages they are page-level sections, so keep their edges
       aligned with the rest of the page instead of leaving an inner gutter. */
    .design2-page > :where(.tool-seo-content, .tool-faq-content) {
      width: 100%;
      max-width: none;
      margin-inline: 0;
      box-sizing: border-box;
    }

    .design2-page :where(h1, h2, h3, h4) {
      color: var(--design2-ink) !important;
      letter-spacing: -0.035em;
    }

    .design2-page :where(p, li, small, label, dt, dd) {
      color: var(--design2-muted) !important;
    }

    .design2-page :where(a) {
      color: var(--design2-mint) !important;
    }

    .design2-page :where(a, button, input, textarea, select, summary) {
      font-family: inherit;
    }

    .design2-page .section-kicker,
    .design2-page .section-kicker span:not(.kicker-line),
    .design2-page .kicker-line {
      color: var(--design2-mint) !important;
    }

    .design2-page .kicker-line {
      background: var(--design2-mint) !important;
    }

    .design2-page :where(.page-heading, .mode-guide-hero, .approval-guide-hero, .about-hero, .legal-document, .agent-guide-hero, .sign-page-heading, .offers-page-heading) {
      background: transparent !important;
      border-color: transparent !important;
      box-shadow: none !important;
    }

    .design2-page :where(.page-heading h1, .mode-guide-hero h1, .approval-guide-hero h1, .about-hero h1, .legal-document h1, .agent-guide-hero h1, .sign-page-heading h1, .offers-page-heading h1) {
      font-family: "Instrument Serif", Georgia, serif;
      font-size: clamp(2.7rem, 6vw, 5.5rem);
      line-height: 0.96;
      font-weight: 400;
      background: linear-gradient(105deg, #fff8e9 12%, #d8b46f 85%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent !important;
    }

    .design2-page :where(.page-heading, .mode-guide-hero, .approval-guide-hero, .about-hero, .legal-document, .agent-guide-hero, .sign-page-heading, .offers-page-heading) > p {
      max-width: 76ch;
      font-size: clamp(1rem, 1.35vw, 1.2rem);
      line-height: 1.7;
    }

    .design2-page :where(.mock-api-page, .mode-guide-page, .approval-guides-hub, .approval-guide-page, .about-page, .legal-document, .coming-soon-hero, .planned-tools-grid, .sign-panel, .sign-disclaimer, .sign-mode-tabs, .agent-guide-hero, .agent-guide-platforms, .agent-guide-aftercare, .agent-guide-help, .offers-intro, .offers-list, .offer-policy-guide, .offers-future) {
      background: linear-gradient(135deg, rgba(29, 33, 30, 0.96), rgba(16, 21, 19, 0.98)) !important;
      border-color: var(--design2-border) !important;
      color: var(--design2-ink) !important;
      box-shadow: 0 22px 70px rgba(0, 0, 0, 0.18) !important;
    }

    .design2-page :where(.mock-api-page, .mode-guide-page, .approval-guides-hub, .approval-guide-page, .about-page, .legal-document, .agent-guide-platforms, .agent-guide-aftercare, .offers-list) {
      border-radius: 1.5rem;
      padding: clamp(1.25rem, 3vw, 3rem);
    }

    .design2-page :where(.mock-api-section, .mock-api-panel, .mode-guide-section, .mode-guide-flow, .mode-guide-faq-item, .approval-guide-section, .approval-guide-related, .about-card, .contact-card, .agent-guide-tabpanel, .agent-guide-aftercare-grid article, .offer-card, .offer-policy-grid article, .planned-tool-card, .sign-panel, .sign-disclaimer) {
      background: rgba(39, 43, 39, 0.72) !important;
      border-color: var(--design2-border-soft) !important;
      color: var(--design2-ink) !important;
    }

    .design2-page :where(input, textarea, select) {
      background: #151a17 !important;
      color: var(--design2-ink) !important;
      border-color: rgba(216, 180, 111, 0.45) !important;
      caret-color: var(--design2-lime);
    }

    .design2-page :where(input, textarea, select)::placeholder {
      color: #aaa99f !important;
    }

    .design2-page :where(.primary-button, .secondary-button, .contact-email-link, button:not(.json-beautifier-fold-placeholder)) {
      border-color: rgba(216, 180, 111, 0.56) !important;
      transition: transform 180ms ease, background-color 180ms ease, color 180ms ease, border-color 180ms ease, box-shadow 180ms ease;
    }

    .design2-page :where(.primary-button, .secondary-button, .contact-email-link):not(:disabled):hover,
    .design2-page :where(button):not(:disabled):hover {
      transform: translateY(-2px);
      border-color: var(--design2-lime) !important;
      box-shadow: 0 10px 28px rgba(239, 255, 79, 0.16);
    }

    .design2-page :where(.primary-button, .contact-email-link) {
      background: var(--design2-lime) !important;
      color: #25291f !important;
      border-color: var(--design2-lime) !important;
    }

    .design2-page :where(.primary-button, .contact-email-link):hover {
      background: #fffda0 !important;
      color: #171b16 !important;
    }

    .design2-page :where(.secondary-button) {
      background: rgba(216, 180, 111, 0.09) !important;
      color: var(--design2-ink) !important;
    }

    .design2-page :where(.secondary-button):not(:disabled):hover {
      background: rgba(216, 180, 111, 0.2) !important;
      color: #fff8e9 !important;
    }

    .design2-page :where(.mock-api-tabs button.active, .mock-request-tabs button.active, .sign-mode-tabs button.active, .sign-creator-tabs button.active, .agent-guide-tabs button.active) {
      background: var(--design2-lime) !important;
      color: #25291f !important;
      border-color: var(--design2-lime) !important;
    }

    .design2-page :where(.mock-api-tabs, .mock-request-tabs, .sign-mode-tabs, .sign-creator-tabs, .agent-guide-tabs) {
      background: rgba(16, 21, 19, 0.78) !important;
      border-color: var(--design2-border) !important;
    }

    .design2-page :where(.mock-api-diagram, .mode-guide-flow) {
      background: rgba(16, 21, 19, 0.72) !important;
      border-color: var(--design2-border) !important;
    }

    .design2-page :where(.mock-api-diagram *) { stroke: var(--design2-mint); }
    .design2-page :where(.mock-api-diagram .mock-diagram-card) { fill: #242923; stroke: rgba(216, 180, 111, 0.6); }
    .design2-page :where(.mock-api-diagram .mock-diagram-line) { stroke: var(--design2-gold); }
    .design2-page :where(.mock-api-diagram .mock-diagram-dot) { fill: var(--design2-lime); stroke: none; }
    .design2-page :where(.mock-api-diagram .mock-diagram-label, .mock-api-diagram .mock-diagram-copy) { fill: var(--design2-ink); stroke: none; }

    .design2-page :where(.mode-guide-flow *) { stroke: var(--design2-mint); }
    .design2-page :where(.mode-guide-flow text) { fill: var(--design2-ink); stroke: none; }
    .design2-page :where(.mode-guide-flow rect) { fill: #242923; stroke: var(--design2-border); }
    .design2-page :where(.mode-guide-flow path) { stroke: var(--design2-gold); }

    .design2-page :where(.mode-guide-table-wrap, .mock-table-wrap, .mock-response, .mock-db-records, .mock-api-response, .sign-job-list) {
      overflow-x: auto;
      background: rgba(16, 21, 19, 0.78) !important;
      border-color: var(--design2-border-soft) !important;
    }

    .design2-page :where(th) {
      background: rgba(216, 180, 111, 0.15) !important;
      color: var(--design2-ink) !important;
    }

    .design2-page :where(td, th) { border-color: rgba(244, 239, 228, 0.14) !important; }

    .design2-page :where(.ad-shell, .ad-container, .ad-slot, .adsterra-ad, .ad-widget, .native-ad-container) {
      background: linear-gradient(120deg, rgba(25, 29, 25, 0.96), rgba(44, 39, 25, 0.94)) !important;
      border-color: rgba(216, 180, 111, 0.42) !important;
    }

    .design2-page :where(.breadcrumbs, .breadcrumb-wrap, .breadcrumb-nav) {
      color: var(--design2-muted) !important;
      border-color: rgba(216, 180, 111, 0.28) !important;
    }

    .design2-page :where(.breadcrumb-wrap) { width: 100% !important; max-width: none !important; }

    .design2-page :where(.approval-guide-section ol, .approval-guide-section ul, .legal-document ul, .legal-document ol) {
      padding-inline-start: 1.35rem;
    }

    .design2-page :where(.approval-guide-section li::marker, .legal-document li::marker) { color: var(--design2-gold) !important; }

    .design2-page :where(.coming-soon-hero, .agent-guide-help, .offers-future) {
      border-radius: 1.5rem;
      padding: clamp(1.25rem, 3vw, 2rem);
    }

    .design2-page :where(.planned-tool-card, .approval-guide-card, .about-link-grid a, .offer-card) {
      transition: transform 180ms ease, border-color 180ms ease, background-color 180ms ease, box-shadow 180ms ease;
    }

    .design2-page :where(.planned-tool-card, .approval-guide-card, .about-link-grid a, .offer-card):hover {
      transform: translateY(-4px);
      border-color: var(--design2-lime) !important;
      background: rgba(216, 180, 111, 0.13) !important;
      box-shadow: 0 16px 34px rgba(0, 0, 0, 0.2);
    }

    .design2-page :where(.planned-tool-icon, .contact-icon, .offers-intro-icon, .offer-icon, .sign-shield-icon) {
      color: var(--design2-gold) !important;
      background: rgba(216, 180, 111, 0.15) !important;
      border-color: rgba(216, 180, 111, 0.32) !important;
    }

    .design2-page :where(.sign-beta-pill, .planned-tool-status, .offer-badge) {
      background: rgba(216, 180, 111, 0.2) !important;
      color: #f7d889 !important;
      border-color: rgba(216, 180, 111, 0.45) !important;
    }

    .design2-page :where(.agent-guide-step-number, .planned-tool-number, .offer-status.active) {
      color: var(--design2-gold) !important;
    }

    .design2-page :where(.sign-progress .progress-track span) { background: var(--design2-lime) !important; }

    .design2-page :where(.mode-guide-flow-rail, .mode-guide-flow-line, .mode-guide-flow-shimmer, .mode-guide-flow-packet-ring, .mode-guide-flow-node-glow) {
      stroke: var(--design2-gold) !important;
    }

    .design2-page :where(.mode-guide-flow-dot, .mode-guide-flow-hub-pulse) { fill: var(--design2-lime) !important; stroke: none !important; }

    .design2-page :where(.mock-api-page, .mode-guide-page, .approval-guides-hub, .approval-guide-page, .about-page, .legal-document, .agent-guide-hero, .agent-guide-platforms, .agent-guide-aftercare, .offers-list) > * + * {
      margin-top: clamp(1.25rem, 2.5vw, 2.5rem);
    }

    .design2-page .mock-api-page,
    .design2-page .mode-guide-page,
    .design2-page .approval-guides-hub,
    .design2-page .approval-guide-page,
    .design2-page .about-page,
    .design2-page .legal-document {
      max-width: none !important;
    }

    /* Keep secondary-page heroes aligned with the content grid used by their
       cards. The legacy centered 900px cap otherwise pulls the headline and
       intro paragraph inward on Design 2 pages. */
    .design2-page :where(.about-hero, .approval-guide-hero) {
      max-width: none;
      margin-inline: 0;
    }

    .design2-page :where(.mock-api-page, .mode-guide-page, .approval-guides-hub, .approval-guide-page, .about-page, .legal-document, .sign-layout, .agent-guide-platforms, .agent-guide-aftercare-grid, .offer-policy-grid) {
      width: 100% !important;
      box-sizing: border-box;
    }

    .design2-page :where(.mock-api-page *, .mode-guide-page *, .approval-guides-hub *, .approval-guide-page *, .about-page *, .legal-document *, .sign-panel *, .agent-guide-hero *, .agent-guide-platforms *, .agent-guide-aftercare *, .offers-list *, .offers-intro *, .offer-policy-guide *, .offers-future *) {
      box-sizing: border-box;
    }

    .design2-page :where(.mock-api-page, .mode-guide-page, .approval-guides-hub, .approval-guide-page, .about-page, .legal-document, .sign-panel, .agent-guide-platforms, .agent-guide-aftercare, .offers-list, .offers-intro, .offer-policy-guide, .offers-future) button:focus-visible,
    .design2-page :where(a, input, textarea, select, summary):focus-visible,
    .design2-analytics-consent :where(button, a):focus-visible,
    .design2-free-access-modal :where(button, a):focus-visible {
      outline: 3px solid var(--design2-lime) !important;
      outline-offset: 3px;
    }

    .design2-analytics-consent {
      background:
        radial-gradient(ellipse at 50% 42%, rgba(216, 180, 111, 0.2), transparent 58%),
        linear-gradient(135deg, #171b18 0%, #2b2a20 52%, #151a17 100%) !important;
      border-color: var(--design2-gold) !important;
      color: var(--design2-ink) !important;
      box-shadow: 0 22px 70px rgba(0, 0, 0, 0.28) !important;
    }

    .design2-analytics-consent :where(strong, p, small, button, a) { color: var(--design2-ink) !important; }
    .design2-analytics-consent .analytics-consent-icon {
      color: var(--design2-mint) !important;
      background: rgba(158, 214, 189, 0.16) !important;
      border: 1px solid rgba(216, 180, 111, 0.28);
    }
    .design2-analytics-consent .analytics-consent-close { color: var(--design2-gold) !important; }
    .design2-analytics-consent .analytics-consent-close:hover {
      color: var(--design2-lime) !important;
      background: rgba(216, 180, 111, 0.14) !important;
      border-color: rgba(216, 180, 111, 0.5) !important;
    }
    .design2-analytics-consent > p,
    .design2-analytics-consent .analytics-consent-current { color: var(--design2-muted) !important; }
    .design2-analytics-consent .analytics-consent-details {
      color: var(--design2-muted) !important;
      background: rgba(16, 21, 19, 0.58) !important;
      border-color: rgba(216, 180, 111, 0.32) !important;
    }
    .design2-analytics-consent .analytics-consent-details a,
    .design2-analytics-consent .analytics-consent-preferences { color: var(--design2-lime) !important; }
    .design2-analytics-consent .primary-button {
      background: var(--design2-lime) !important;
      border-color: var(--design2-lime) !important;
      color: #161b17 !important;
    }
    .design2-analytics-consent .primary-button:hover { background: #f7ff7d !important; color: #161b17 !important; }
    .design2-analytics-consent .secondary-button {
      background: rgba(16, 21, 19, 0.72) !important;
      border-color: rgba(216, 180, 111, 0.56) !important;
      color: var(--design2-ink) !important;
    }
    .design2-analytics-consent .secondary-button:hover {
      background: rgba(216, 180, 111, 0.18) !important;
      border-color: var(--design2-gold) !important;
      color: var(--design2-ink) !important;
    }

    .design2-free-access-modal {
      background: linear-gradient(135deg, #242822, #171b18) !important;
      border-color: var(--design2-gold) !important;
      color: var(--design2-ink) !important;
    }

    .design2-free-access-modal :where(h2, p, span, small, code) { color: var(--design2-ink) !important; }
    .design2-free-access-modal :where(.free-access-kicker, .free-access-icon) { color: var(--design2-lime) !important; }

    @media (max-width: 700px) {
      .design2-page {
        width: min(100% - 1.25rem, 100%);
        padding-top: 1.5rem;
        padding-bottom: 3rem;
      }

      .design2-page :where(.page-heading h1, .mode-guide-hero h1, .approval-guide-hero h1, .about-hero h1, .legal-document h1, .agent-guide-hero h1, .sign-page-heading h1, .offers-page-heading h1) {
        font-size: clamp(2.35rem, 12vw, 3.65rem);
      }

      .design2-page :where(.mock-api-page, .mode-guide-page, .approval-guides-hub, .approval-guide-page, .about-page, .legal-document, .agent-guide-platforms, .agent-guide-aftercare, .offers-list) {
        padding: 1rem;
        border-radius: 1rem;
      }

      .design2-page :where(.mode-guide-table-wrap, .mock-table-wrap, .mock-response, .mock-db-records, .mock-api-response) {
        max-width: 100%;
      }

      .design2-page :where(.page-heading, .mode-guide-hero, .approval-guide-hero, .about-hero, .legal-document, .agent-guide-hero, .sign-page-heading, .offers-page-heading) > p {
        font-size: 1rem;
        line-height: 1.6;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .design2-page *, .design2-analytics-consent *, .design2-free-access-modal * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
    }
  `}</style>;
}

export function Design2Page({ children, className = "" }) {
  return <>
    <Design2PageStyles />
    <div className={`design2-page ${className}`.trim()}>{children}</div>
  </>;
}

export function Design2OverlayStyles() {
  return <style jsx global>{`
    .design2-analytics-consent,
    .design2-free-access-modal { font-family: "DM Sans", system-ui, sans-serif; }
    .design2-analytics-consent {
      background:
        radial-gradient(ellipse at 50% 42%, rgba(216, 180, 111, 0.2), transparent 58%),
        linear-gradient(135deg, #171b18 0%, #2b2a20 52%, #151a17 100%) !important;
      border-color: #d8b46f !important;
      color: #f4efe4 !important;
      box-shadow: 0 22px 70px rgba(0, 0, 0, 0.28) !important;
    }
    .design2-analytics-consent :where(strong, p, small, button, a) { color: #f4efe4 !important; }
    .design2-analytics-consent .analytics-consent-icon {
      color: #9ed6bd !important;
      background: rgba(158, 214, 189, 0.16) !important;
      border: 1px solid rgba(216, 180, 111, 0.28);
    }
    .design2-analytics-consent .analytics-consent-close { color: #d8b46f !important; }
    .design2-analytics-consent .analytics-consent-close:hover {
      color: #efff4f !important;
      background: rgba(216, 180, 111, 0.14) !important;
      border-color: rgba(216, 180, 111, 0.5) !important;
    }
    .design2-analytics-consent > p,
    .design2-analytics-consent .analytics-consent-current { color: #bbb8ad !important; }
    .design2-analytics-consent .analytics-consent-details {
      color: #bbb8ad !important;
      background: rgba(16, 21, 19, 0.58) !important;
      border-color: rgba(216, 180, 111, 0.32) !important;
    }
    .design2-analytics-consent .analytics-consent-details a,
    .design2-analytics-consent .analytics-consent-preferences { color: #efff4f !important; }
    .design2-analytics-consent .primary-button {
      background: #efff4f !important;
      border-color: #efff4f !important;
      color: #161b17 !important;
    }
    .design2-analytics-consent .primary-button:hover { background: #f7ff7d !important; color: #161b17 !important; }
    .design2-analytics-consent .secondary-button {
      background: rgba(16, 21, 19, 0.72) !important;
      border-color: rgba(216, 180, 111, 0.56) !important;
      color: #f4efe4 !important;
    }
    .design2-analytics-consent .secondary-button:hover {
      background: rgba(216, 180, 111, 0.18) !important;
      border-color: #d8b46f !important;
      color: #f4efe4 !important;
    }
    .design2-free-access-modal {
      background: linear-gradient(135deg, #242822, #171b18) !important;
      border-color: #d8b46f !important;
      color: #f4efe4 !important;
    }
    .design2-free-access-modal :where(h2, p, span, small, code) { color: #f4efe4 !important; }
    .design2-free-access-modal :where(.free-access-kicker, .free-access-icon) { color: #efff4f !important; }
  `}</style>;
}
