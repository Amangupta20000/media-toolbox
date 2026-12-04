import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const projectDirectory = path.resolve(new URL("..", import.meta.url).pathname);

async function read(relativePath) {
  return fs.readFile(path.join(projectDirectory, relativePath), "utf8");
}

test("initial tool layout reserves async processing and capability geometry", async () => {
  const processingMode = await read("components/processing-mode.jsx");
  const toolPage = await read("components/tool-page.jsx");
  const styles = await read("styles/globals.css");

  assert.match(processingMode, /const modes = \["local", \.\.\.\(browserAvailable \? \["browser"\] : \[\]\), \.\.\.\(serverAvailable \? \["server"\] : \[\]\)\];/);
  assert.match(processingMode, /className="processing-mode-help" aria-live="polite"/);
  assert.match(toolPage, /className=\{`keep-result-slot \$\{processingMode === "local" \? "visible" : ""\}`\}/);
  assert.match(styles, /\.capability-strip \{[^}]*height: 39px[^}]*overflow: hidden/);
  assert.match(styles, /\.processing-mode-options \{[^}]*grid-template-columns: 1fr/);
  assert.match(styles, /\.processing-mode-help \{[^}]*min-height: 42px/);
  assert.match(styles, /\.keep-result-slot \{[^}]*min-height: 29px/);
});

test("mobile layout uses one shared content gutter without nested width subtraction", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.main-area, \.content-wrap, \.breadcrumb-wrap, \.app-footer \{ width: 100%; max-width: 100%; min-width: 0; \}/);
  assert.match(styles, /\.content-wrap \{ padding: 36px 14px 39px; \}/);
  assert.match(styles, /\.content-wrap > \.tool-seo-content,\s*\.content-wrap > \.processing-options-panel \{ width: 100%; max-width: 100%; margin-left: 0; margin-right: 0; \}/);
  assert.doesNotMatch(styles, /\.tool-seo-content, \.breadcrumb-wrap \{ width: calc\(100% - 28px\); \}/);
  assert.doesNotMatch(styles, /\.processing-options-panel \{ width: calc\(100% - 28px\); margin-bottom: 20px; \}/);
});

test("homepage keeps the reference layout responsive through tablet and phone widths", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /@media \(max-width: 900px\) \{[\s\S]*?\.home-page-shell \.home-hero-grid \{\s*display: block;\s*\}/);
  assert.match(styles, /@media \(max-width: 900px\) \{[\s\S]*?\.home-page-shell \.home-category-grid,[\s\S]*?grid-template-columns: 1fr;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.topbar \{[\s\S]*?width: calc\(100% - 38px\) !important/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.app-footer \{[\s\S]*?width: calc\(100% - 52px\) !important/);
  assert.match(styles, /@media \(max-width: 360px\) \{[\s\S]*?\.home-page-shell \.home-hero-modes \{ grid-template-columns: 1fr; \}/);
  assert.match(styles, /\.home-page-shell \.topbar \{[\s\S]*?position: sticky !important;[\s\S]*?top: 12px;/);
  assert.match(styles, /\.home-page-shell \.topbar-menu-button \{[\s\S]*?width: 36px;[\s\S]*?height: 36px;[\s\S]*?margin: 0 11px 0 0;/);
  assert.match(styles, /\.home-page-shell \.topbar-menu-button \{[\s\S]*?background: #eeece5;[\s\S]*?outline: none;[\s\S]*?box-shadow: none;/);
  assert.match(styles, /\.home-page-shell \.topbar-menu-button\[aria-expanded="true"\] \{[\s\S]*?background: #eeece5;[\s\S]*?border-color: rgba\(25, 30, 29, \.22\);/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.topbar-menu-button \{[\s\S]*?width: 35px;[\s\S]*?height: 35px;[\s\S]*?margin-right: 9px;/);
  assert.match(styles, /\.home-page-shell \.sidebar \{[\s\S]*?position: fixed;[\s\S]*?transform: translateX\(calc\(-100% - 40px\)\);/);
  assert.match(styles, /\.home-page-shell\.home-menu-open \.sidebar \{\s*transform: translateX\(0\);\s*\}/);
  assert.match(styles, /\.home-page-shell\.home-menu-open \.mobile-scrim \{[\s\S]*?z-index: 29;/);
  assert.match(styles, /\.home-page-shell \.home-hero-modes > div \{[\s\S]*?grid-template-columns: 46px minmax\(0, 1fr\);[\s\S]*?grid-template-rows: auto minmax\(0, 1fr\) auto;[\s\S]*?min-height: 154px;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-hero-modes > div \{[\s\S]*?grid-template-columns: 50px minmax\(0, 1fr\);[\s\S]*?min-height: 240px;/);
  assert.match(styles, /\.home-page-shell \.home-hero-modes small \{[\s\S]*?font-size: 13px;[\s\S]*?line-height: 1\.42;/);
  assert.match(styles, /\.home-page-shell \.home-hero-modes em \{[\s\S]*?font-size: 10px;[\s\S]*?line-height: 1\.15;/);
});

test("homepage hamburger keeps the logo anchored and exposes its drawer state", async () => {
  const shell = await read("components/app-shell.jsx");
  const styles = await read("styles/globals.css");

  assert.match(shell, /className="topbar-menu-button"[^>]*aria-label=\{menuLabel\}[^>]*aria-controls="app-sidebar"[^>]*aria-expanded=\{menuExpanded\}/);
  assert.match(shell, /<div className="topbar-leading">[\s\S]*className="topbar-menu-button"[\s\S]*className="topbar-brand"/);
  assert.match(shell, /className="topbar-brand" aria-label="NativeMedia Agent home"/);
  assert.match(shell, /className=\{`mobile-scrim \$\{mobileOpen \|\| homeNavigationOpen \? "visible" : ""\}`\} onClick=\{closeNavigation\}/);
  assert.match(shell, /const closeNavigation = \(\) => \{[\s\S]*?setMobileOpen\(false\);[\s\S]*?setHomeNavigationOpen\(false\);[\s\S]*?setHomeHeaderMenu\(null\);/);
  assert.match(styles, /\.home-page-shell \.topbar-leading \{[\s\S]*?flex: 0 0 auto;/);
  assert.match(styles, /\.home-page-shell \.topbar-leading \.topbar-brand \{[\s\S]*?margin-left: 0;/);
  assert.match(shell, /className=\{`app-shell \$\{sidebarHidden \|\| \(homePage && !mobileViewport && !homeNavigationOpen\) \? "sidebar-hidden" : ""\}/);
});

test("homepage Tools and Resources menus open on hover and close outside their menu surface", async () => {
  const shell = await read("components/app-shell.jsx");

  assert.match(shell, /className="home-topbar-menu" onMouseEnter=\{\(\) => openHomeHeaderMenu\("tools"\)\} onMouseLeave=\{closeHomeHeaderMenu\} onFocus=\{\(\) => openHomeHeaderMenu\("tools"\)\} onBlur=\{closeHomeHeaderMenuOnBlur\}/);
  assert.match(shell, /className="home-topbar-menu" onMouseEnter=\{\(\) => openHomeHeaderMenu\("resources"\)\} onMouseLeave=\{closeHomeHeaderMenu\} onFocus=\{\(\) => openHomeHeaderMenu\("resources"\)\} onBlur=\{closeHomeHeaderMenuOnBlur\}/);
  assert.match(shell, /const closeHomeHeaderMenuOnBlur = \(event\) => \{[\s\S]*?event\.currentTarget\.contains\(event\.relatedTarget\)/);
  assert.match(shell, /className="home-topbar-trigger"[^>]*onClick=\{\(\) => openHomeHeaderMenu\("tools"\)\}/);
  assert.match(shell, /className="home-topbar-trigger"[^>]*onClick=\{\(\) => openHomeHeaderMenu\("resources"\)\}/);
});

test("homepage hamburger drawer uses the warm homepage palette", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.sidebar \{[\s\S]*?color: #f4f0e7 !important;[\s\S]*?background: linear-gradient\(155deg, rgba\(59, 56, 43, \.99\), rgba\(38, 37, 30, \.99\)\) !important;/);
  assert.match(styles, /\.home-page-shell \.sidebar \{[\s\S]*?top: calc\(var\(--topbar-height\) \+ 60px\) !important;[\s\S]*?max-height: calc\(100dvh - var\(--topbar-height\) - 78px\) !important;[\s\S]*?padding: 22px 16px 18px !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.sidebar \{[\s\S]*?top: calc\(var\(--topbar-height\) \+ 48px\) !important;[\s\S]*?max-height: calc\(100dvh - var\(--topbar-height\) - 60px\) !important;/);
  assert.match(styles, /\.home-page-shell:not\(\.home-menu-open\):not\(\.mobile-menu-open\) \.sidebar \{[\s\S]*?opacity: 0 !important;[\s\S]*?visibility: hidden !important;[\s\S]*?pointer-events: none !important;/);
  assert.match(styles, /\.home-page-shell \.tool-nav-item:hover,[\s\S]*?background: rgba\(235, 250, 86, \.12\) !important;[\s\S]*?border-color: rgba\(235, 250, 86, \.38\) !important;/);
  assert.match(styles, /\.home-page-shell \.nav-icon \{[\s\S]*?color: #d3b071 !important;[\s\S]*?background: rgba\(211, 176, 113, \.14\) !important;/);
  assert.match(styles, /\.home-page-shell \.privacy-card \{[\s\S]*?background: rgba\(16, 22, 20, \.46\) !important;[\s\S]*?border-color: rgba\(211, 176, 113, \.24\) !important;/);
});

test("homepage drawer shares the header left edge", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.sidebar \{[\s\S]*?left: 3\.5vw !important;/);
  assert.match(styles, /\.home-page-shell \.sidebar \{[\s\S]*?width: clamp\(300px, 20vw, 420px\) !important;/);
  assert.match(styles, /@media \(max-width: 900px\) \{[\s\S]*?\.home-page-shell \.sidebar \{[\s\S]*?left: 19px !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.sidebar \{[\s\S]*?top: var\(--home-drawer-top-runtime, 125px\) !important;[\s\S]*?left: 19px !important;[\s\S]*?width: calc\(100vw - 38px\) !important;[\s\S]*?max-height: calc\(100dvh - var\(--home-drawer-top-runtime, 125px\) - 12px\) !important;[\s\S]*?overflow-y: auto !important;[\s\S]*?border-radius: 0 0 24px 24px !important;/);
});

test("homepage recommended tools panel has readable desktop and mobile sizing", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.home-recommended \{[\s\S]*?padding: 27px 28px 24px !important;/);
  assert.match(styles, /\.home-page-shell \.home-recommended \.home-section-heading h2 \{[\s\S]*?font-size: 42px !important;/);
  assert.match(styles, /\.home-page-shell \.home-recommended-viewport \{[\s\S]*?height: 232px !important;/);
  assert.match(styles, /\.home-page-shell \.home-recommended-card\[data-virtual-card\] \{[\s\S]*?width: 24% !important;[\s\S]*?height: 232px !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-recommended-card\[data-virtual-card\] \{[\s\S]*?width: 46% !important;[\s\S]*?height: 232px !important;/);
});

test("homepage recommended tools keeps the active card centered with mobile side peeks", async () => {
  const styles = await read("styles/globals.css");
  const component = await read("components/home-recommended-carousel.jsx");

  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-recommended-viewport \{[\s\S]*?position: relative !important;[\s\S]*?height: 206px !important;[\s\S]*?margin-right: 0 !important;[\s\S]*?margin-left: 0 !important;[\s\S]*?padding: 8px 0 !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-recommended-track \{[\s\S]*?position: static !important;[\s\S]*?width: auto !important;[\s\S]*?height: 0 !important;[\s\S]*?margin: 0 !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-recommended-card\[data-virtual-card\] \{[\s\S]*?top: 8px !important;[\s\S]*?width: min\(72%, 280px\) !important;[\s\S]*?height: 190px !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-recommended-viewport \{[\s\S]*?overflow-x: hidden !important;[\s\S]*?overflow-y: hidden !important;[\s\S]*?scroll-snap-type: none !important;/);
  assert.doesNotMatch(styles, /data-relative="-1"\][\s\S]*?left: 14% !important/);
  assert.doesNotMatch(styles, /data-relative="1"\][\s\S]*?left: 86% !important/);

  assert.match(component, /function mobilePositionFor\(relative\)/);
  assert.match(component, /relative === 0[\s\S]*?left: "50%"[\s\S]*?transform: "translateX\(-50%\) scale\(1\)"/);
  assert.match(component, /relative === -1 \|\| relative === 1[\s\S]*?left: relative === -1 \? "14%" : "86%"[\s\S]*?transform: "translateX\(-50%\) scale\(\.82\)"/);
  assert.match(component, /const mobilePosition = isMobile \? mobilePositionFor\(card.relative\) : null;/);
  assert.match(component, /left: mobilePosition\?\.left \?\? `\$\{position\.left\}%`/);
  assert.match(component, /const viewportRef = useRef\(null\);/);
  assert.match(component, /viewport\.scrollLeft = 0;/);
  assert.match(component, /ref={viewportRef} className="home-recommended-viewport/);
});

test("homepage mode cards place the headline row above full-width copy", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.home-hero-modes > div > \.home-mode-icon \{[\s\S]*?grid-column: 1;[\s\S]*?grid-row: 1;/);
  assert.match(styles, /\.home-page-shell \.home-hero-modes > div > b \{[\s\S]*?grid-column: 2;[\s\S]*?grid-row: 1;/);
  assert.match(styles, /\.home-page-shell \.home-hero-modes > div > small \{[\s\S]*?grid-column: 1 \/ -1;[\s\S]*?grid-row: 2;[\s\S]*?width: 100%;/);
  assert.match(styles, /\.home-page-shell \.home-hero-modes > div > em \{[\s\S]*?grid-column: 1 \/ -1;[\s\S]*?grid-row: 3;/);
});

test("homepage processing widget stays contained on mobile", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-hero-panel,[\s\S]*?\.home-page-shell \.home-hero-panel-inner,[\s\S]*?\.home-page-shell \.home-hero-modes > div \{[\s\S]*?min-width: 0;[\s\S]*?overflow: hidden;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-hero-modes > div \{[\s\S]*?grid-template-columns: 42px minmax\(0, 1fr\);/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-hero-modes > div \{[\s\S]*?grid-template-rows: auto auto auto;[\s\S]*?min-height: 0;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.home-hero-modes em \{[\s\S]*?align-self: start;[\s\S]*?margin-top: 14px;/);
  assert.match(styles, /@media \(max-width: 420px\) \{[\s\S]*?\.home-page-shell \.home-hero-modes \{[\s\S]*?grid-template-columns: 1fr;/);
  assert.match(styles, /@media \(max-width: 420px\) \{[\s\S]*?\.home-page-shell \.home-hero-modes > div \{[\s\S]*?grid-template-rows: auto auto auto;[\s\S]*?min-height: 0;/);
  assert.match(styles, /@media \(max-width: 420px\) \{[\s\S]*?\.home-page-shell \.home-hero-modes > div > em \{[\s\S]*?margin-top: 18px;/);
});

test("homepage primary CTA keeps strong contrast across interaction states", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.home-actions \.primary-button \{[\s\S]*?color: #202719 !important;[\s\S]*?background: #ebfa56 !important;/);
  assert.match(styles, /\.home-page-shell \.home-actions \.primary-button:hover,[\s\S]*?\.home-page-shell \.home-actions \.primary-button:focus-visible \{[\s\S]*?color: #12180f !important;[\s\S]*?background: #f5ff9d !important;/);
  assert.match(styles, /\.home-page-shell \.home-actions \.primary-button:active \{[\s\S]*?color: #12180f !important;[\s\S]*?background: #dce94a !important;/);
});

test("homepage secondary CTA has a visible, readable hover state", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.home-actions \.secondary-button:hover,[\s\S]*?\.home-page-shell \.home-actions \.secondary-button:focus-visible \{[\s\S]*?color: #202719 !important;[\s\S]*?background: #ebfa56 !important;[\s\S]*?transform: translateY\(-2px\);/);
  assert.match(styles, /\.home-page-shell \.home-actions \.secondary-button:active \{[\s\S]*?color: #12180f !important;[\s\S]*?background: #dce94a !important;[\s\S]*?transform: translateY\(0\);/);
});

test("homepage guide CTA has a visible hover and focus treatment", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.home-guide-banner:hover b,[\s\S]*?\.home-page-shell \.home-guide-banner:focus-visible b \{[\s\S]*?color: #12180f !important;[\s\S]*?background: #f5ff9d !important;[\s\S]*?transform: translateY\(-2px\);/);
  assert.match(styles, /\.home-page-shell \.home-guide-banner:focus-visible \{[\s\S]*?outline: 3px solid rgba\(235, 250, 86, \.7\);/);
  assert.match(styles, /\.home-page-shell \.home-guide-banner:active b \{[\s\S]*?background: #dce94a !important;[\s\S]*?transform: translateY\(0\);/);
});

test("homepage controls and icons use consistent Oslo-inspired hover motion", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.home-actions \.primary-button:hover,[\s\S]*?\.home-page-shell \.home-actions \.secondary-button:hover,[\s\S]*?transform: translateY\(-2px\) scale\(1\.02\);/);
  assert.match(styles, /\.home-page-shell \.home-carousel-arrow:hover,[\s\S]*?transform: scale\(1\.08\);/);
  assert.match(styles, /\.home-page-shell \.home-carousel-dots button:hover,[\s\S]*?transform: scale\(1\.35\);/);
  assert.match(styles, /\.home-page-shell \.home-mode-icon,[\s\S]*?\.home-page-shell \.nav-icon,[\s\S]*?transition: color \.2s ease, background-color \.2s ease, box-shadow \.2s ease,/);
  assert.match(styles, /\.home-page-shell \.home-hero-modes > div:hover \.home-mode-icon,[\s\S]*?\.home-page-shell \.tool-nav-item:hover \.nav-icon,[\s\S]*?transform: translateY\(-2px\) rotate\(-5deg\) scale\(1\.05\);/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.home-page-shell \.home-actions \.primary-button,[\s\S]*?transition: none;/);
});

test("homepage footer CTA overrides broad footer link contrast rules", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.app-footer a\.app-footer-start-link,[\s\S]*?\.home-page-shell \.app-footer a\.app-footer-start-link:visited \{[\s\S]*?color: #26301d !important;/);
  assert.match(styles, /\.home-page-shell \.app-footer a\.app-footer-start-link:hover,[\s\S]*?\.home-page-shell \.app-footer a\.app-footer-start-link:focus-visible \{[\s\S]*?color: #17200f !important;[\s\S]*?background: #f5ff8c !important;/);
  assert.match(styles, /\.home-page-shell \.app-footer a\.app-footer-start-link:active \{[\s\S]*?color: #17200f !important;[\s\S]*?background: #dce94a !important;/);
});

test("homepage desktop content and footer share the centered page grid", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /@media \(min-width: 901px\) \{[\s\S]*?\.home-page-shell \.content-wrap \{[\s\S]*?margin-left: auto !important;[\s\S]*?margin-right: auto !important;/);
  assert.match(styles, /\.home-page-shell \.content-wrap,[\s\S]*?\.home-page-shell \.app-footer \{[\s\S]*?width: calc\(100% - 7vw\) !important;/);
});

test("homepage footer aligns with the main content grid", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.app-footer \{[\s\S]*?width: calc\(100% - 7vw - 116px\) !important;[\s\S]*?margin: 46px calc\(3\.5vw \+ 58px\) 24px !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.app-footer \{[\s\S]*?width: calc\(100% - 52px\) !important;[\s\S]*?margin: 34px 26px 18px !important;/);
  assert.match(styles, /@media \(min-width: 901px\) \{[\s\S]*?\.home-page-shell \.app-footer-main \{[\s\S]*?grid-template-columns: minmax\(180px, 1fr\) minmax\(0, 2fr\) minmax\(180px, 1fr\);/);
});

test("homepage breadcrumb aligns with the directory content grid", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.breadcrumb-wrap \{[\s\S]*?width: calc\(100% - 7vw - 116px\) !important;[\s\S]*?margin: 0 calc\(3\.5vw \+ 58px\) !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.breadcrumb-wrap \{[\s\S]*?width: calc\(100% - 52px\) !important;[\s\S]*?margin: 0 26px !important;/);
  assert.match(styles, /@media \(max-width: 900px\) and \(min-width: 681px\) \{[\s\S]*?\.home-page-shell \.breadcrumb-wrap \{[\s\S]*?width: calc\(100% - 60px\) !important;[\s\S]*?margin: 0 30px !important;/);
});

test("homepage mobile footer collapses whitespace between link groups", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.app-footer-main \{[\s\S]*?align-items: start;[\s\S]*?gap: 20px;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.app-footer-links \{[\s\S]*?align-content: start;[\s\S]*?grid-auto-rows: max-content;[\s\S]*?gap: 16px 16px;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.app-footer-link-group nav \{[\s\S]*?gap: 8px;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.app-footer-link-group:last-child \{[\s\S]*?grid-column: 1 \/ -1;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.app-footer-link-group:last-child nav \{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.app-footer-start-link \{[\s\S]*?width: 100%;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.app-footer-start \{[\s\S]*?padding-top: 16px;/);
  assert.match(styles, /@media \(max-width: 360px\) \{[\s\S]*?\.home-page-shell \.app-footer-link-group:last-child \{[\s\S]*?grid-column: auto;/);
});

test("mobile export controls and Mock API hero fit narrow viewports", async () => {
  const styles = await read("styles/globals.css");
  const mockApi = await read("components/mock-api-page.jsx");

  assert.match(styles, /\.result-summary \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[^}]*overflow: visible/);
  assert.match(styles, /\.job-actions \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 9px; align-items: stretch; \}/);
  assert.match(styles, /\.pdf-editor-actions > \.secondary-button \{ flex: 1 1 calc\(50% - 4px\); min-width: 0; \}/);
  assert.match(styles, /\.pdf-editor-actions > \.primary-button \{ flex: 1 0 100%; width: 100%; \}/);
  assert.match(styles, /\.pdf-editor-actions > \.pdf-more-tools \{ display: flex; flex: 0 0 40px; \}/);
  assert.match(styles, /\.tool-view-tabs \{ display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\); width: 100%;[^}]*overflow: visible/);
  assert.match(styles, /@media \(max-width: 360px\) \{\s*\.result-summary \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(styles, /\.mock-api-diagram-mobile \{ display: grid;/);
  assert.match(mockApi, /className="mock-api-diagram-mobile"/);
  assert.doesNotMatch(styles, /\.mock-api-diagram \{ min-width: 640px/);
});

test("mobile history filters stay compact in one row", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.history-filters \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\); gap: 7px; padding: 9px; \}/);
  assert.match(styles, /\.history-filters input, \.history-filters select \{ padding: 8px 7px; font-size: 9px; text-overflow: ellipsis; \}/);
  assert.match(styles, /@media \(max-width: 360px\) \{\s*\.result-summary \{ grid-template-columns: minmax\(0, 1fr\); \}\s*\.history-filters \{ gap: 4px; padding: 7px; \}/);
});

test("mobile PDF export scrolls to the result widget", async () => {
  const shell = await read("components/pdf-editor.jsx");
  const styles = await read("styles/globals.css");

  assert.match(shell, /const jobCardRef = useRef\(null\)/);
  assert.match(shell, /window\.matchMedia\("\(max-width: 680px\)"\)\.matches/);
  assert.match(shell, /jobCardRef\.current\?\.scrollIntoView\(\{[\s\S]*block: "start"/);
  assert.match(shell, /className="pdf-job-result-anchor"/);
  assert.match(styles, /\.pdf-job-result-anchor \{ scroll-margin-top: calc\(var\(--topbar-height\) \+ 16px\); \}/);
});

test("mobile PDF retention controls do not keep desktop flex sizing", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.pdf-retention-heading \{ width: 100%; flex: 0 0 auto; \}/);
  assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*?\.pdf-retention-row \{[^}]*padding: 14px 20px 12px/);
  assert.match(styles, /\.pdf-retention-name \{ width: 100%; flex: 0 0 auto; \}/);
  assert.match(styles, /\.pdf-retention-row \.pdf-save-button \{ width: 100%; \}/);
});

test("tool pages use a shared widget stack with consistent outer spacing", async () => {
  const styles = await read("styles/globals.css");
  const toolShells = [
    "components/tool-page.jsx",
    "components/local-processing-tool-page.jsx",
    "components/svg-to-png-tool.jsx",
    "components/pdf-editor.jsx",
    "components/pdf-text-editor.jsx",
  ];

  for (const file of toolShells) {
    assert.match(await read(file), /className="tool-page-layout"/, `${file} should use the shared widget stack`);
  }

  assert.match(styles, /\.tool-page-layout \{[^}]*display: flex[^}]*flex-direction: column[^}]*gap: 18px/);
  assert.match(styles, /\.tool-page-layout > \* \{[^}]*margin-block-start: 0 !important[^}]*margin-block-end: 0 !important/);
  assert.match(styles, /\.workspace-grid \{[^}]*gap: 18px/);
  assert.match(styles, /\.mock-api-page \{ display: grid; gap: 22px; \}/);
});

test("hamburger navigation exposes all public user-facing route groups", async () => {
  const navigation = await read("components/app-shell.jsx");
  for (const href of [
    "/video-compressor",
    "/audio-extractor",
    "/mock-api",
    "/coming-soon",
    "/guides",
    "/browser-vs-local-agent",
    "/local-agent",
    "/how-to-setup-agent",
    "/offers",
    "/about",
    "/contact",
    "/privacy",
    "/terms",
  ]) {
    assert.match(navigation, new RegExp(`href: "${href}"`), `${href} should be reachable from the hamburger navigation`);
  }
  assert.match(navigation, /aria-label="Resources and support"/);
  assert.doesNotMatch(navigation, /href: "\/api\//);
  assert.doesNotMatch(navigation, /href: "\/downloads\//);
});

test("desktop tool content expands around the ad gutter", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.content-wrap \{ width: min\(1450px, calc\(100% - 2vw\)\); padding-top: 64px; \}/);
  assert.match(styles, /@media \(min-width: 901px\) \{\s*\.sidebar-hidden \.content-wrap \{ width: min\(1450px, calc\(100% - var\(--desktop-shell-gutter\) - 2vw\)\); margin-left: var\(--desktop-shell-gutter\); margin-right: auto; \}/);
});

test("consent banner keeps a fixed, hidden hydration placeholder", async () => {
  const runtime = await read("components/analytics.jsx");
  const styles = await read("styles/globals.css");

  assert.match(runtime, /analytics-consent-banner \$\{bannerOpen \? "is-open" : "is-hidden"\}/);
  assert.match(runtime, /role="region"/);
  assert.match(runtime, /aria-hidden=\{!bannerOpen\}/);
  assert.match(styles, /\.analytics-consent-banner \{[^}]*position: fixed[^}]*visibility: visible[^}]*opacity: 1/);
  assert.match(styles, /\.analytics-consent-banner\.is-hidden \{[^}]*visibility: hidden[^}]*opacity: 0[^}]*pointer-events: none/);
});
