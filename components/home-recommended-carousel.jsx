"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

const recommendedTools = [
  { href: "/pdf-editor", label: "PDF editor", category: "PDF tool · 01", description: "Merge files, reorder pages, add images, and export a new document.", action: "Open PDF editor" },
  { href: "/image-converter", label: "Image converter", category: "Media tool · 02", description: "Convert common image formats without uploading your source file.", action: "Open image converter" },
  { href: "/svg-to-png", label: "SVG to PNG", category: "Media tool · 03", description: "Create crisp PNG output with transparent, solid, or gradient backgrounds.", action: "Open SVG to PNG" },
  { href: "/video-repair", label: "Repair video", category: "Media tool · 04", description: "Try layered local recovery while keeping the original file untouched.", action: "Repair video" },
];

const CAROUSEL_RADIUS = 5;

const DESKTOP_POSITIONS = {
  "-5": { left: -76, scale: 0.28, opacity: 0.14, blur: 2.8, zIndex: 0 },
  "-4": { left: -53, scale: 0.36, opacity: 0.20, blur: 2.3, zIndex: 0 },
  "-3": { left: -30, scale: 0.46, opacity: 0.28, blur: 1.8, zIndex: 0 },
  "-2": { left: -7, scale: 0.60, opacity: 0.42, blur: 1.2, zIndex: 1 },
  "-1": { left: 15, scale: 0.82, opacity: 0.68, blur: 0.5, zIndex: 2 },
  "0": { left: 38, scale: 1, opacity: 1, blur: 0, zIndex: 4 },
  "1": { left: 61, scale: 0.82, opacity: 0.68, blur: 0.5, zIndex: 2 },
  "2": { left: 84, scale: 0.60, opacity: 0.42, blur: 1.2, zIndex: 1 },
  "3": { left: 107, scale: 0.46, opacity: 0.28, blur: 1.8, zIndex: 0 },
  "4": { left: 130, scale: 0.36, opacity: 0.20, blur: 2.3, zIndex: 0 },
  "5": { left: 153, scale: 0.28, opacity: 0.14, blur: 2.8, zIndex: 0 },
};

const MOBILE_POSITIONS = {
  "-5": { left: -206, scale: 0.30, opacity: 0.10, blur: 2.8, zIndex: 0 },
  "-4": { left: -160, scale: 0.36, opacity: 0.16, blur: 2.3, zIndex: 0 },
  "-3": { left: -114, scale: 0.46, opacity: 0.24, blur: 1.8, zIndex: 0 },
  "-2": { left: -68, scale: 0.58, opacity: 0.36, blur: 1.5, zIndex: 1 },
  "-1": { left: -22, scale: 0.82, opacity: 0.62, blur: 0.7, zIndex: 2 },
  "0": { left: 27, scale: 1, opacity: 1, blur: 0, zIndex: 4 },
  "1": { left: 76, scale: 0.82, opacity: 0.62, blur: 0.7, zIndex: 2 },
  "2": { left: 125, scale: 0.58, opacity: 0.36, blur: 1.5, zIndex: 1 },
  "3": { left: 171, scale: 0.46, opacity: 0.24, blur: 1.8, zIndex: 0 },
  "4": { left: 217, scale: 0.36, opacity: 0.16, blur: 2.3, zIndex: 0 },
  "5": { left: 263, scale: 0.30, opacity: 0.10, blur: 2.8, zIndex: 0 },
};

// Mobile cards are positioned from the component state instead of relying on
// competing data-attribute selectors. That keeps the active card centered
// during the timer transition as each virtual card changes relative position.
function mobilePositionFor(relative) {
  if (relative === 0) {
    return {
      left: "50%",
      width: "min(72%, 280px)",
      opacity: 1,
      transform: "translateX(-50%) scale(1)",
      filter: "none",
      visibility: "visible",
      pointerEvents: "auto",
      zIndex: 4,
    };
  }

  if (relative === -1 || relative === 1) {
    return {
      left: relative === -1 ? "14%" : "86%",
      width: "min(72%, 280px)",
      opacity: 0.42,
      transform: "translateX(-50%) scale(.82)",
      filter: "blur(.7px) saturate(.55)",
      visibility: "visible",
      pointerEvents: "none",
      zIndex: 2,
    };
  }

  return {
    left: "50%",
    width: "min(72%, 280px)",
    opacity: 0,
    transform: "translateX(-50%) scale(.82)",
    filter: "blur(1.4px) saturate(.42)",
    visibility: "hidden",
    pointerEvents: "none",
    zIndex: 0,
  };
}

function makeCards() {
  return Array.from({ length: CAROUSEL_RADIUS * 2 + 1 }, (_, index) => ({
    id: `recommended-card-${index}`,
    relative: index - CAROUSEL_RADIUS,
  }));
}

function sourceIndexFor(activeIndex, relative) {
  return ((activeIndex + relative) % recommendedTools.length + recommendedTools.length) % recommendedTools.length;
}

function moveCards(cards, step) {
  const teleportedIds = [];
  const nextCards = cards.map((card) => {
    let relative = card.relative - step;
    if (relative < -CAROUSEL_RADIUS) {
      relative = CAROUSEL_RADIUS;
      teleportedIds.push(card.id);
    }
    if (relative > CAROUSEL_RADIUS) {
      relative = -CAROUSEL_RADIUS;
      teleportedIds.push(card.id);
    }
    return { ...card, relative };
  });
  return { cards: nextCards, teleportedIds };
}

export function HomeRecommendedCarousel() {
  const [activeIndex, setActiveIndex] = useState(0);
  const cardsRef = useRef(null);
  const [cards, setCards] = useState(() => {
    const initialCards = makeCards();
    cardsRef.current = initialCards;
    return initialCards;
  });
  const [instantCardIds, setInstantCardIds] = useState(() => new Set());
  const [isMobile, setIsMobile] = useState(false);
  const viewportRef = useRef(null);
  const touchStart = useRef(null);
  const timer = useRef(null);

  const suppressTransitions = useCallback((cardIds) => {
    if (cardIds.length === 0) return;
    setInstantCardIds(new Set(cardIds));
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => setInstantCardIds(new Set())));
  }, []);

  useEffect(() => {
    const updateViewport = () => setIsMobile(window.matchMedia("(max-width: 680px)").matches);
    updateViewport();
    window.addEventListener("resize", updateViewport);
    return () => window.removeEventListener("resize", updateViewport);
  }, []);

  // The old mobile implementation used native horizontal scrolling. Reset
  // any scroll position restored by the browser so the virtual deck always
  // starts from the same centered coordinate system.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    viewport.scrollLeft = 0;
    const frame = window.requestAnimationFrame(() => {
      viewport.scrollLeft = 0;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isMobile]);

  const restart = useCallback(() => {
    window.clearInterval(timer.current);
    timer.current = window.setInterval(() => {
      if (!document.hidden) {
        const { cards: nextCards, teleportedIds } = moveCards(cardsRef.current, 1);
        cardsRef.current = nextCards;
        setCards(nextCards);
        suppressTransitions(teleportedIds);
        setActiveIndex((current) => (current + 1) % recommendedTools.length);
      }
    }, 4200);
  }, [suppressTransitions]);

  useEffect(() => {
    restart();
    return () => window.clearInterval(timer.current);
  }, [restart]);

  const move = (step) => {
    const { cards: nextCards, teleportedIds } = moveCards(cardsRef.current, step);
    cardsRef.current = nextCards;
    setCards(nextCards);
    suppressTransitions(teleportedIds);
    setActiveIndex((current) => (current + step + recommendedTools.length) % recommendedTools.length);
    restart();
  };

  const jumpTo = (index) => {
    setActiveIndex(index);
    const nextCards = cardsRef.current.map((card, cardIndex) => ({ ...card, relative: cardIndex - CAROUSEL_RADIUS }));
    cardsRef.current = nextCards;
    setCards(nextCards);
    suppressTransitions(nextCards.map((card) => card.id));
    restart();
  };

  const handleTouchStart = (event) => {
    const touch = event.changedTouches[0];
    touchStart.current = { x: touch?.clientX ?? 0, y: touch?.clientY ?? 0 };
    window.clearInterval(timer.current);
  };

  const handleTouchEnd = (event) => {
    if (!touchStart.current) return;
    const touch = event.changedTouches[0];
    const distanceX = (touch?.clientX ?? 0) - touchStart.current.x;
    const distanceY = (touch?.clientY ?? 0) - touchStart.current.y;
    touchStart.current = null;
    if (Math.abs(distanceX) > 36 && Math.abs(distanceX) > Math.abs(distanceY)) move(distanceX < 0 ? 1 : -1);
    else restart();
  };

  const positions = isMobile ? MOBILE_POSITIONS : DESKTOP_POSITIONS;

  return <section className="home-section home-recommended recommended-carousel" aria-labelledby="home-recommended-title">
    <div className="recommended-heading home-section-heading">
      <h2 id="home-recommended-title">Recommended tools</h2>
    </div>
    <div ref={viewportRef} className="home-recommended-viewport recommend-viewport" onMouseEnter={() => window.clearInterval(timer.current)} onMouseLeave={restart} onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd} onTouchCancel={restart}>
      <div className="home-recommended-track">
        {cards.map((card) => {
          const tool = recommendedTools[sourceIndexFor(activeIndex, card.relative)];
          const position = positions[String(card.relative)] || positions[String(CAROUSEL_RADIUS)];
          const mobilePosition = isMobile ? mobilePositionFor(card.relative) : null;
          const active = card.relative === 0;
          return <Link className={`home-recommended-card recommend-card${active ? " active" : ""}`} data-virtual-card="true" data-relative={card.relative} data-source-index={sourceIndexFor(activeIndex, card.relative)} href={tool.href} prefetch={false} key={card.id} aria-hidden={!active} tabIndex={active ? 0 : -1} style={{ left: mobilePosition?.left ?? `${position.left}%`, width: mobilePosition?.width, opacity: mobilePosition?.opacity ?? position.opacity, transform: mobilePosition?.transform ?? `scale(${position.scale})`, filter: mobilePosition?.filter ?? `blur(${position.blur}px) saturate(${active ? 1 : 0.55})`, visibility: mobilePosition?.visibility, pointerEvents: mobilePosition?.pointerEvents, zIndex: mobilePosition?.zIndex ?? position.zIndex, ...(instantCardIds.has(card.id) ? { transition: "none" } : {}) }}>
            <span>
              <small>{tool.category}</small>
              <strong>{tool.label}</strong>
              <span>{tool.description}</span>
            </span>
            <b>{tool.action} <span aria-hidden="true">↗</span></b>
          </Link>;
        })}
      </div>
    </div>
    <div className="home-carousel-controls recommended-controls" aria-label="Recommended tools controls">
      <button type="button" className="home-carousel-arrow" data-recommend-prev onClick={() => move(-1)} aria-label="Previous recommended tool">‹</button>
      <div className="home-carousel-dots recommended-dots" aria-label="Recommended tool pages">
        {recommendedTools.map(({ href }, index) => <button key={href} type="button" className={index === activeIndex ? "active" : ""} data-recommend-index={index} onClick={() => jumpTo(index)} aria-label={`Show recommended tool ${index + 1}`} aria-current={index === activeIndex ? "true" : "false"} />)}
      </div>
      <button type="button" className="home-carousel-arrow" data-recommend-next onClick={() => move(1)} aria-label="Next recommended tool">›</button>
    </div>
  </section>;
}
