import Link from "next/link";
import { PRODUCT_NAME } from "../lib/site-metadata.js";

export function AppFooter() {
  return <footer className="app-footer">
    <div className="app-footer-main">
      <div className="app-footer-brand">
        <Link href="/" className="app-footer-brand-link" aria-label="NativeMedia Agent home" title="NativeMedia Agent home">
          <span className="app-footer-logo"><img src="/media-toolbox-logo-64.png" width="40" height="40" alt="" aria-hidden="true" /></span>
          <strong>{PRODUCT_NAME}</strong>
        </Link>
        <p>Private browser-first tools for media and PDFs. Start quickly, then connect the Local agent when your workflow needs more power.</p>
        <span className="app-footer-brand-note">Browser first · Originals untouched</span>
      </div>
      <div className="app-footer-links">
        <div className="app-footer-link-group">
          <h3>Explore</h3>
          <nav aria-label="Explore NativeMedia Agent">
            <Link href="/pdf-editor" title="PDF editor">PDF editor</Link>
            <Link href="/image-converter" title="Image converter">Image converter</Link>
            <Link href="/svg-to-png" title="SVG to PNG">SVG to PNG</Link>
            <Link href="/video-repair" title="Video repair">Video repair</Link>
            <Link href="/mock-api" title="Mock API">Mock API</Link>
          </nav>
        </div>
        <div className="app-footer-link-group">
          <h3>Resources</h3>
          <nav aria-label="NativeMedia Agent resources">
            <Link href="/guides" title="Practical guides">Guides</Link>
            <Link href="/browser-vs-local-agent" title="Browser vs Local agent">Browser vs Local agent</Link>
            <Link href="/local-agent" title="Check Local agent connection">Check Local agent connection</Link>
            <Link href="/how-to-setup-agent" title="Setup guide">Setup guide</Link>
          </nav>
        </div>
        <div className="app-footer-link-group">
          <h3>Support &amp; legal</h3>
          <nav aria-label="Support and legal links">
            <Link href="/about" title="About NativeMedia Agent">About</Link>
            <Link href="/contact" title="Contact Us">Contact Us</Link>
            <Link href="/privacy" title="Privacy Policy">Privacy Policy</Link>
            <Link href="/terms" title="Terms and Conditions">Terms and Conditions</Link>
          </nav>
        </div>
      </div>
      <div className="app-footer-start">
        <h3>Get started</h3>
        <Link href="/pdf-editor" className="app-footer-start-link">Open PDF editor <span aria-hidden="true">↗</span></Link>
        <p>No account required. Choose Browser mode or connect the Local agent.</p>
      </div>
    </div>
    <div className="app-footer-bottom">
      <div className="app-footer-copyright">© 2026 {PRODUCT_NAME}. All rights reserved.</div>
      <nav className="app-footer-utility" aria-label="Footer utilities">
        <button className="app-footer-consent-link" type="button" onClick={() => window.dispatchEvent(new Event("media-toolbox-open-analytics-consent"))}>Manage privacy choices</button>
        <a href="/sitemap.xml" title="Sitemap">Sitemap</a>
      </nav>
    </div>
  </footer>;
}
