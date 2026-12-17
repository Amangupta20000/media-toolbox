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
  const seoHead = await read("components/seo-head.jsx");
  const styles = await read("styles/globals.css");

  assert.match(seoHead, /<meta name="viewport" content="width=device-width, initial-scale=1" \/>/);
  assert.match(processingMode, /const modes = \["local", \.\.\.\(browserAvailable \? \["browser"\] : \[\]\), \.\.\.\(serverAvailable \? \["server"\] : \[\]\)\];/);
  assert.match(processingMode, /className="processing-location-widget__help" aria-live="polite"/);
  assert.doesNotMatch(toolPage, /keep-result-slot|keep-result-check|Keep final result on this device/);
  assert.match(toolPage, /form\.append\("retention", "keep"\)/);
  assert.match(styles, /\.capability-strip \{[^}]*height: 39px[^}]*overflow: hidden/);
  assert.match(styles, /\.processing-location-widget__options \{[^}]*grid-template-columns: repeat\(auto-fit/);
  assert.match(styles, /\.processing-location-widget__help \{[^}]*min-height: 42px/);
  assert.doesNotMatch(styles, /keep-result-slot|keep-result-check/);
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
  const topbar = await read("components/workspace-topbar.jsx");
  const styles = await read("styles/globals.css");

  assert.match(shell, /import \{ WorkspaceTopbar \} from "\.\/workspace-topbar\.jsx"/);
  assert.match(shell, /<WorkspaceTopbar[\s\S]*showWorkspaceNavigation=\{publicPage\}/);
  assert.doesNotMatch(shell, /<header className="topbar"/);
  assert.match(topbar, /className="topbar-menu-button"[^>]*aria-label=\{menuLabel\}[^>]*aria-controls="app-sidebar"[^>]*aria-expanded=\{menuExpanded\}/);
  assert.match(topbar, /<div className="topbar-leading">[\s\S]*className="topbar-menu-button"[\s\S]*className="topbar-brand"/);
  assert.match(topbar, /className="topbar-brand" aria-label="NativeMedia Agent home"/);
  assert.match(shell, /className=\{`mobile-scrim \$\{publicMenuOpen \? "visible" : ""\}`\} onClick=\{closeNavigation\}/);
  assert.match(shell, /const closeNavigation = \(\) => \{[\s\S]*?setMobileOpen\(false\);[\s\S]*?setHomeNavigationOpen\(false\);[\s\S]*?setHomeHeaderMenu\(null\);/);
  assert.match(styles, /\.home-page-shell \.topbar-leading \{[\s\S]*?flex: 0 0 auto;/);
  assert.match(styles, /\.home-page-shell \.topbar-leading \.topbar-brand \{[\s\S]*?margin-left: 0;/);
  assert.match(shell, /const revampedPage = homePage \|\| pdfWorkspacePage/);
  assert.match(shell, /const publicPage = !adminPage/);
  assert.match(shell, /const publicMenuOpen = mobileViewport \? mobileOpen : publicDesktopMenuOpen/);
  assert.match(shell, /const shellSidebarHidden = publicPage[\s\S]*?publicDesktopMenuOpen/);
  assert.match(shell, /\$\{publicPage \? "revamped-shell" : ""\}/);
});

test("Design 2 offer popup stays fixed above the shared footer", async () => {
  const shell = await read("components/app-shell.jsx");
  const styles = await read("styles/globals.css");
  const modal = await read("components/free-access-modal.jsx");

  assert.match(modal, /className="free-access-backdrop"/);
  assert.match(shell, /design2-public-shell > \*:not\(\.free-access-backdrop\)/);
  assert.match(shell, /design2-public-shell > \.free-access-backdrop \{[\s\S]*position: fixed !important;[\s\S]*z-index: 1100 !important;/);
  assert.match(styles, /\.free-access-backdrop \{[^}]*position: fixed[^}]*z-index: 1100/);
});

test("homepage Tools and Resources menus open on hover and close outside their menu surface", async () => {
  const shell = await read("components/app-shell.jsx");
  const topbar = await read("components/workspace-topbar.jsx");
  const styles = await read("styles/globals.css");

  assert.match(shell, /openHeaderMenu=\{openHomeHeaderMenu\}/);
  assert.match(shell, /closeHeaderMenu=\{closeHomeHeaderMenu\}/);
  assert.match(topbar, /className="home-topbar-menu"[\s\S]*onMouseEnter=\{\(\) => openHeaderMenu\(menu\)\}[\s\S]*onMouseLeave=\{closeHeaderMenu\}/);
  assert.match(topbar, /onFocus=\{\(\) => openHeaderMenu\(menu\)\}[\s\S]*onBlur=\{closeHeaderMenuOnBlur\}/);
  assert.match(topbar, /renderMenu\("tools", "Tools"/);
  assert.match(topbar, /renderMenu\("resources", "Resources"/);
  assert.match(shell, /const closeHomeHeaderMenuOnBlur = \(event\) => \{[\s\S]*?event\.currentTarget\.contains\(event\.relatedTarget\)/);
  assert.match(topbar, /className="home-topbar-trigger"[\s\S]*onClick=\{\(\) => openHeaderMenu\(menu\)\}/);
  assert.match(styles, /\.revamped-shell \.home-topbar-menu::after \{[\s\S]*top: 100%;[\s\S]*height: 13px;/);
});

test("homepage tool-menu hover keeps title and supporting text readable", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.revamped-shell \.home-topbar-dropdown a:hover strong,[\s\S]*?\.revamped-shell \.home-topbar-dropdown a:hover small,[\s\S]*?color: #1d261b !important;/);
  assert.match(styles, /\.revamped-shell \.home-topbar-dropdown a:focus-visible strong,[\s\S]*?\.revamped-shell \.home-topbar-dropdown a:focus-visible small,[\s\S]*?\.revamped-shell \.home-topbar-dropdown a:focus-visible svg/);
});

test("Design 2 topbar menu triggers have no default button fill", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /body \.app-shell\.design2-public-shell \.home-topbar-trigger,[\s\S]*?background-color: transparent !important;[\s\S]*?border-color: transparent !important;[\s\S]*?box-shadow: none !important;/);
});

test("Design 2 topbar dropdown keeps its surface and item text readable", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /body \.app-shell\.design2-public-shell \.home-topbar-dropdown \{[\s\S]*?radial-gradient\(ellipse at 50% 46%, rgba\(211, 176, 113, \.16\)/);
  assert.match(styles, /body \.app-shell\.design2-public-shell \.home-topbar-dropdown::before \{[\s\S]*?background: #25261f !important;/);
  assert.match(styles, /body \.app-shell\.design2-public-shell \.home-topbar-dropdown a small \{[\s\S]*?color: #b7b1a3 !important;/);
  assert.match(styles, /body \.app-shell\.design2-public-shell \.home-topbar-dropdown a:hover,[\s\S]*?background: #efff59 !important;/);
});

test("Design 2 compare-modes link is readable", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /body \.app-shell\.design2-public-shell \.home-panel-link \{[\s\S]*?font-size: clamp\(13px, 1vw, 15px\) !important;[\s\S]*?line-height: 1\.2 !important;/);
});

test("homepage recommended tools keeps the dark Design 2 theme", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.home-recommended \{\n  background:\n    radial-gradient\(ellipse at 50% 46%, rgba\(211, 176, 113, \.17\)/);
  assert.match(styles, /\.home-page-shell \.home-recommended-card \{\n  background: rgba\(16, 21, 19, \.82\) !important;\n  border-color: rgba\(211, 176, 113, \.32\) !important;\n\}/);
  assert.match(styles, /\.home-page-shell \.home-recommended-card\[data-virtual-card\]\[data-relative="0"\] \{\n  background: linear-gradient\(145deg, rgba\(30, 38, 31, \.98\)/);
});

test("homepage hamburger drawer uses the warm homepage palette", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.home-page-shell \.sidebar \{[\s\S]*?color: #f4f0e7 !important;[\s\S]*?background: linear-gradient\(155deg, rgba\(59, 56, 43, \.99\), rgba\(38, 37, 30, \.99\)\) !important;/);
  assert.match(styles, /\.home-page-shell \.sidebar \{[\s\S]*?top: calc\(var\(--topbar-height\) \+ 60px\) !important;[\s\S]*?max-height: calc\(100dvh - var\(--topbar-height\) - 78px\) !important;[\s\S]*?padding: 22px 16px 18px !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.home-page-shell \.sidebar \{[\s\S]*?top: calc\(var\(--topbar-height\) \+ 48px\) !important;[\s\S]*?max-height: calc\(100dvh - var\(--topbar-height\) - 60px\) !important;/);
  assert.match(styles, /\.home-page-shell:not\(\.home-menu-open\):not\(\.mobile-menu-open\) \.sidebar \{[\s\S]*?opacity: 0 !important;[\s\S]*?visibility: hidden !important;[\s\S]*?pointer-events: none !important;/);
  assert.match(styles, /\.home-page-shell \.tool-nav-item:hover,[\s\S]*?background: rgba\(235, 250, 86, \.12\) !important;[\s\S]*?border-color: rgba\(235, 250, 86, \.38\) !important;/);
  assert.match(styles, /\.home-page-shell \.nav-icon \{[\s\S]*?color: #d3b071 !important;[\s\S]*?background: rgba\(211, 176, 113, \.14\) !important;/);
  assert.match(styles, /\.home-page-shell \.privacy-card \{[\s\S]*?background: rgba\(16, 21, 19, \.46\) !important;[\s\S]*?border-color: rgba\(211, 176, 113, \.24\) !important;/);
});

test("shared Design 2 drawer stays above the scrim and remains interactive", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.revamped-shell \.sidebar \{[\s\S]*?z-index: 40 !important;[\s\S]*?filter: none !important;[\s\S]*?mix-blend-mode: normal !important;/);
  assert.match(styles, /\.revamped-shell \.mobile-scrim \{ z-index: 29 !important; \}/);
  assert.match(styles, /\.revamped-shell\.public-menu-open \.sidebar \{[\s\S]*?pointer-events: auto !important;/);
  assert.match(styles, /\.revamped-shell\.home-menu-open \.sidebar,\s*\.revamped-shell\.mobile-menu-open \.sidebar,\s*\.revamped-shell\.pdf-menu-open \.sidebar,\s*\.revamped-shell\.public-menu-open \.sidebar \{[\s\S]*?pointer-events: auto !important;/);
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

test("all shared helpful guides use the reusable Design 2 visual system", async () => {
  const styles = await read("styles/globals.css");
  const seoContent = await read("components/tool-seo-content.jsx");
  const toolPage = await read("components/tool-page.jsx");

  assert.match(seoContent, /className="tool-seo-content design2-guide-content"/);
  assert.match(seoContent, /className="tool-seo-content tool-faq-content design2-guide-content"/);
  assert.match(styles, /\.design2-guide-content\s*\{[\s\S]*?background: transparent !important;/);
  assert.match(styles, /\.design2-guide-content\s*\{[\s\S]*?background-image: none !important;/);
  assert.match(styles, /\.design2-guide-content::before\s*\{[\s\S]*?display: none !important;/);
  assert.match(toolPage, /\.design2-tool-page \.design2-guide-content\s*\{[\s\S]*?background: transparent !important;/);
  assert.match(toolPage, /\.design2-tool-page \.design2-guide-content\s*\{[\s\S]*?background-image: none !important;/);
  assert.match(toolPage, /\.design2-tool-page \.design2-guide-content::before\s*\{[\s\S]*?display: none !important;/);
  assert.doesNotMatch(styles, /\.design2-guide-content\s*\{[^}]*radial-gradient\(ellipse at 50% 46%, rgba\(211, 176, 113/);
  assert.doesNotMatch(toolPage, /\.design2-tool-page \.design2-guide-content\s*\{[^}]*radial-gradient\(ellipse at 50% 46%, rgba\(211,176,113/);
  assert.match(styles, /\.design2-guide-content \.tool-seo-related-link:hover,[\s\S]*?color: #25291f !important[\s\S]*?background: var\(--guide-lime\) !important/);
  assert.match(styles, /\.design2-guide-content \.tool-seo-related-link:hover :is\(strong, small, span:last-child\),[\s\S]*?color: #25291f !important[\s\S]*?-webkit-text-fill-color: #25291f !important/);
  assert.match(styles, /\.design2-guide-content \.tool-seo-faq-question svg \{ color: var\(--guide-gold\) !important; \}/);
  assert.match(styles, /@media \(max-width: 780px\) \{[\s\S]*?\.design2-guide-content \{ padding: 20px !important/);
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
    assert.match(await read(file), /tool-page-layout/, `${file} should use the shared widget stack`);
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

test("all routes keep the drawer closed by default and PDF workspaces use the homepage visual system", async () => {
  const shell = await read("components/app-shell.jsx");
  const pdfEditor = await read("components/pdf-editor.jsx");
  const placement = await read("lib/ad-placement.js");
  const styles = await read("styles/globals.css");

  assert.match(shell, /const pdfEditorPage = currentPath === "\/pdf-editor"/);
  assert.match(shell, /const pdfTextEditorPage = currentPath === "\/pdf-text-editor"/);
  assert.match(shell, /const pdfWorkspacePage = pdfEditorPage \|\| pdfTextEditorPage/);
  assert.match(shell, /const \[sidebarHidden, setSidebarHidden\] = useState\(true\)/);
  assert.match(shell, /pdfWorkspacePage \? "pdf-editor-page-shell"/);
  assert.match(shell, /revampedPage && <div className="home-announcement"/);
  assert.match(shell, /<WorkspaceTopbar[\s\S]*showWorkspaceNavigation=\{publicPage\}/);
  assert.match(shell, /setSidebarHidden\(true\)/);
  assert.match(styles, /\.pdf-editor-page-shell \{[\s\S]*--pdf-lime: #efff59/);
  assert.match(styles, /\.pdf-editor-page-shell \.topbar \{[\s\S]*position: sticky/);
  assert.match(styles, /\.pdf-editor-page-shell \.home-announcement \{[\s\S]*width: 100% !important[\s\S]*background: rgba\(16, 21, 19, \.64\)/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-text-editor-shell[\s\S]*background: rgba\(16, 21, 19, \.92\)/);
  assert.match(styles, /\.pdf-editor-page-shell \.theme-toggle \{[\s\S]*display: none/);
  assert.match(shell, /\.app-shell\.design2-public-shell::before \{[\s\S]*radial-gradient\(ellipse at 76% 22%/);
  assert.match(shell, /\.app-shell\.design2-public-shell::after \{[\s\S]*opacity: \.12 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.app-footer \{[\s\S]*background: rgba\(247,245,239,\.97\)/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*\.pdf-editor-page-shell \.app-footer \{[\s\S]*width: calc\(100% - 20px\)/);
  assert.match(styles, /\.pdf-editor-page-shell \.result-filename-input-wrap input \{[\s\S]*background: #22231f !important[\s\S]*border-color: rgba\(244, 240, 231, \.22\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.result-filename-input-wrap strong \{[\s\S]*background: #35352d !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-save-button \{[\s\S]*background: rgba\(154, 202, 170, \.12\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.result-summary > div \{[\s\S]*background: rgba\(255, 255, 255, \.045\) !important/);
  assert.match(styles, /Design 2: the PDF page heading[\s\S]*?\.pdf-editor-page-shell \.page-heading \.section-kicker \{[\s\S]*color: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.page-heading \.section-kicker \.kicker-line,[\s\S]*?\.pdf-capacity-note svg \{[\s\S]*background: #d3b071 !important;[\s\S]*color: #d3b071 !important/);
  assert.match(styles, /\.revamped-shell \.topbar \{[\s\S]*position: sticky !important;[\s\S]*width: min\(1240px, calc\(100% - 7vw\)\) !important/);
  assert.match(styles, /\.revamped-shell \.sidebar \{[\s\S]*position: fixed !important;[\s\S]*background: linear-gradient\(155deg, rgba\(59, 56, 43, \.99\), rgba\(38, 37, 30, \.99\)\) !important/);
  assert.match(styles, /\.revamped-shell\.home-menu-open \.sidebar,[\s\S]*\.revamped-shell\.pdf-menu-open \.sidebar,[\s\S]*\.revamped-shell\.public-menu-open \.sidebar \{[\s\S]*transform: translateX\(0\) !important/);
  assert.match(styles, /\.revamped-shell \.app-footer \{[\s\S]*width: min\(1240px, calc\(100% - 7vw\)\) !important[\s\S]*background: rgba\(247, 245, 239, \.97\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \{[\s\S]*--pdf-bg: #1b1c18 !important[\s\S]*--pdf-surface: #292a24 !important[\s\S]*--pdf-gold: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell::before \{[\s\S]*background: transparent !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-editor-layout,[\s\S]*\.pdf-editor-page-shell \.pdf-text-workspace \{ background: #1b1c18 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-text-box-controls,[\s\S]*background: #35352d !important[\s\S]*border-color: rgba\(154, 202, 170, \.45\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.text-box-resize-handle,[\s\S]*border-color: #9ed6bd !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.sidebar \{[\s\S]*position: fixed !important;[\s\S]*transform: translateX\(calc\(-100% - 40px\)\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell\.pdf-menu-open \.sidebar,[\s\S]*\.pdf-editor-page-shell\.mobile-menu-open \.sidebar \{[\s\S]*transform: translateX\(0\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell\.pdf-menu-open \.sidebar > \*,[\s\S]*\.pdf-editor-page-shell\.mobile-menu-open \.sidebar > \* \{[\s\S]*opacity: 1 !important/);
  assert.match(shell, /pdfWorkspacePage && !sidebarHidden \? "pdf-menu-open" : ""/);
  assert.match(styles, /\.pdf-editor-page-shell \.mobile-scrim\.visible \{[\s\S]*pointer-events: auto !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-empty-actions \.primary-button \{[\s\S]*background: #efff59 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-context-card,[\s\S]*background: rgba\(41, 42, 36, \.92\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-worked-example[\s\S]*border-color: rgba\(244, 240, 231, \.22\) !important/);
  assert.match(pdfEditor, /<ToolSeoContent pathname="\/pdf-editor" showResponsiveAd/);
  assert.match(pdfEditor, /<AdsterraNativeBanner \/>/);
  assert.match(placement, /responsive: Boolean\(showResponsiveAd && !isLocalAgentPage\)/);
  assert.match(placement, /secondary: Boolean\(showResponsiveAd && !isLocalAgentPage\)/);
});

test("image converter export rows use the Design 2 palette", async () => {
  const toolPage = await read("components/tool-page.jsx");

  assert.match(toolPage, /\.design2-tool-page \.batch-job-row \{/);
  assert.match(toolPage, /\.design2-tool-page \.batch-job-row\.complete \{/);
  assert.match(toolPage, /\.design2-tool-page \.batch-job-row-copy strong \{ color: var\(--tool2-ink\); \}/);
  assert.match(toolPage, /\.design2-tool-page \.result-filename-input-wrap input \{/);
  assert.match(toolPage, /background: rgba\(16, 21, 19, \.72\)/);
});

test("shared media guides use the reusable Design 2 widget system", async () => {
  const seoContent = await read("components/tool-seo-content.jsx");
  const toolPage = await read("components/tool-page.jsx");

  assert.match(seoContent, /className="tool-seo-content design2-guide-content"/);
  assert.match(seoContent, /className="tool-seo-content tool-faq-content design2-guide-content"/);
  assert.match(toolPage, /\.design2-tool-page \.design2-guide-content \{/);
  assert.match(toolPage, /\.design2-tool-page \.design2-guide-content \.tool-seo-panel,/);
  assert.match(toolPage, /\.design2-tool-page \.design2-guide-content \.tool-seo-comparison table/);
  assert.match(toolPage, /\.design2-tool-page \.design2-guide-content \.tool-seo-faq-question svg \{ color: var\(--tool2-gold\)/);
  assert.match(toolPage, /\.design2-tool-page \.design2-guide-content \.adsterra-standard-ad/);
});

test("public routes share one shell chrome and secondary content grid", async () => {
  const shell = await read("components/app-shell.jsx");
  const design2Page = await read("components/design2-page.jsx");
  const toolPage = await read("components/tool-page.jsx");
  const styles = await read("styles/globals.css");

  assert.match(shell, /const publicPage = !adminPage/);
  assert.match(shell, /showWorkspaceNavigation=\{publicPage\}/);
  assert.match(shell, /className=\{`mobile-scrim \$\{publicMenuOpen \? "visible" : ""\}`\}/);
  assert.match(styles, /\.revamped-shell:not\(\.home-page-shell\):not\(\.pdf-editor-page-shell\) \.content-wrap/);
  assert.match(styles, /\.revamped-shell:not\(\.home-page-shell\):not\(\.pdf-editor-page-shell\) \.content-wrap > \.agent-setup-banner \{[\s\S]*?width: min\(1240px, calc\(100% - 7vw\)\) !important/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.revamped-shell:not\(\.home-page-shell\):not\(\.pdf-editor-page-shell\) \.content-wrap > \.agent-setup-banner \{[\s\S]*?width: calc\(100% - 24px\) !important;[\s\S]*?margin-left: 12px !important;/);
  assert.match(styles, /\.revamped-shell:not\(\.home-page-shell\):not\(\.pdf-editor-page-shell\) \.breadcrumb-wrap/);
  assert.doesNotMatch(styles, /\.design2-public-shell:not\(\.revamped-shell\)/);
  assert.doesNotMatch(design2Page, /\.app-shell:has\(\.design2-page\) \.topbar/);
  assert.doesNotMatch(toolPage, /\.app-shell:has\(\.design2-tool-page\) \.topbar/);
});

test("revamped PDF zoom controls do not inherit the legacy white toolbar buttons", async () => {
  const editor = await read("components/pdf-editor.jsx");
  const styles = await read("styles/globals.css");

  assert.equal((editor.match(/className="icon-button pdf-zoom-button"/g) || []).length, 2);
  assert.match(editor, /data-preview-zoom-control="out"/);
  assert.match(editor, /className="pdf-zoom-value"/);
  assert.match(editor, /data-preview-zoom-control="reset"/);
  assert.match(editor, /data-preview-zoom-control="in"/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-zoom-controls \{[\s\S]*background: #292a24 !important;[\s\S]*border: 1px solid rgba\(211, 176, 113, \.45\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-zoom-button \{[\s\S]*color: #d3b071 !important;[\s\S]*background: #35352d !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-zoom-button:hover,[\s\S]*background: #ebfa56 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-zoom-value \{[\s\S]*color: #f4f0e7 !important;[\s\S]*font-size: 15px/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-zoom-value:hover,[\s\S]*background: #d3b071 !important;[\s\S]*border-color: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-preview-page\.selected \{[\s\S]*border-color: #ebfa56 !important;[\s\S]*box-shadow: 0 0 0 4px rgba\(235, 250, 86, \.14\) !important/);
  assert.match(styles, /@media \(max-width: 420px\) \{[\s\S]*\.pdf-editor-page-shell \.pdf-zoom-button \{[\s\S]*width: 34px;[\s\S]*height: 34px;/);
});

test("PDF editor action buttons share the warm hover treatment", async () => {
  const editor = await read("components/pdf-editor.jsx");
  const styles = await read("styles/globals.css");

  assert.doesNotMatch(editor, /onClick=\{openPdfPicker\}[^>]*title="Add PDF"/);
  assert.doesNotMatch(editor, /className="secondary-button pdf-save-button"[^>]*title=/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-editor-actions > \.secondary-button,[\s\S]*background: #35352d !important;[\s\S]*border-color: rgba\(211, 176, 113, \.38\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-editor-actions > \.primary-button,[\s\S]*background: #ebfa56 !important;[\s\S]*border-color: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-editor-actions > \.secondary-button:hover,[\s\S]*background: #ebfa56 !important;[\s\S]*transform: translateY\(-2px\)/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-editor-actions > \.primary-button:hover,[\s\S]*background: #f7ff9a !important;[\s\S]*transform: translateY\(-2px\)/);
  assert.match(styles, /\.pdf-editor-page-shell \.pdf-editor-actions > button:disabled,[\s\S]*background: #2a2b26 !important;[\s\S]*transform: none !important/);
});

test("PDF editor view tabs use the warm palette in inactive and active states", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /Design 2: keep the view switcher[\s\S]*?\.pdf-editor-page-shell \.tool-view-tabs \{[\s\S]*radial-gradient\(ellipse 130% 180% at 50% 0%, rgba\(183, 137, 62, \.18\)/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-view-tabs \{[\s\S]*linear-gradient\(145deg, rgba\(16, 21, 19, \.98\), rgba\(16, 21, 19, \.96\)\) !important;[\s\S]*border-color: rgba\(211, 176, 113, \.55\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-view-tabs button \{[\s\S]*color: #b7b1a3 !important;[\s\S]*background: transparent !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-view-tabs button:hover,[\s\S]*background: rgba\(235, 250, 86, \.12\) !important;[\s\S]*transform: translateY\(-1px\)/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-view-tabs button\.active \{[\s\S]*color: #20271c !important;[\s\S]*background: #ebfa56 !important;[\s\S]*border-color: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-worked-example \.section-kicker \{[\s\S]*color: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-worked-example \.section-kicker \.kicker-line \{[\s\S]*background: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-content \.section-kicker \{[\s\S]*color: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-content \.section-kicker \.kicker-line \{[\s\S]*background: #d3b071 !important/);
});

test("shared non-PDF view tabs keep hover distinct from the active state", async () => {
  const toolPage = await read("components/tool-page.jsx");
  const styles = await read("styles/globals.css");

  assert.match(toolPage, /<ToolViewTabs value=\{activeView\} onChange=\{setActiveView\}/);
  assert.match(styles, /Shared Design 2 tab contract[\s\S]*?\.tool-page-layout \.tool-view-tabs\.tool-view-tabs[\s\S]*?rgba\(183, 137, 62, \.18\)/);
  const hoverRule = styles.match(/html body \.app-shell \.tool-page-layout \.tool-view-tabs\.tool-view-tabs button:hover:not\(:disabled\)[\s\S]*?\n\}/)?.[0] ?? "";
  const activeRule = styles.match(/html body \.app-shell \.tool-page-layout \.tool-view-tabs\.tool-view-tabs button\.active[\s\S]*?\n\}/)?.[0] ?? "";
  assert.match(hoverRule, /background: rgba\(235, 250, 86, \.12\) !important;/);
  assert.match(activeRule, /background: #ebfa56 !important;/);
  assert.doesNotMatch(hoverRule, /background: #ebfa56 !important;/);
});

test("PDF processing options keep the comparison table in the warm palette", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.pdf-editor-page-shell \.processing-options-panel \{[\s\S]*background: linear-gradient\(145deg, rgba\(47, 46, 38, \.96\), rgba\(34, 35, 31, \.96\)\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.processing-format-table-wrap \{[\s\S]*background: #22231f !important;[\s\S]*border-color: rgba\(211, 176, 113, \.32\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.processing-format-table caption \{[\s\S]*color: #f4f0e7 !important;[\s\S]*background: #292a24 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.processing-format-table thead th \{[\s\S]*color: #f4f0e7 !important;[\s\S]*background: #35352d !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.processing-recommended \{[\s\S]*color: #20271c !important;[\s\S]*background: #9ed6bd !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.processing-available \{[\s\S]*color: #20271c !important;[\s\S]*background: #d3b071 !important/);
  assert.match(styles, /Design 2: remove the remaining blue processing-option accents[\s\S]*?\.pdf-editor-page-shell \.processing-options-panel \.section-kicker \{[\s\S]*color: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.processing-options-panel \.section-kicker \.kicker-line \{[\s\S]*background: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.processing-format-heading svg,[\s\S]*?\.processing-options-note svg \{[\s\S]*color: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.processing-format-action \{[\s\S]*background: rgba\(255, 255, 255, \.06\) !important;[\s\S]*border-color: rgba\(211, 176, 113, \.38\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.processing-format-action:hover,[\s\S]*background: #ebfa56 !important;[\s\S]*border-color: #d3b071 !important/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*\.pdf-editor-page-shell \.processing-format-table \{[\s\S]*min-width: 660px;/);
});

test("all public processing-location cards share the readable Design 2 selected state", async () => {
  const processingMode = await read("components/processing-mode.jsx");
  const styles = await read("styles/globals.css");
  const processingModeConsumers = [
    "components/tool-page.jsx",
    "components/local-processing-tool-page.jsx",
    "components/svg-to-png-tool.jsx",
    "components/pdf-editor.jsx",
    "components/pdf-text-editor.jsx",
    "components/sign-pdf-online.jsx",
  ];

  assert.match(processingMode, /className="processing-location-widget" data-component="processing-location"/);
  assert.match(processingMode, /className=\{`processing-location-widget__option \$\{value === mode \? "is-selected" : ""\} \$\{!available && value !== mode \? "is-unavailable" : ""\}`\}/);
  for (const file of processingModeConsumers) {
    assert.match(await read(file), /<ProcessingMode\b/, `${file} should use the shared ProcessingMode component`);
  }
  assert.match(styles, /ProcessingMode owns the processing-location widget completely[\s\S]*?\.processing-location-widget \{/);
  assert.match(styles, /\.processing-location-widget__option\.is-selected,[\s\S]*?background: #efff59 !important;[\s\S]*?opacity: 1 !important;/);
  assert.match(styles, /\.processing-location-widget\[data-component="processing-location"\] \.processing-location-widget__option\.is-selected,[\s\S]*?background-color: #efff59 !important;[\s\S]*?filter: none !important;/);
  assert.match(styles, /\.processing-location-widget__option\.is-selected > svg,[\s\S]*?color: #20271c !important;[\s\S]*?-webkit-text-fill-color: #20271c !important;/);
  assert.match(styles, /\.processing-location-widget__option\.is-unavailable:not\(\.is-selected\) \{[\s\S]*?opacity: \.58;/);
  assert.match(styles, /\.processing-location-widget__option:not\(\.is-selected\):not\(:disabled\):hover,[\s\S]*?background: rgba\(216, 180, 111, \.16\)/);
  assert.match(styles, /button:not\(\.json-beautifier-fold-placeholder\):not\(\.processing-location-widget__option\)/);
  assert.doesNotMatch(styles, /(?:\.app-shell|\.pdf-editor-page-shell|\.design2-tool-page|body|html body)[^\n{}]*processing-location-widget/);
  assert.doesNotMatch(styles, /\.processing-location-widget[^\n{}]*\b(?:blue|teal|navy)\b/i);
});

test("public file-picker actions keep readable contrast in Design 2", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.app-shell\.design2-public-shell \.browse-chip \{[\s\S]*?color: #1b241b !important;[\s\S]*?background: #efff59 !important;/);
  assert.match(styles, /\.app-shell\.design2-public-shell \.dropzone:hover \.browse-chip,[\s\S]*?background: #f7ff9a !important;[\s\S]*?border-color: #d3b071 !important;/);
});

test("PDF history uses the warm editor surfaces and action states", async () => {
  const history = await read("components/tool-history.jsx");
  const styles = await read("styles/globals.css");

  assert.match(styles, /\.pdf-editor-page-shell \.history-panel \{[\s\S]*background: linear-gradient\(145deg, rgba\(47, 46, 38, \.96\), rgba\(34, 35, 31, \.96\)\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-filters \{[\s\S]*background: rgba\(34, 35, 31, \.78\) !important;[\s\S]*border-color: rgba\(211, 176, 113, \.28\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-item \{[\s\S]*background: rgba\(41, 42, 36, \.92\) !important;[\s\S]*border-color: rgba\(211, 176, 113, \.28\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-item-icon \{[\s\S]*color: #d3b071 !important;[\s\S]*background: rgba\(211, 176, 113, \.14\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-item-copy small \{[\s\S]*color: #e1ba76 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-item-copy small \.history-status-badge \{[\s\S]*display: inline-flex !important;[\s\S]*color: #172018 !important;[\s\S]*background: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-item-copy small \{[\s\S]*display: flex;[\s\S]*align-items: center;[\s\S]*gap: 7px;/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-item-copy small \.history-item-location \{[\s\S]*min-width: 0;[\s\S]*text-overflow: ellipsis;[\s\S]*white-space: nowrap;/);
  assert.match(history, /className="history-item-location"/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-item-actions \.secondary-button:hover,[\s\S]*background: #ebfa56 !important;[\s\S]*transform: translateY\(-2px\)/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-preview-dialog \{[\s\S]*background: #292a24 !important;[\s\S]*border-color: rgba\(211, 176, 113, \.4\) !important/);
  assert.match(styles, /Design 2: the History section kicker[\s\S]*?\.pdf-editor-page-shell \.history-panel-heading \.section-kicker \{[\s\S]*color: #d3b071 !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.history-panel-heading \.section-kicker \.kicker-line \{[\s\S]*background: #d3b071 !important/);
  assert.match(styles, /@media \(max-width: 760px\) \{[\s\S]*\.pdf-editor-page-shell \.history-item-actions \{[\s\S]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
});

test("PDF guide alternates every second widget with the warm editorial treatment", async () => {
  const seo = await read("components/tool-seo-content.jsx");
  const styles = await read("styles/globals.css");

  assert.match(seo, /className=\{`tool-seo-guide-widget \$\{index % 2 === 1 \? "tool-seo-guide-widget-alt" : ""\}`\}/);
  assert.match(seo, /data-guide-index=\{index \+ 1\}/);
  assert.doesNotMatch(seo, /tool-seo-editorial-title|Make room for the right choice/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-guide-widget-alt \{[\s\S]*?border: 1px solid rgba\(211, 176, 113, \.42\);[\s\S]*?radial-gradient\(ellipse at 50% 48%/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-guide-widget-alt::before \{[\s\S]*?background-image: radial-gradient/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-guide-widget-alt \.tool-seo-panel h2,[\s\S]*?color: transparent !important;[\s\S]*?linear-gradient\(105deg, #f4f0e7 8%, #e2b761 92%\);[\s\S]*?-webkit-background-clip: text;[\s\S]*?-webkit-text-fill-color: transparent;/);
  assert.doesNotMatch(styles, /tool-seo-guide-widget-alt \.tool-seo-panel h2[\s\S]*?font-family: Georgia/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-guide-widget-alt \.tool-seo-panel li::marker,[\s\S]*?color: #d3b071 !important;/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-guide-widget-alt \.tool-seo-panel,[\s\S]*?background: rgba\(255, 255, 255, \.035\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-content \.tool-seo-panel li::marker,[\s\S]*?color: #d3b071 !important;/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-content \.tool-seo-comparison table[\s\S]*?background: #22231f !important;/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-content \.tool-seo-comparison-table-wrap[\s\S]*?border-color: rgba\(211, 176, 113, \.28\) !important;/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-content \.tool-seo-comparison-table thead th[\s\S]*?background: #35352d !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.pdf-editor-page-shell \.tool-seo-guide-widget-alt \{[\s\S]*?padding: 19px;[\s\S]*?border-radius: 21px;/);
});

test("PDF editor dark amber reference treatment stays scoped to the guide widget", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /Keep the reference treatment on the refreshed guide widget only/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-guide-widget-alt \{[\s\S]*?radial-gradient\(ellipse 55% 52% at 50% 50%, rgba\(183, 137, 62, \.24\)/);
  assert.doesNotMatch(styles, /Reference background for the refreshed guide widgets[\s\S]*?\.pdf-editor-page-shell \{[\s\S]*?background: #10131a !important;/);
  assert.doesNotMatch(styles, /Reference background for the refreshed guide widgets[\s\S]*?\.pdf-editor-page-shell::before/);
});

test("PDF guide cards and ad surface share the centered-gold Design 2 treatment", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /Design 2 final surface pass: the guide cards beside the ad/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-guide-widget-alt,[\s\S]*?radial-gradient\(ellipse 90% 150% at 50% 50%, rgba\(211, 176, 113, \.15\)/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-guide-widget-alt \.tool-seo-panel,[\s\S]*?background: rgba\(21, 23, 19, \.78\) !important/);
  assert.match(styles, /\.pdf-editor-page-shell \.tool-seo-guide-widget \.tool-seo-panel li::marker,[\s\S]*?color: #d3b071 !important/);
  assert.match(styles, /Design 2 final ad surface pass:[\s\S]*?radial-gradient\(ellipse 90% 140% at 50% 50%, rgba\(211, 176, 113, \.18\)/);
});

test("PDF editor content shares the homepage inner side grid", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /Keep the PDF workspace on the same inner content grid as the homepage/);
  assert.match(styles, /\.pdf-editor-page-shell \.content-wrap,[\s\S]*?\.pdf-editor-page-shell \.app-footer \{[\s\S]*?width: calc\(100% - 7vw - 116px\) !important;[\s\S]*?margin-left: calc\(3\.5vw \+ 58px\) !important;[\s\S]*?margin-right: calc\(3\.5vw \+ 58px\) !important;/);
  assert.match(styles, /@media \(max-width: 900px\) and \(min-width: 681px\) \{[\s\S]*?\.pdf-editor-page-shell \.content-wrap,[\s\S]*?\.pdf-editor-page-shell \.app-footer \{[\s\S]*?width: calc\(100% - 7vw - 60px\) !important;[\s\S]*?margin-left: calc\(3\.5vw \+ 30px\) !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.pdf-editor-page-shell \.content-wrap \{[\s\S]*?width: calc\(100% - 52px\) !important;[\s\S]*?margin-left: 26px !important;[\s\S]*?padding-left: 0 !important;/);
  assert.match(styles, /\.pdf-editor-page-shell \.breadcrumb-wrap,[\s\S]*?\.pdf-editor-page-shell \.app-footer \{[\s\S]*?width: calc\(100% - 52px\) !important;[\s\S]*?margin-left: 26px !important;/);
});

test("homepage and PDF editor use one canonical revamped topbar contract", async () => {
  const shell = await read("components/app-shell.jsx");
  const topbar = await read("components/workspace-topbar.jsx");
  const styles = await read("styles/globals.css");

  assert.match(shell, /<WorkspaceTopbar[\s\S]*showWorkspaceNavigation=\{publicPage\}/);
  assert.match(topbar, /return <header className="topbar"/);
  assert.match(styles, /Canonical shared workspace topbar/);
  assert.match(styles, /\.revamped-shell \{[\s\S]*?--home-font-sans: "DM Sans"[\s\S]*?--home-font-mono: "DM Mono"[\s\S]*?--home-font-display: "Instrument Serif"[\s\S]*?font-family: var\(--home-font-sans\) !important;/);
  assert.match(styles, /\.pdf-editor-page-shell \.page-heading h1 \{[\s\S]*?font-family: var\(--home-font-display\);/);
  assert.match(styles, /\.revamped-shell a,[\s\S]*?\.revamped-shell textarea \{[\s\S]*?font-family: var\(--home-font-sans, "DM Sans"/);
  assert.match(styles, /\.revamped-shell \.topbar \{[\s\S]*?width: min\(1240px, calc\(100% - 7vw\)\) !important;[\s\S]*?height: 68px !important;[\s\S]*?background: rgba\(247, 245, 239, \.95\) !important;/);
  assert.match(styles, /\.revamped-shell \.topbar-brand \{[\s\S]*?grid-template-columns: 48px minmax\(0, 1fr\) !important;[\s\S]*?min-width: 265px !important;/);
  assert.match(styles, /\.revamped-shell \.topbar-brand \{[\s\S]*?grid-template-rows: 1fr !important;[\s\S]*?align-items: center !important;/);
  assert.match(styles, /\.revamped-shell \.topbar-brand \.brand-mark \{[\s\S]*?grid-row: 1 !important;[\s\S]*?align-self: center !important;/);
  assert.match(styles, /\.revamped-shell \.topbar-menu-button \{[\s\S]*?width: 36px !important;[\s\S]*?height: 36px !important;/);
  assert.match(styles, /@media \(max-width: 680px\) \{[\s\S]*?\.revamped-shell \.topbar \{[\s\S]*?width: calc\(100% - 24px\) !important;[\s\S]*?height: 64px !important;/);
});

test("common controls, footer, and ad shells keep one authoritative Design 2 contract", async () => {
  const styles = await read("styles/globals.css");
  const contractStart = styles.lastIndexOf("Shared Design 2 common component contract");

  assert.ok(contractStart >= 0, "the shared Design 2 contract should be the final common-component layer");
  const contract = styles.slice(contractStart);

  assert.match(contract, /html body \.app-shell \.app-footer/);
  assert.match(contract, /background: linear-gradient\(145deg, rgba\(29, 33, 30, \.97\), rgba\(16, 21, 19, \.99\)\) !important/);
  assert.match(contract, /color: #f4efe4 !important/);
  assert.match(contract, /background: #efff59 !important/);
  assert.match(contract, /\.app-footer-start-link:hover/);
  assert.match(contract, /\.adsterra-standard-ad, \.adsterra-native-ad/);
  assert.match(contract, /html body \.app-shell\.home-page-shell \.adsterra-standard-ad \{[\s\S]*?width: auto !important;[\s\S]*?max-width: none !important;/);
  assert.doesNotMatch(contract, /rgba\(247,\s*245,\s*239/);
  assert.match(contract, /ProcessingMode owns the processing-location widget completely/);
  assert.doesNotMatch(contract, /\.app-shell\.design2-public-shell[^\n{}]*processing-location-widget/);
});
