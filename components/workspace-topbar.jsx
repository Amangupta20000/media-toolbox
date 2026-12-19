"use client";

import Link from "next/link";
import { ArrowRight, ChevronDown, Clock3, Menu, X } from "lucide-react";

/**
 * Shared top menu for the homepage and every route using the revamped
 * workspace chrome. Route pages provide state and link data; this component
 * owns the structure so the header cannot drift into page-specific copies.
 */
export function WorkspaceTopbar({
  topbarRef,
  showWorkspaceNavigation,
  menuLabel,
  menuExpanded,
  onToggleSidebar,
  headerMenu,
  openHeaderMenu,
  closeHeaderMenu,
  closeHeaderMenuOnBlur,
  toolGroups,
  toolOptions = [],
  currentPath,
  onToolChange,
  resourceLinks,
  localAgentStatus,
  agentSetupAttention,
  accessTimer,
}) {
  const renderMenu = (menu, label, children) => <div
    className="home-topbar-menu"
    onMouseEnter={() => openHeaderMenu(menu)}
    onMouseLeave={closeHeaderMenu}
    onFocus={() => openHeaderMenu(menu)}
    onBlur={closeHeaderMenuOnBlur}
  >
    <button
      type="button"
      className="home-topbar-trigger"
      aria-expanded={headerMenu === menu}
      aria-haspopup="true"
      onClick={() => openHeaderMenu(menu)}
    >
      {label} <ChevronDown size={14} />
    </button>
    {headerMenu === menu && <div className="home-topbar-dropdown" role="menu" aria-label={label}>{children}</div>}
  </div>;

  return <header className="topbar" ref={topbarRef}>
    <div className="topbar-leading">
      <button className="topbar-menu-button" type="button" aria-label={menuLabel} title={menuLabel} aria-controls="app-sidebar" aria-expanded={menuExpanded} onClick={onToggleSidebar}>
        {menuExpanded ? <X size={21} strokeWidth={2.5} aria-hidden="true" /> : <Menu size={21} strokeWidth={2.5} aria-hidden="true" />}
      </button>
      <Link href="/" className="topbar-brand" aria-label="NativeMedia Agent home" title="NativeMedia Agent home">
        <div className="topbar-brand-main">
          <div className="brand-mark"><img className="brand-logo" src="/media-toolbox-logo-64.png" srcSet="/media-toolbox-logo-64.png 64w, /media-toolbox-logo-128.png 128w" sizes="(max-width: 680px) 34px, 58px" width="58" height="58" decoding="async" alt="NativeMedia Agent logo" title="NativeMedia Agent" /></div>
          <div className="brand-copy"><span>NativeMedia</span><strong>Agent</strong></div>
        </div>
      </Link>
    </div>
    <div className="mobile-tool-picker">
      <label className="sr-only" htmlFor="mobile-tool-select">Select a tool</label>
      <select id="mobile-tool-select" value={toolOptions.some((item) => item.href === currentPath) ? currentPath : ""} onChange={(event) => onToolChange?.(event.target.value)} aria-label="Select a tool">
        <option value="">Select a tool</option>
        {toolOptions.map((item) => <option key={item.href} value={item.href}>{item.label}</option>)}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </div>
    {showWorkspaceNavigation && <nav className="home-topbar-nav" aria-label="Workspace navigation">
      {renderMenu("tools", "Tools", toolGroups.map((group) => <div className="home-topbar-dropdown-group" key={group.label}>
        <h4>{group.label}</h4>
        {group.items.map((item) => <Link key={item.href} href={item.href} role="menuitem" onClick={closeHeaderMenu}>
          <strong>{item.label}</strong>
          <small>{item.detail}</small>
        </Link>)}
      </div>))}
      {renderMenu("resources", "Resources", resourceLinks.map((item) => <Link key={item.href} href={item.href} role="menuitem" onClick={closeHeaderMenu}>
        <strong>{item.label}</strong>
        <small>{item.detail}</small>
      </Link>))}
    </nav>}
    <div className="topbar-actions">
      <Link href="/local-agent" className={`topbar-status ${localAgentStatus?.connected ? "connected" : ""} ${agentSetupAttention ? "agent-setup-cta" : ""}`} aria-label={localAgentStatus?.connected ? "Open connected local agent" : "Open local agent connection page"} title={localAgentStatus?.connected ? "Open connected local agent" : "Open local agent connection page"}>
        <span className={`status-pulse ${localAgentStatus?.connected ? "connected" : ""}`} />
        <span>{localAgentStatus?.connected ? "Agent connected" : "Agent setup"}</span>
        {agentSetupAttention && <ArrowRight className="topbar-setup-arrow" size={16} aria-hidden="true" />}
      </Link>
      {accessTimer && <div className={`agent-access-timer ${accessTimer.state}`} title={`${accessTimer.label}: ${accessTimer.value}`} aria-label={`${accessTimer.label} ${accessTimer.value}`}>
        <Clock3 size={15} />
        <span className="timer-label">{accessTimer.label}</span>
        <strong>{accessTimer.value}</strong>
      </div>}
    </div>
  </header>;
}
