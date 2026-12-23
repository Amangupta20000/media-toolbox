"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { Archive, AudioLines, BookOpen, ChevronDown, Code2, ExternalLink, FileImage, FileText, Film, Gift, Home, Image as ImageIcon, Link2, LockKeyhole, Mail, Scale, ShieldCheck, WandSparkles } from "lucide-react";
import { probeLocalAgent, requestLocalWebsiteAdminHandoff } from "./processing-client.js";
import { AppFooter } from "./app-footer.jsx";
import { FreeAccessModal } from "./free-access-modal.jsx";
import { metadataForPathname, normalizeSitePath } from "../lib/site-metadata.js";
import { formatAccessDuration } from "../lib/access-duration.js";
import { WorkspaceTopbar } from "./workspace-topbar.jsx";
import { getLocalAdminSession } from "./license-client.js";

const navigation = [
  { href: "/", label: "Home", detail: "NativeMedia Agent overview", icon: Home },
  { href: "/image-converter", label: "Image converter", detail: "Resize-free format conversion", icon: ImageIcon },
  { href: "/svg-to-png", label: "SVG to PNG", detail: "Rasterize SVG at any scale", icon: ImageIcon },
  { href: "/video-repair", label: "Video repair", detail: "Layered recovery workflow", icon: Film },
];

const pdfNavigation = [
  { href: "/pdf-editor", label: "PDF editor", detail: "Merge and arrange pages", icon: FileText },
  { href: "/pdf-text-editor", label: "PDF text editor", detail: "Edit existing PDF text", icon: FileText },
  { href: "/pdf-compressor", label: "PDF compressor", detail: "Reduce PDF file size", icon: Archive },
  { href: "/pdf-to-images", label: "PDF to images", detail: "Render pages as PNG or JPG", icon: FileImage },
];

const moreNavigation = [
  { href: "/file-transfer", label: "File transfer", detail: "Share files directly with a QR code", icon: Link2 },
  { href: "/video-compressor", label: "Video compressor", detail: "Reduce video file size", icon: Film },
  { href: "/audio-extractor", label: "Audio extractor", detail: "Create an audio file from video", icon: AudioLines },
  { href: "/mock-api", label: "Mock API", detail: "Build JSON APIs for testing", icon: Code2 },
  { href: "/coming-soon", label: "Coming soon", detail: "Planned tools and roadmap", icon: WandSparkles },
];

const resourceNavigation = [
  { href: "/guides", label: "Guides", detail: "Practical file workflow guides", icon: BookOpen },
  { href: "/browser-vs-local-agent", label: "Browser vs Local agent", detail: "Compare processing modes", icon: FileText },
  { href: "/local-agent", label: "Local agent", detail: "Check desktop connection", icon: ShieldCheck },
  { href: "/how-to-setup-agent", label: "Setup guide", detail: "Install and connect the agent", icon: ExternalLink },
  { href: "/offers", label: "Offers", detail: "Activation codes and access", icon: Gift },
  { href: "/about", label: "About", detail: "How NativeMedia Agent works", icon: ShieldCheck },
  { href: "/contact", label: "Contact", detail: "Support and privacy requests", icon: Mail },
  { href: "/privacy", label: "Privacy policy", detail: "How files and data are handled", icon: LockKeyhole },
  { href: "/terms", label: "Terms", detail: "Service terms and limitations", icon: Scale },
];

const workspaceToolGroups = [
  { label: "PDF tools", items: pdfNavigation },
  {
    label: "Media and extra tools",
    items: [
      ...navigation.filter((item) => item.href !== "/"),
      ...moreNavigation.filter((item) => item.href !== "/coming-soon"),
      { href: "/sign-pdf-online", label: "Sign PDFs and images", detail: "Place a visible signature", beta: true },
    ],
  },
];

const workspaceResourceLinks = resourceNavigation.filter((item) => [
  "/guides",
  "/browser-vs-local-agent",
  "/local-agent",
  "/how-to-setup-agent",
].includes(item.href));

function navigationItemIsActive(currentPath, href) {
  return currentPath === href || (href !== "/" && currentPath.startsWith(`${href}/`));
}

function breadcrumbLabelFor(pathname) {
  const normalizedPath = normalizeSitePath(pathname);
  return metadataForPathname(normalizedPath).breadcrumbLabel || metadataForPathname(normalizedPath).title.replace(/\s*\|\s*NativeMedia Agent$/, "");
}

function Breadcrumbs({ pathname }) {
  const normalizedPath = normalizeSitePath(pathname);
  const pageLabel = breadcrumbLabelFor(normalizedPath);
  return <div className="breadcrumb-wrap">
    <nav className="breadcrumb-nav" aria-label="Breadcrumb">
      {normalizedPath === "/" ? <span aria-current="page">Home</span> : <><Link href="/" title="Home">Home</Link><span className="breadcrumb-separator" aria-hidden="true">/</span><span aria-current="page">{pageLabel}</span></>}
    </nav>
  </div>;
}

function accessTimerFor(authorization, now, trialAvailable = false) {
  if (!authorization) return null;
  if (authorization.mode === "admin") return { label: "Access", value: "Unlimited", state: "admin" };

  if (authorization.mode === "trial" || authorization.mode === "activation") {
    const expiresAt = Number(authorization.expiresAt || 0);
    const remainingMs = expiresAt
      ? Math.max(0, expiresAt - now)
      : Math.max(0, Number(authorization.remainingMs || 0));
    if (!remainingMs) return { label: authorization.mode === "trial" ? "Trial" : "Access", value: "Expired", state: "expired" };

    return { label: authorization.mode === "trial" ? "Trial" : "Access", value: formatAccessDuration(remainingMs), state: authorization.mode };
  }

  if (authorization.legalAccepted && (authorization.trialAvailable || trialAvailable)) return { label: "Trial", value: "Ready", state: "available" };
  return { label: "Access", value: "Locked", state: "locked" };
}

function AgentSetupPrompt() {
  return <div className="agent-setup-banner" role="complementary" aria-label="NativeMedia Agent setup guide">
    <div className="agent-setup-banner-copy">
      <BookOpen size={23} aria-hidden="true" />
      <div>
        <strong>New to NativeMedia Agent?</strong>
        <span>Follow the platform-specific setup steps with visual guidance.</span>
      </div>
    </div>
    <Link className="secondary-button" href="/how-to-setup-agent" title="Open Local agent setup guide">Open setup guide <ExternalLink size={16} aria-hidden="true" /></Link>
  </div>;
}

export function AppShell({ children, hideAds = false, skipAccessChecks = false }) {
  const router = useRouter();
  const { pathname, asPath } = router;
  const currentPath = normalizeSitePath(asPath || pathname);
  const homePage = currentPath === "/";
  const adminPage = currentPath === "/admin" || currentPath === "/license-admin";
  const publicPage = !adminPage;
  const pdfEditorPage = currentPath === "/pdf-editor";
  const pdfTextEditorPage = currentPath === "/pdf-text-editor";
  const pdfWorkspacePage = pdfEditorPage || pdfTextEditorPage;
  const revampedPage = homePage || pdfWorkspacePage;
  const [sidebarHidden, setSidebarHidden] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileViewport, setMobileViewport] = useState(false);
  const [localAgentStatus, setLocalAgentStatus] = useState(null);
  const [websiteAdmin, setWebsiteAdmin] = useState(false);
  const [timerNow, setTimerNow] = useState(() => Date.now());
  const [pdfToolsOpen, setPdfToolsOpen] = useState(false);
  const [homeHeaderMenu, setHomeHeaderMenu] = useState(null);
  const [homeNavigationOpen, setHomeNavigationOpen] = useState(false);
  const homeTopbarRef = useRef(null);
  const [homeDrawerTop, setHomeDrawerTop] = useState(null);

  const pdfToolActive = pdfNavigation.some((item) => currentPath === item.href);

  useEffect(() => {
    // Every route uses the same browser-first composition: the tools drawer is
    // available from the hamburger, but never blocks the workspace on first
    // load. Reset route-local navigation when switching between pages so a
    // previously opened drawer cannot leak into another route.
    setSidebarHidden(true);
    setMobileOpen(false);
    setPdfToolsOpen(false);
    setHomeNavigationOpen(false);
    setHomeHeaderMenu(null);
  }, [currentPath]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 680px)");
    const handleViewportChange = (event) => setMobileViewport(event.matches);
    setMobileViewport(media.matches);
    media.addEventListener?.("change", handleViewportChange);
    return () => media.removeEventListener?.("change", handleViewportChange);
  }, []);

  useEffect(() => {
    if (skipAccessChecks) return undefined;
    let active = true;
    const handleAgentStatus = (event) => {
      if (active) setLocalAgentStatus(event.detail || { available: false, connected: false });
    };
    window.addEventListener("media-toolbox-agent-status", handleAgentStatus);

    const check = () => probeLocalAgent().then(async (value) => {
      if (active) setLocalAgentStatus(value);
      if (active && value.authorization?.mode === "admin") {
        try {
          const session = await getLocalAdminSession();
          if (!session.authenticated) {
            await requestLocalWebsiteAdminHandoff();
            if (active) setWebsiteAdmin(true);
          }
        } catch {
          // The local agent may be an older release or the website password
          // may differ. Keep the local Admin capability available for direct
          // Local Agent processing; website Admin access remains unchanged.
        }
      }
    }).catch(() => { if (active) setLocalAgentStatus({ available: false, connected: false }); });
    const refreshOnFocus = () => { if (document.visibilityState === "visible") check(); };
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);
    check();

    // The local-agent page owns its pairing checks. This shell only does one
    // status probe when a page is opened; repeated health polling is unnecessary.
    return () => {
      active = false;
      window.removeEventListener("media-toolbox-agent-status", handleAgentStatus);
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
    };
  }, [currentPath, skipAccessChecks]);

  useEffect(() => {
    if (skipAccessChecks) return undefined;
    let active = true;
    const refreshWebsiteAdmin = () => getLocalAdminSession()
      .then((session) => { if (active) setWebsiteAdmin(Boolean(session.authenticated)); })
      .catch(() => { if (active) setWebsiteAdmin(false); });
    const handleVisibility = () => { if (document.visibilityState === "visible") refreshWebsiteAdmin(); };
    window.addEventListener("media-toolbox-admin-auth", refreshWebsiteAdmin);
    window.addEventListener("focus", refreshWebsiteAdmin);
    window.addEventListener("storage", refreshWebsiteAdmin);
    document.addEventListener("visibilitychange", handleVisibility);
    refreshWebsiteAdmin();
    return () => {
      active = false;
      window.removeEventListener("media-toolbox-admin-auth", refreshWebsiteAdmin);
      window.removeEventListener("focus", refreshWebsiteAdmin);
      window.removeEventListener("storage", refreshWebsiteAdmin);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [skipAccessChecks]);

  const authorization = localAgentStatus?.authorization || localAgentStatus?.health?.authorization;
  const showAdminVideoTool = websiteAdmin || authorization?.mode === "admin";
  const adminVideoToolItem = { href: "/admin/video-url-to-mp4", label: "Video URL to MP4", detail: "Private administrator video converter", icon: Film };
  const visibleWorkspaceToolGroups = showAdminVideoTool
    ? [...workspaceToolGroups, { label: "Admin tools", items: [adminVideoToolItem] }]
    : workspaceToolGroups;
  const visibleWorkspaceToolOptions = visibleWorkspaceToolGroups.flatMap((group) => group.items);
  const accessTimer = accessTimerFor(authorization, timerNow, localAgentStatus?.health?.trialAvailable);
  const agentSetupAttention = Boolean(localAgentStatus && !localAgentStatus.connected);
  // The Local agent page already has its full setup card. Avoid stacking the
  // same call-to-action there and on the setup guide destination itself.
  const showAgentSetupPrompt = Boolean(localAgentStatus && !localAgentStatus.available && !mobileViewport && !homePage && currentPath !== "/local-agent" && currentPath !== "/how-to-setup-agent");

  const selectTool = (nextPath) => {
    if (!nextPath || nextPath === currentPath) return;
    router.push(nextPath);
  };

  useEffect(() => {
    if (!authorization?.expiresAt) return undefined;
    const timer = window.setInterval(() => setTimerNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [authorization?.expiresAt]);

  useEffect(() => {
    if (!publicPage) {
      setHomeDrawerTop(null);
      return undefined;
    }

    let frame = 0;
    const updateDrawerPosition = () => {
      frame = 0;
      const topbar = homeTopbarRef.current;
      if (!topbar) return;
      setHomeDrawerTop(Math.max(0, Math.round(topbar.getBoundingClientRect().bottom + 10)));
    };
    const scheduleDrawerPosition = () => {
      if (!frame) frame = window.requestAnimationFrame(updateDrawerPosition);
    };

    scheduleDrawerPosition();
    window.addEventListener("resize", scheduleDrawerPosition, { passive: true });
    window.addEventListener("scroll", scheduleDrawerPosition, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", scheduleDrawerPosition);
      window.removeEventListener("scroll", scheduleDrawerPosition);
    };
  }, [publicPage]);

  const toggleSidebar = () => {
    if (window.matchMedia("(max-width: 680px)").matches) {
      setMobileOpen((value) => !value);
      return;
    }
    if (homePage) {
      setHomeNavigationOpen((value) => !value);
      return;
    }
    setSidebarHidden((value) => !value);
  };

  const closeNavigation = () => {
    setMobileOpen(false);
    setHomeNavigationOpen(false);
    setHomeHeaderMenu(null);
    if (publicPage && !homePage) setSidebarHidden(true);
  };

  const openHomeHeaderMenu = (menu) => setHomeHeaderMenu(menu);
  const closeHomeHeaderMenu = () => setHomeHeaderMenu(null);
  const closeHomeHeaderMenuOnBlur = (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) closeHomeHeaderMenu();
  };

  useEffect(() => {
    if (!homeHeaderMenu) return undefined;
    const closeOnOutsidePointer = (event) => {
      if (!event.target.closest?.(".home-topbar-menu")) closeHomeHeaderMenu();
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") closeHomeHeaderMenu();
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [homeHeaderMenu]);

  const publicDesktopMenuOpen = homePage ? homeNavigationOpen : !sidebarHidden;
  const publicMenuOpen = mobileViewport ? mobileOpen : publicDesktopMenuOpen;
  const menuExpanded = publicPage ? publicMenuOpen : !sidebarHidden;
  const menuLabel = menuExpanded ? "Hide tools" : "Show tools";
  const shellStyle = homeDrawerTop == null ? undefined : { "--home-drawer-top-runtime": `${homeDrawerTop}px` };

  const shellSidebarHidden = publicPage
    ? (!mobileViewport && !publicDesktopMenuOpen)
    : sidebarHidden;

  return <>
    {!adminPage && <style jsx global>{`
      html:has(.design2-public-shell),
      body:has(.design2-public-shell) {
        background: #101513 !important;
      }

      body:has(.design2-public-shell) {
        color: #f4efe4 !important;
      }

      .app-shell.design2-public-shell {
        position: relative;
        min-height: 100vh;
        overflow-x: clip;
        background: #101513 !important;
      }

      .app-shell.design2-public-shell::before {
        content: "";
        position: fixed;
        inset: 0;
        z-index: 0;
        pointer-events: none;
        background:
          linear-gradient(115deg, transparent 0 19%, rgba(12, 14, 12, .42) 20% 24%, transparent 25% 55%, rgba(224, 198, 136, .09) 56% 58%, transparent 59%),
          linear-gradient(15deg, transparent 0 43%, rgba(248, 229, 164, .06) 44% 46%, transparent 47%),
          radial-gradient(ellipse at 76% 22%, rgba(210, 174, 105, .42), transparent 24%),
          radial-gradient(ellipse at 18% 74%, rgba(92, 84, 53, .34), transparent 34%),
          linear-gradient(145deg, #443f36 0%, #252722 45%, #171916 78%, #29241c 100%) !important;
      }

      .app-shell.design2-public-shell::after {
        content: "";
        position: fixed;
        inset: 0;
        z-index: 0;
        pointer-events: none;
        opacity: .12 !important;
        background-image: radial-gradient(rgba(255, 255, 255, .65) .55px, transparent .7px) !important;
        background-size: 5px 5px;
        mix-blend-mode: soft-light;
      }

      .app-shell.design2-public-shell .app-body,
      .app-shell.design2-public-shell .main-area,
      .app-shell.design2-public-shell .content-wrap {
        background: transparent !important;
      }

      .app-shell.design2-public-shell > *:not(.free-access-backdrop) {
        position: relative;
        z-index: 1;
      }

      .app-shell.design2-public-shell > .free-access-backdrop {
        position: fixed !important;
        inset: 0 !important;
        z-index: 1100 !important;
      }
    `}</style>}
    <div className={`app-shell ${publicPage ? "design2-public-shell" : ""} ${shellSidebarHidden ? "sidebar-hidden" : ""} ${mobileOpen ? "mobile-menu-open" : ""} ${publicMenuOpen ? "public-menu-open" : ""} ${homePage && homeNavigationOpen ? "home-menu-open" : ""} ${pdfWorkspacePage && !sidebarHidden ? "pdf-menu-open" : ""} ${homePage ? "home-page-shell" : ""} ${pdfWorkspacePage ? "pdf-editor-page-shell" : ""} ${publicPage ? "revamped-shell" : ""}`} style={shellStyle}>
    {revampedPage && <div className="home-announcement" aria-label="Private media workspace"><span>Private media workspace · Browser first</span><span>Local power when you need it →</span></div>}
    <WorkspaceTopbar
      topbarRef={publicPage ? homeTopbarRef : undefined}
      showWorkspaceNavigation={publicPage}
      menuLabel={menuLabel}
      menuExpanded={menuExpanded}
      onToggleSidebar={toggleSidebar}
      headerMenu={homeHeaderMenu}
      openHeaderMenu={openHomeHeaderMenu}
      closeHeaderMenu={closeHomeHeaderMenu}
      closeHeaderMenuOnBlur={closeHomeHeaderMenuOnBlur}
      toolGroups={visibleWorkspaceToolGroups}
      toolOptions={visibleWorkspaceToolOptions}
      currentPath={currentPath}
      onToolChange={selectTool}
      resourceLinks={workspaceResourceLinks}
      localAgentStatus={localAgentStatus}
      agentSetupAttention={agentSetupAttention}
      accessTimer={accessTimer}
    />
    <div className="app-body">
      <div className={`mobile-scrim ${publicMenuOpen ? "visible" : ""}`} onClick={closeNavigation} />
      <aside id="app-sidebar" className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}>
        <nav className="tool-nav" aria-label="Tools">
          {navigation.map((item) => {
            const Icon = item.icon;
            const active = navigationItemIsActive(currentPath, item.href);
            return <Link key={item.href} href={item.href} className={`tool-nav-item ${active ? "active" : ""}`} onClick={() => setMobileOpen(false)} title={item.label}>
              <span className="nav-icon"><Icon size={19} /></span>
              <span className="nav-copy"><span className="nav-label-row"><strong>{item.label}</strong>{item.beta && <span className="nav-beta">Beta</span>}</span><small>{item.detail}</small></span>
              {active && <span className="active-dot" />}
            </Link>;
          })}
          <div className="pdf-tools-group">
            <button type="button" className={`tool-nav-item pdf-tools-trigger ${pdfToolActive ? "active" : ""}`} aria-expanded={pdfToolsOpen} aria-haspopup="true" aria-controls="pdf-tools-subnav" onClick={() => setPdfToolsOpen((value) => !value)} title="PDF tools">
              <span className="nav-icon"><FileText size={19} /></span>
              <span className="nav-copy"><span className="nav-label-row"><strong>PDF tools</strong></span><small>Edit, manage, and compress PDFs</small></span>
              <ChevronDown className="pdf-tools-chevron" size={18} aria-hidden="true" />
            </button>
            {pdfToolsOpen && <div id="pdf-tools-subnav" className="pdf-tools-subnav" role="group" aria-label="PDF tools">
              {pdfNavigation.map((item) => {
                const Icon = item.icon;
                const active = navigationItemIsActive(currentPath, item.href);
                return <Link key={item.href} href={item.href} className={`tool-nav-item pdf-tool-child ${active ? "active" : ""}`} onClick={() => setMobileOpen(false)} title={item.label}>
                  <span className="nav-icon"><Icon size={17} /></span>
                  <span className="nav-copy"><span className="nav-label-row"><strong>{item.label}</strong>{item.beta && <span className="nav-beta">Beta</span>}</span><small>{item.detail}</small></span>
                  {active && <span className="active-dot" />}
                </Link>;
              })}
            </div>}
          </div>
        </nav>
        <div className="sidebar-label coming-soon-nav-label">More tools</div>
        <nav className="tool-nav" aria-label="More tools">
          {moreNavigation.map((item) => { const Icon = item.icon; const active = navigationItemIsActive(currentPath, item.href); return <Link key={item.href} href={item.href} className={`tool-nav-item ${active ? "active" : ""}`} onClick={() => setMobileOpen(false)} title={item.label}><span className="nav-icon"><Icon size={19} /></span><span className="nav-copy"><strong>{item.label}</strong><small>{item.detail}</small></span>{active && <span className="active-dot" />}</Link>; })}
        </nav>
        <div className="sidebar-label sidebar-label-secondary">Resources &amp; support</div>
        <nav className="tool-nav" aria-label="Resources and support">
          {resourceNavigation.map((item) => { const Icon = item.icon; const active = navigationItemIsActive(currentPath, item.href); return <Link key={item.href} href={item.href} className={`tool-nav-item ${active ? "active" : ""}`} onClick={() => setMobileOpen(false)} title={item.label}><span className="nav-icon"><Icon size={19} /></span><span className="nav-copy"><strong>{item.label}</strong><small>{item.detail}</small></span>{active && <span className="active-dot" />}</Link>; })}
        </nav>
        <div className="sidebar-footer">
          <div className="privacy-card"><ShieldCheck size={17} /><div><strong>Private by design</strong><span>Temporary data follows cleanup rules; local results are kept only when you choose.</span></div></div>
          <span className="version-label">v1.0 · Local agent</span>
        </div>
      </aside>
      <main className="main-area">
        <div className="content-wrap">{showAgentSetupPrompt && <AgentSetupPrompt />}{children}</div>
        <Breadcrumbs pathname={currentPath} />
        <div id="mobile-native-ad-dock" className="mobile-native-ad-dock" aria-label="Advertisement" />
        <AppFooter />
      </main>
    </div>
    {!hideAds && <FreeAccessModal pathname={currentPath} localAgentStatus={localAgentStatus} />}
    </div>
  </>;
}
