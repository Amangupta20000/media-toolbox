import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { Fragment } from "react";
import { AUTHOR_NAME, lastModifiedForPathname, metadataForPathname, normalizeSitePath } from "../lib/site-metadata.js";
import { toolSeoAdPlan } from "../lib/ad-placement.js";
import { TOOL_SEO_CONTENT } from "../lib/tool-seo-content.js";
import { AdsterraNativeBanner } from "./adsterra-native-banner.jsx";
import { AdsterraResponsiveBanner } from "./adsterra-responsive-banner.jsx";

export function ToolSeoContent({ pathname, showResponsiveAd = true }) {
  const normalizedPath = normalizeSitePath(pathname);
  const content = TOOL_SEO_CONTENT[normalizedPath];
  if (!content) return null;
  const lastUpdated = lastModifiedForPathname(normalizedPath);
  const contentRelatedLinks = (content.relatedLinks || []).map((link) => Array.isArray(link) ? link : [link.href, link.label, link.description]);
  const relatedLinks = [
    ...contentRelatedLinks,
    ["/browser-vs-local-agent", "Browser vs Local agent", "Compare privacy, limits, and feature support before choosing a mode."],
    ["/guides", "Read the practical guides", "Learn how to choose a workflow and check the exported result."],
  ].filter(([href], index, links) => !metadataForPathname(href).noIndex && links.findIndex(([candidate]) => candidate === href) === index);

  const guideWidgets = [
    {
      key: "overview",
      element: <div className="tool-seo-grid">
        <article className="tool-seo-panel">
          <h2>How to use {content.name}</h2>
          <ol>{content.steps.map((step) => <li key={step}>{step}</li>)}</ol>
        </article>
        <article className="tool-seo-panel tool-seo-trust">
          <h2>Privacy and file safety</h2>
          <ul>{content.trust.map((item) => <li key={item}>{item}</li>)}</ul>
        </article>
      </div>,
    },
    (content.whenUseful || content.whenNotToUse) && {
      key: "context",
      element: <section className="tool-seo-context" aria-labelledby="tool-seo-context-title">
        <div className="tool-seo-context-card">
          <h2 id="tool-seo-context-title">When this tool is useful</h2>
          <p>{content.whenUseful}</p>
        </div>
        <div className="tool-seo-context-card">
          <h2>When another tool is better</h2>
          <p>{content.whenNotToUse}</p>
        </div>
      </section>,
    },
    content.workedExample && {
      key: "worked-example",
      element: <section className="tool-seo-worked-example" aria-labelledby="tool-seo-example-title">
        <div>
          <div className="section-kicker"><span className="kicker-line" /> First-party example</div>
          <h2 id="tool-seo-example-title">{content.workedExample.heading}</h2>
          <p>{content.workedExample.scenario}</p>
        </div>
        <div className="tool-seo-example-details">
          <div><strong>Settings</strong><ul>{content.workedExample.settings.map((setting) => <li key={setting}>{setting}</li>)}</ul></div>
          <div><strong>Expected result</strong><p>{content.workedExample.expected}</p></div>
        </div>
      </section>,
    },
    (content.limitations?.length > 0 || content.troubleshooting?.length > 0 || content.verification?.length > 0) && {
      key: "practical-checks",
      element: <section className="tool-seo-grid tool-seo-practical-checks">
        {content.limitations?.length > 0 && <article className="tool-seo-panel"><h2>Limits and unsupported cases</h2><ul>{content.limitations.map((item) => <li key={item}>{item}</li>)}</ul></article>}
        {content.troubleshooting?.length > 0 && <article className="tool-seo-panel"><h2>Common mistakes and troubleshooting</h2><ul>{content.troubleshooting.map((item) => <li key={item}>{item}</li>)}</ul></article>}
        {content.verification?.length > 0 && <article className="tool-seo-panel"><h2>Export verification checklist</h2><ol>{content.verification.map((item) => <li key={item}>{item}</li>)}</ol></article>}
      </section>,
    },
    content.comparison?.length > 0 && {
      key: "comparison",
      element: <section className="tool-seo-comparison" aria-labelledby="tool-seo-comparison-title">
        <h2 id="tool-seo-comparison-title">At a glance</h2>
        <div className="tool-seo-comparison-scroll">
          <table>
            <thead><tr>{(content.comparisonHeaders || ["Feature", "Browser mode", "Local agent"]).map((header) => <th key={header}>{header}</th>)}</tr></thead>
            <tbody>{content.comparison.map(([feature, ...values]) => <tr key={feature}><th scope="row">{feature}</th>{values.map((value, index) => <td key={`${feature}-${index}`}>{value}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </section>,
    },
    content.comparison && !Array.isArray(content.comparison) && {
      key: "comparison-table",
      element: <article className="tool-seo-panel tool-seo-comparison">
        <h2>{content.comparison.heading}</h2>
        {content.comparison.description && <p className="tool-seo-panel-description">{content.comparison.description}</p>}
        <div className="tool-seo-comparison-table-wrap">
          <table className="tool-seo-comparison-table">
            <thead><tr><th scope="col">Processing mode</th><th scope="col">Supported conversion</th><th scope="col">Limit</th></tr></thead>
            <tbody>{content.comparison.rows.map(([mode, supported, limit]) => <tr key={mode}><th scope="row">{mode}</th><td>{supported}</td><td>{limit}</td></tr>)}</tbody>
          </table>
        </div>
      </article>,
    },
    relatedLinks.length > 0 && {
      key: "related-links",
      element: <nav className="tool-seo-related" aria-labelledby="tool-seo-related-title">
        <h2 id="tool-seo-related-title">Related tools and guides</h2>
        <div className="tool-seo-related-grid">{relatedLinks.map(([href, label, detail]) => <Link className="tool-seo-related-link" href={href} key={href}><span><strong>{label}</strong><small>{detail}</small></span><span aria-hidden="true">→</span></Link>)}</div>
      </nav>,
    },
  ].filter(Boolean);
  const secondaryAdAfter = Math.ceil(guideWidgets.length / 2);
  const nativeAdAfter = guideWidgets.some(({ key }) => key === "practical-checks") ? "practical-checks" : "overview";
  const adPlan = toolSeoAdPlan(normalizedPath, { showResponsiveAd });

  return <section id="tool-guide" className="tool-seo-content design2-guide-content" aria-labelledby="tool-seo-title">
    {adPlan.responsive && <AdsterraResponsiveBanner />}
    <div className="tool-seo-intro">
      <div className="section-kicker"><span className="kicker-line" /> Helpful guide</div>
      <h2 id="tool-seo-title">{content.introHeading || `About ${content.name}`}</h2>
      <p>{content.intro}</p>
      <p className="tool-seo-byline">Written by <strong>{AUTHOR_NAME}</strong><span aria-hidden="true"> · </span>Last updated: <time dateTime={lastUpdated}>{lastUpdated}</time></p>
    </div>
    {guideWidgets.map(({ key, element }, index) => <Fragment key={key}>
      <div className={`tool-seo-guide-widget ${index % 2 === 1 ? "tool-seo-guide-widget-alt" : ""}`} data-guide-index={index + 1}>
        {element}
      </div>
      {adPlan.native && key === nativeAdAfter && <AdsterraNativeBanner />}
      {adPlan.secondary && index + 1 === secondaryAdAfter && <AdsterraResponsiveBanner variant="secondary" />}
    </Fragment>)}
  </section>;
}

function FaqSection({ content }) {
  return <article className="tool-seo-faq" aria-labelledby="tool-seo-faq-title">
    <h2 id="tool-seo-faq-title">Frequently asked questions</h2>
    <div className="tool-seo-faq-list">
      {content.faqs.map(([question, answer], index) => <details className="tool-seo-faq-item" key={question} open={index === 0}>
        <summary className="tool-seo-faq-question">
          <span>{question}</span>
          <ChevronDown size={17} aria-hidden="true" />
        </summary>
        <p id={`tool-seo-faq-answer-${index}`} className="tool-seo-faq-answer">{answer}</p>
      </details>)}
    </div>
  </article>;
}

export function ToolFaqContent({ pathname }) {
  const normalizedPath = normalizeSitePath(pathname);
  const content = TOOL_SEO_CONTENT[normalizedPath];
  if (!content?.faqs?.length) return null;

  return <section className="tool-seo-content tool-faq-content design2-guide-content" aria-label={`${content.name} frequently asked questions`}>
    <FaqSection content={content} />
  </section>;
}
