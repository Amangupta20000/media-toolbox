import { AudioLines, Captions, Code2, FileMusic, GalleryHorizontalEnd, ImagePlus, PenLine, ScanLine, SlidersHorizontal, WandSparkles } from "lucide-react";
import Link from "next/link";
import { AppShell } from "../components/app-shell.jsx";
import { Design2Page } from "../components/design2-page.jsx";

const plannedTools = [
  ["Audio extractor", "Pull a clean audio track from any supported video file.", FileMusic, "Beta", "/audio-extractor"],
  ["Mock API", "Create JSON REST mocks for frontend testing in Browser mode or on localhost.", Code2, "Beta", "/mock-api"],
  ["Sign images & PDFs", "Create or upload visible signatures, then place them on images or PDF pages.", PenLine, "Beta", "/sign-pdf-online"],
  ["Audio converter", "Convert music and audio between MP3, WAV, AAC, FLAC, and more.", AudioLines],
  ["Video thumbnails", "Create sharp thumbnail images from any moment in a video.", GalleryHorizontalEnd],
  ["Subtitle tools", "Add, remove, convert, or repair subtitle tracks and captions.", Captions],
  ["Batch image resize", "Resize many images at once for web, social media, or email.", ScanLine],
  ["Image background remover", "Remove a simple background and export a clean cutout.", ImagePlus],
  ["Media cleanup", "Inspect files and remove metadata before sharing them.", SlidersHorizontal],
];

export default function ComingSoonPage() {
  return <AppShell>
    <Design2Page className="design2-coming-soon">
      <div className="page-heading"><div><div className="section-kicker"><span className="kicker-line" /> Planned tools</div><h1>More tools, on the way</h1><p>We are building a wider set of practical media utilities. Beta tools are available for testing while the remaining tools are planned.</p></div><div className="heading-note"><WandSparkles size={16} /><span>{plannedTools.length} tools planned or in beta</span></div></div>
      <section className="coming-soon-hero"><div className="coming-soon-hero-icon"><WandSparkles size={24} /></div><div><h2>Coming soon</h2><p>Each tool will use the same private, temporary processing workflow as the current utilities.</p></div></section>
      <div className="planned-tools-grid">{plannedTools.map(([name, description, Icon, status = "Planned", href], index) => { const card = <><div className="planned-tool-number">{String(index + 1).padStart(2, "0")}</div><div className="planned-tool-icon"><Icon size={21} /></div><div><h2>{name}</h2><p>{description}</p></div><span className={`planned-tool-status ${status.toLowerCase()}`}>{status}</span></>; return href ? <Link className="planned-tool-card" href={href} key={name}>{card}</Link> : <article className="planned-tool-card" key={name}>{card}</article>; })}</div>
    </Design2Page>
  </AppShell>;
}
