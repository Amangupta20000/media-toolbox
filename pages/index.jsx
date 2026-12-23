import Link from "next/link";
import { Archive, ArrowRight, AudioLines, Code2, FileImage, FileText, Film, Image as ImageIcon, Laptop, Link2, PenLine, ShieldCheck, Sparkles } from "lucide-react";
import { AppShell } from "../components/app-shell.jsx";
import { AdsterraResponsiveBanner } from "../components/adsterra-responsive-banner.jsx";
import { HomeRecommendedCarousel } from "../components/home-recommended-carousel.jsx";
import { PRODUCT_NAME, PRODUCT_TAGLINE } from "../lib/site-metadata.js";

const toolDirectory = [
  { href: "/pdf-editor", label: "PDF editor", description: "Merge, reorder, add pages, and export a new document.", icon: FileText, category: "PDF tools" },
  { href: "/pdf-text-editor", label: "PDF text editor", description: "Replace searchable PDF text while preserving the layout.", icon: FileText, category: "PDF tools" },
  { href: "/pdf-compressor", label: "PDF compressor", description: "Reduce PDF file size with practical compression profiles.", icon: Archive, category: "PDF tools" },
  { href: "/pdf-to-images", label: "PDF to images", description: "Render PDF pages as PNG or JPG files in one ZIP archive.", icon: FileImage, category: "PDF tools" },
  { href: "/image-converter", label: "Image converter", description: "Convert JPG, PNG, GIF, BMP, and supported formats privately.", icon: ImageIcon, category: "Media tools" },
  { href: "/svg-to-png", label: "SVG to PNG", description: "Rasterize SVG artwork with transparent, solid, or gradient backgrounds.", icon: ImageIcon, category: "Media tools" },
  { href: "/video-repair", label: "Video repair", description: "Repair damaged video files with layered recovery methods.", icon: Film, category: "Media tools" },
  { href: "/video-compressor", label: "Video compressor", description: "Reduce video size with useful quality presets.", icon: Film, category: "Media tools" },
  { href: "/audio-extractor", label: "Audio extractor", description: "Create an audio file from a video locally.", icon: AudioLines, category: "Media tools" },
  { href: "/file-transfer", label: "File transfer", description: "Share a file directly between browsers with a QR code.", icon: Link2, category: "Extra tools" },
  { href: "/sign-pdf-online", label: "Sign PDFs and images", description: "Place a visible signature on PDFs and images.", icon: PenLine, category: "Extra tools", badge: "Beta" },
  { href: "/mock-api", label: "Mock API", description: "Build JSON APIs for frontend testing.", icon: Code2, category: "Extra tools" },
];

const toolCategories = [
  { label: "PDF tools", title: "Edit and organize", description: toolDirectory.filter((tool) => tool.category === "PDF tools").map((tool) => tool.label).join(" · ") },
  { label: "Media tools", title: "Convert and repair", description: toolDirectory.filter((tool) => tool.category === "Media tools").map((tool) => tool.label).join(" · ") },
  { label: "Extra tools", title: "Extract and mock", description: toolDirectory.filter((tool) => tool.category === "Extra tools").map((tool) => tool.label).join(" · ") },
];

const workflowSteps = [
  ["01 · Choose", "Pick a tool", "See supported formats, limits, and processing options first."],
  ["02 · Select", "Choose the mode", "Use Browser, Local agent, or configured Server when available."],
  ["03 · Export", "Keep control", "Download the result or retain it locally when the workflow allows."],
];

export default function HomePage() {
  return <AppShell>
    <section className="home-hero" aria-labelledby="home-title">
      <div className="home-hero-grid">
        <div>
          <div className="section-kicker"><span className="kicker-line" /> Your media · your way</div>
          <h1 id="home-title">Free private PDF and media tools</h1>
          <p>Convert images, repair videos, edit PDFs, and reduce document size with {PRODUCT_NAME}. {PRODUCT_TAGLINE} Connect the agent on macOS, Windows, or Linux to keep processing on your computer and your original files untouched.</p>
          <div className="home-actions">
            <Link className="primary-button" href="/pdf-editor" prefetch={false} data-analytics-cta="open_pdf_editor" data-analytics-surface="home">Open PDF editor <ArrowRight size={17} /></Link>
            <Link className="secondary-button" href="/image-converter" prefetch={false} data-analytics-cta="convert_image" data-analytics-surface="home">Try the private image converter</Link>
          </div>
          <div className="home-trust-line"><ShieldCheck size={17} /><span>No account required · originals untouched</span></div>
        </div>
        <div className="home-hero-panel" aria-label="Processing choices">
          <div className="home-hero-panel-topline"><span><span className="home-status-dot" /> NativeMedia workspace</span><span>Mode stays selectable</span></div>
          <div className="home-hero-panel-inner">
            <div className="home-hero-panel-label">Recommended starting points</div>
            <strong>What are you working on?</strong>
            <div className="home-hero-modes">
              <div><span className="home-mode-icon"><ImageIcon size={17} /></span><b>Browser mode</b><small>Temporary, download-only processing for supported files.</small><em>Start instantly</em></div>
              <div><span className="home-mode-icon"><Laptop size={17} /></span><b>Local agent</b><small>Device-side processing for larger and advanced workflows.</small><em>Use when connected</em></div>
            </div>
          </div>
          <Link className="home-panel-link" href="/browser-vs-local-agent">Compare modes <ArrowRight size={15} /></Link>
        </div>
      </div>
    </section>

    <AdsterraResponsiveBanner />

    <HomeRecommendedCarousel />

    <section className="home-section home-directory" aria-labelledby="home-tools-title">
      <div className="home-section-heading"><div><div className="section-kicker"><span className="kicker-line" /> Everything in one place</div><h2 id="home-tools-title">Choose the tool for your file</h2></div></div>
      <div className="home-category-grid">
        {toolCategories.map(({ label, title, description }) => <article className="home-category-card" key={label}><small>{label}</small><strong>{title}</strong><p>{description}</p></article>)}
      </div>
      <div className="home-process-grid">
        {workflowSteps.map(([step, title, description]) => <article className="home-process-card" key={step}><small>{step}</small><strong>{title}</strong><p>{description}</p></article>)}
      </div>
      <Link className="home-guide-banner" href="/browser-vs-local-agent"><span><small>Helpful guide</small><strong>Learn how Browser and Local processing differ.</strong><em>Understand privacy, limits, retention, and setup before your first file.</em></span><b>Read the guide <ArrowRight size={15} /></b></Link>
    </section>

  </AppShell>;
}
