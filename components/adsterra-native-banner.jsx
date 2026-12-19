"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAdLifecycle } from "./ad-lifecycle.js";
import { createResponsiveAdDocument } from "./adsterra-responsive-document.js";

const ADSTERRA_SCRIPT_SRC = "https://bauval.org/21/52b2a9d313e02d8d8ea31a538b04248f";
const ADSTERRA_CONTAINER_ID = "container-52b2a9d313e02d8d8ea31a538b04248f";
const NATIVE_FRAME_MIN_HEIGHT = 300;
const RESPONSIVE_FALLBACK_PLACEMENTS = {
  desktop: [
    { id: "4dded9c08ff44c0a1065bbfc746caf0c", src: "https://bauval.org/22/4dded9c08ff44c0a1065bbfc746caf0c", options: { key: "4dded9c08ff44c0a1065bbfc746caf0c", format: "iframe", height: 60, width: 468, params: {} } },
    { id: "764e8a37d547c9836174b45a9aa6392c", src: "https://bauval.org/22/764e8a37d547c9836174b45a9aa6392c", options: { key: "764e8a37d547c9836174b45a9aa6392c", format: "iframe", height: 60, width: 468, params: {} } },
  ],
  mobile: [
    { id: "294fa97b1cd4086e19b0d065698254cb", src: "https://bauval.org/22/294fa97b1cd4086e19b0d065698254cb", options: { key: "294fa97b1cd4086e19b0d065698254cb", format: "iframe", height: 50, width: 320, params: {} } },
    { id: "02cdbbb30585ac335349d4b678e1a9ec", src: "https://bauval.org/22/02cdbbb30585ac335349d4b678e1a9ec", options: { key: "02cdbbb30585ac335349d4b678e1a9ec", format: "iframe", height: 50, width: 320, params: {} } },
  ],
};

export function AdsterraNativeBanner() {
  const [mounted, setMounted] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [mobileDock, setMobileDock] = useState(null);
  const [frameHeight, setFrameHeight] = useState(NATIVE_FRAME_MIN_HEIGHT);
  const [messageNonce, setMessageNonce] = useState("");
  const [fallbackIndex, setFallbackIndex] = useState(-1);
  const frameRef = useRef(null);
  const fallbackIndexRef = useRef(-1);
  const { slotRef, shouldRender, refreshToken, status, markLoading, markLoaded, markEmpty } = useAdLifecycle(mounted);
  const fallbackPlacements = mobile ? RESPONSIVE_FALLBACK_PLACEMENTS.mobile : RESPONSIVE_FALLBACK_PLACEMENTS.desktop;
  const fallbackPlacement = fallbackIndex >= 0 ? fallbackPlacements[fallbackIndex] : null;

  useEffect(() => {
    const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setMessageNonce(random);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 680px)");
    const dock = document.getElementById("mobile-native-ad-dock");
    const update = (event) => {
      setMobile(event.matches);
      setMobileDock(dock);
      setMounted(true);
    };

    update(media);
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  const tryNextPlacement = useCallback(() => {
    const nextIndex = fallbackIndexRef.current + 1;
    if (nextIndex >= fallbackPlacements.length) {
      markEmpty();
      return;
    }
    fallbackIndexRef.current = nextIndex;
    setFallbackIndex(nextIndex);
    setFrameHeight(fallbackPlacements[nextIndex].options.height);
    markLoading();
  }, [fallbackPlacements, markEmpty, markLoading]);

  useEffect(() => {
    const handleResize = (event) => {
      if (event.source !== frameRef.current?.contentWindow || event.data?.nonce !== messageNonce) return;
      if (event.data?.type === "native-ad-status") {
        if (event.data.loaded) markLoaded();
        else tryNextPlacement();
        return;
      }
      if (event.data?.type !== "native-ad-resize") return;
      const nextHeight = Number(event.data.height);
      if (Number.isFinite(nextHeight) && nextHeight > 0) {
        const minimum = fallbackPlacement?.options.height || NATIVE_FRAME_MIN_HEIGHT;
        const nextFrameHeight = Math.min(800, Math.max(minimum, Math.ceil(nextHeight)));
        setFrameHeight((currentHeight) => currentHeight === nextFrameHeight ? currentHeight : nextFrameHeight);
      }
    };

    window.addEventListener("message", handleResize);
    return () => window.removeEventListener("message", handleResize);
  }, [fallbackPlacement, markLoaded, messageNonce, tryNextPlacement]);

  useEffect(() => {
    if (status === "empty" && shouldRender && fallbackIndexRef.current < fallbackPlacements.length - 1) tryNextPlacement();
  }, [fallbackPlacements.length, shouldRender, status, tryNextPlacement]);

  useEffect(() => {
    if (!refreshToken) return;
    fallbackIndexRef.current = -1;
    setFallbackIndex(-1);
    setFrameHeight(NATIVE_FRAME_MIN_HEIGHT);
    markLoading();
  }, [markLoading, refreshToken]);

  useEffect(() => {
    fallbackIndexRef.current = -1;
    setFallbackIndex(-1);
    setFrameHeight(NATIVE_FRAME_MIN_HEIGHT);
  }, [mobile]);

  const nativeDocument = useMemo(() => messageNonce ? `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="origin"><style>html,body{margin:0;padding:0;width:100%;min-height:118px;overflow:hidden;background:transparent}body{box-sizing:border-box}*{box-sizing:border-box}</style></head><body><div id="${ADSTERRA_CONTAINER_ID}"></div><script>(function(){var container=document.getElementById("${ADSTERRA_CONTAINER_ID}");var lastStatus=null,poll;function post(loaded){if(lastStatus===loaded)return;lastStatus=loaded;window.parent.postMessage({type:"native-ad-status",loaded:loaded,nonce:"${messageNonce}"},"*");if(loaded&&poll)clearInterval(poll)}function report(){var height=container?container.getBoundingClientRect().height:Math.max(document.documentElement.scrollHeight,document.body.scrollHeight);if(container){var top=container.getBoundingClientRect().top;container.querySelectorAll("*").forEach(function(node){var rect=node.getBoundingClientRect();height=Math.max(height,rect.bottom-top)})}window.parent.postMessage({type:"native-ad-resize",height:Math.ceil(height),nonce:"${messageNonce}"},"*")}function visible(node){var rect=node.getBoundingClientRect(),view=node.ownerDocument.defaultView,style=view.getComputedStyle(node);return rect.width>2&&rect.height>2&&style.display!=="none"&&style.visibility!=="hidden"&&Number(style.opacity)!==0}function hasCreative(doc,depth){if(!doc||!doc.body||depth>3)return false;var text=(doc.body.innerText||"").trim();if(text.length>3)return true;var images=doc.images;for(var i=0;i<images.length;i++){var image=images[i];if(image.complete&&image.naturalWidth>2&&image.naturalHeight>2&&visible(image))return true}var nodes=doc.body.querySelectorAll("iframe,object,embed,a[href],div,span,canvas,svg,video");for(var j=0;j<nodes.length;j++){var node=nodes[j];if(!visible(node))continue;if(node.tagName==="A"&&(node.innerText||node.textContent||"").trim().length>3)return true;if(node.tagName==="IFRAME"){try{if(hasCreative(node.contentDocument,depth+1))return true}catch{}}var style=node.ownerDocument.defaultView.getComputedStyle(node);if(style.backgroundImage&&style.backgroundImage!=="none")return true;if(node.tagName==="VIDEO"&&node.readyState>0)return true}return false}function inspect(){if(!container)return;var nodes=container.querySelectorAll("iframe,img,object,embed,a[href]");for(var i=0;i<nodes.length;i++){var node=nodes[i];if(!visible(node))continue;var tag=node.tagName;if(tag==="IMG"&&node.complete&&node.naturalWidth>2&&node.naturalHeight>2){post(true);return}if(tag==="IFRAME"){try{if(hasCreative(node.contentDocument,0)){post(true);return}}catch{}}if(tag==="A"&&(node.innerText||node.textContent||"").trim().length>3){post(true);return}}}function watch(doc,depth){if(!doc||depth>3)return;var nodes=doc.body.querySelectorAll("iframe,img,object,embed");for(var i=0;i<nodes.length;i++){var node=nodes[i];if(!node.dataset.adLoadWatched){node.dataset.adLoadWatched="true";node.addEventListener("load",inspect,true)}if(node.tagName==="IFRAME"){try{watch(node.contentDocument,depth+1)}catch{}}}}function scan(){if(lastStatus===true)return;watch(document,0);inspect()}if(window.ResizeObserver&&container)new ResizeObserver(report).observe(container);if(window.MutationObserver&&container)new MutationObserver(scan).observe(container,{childList:true,subtree:true,attributes:true});document.addEventListener("load",function(event){if(event.target&&event.target.matches&&event.target.matches("iframe,img,object,embed"))scan()},true);window.addEventListener("load",function(){report();setTimeout(scan,100);setTimeout(scan,500);setTimeout(scan,1500)});poll=setInterval(scan,500);setTimeout(function(){if(lastStatus===null)post(false);setTimeout(function(){if(lastStatus!==true&&poll)clearInterval(poll)},15000)},14000)})();<\/script><script src="${ADSTERRA_SCRIPT_SRC}" referrerpolicy="origin" async data-cfasync="false" onerror="window.parent.postMessage({type:'native-ad-status',loaded:false,nonce:'${messageNonce}'},'*')"><\/script></body></html>` : "", [messageNonce]);
  const adDocument = useMemo(() => fallbackPlacement ? createResponsiveAdDocument(fallbackPlacement, messageNonce) : nativeDocument, [fallbackPlacement, messageNonce, nativeDocument]);

  if (!mounted) return null;

  const placement = fallbackPlacement ? `responsive-fallback-${fallbackPlacement.id}` : "native";
  const banner = <aside ref={slotRef} className="adsterra-native-ad" data-ad-type="native" data-ad-state={status} data-ad-placement={placement} aria-label="Advertisement">
    <span className="adsterra-native-ad-label">Advertisement</span>
    {shouldRender && adDocument && <iframe key={`${placement}-${refreshToken}`} ref={frameRef} className="adsterra-native-ad-frame" title="Advertisement" width={fallbackPlacement?.options.width || "100%"} height={frameHeight} loading="eager" srcDoc={adDocument} />}
  </aside>;

  return mobile && mobileDock ? createPortal(banner, mobileDock) : banner;
}
