"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAdLifecycle } from "./ad-lifecycle.js";

const BANNER_PLACEMENTS = {
  primary: {
    desktop: {
      id: "4dded9c08ff44c0a1065bbfc746caf0c",
      src: "https://bauval.org/22/4dded9c08ff44c0a1065bbfc746caf0c",
      options: { key: "4dded9c08ff44c0a1065bbfc746caf0c", format: "iframe", height: 60, width: 468, params: {} },
    },
    mobile: {
      id: "294fa97b1cd4086e19b0d065698254cb",
      src: "https://bauval.org/22/294fa97b1cd4086e19b0d065698254cb",
      options: { key: "294fa97b1cd4086e19b0d065698254cb", format: "iframe", height: 50, width: 320, params: {} },
    },
  },
  secondary: {
    desktop: {
      id: "764e8a37d547c9836174b45a9aa6392c",
      src: "https://bauval.org/22/764e8a37d547c9836174b45a9aa6392c",
      options: { key: "764e8a37d547c9836174b45a9aa6392c", format: "iframe", height: 60, width: 468, params: {} },
    },
    mobile: {
      id: "02cdbbb30585ac335349d4b678e1a9ec",
      src: "https://bauval.org/22/02cdbbb30585ac335349d4b678e1a9ec",
      options: { key: "02cdbbb30585ac335349d4b678e1a9ec", format: "iframe", height: 50, width: 320, params: {} },
    },
  },
};

export function AdsterraResponsiveBanner({ variant = "primary" } = {}) {
  const [mobile, setMobile] = useState(false);
  const [placementIndex, setPlacementIndex] = useState(0);
  const [messageNonce, setMessageNonce] = useState("");
  const frameRef = useRef(null);
  const placementIndexRef = useRef(0);
  const { slotRef, shouldRender, refreshToken, status, markLoading, markLoaded, markEmpty } = useAdLifecycle(true);
  const placementVariants = useMemo(() => {
    const mode = mobile ? "mobile" : "desktop";
    const primary = BANNER_PLACEMENTS.primary[mode];
    const secondary = BANNER_PLACEMENTS.secondary[mode];
    return variant === "secondary" ? [secondary, primary] : [primary, secondary];
  }, [mobile, variant]);
  const placement = placementVariants[placementIndex] || null;

  useEffect(() => {
    const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setMessageNonce(random);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 680px)");
    const update = (event) => {
      setMobile(event.matches);
      placementIndexRef.current = 0;
      setPlacementIndex(0);
    };
    update(media);
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, [variant]);

  const tryNextPlacement = useCallback(() => {
    const nextIndex = placementIndexRef.current + 1;
    if (nextIndex >= placementVariants.length) {
      markEmpty();
      return;
    }
    placementIndexRef.current = nextIndex;
    setPlacementIndex(nextIndex);
    markLoading();
  }, [markEmpty, markLoading, placementVariants.length]);

  const placementId = placement?.id;
  useEffect(() => {
    if (placementId && shouldRender) markLoading();
  }, [placementId, shouldRender, markLoading]);

  useEffect(() => {
    if (!refreshToken) return;
    placementIndexRef.current = 0;
    setPlacementIndex(0);
    markLoading();
  }, [markLoading, refreshToken]);

  useEffect(() => {
    if (status === "empty" && shouldRender && placementIndexRef.current < placementVariants.length - 1) tryNextPlacement();
  }, [placementVariants.length, shouldRender, status, tryNextPlacement]);

  const adDocument = useMemo(() => placement && messageNonce ? `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="origin"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}body{width:${placement.options.width}px;height:${placement.options.height}px}</style></head><body><script>window.atOptions=${JSON.stringify(placement.options)};(function(){var lastStatus=null,poll;function post(loaded){if(lastStatus===loaded)return;lastStatus=loaded;window.parent.postMessage({type:"responsive-ad-status",loaded:loaded,nonce:"${messageNonce}"},"*");if(loaded&&poll)clearInterval(poll)}function visible(node){var rect=node.getBoundingClientRect(),view=node.ownerDocument.defaultView,style=view.getComputedStyle(node);return rect.width>2&&rect.height>2&&style.display!=="none"&&style.visibility!=="hidden"&&Number(style.opacity)!==0}function hasCreative(doc,depth){if(!doc||!doc.body||depth>3)return false;var text=(doc.body.innerText||"").trim();if(text.length>3)return true;var images=doc.images;for(var i=0;i<images.length;i++){var image=images[i];if(image.complete&&image.naturalWidth>2&&image.naturalHeight>2&&visible(image))return true}var nodes=doc.body.querySelectorAll("iframe,object,embed,a[href],div,span,canvas,svg,video");for(var j=0;j<nodes.length;j++){var node=nodes[j];if(!visible(node))continue;if(node.tagName==="A"&&(node.innerText||node.textContent||"").trim().length>3)return true;if(node.tagName==="IFRAME"){try{if(hasCreative(node.contentDocument,depth+1))return true}catch{}}var style=node.ownerDocument.defaultView.getComputedStyle(node);if(style.backgroundImage&&style.backgroundImage!=="none")return true;if(node.tagName==="VIDEO"&&node.readyState>0)return true}return false}function inspect(){var nodes=document.body.querySelectorAll("iframe,img,object,embed,a[href]");for(var i=0;i<nodes.length;i++){var node=nodes[i];if(!visible(node))continue;var tag=node.tagName;if(tag==="IMG"&&node.complete&&node.naturalWidth>2&&node.naturalHeight>2){post(true);return}if(tag==="IFRAME"){try{if(hasCreative(node.contentDocument,0)){post(true);return}}catch{}}if(tag==="A"&&(node.innerText||node.textContent||"").trim().length>3){post(true);return}}}function watch(doc,depth){if(!doc||depth>3)return;var nodes=doc.body.querySelectorAll("iframe,img,object,embed");for(var i=0;i<nodes.length;i++){var node=nodes[i];if(!node.dataset.adLoadWatched){node.dataset.adLoadWatched="true";node.addEventListener("load",inspect,true)}if(node.tagName==="IFRAME"){try{watch(node.contentDocument,depth+1)}catch{}}}}function scan(){if(lastStatus===true)return;watch(document,0);inspect()}if(window.MutationObserver)new MutationObserver(scan).observe(document.documentElement,{childList:true,subtree:true,attributes:true});document.addEventListener("load",function(event){if(event.target&&event.target.matches&&event.target.matches("iframe,img,object,embed"))scan()},true);window.addEventListener("load",function(){setTimeout(scan,100);setTimeout(scan,500);setTimeout(scan,1500)});poll=setInterval(scan,500);setTimeout(function(){if(lastStatus===null)post(false);setTimeout(function(){if(lastStatus!==true&&poll)clearInterval(poll)},15000)},14000)})();<\/script><script src="${placement.src}" referrerpolicy="origin" onerror="window.parent.postMessage({type:'responsive-ad-status',loaded:false,nonce:'${messageNonce}'},'*')"><\/script></body></html>` : "", [messageNonce, placement]);

  useEffect(() => {
    const handleAdStatus = (event) => {
      if (event.source !== frameRef.current?.contentWindow || event.data?.type !== "responsive-ad-status" || event.data?.nonce !== messageNonce) return;
      if (event.data.loaded) markLoaded();
      else tryNextPlacement();
    };
    window.addEventListener("message", handleAdStatus);
    return () => window.removeEventListener("message", handleAdStatus);
  }, [markLoaded, messageNonce, tryNextPlacement]);

  return <aside ref={slotRef} className="adsterra-standard-ad" data-ad-type="responsive" data-ad-state={status} data-ad-placement={`responsive-${placement?.id || "pending"}`} aria-label="Advertisement">
    <span className="adsterra-standard-ad-label">Advertisement</span>
    {placement && shouldRender && <iframe ref={frameRef} key={`${placement.id}-${refreshToken}`} className="adsterra-standard-ad-frame" title="Advertisement" width={placement.options.width} height={placement.options.height} loading="eager" srcDoc={adDocument} />}
  </aside>;
}
