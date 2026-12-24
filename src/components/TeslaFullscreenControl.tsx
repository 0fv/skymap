"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Maximize2, Minimize2, Monitor } from "lucide-react";
import {
  buildTeslaFullscreenUrl,
  canUseNativeFullscreen,
  getFullscreenElement,
  isLoopbackUrl,
  isTeslaBrowser,
  isTeslaFullscreenParam,
  isTeslaPreviewParam,
  toggleNativeFullscreen,
  withTeslaFullscreenFlag,
  type TeslaRedirectProvider,
} from "@/lib/teslaFullscreen";

function notifyLayoutResize() {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

export function TeslaFullscreenControl() {
  const [isTesla, setIsTesla] = useState(false);
  const [viaRedirect, setViaRedirect] = useState(false);
  const [nativeFs, setNativeFs] = useState(false);
  const [supportsNativeFs, setSupportsNativeFs] = useState(false);
  const [wideLayout, setWideLayout] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [currentUrl, setCurrentUrl] = useState("");
  const [copiedTarget, setCopiedTarget] = useState<TeslaRedirectProvider | "direct" | null>(null);
  const [fsError, setFsError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const teslaDetected =
      isTeslaBrowser(navigator.userAgent) || isTeslaPreviewParam(window.location.search);
    const redirectActive = isTeslaFullscreenParam(window.location.search);
    setIsTesla(teslaDetected);
    setViaRedirect(redirectActive);
    setSupportsNativeFs(canUseNativeFullscreen(document));
    setNativeFs(Boolean(getFullscreenElement(document)));
    setCurrentUrl(window.location.href);
    if (teslaDetected || redirectActive) {
      setWideLayout(true);
    }

    const handleFsChange = () => {
      const active = Boolean(getFullscreenElement(document));
      setNativeFs(active);
      setFsError(null);
      notifyLayoutResize();
    };

    document.addEventListener("fullscreenchange", handleFsChange);
    document.addEventListener("webkitfullscreenchange", handleFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFsChange);
      document.removeEventListener("webkitfullscreenchange", handleFsChange);
    };
  }, []);

  useEffect(() => {
    const active = wideLayout || nativeFs || viaRedirect;
    if (active) {
      document.documentElement.dataset.teslaFullscreen = "true";
    } else {
      delete document.documentElement.dataset.teslaFullscreen;
    }
    notifyLayoutResize();
  }, [wideLayout, nativeFs, viaRedirect]);

  useEffect(() => {
    if (!panelOpen) return;
    setCurrentUrl(window.location.href);

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setPanelOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPanelOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [panelOpen]);

  useEffect(() => {
    if (!copiedTarget) return;
    const timer = window.setTimeout(() => setCopiedTarget(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedTarget]);

  const handleToggleNative = useCallback(async () => {
    setFsError(null);
    try {
      const next = await toggleNativeFullscreen(document);
      setNativeFs(next);
      notifyLayoutResize();
    } catch {
      setFsError("当前浏览器限制了原生全屏，请使用下方剧场通道或大屏铺满布局。");
      setPanelOpen(true);
    }
  }, []);

  const handleLaunchRedirect = useCallback((provider: TeslaRedirectProvider) => {
    const target = buildTeslaFullscreenUrl(window.location.href, provider);
    window.location.assign(target);
  }, []);

  const handleCopyUrl = useCallback(async (kind: TeslaRedirectProvider | "direct") => {
    const target =
      kind === "direct"
        ? withTeslaFullscreenFlag(window.location.href)
        : buildTeslaFullscreenUrl(window.location.href, kind);
    try {
      await navigator.clipboard.writeText(target);
      setCopiedTarget(kind);
    } catch {
      setFsError("无法写入剪贴板，请直接点击跳转按钮。");
    }
  }, []);

  const isFullscreenActive = nativeFs || viaRedirect;
  const loopback = currentUrl ? isLoopbackUrl(currentUrl) : false;

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      {isTesla ? (
        <button
          type="button"
          onClick={() => setPanelOpen((open) => !open)}
          aria-expanded={panelOpen}
          aria-haspopup="dialog"
          title="特斯拉车机全屏模式与大屏适配"
          className="eva-btn"
          data-active={isFullscreenActive || panelOpen}
          data-tone="mint"
        >
          {isFullscreenActive ? (
            <Minimize2 className="w-3.5 h-3.5" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" />
          )}
          {viaRedirect ? "车机全屏中" : "车机全屏"}
        </button>
      ) : (
        <div className="eva-seg" role="group" aria-label="全屏与特斯拉车机模式">
          {supportsNativeFs && (
            <button
              type="button"
              onClick={handleToggleNative}
              title={nativeFs ? "退出浏览器全屏" : "切换浏览器全屏"}
              aria-pressed={nativeFs}
              className="eva-seg-btn inline-flex items-center gap-1"
              data-active={nativeFs}
              data-tone="mint"
            >
              {nativeFs ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
              <span>{nativeFs ? "退出全屏" : "全屏"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setPanelOpen((open) => !open)}
            aria-expanded={panelOpen}
            aria-haspopup="dialog"
            title="特斯拉车机全屏通道与大屏铺满设置"
            className="eva-seg-btn inline-flex items-center gap-1"
            data-active={panelOpen || viaRedirect}
            data-tone="mint"
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>车机</span>
          </button>
        </div>
      )}

      {panelOpen && (
        <div
          role="dialog"
          aria-label="特斯拉车机全屏设置"
          className="eva-card absolute right-0 top-full mt-2 w-[min(92vw,360px)] z-[1200]"
          style={{
            boxShadow: "0 14px 36px rgba(0,0,0,0.88)",
            fontFamily: "var(--eva-mono), monospace",
          }}
        >
          <div className="eva-card-head">
            <span className="eva-card-title">TESLA // 车机全屏控制</span>
            <span className="eva-card-note">
              {viaRedirect ? "剧场全屏已激活" : isTesla ? "已识别车机" : "通用模式"}
            </span>
          </div>

          <div className="p-3 space-y-3 text-xs">
            <p className="m-0 leading-relaxed" style={{ color: "var(--eu-muted)" }}>
              特斯拉内置浏览器默认隐藏原生全屏接口。挂入 <strong style={{ color: "var(--eu-ink)" }}>P 挡</strong> 后，通过剧场重定向通道即可打开无地址栏全屏视图。
            </p>

            {loopback && (
              <div
                className="px-2.5 py-2 text-[11px] leading-relaxed"
                style={{
                  border: "1px solid var(--eu-accent)",
                  background: "color-mix(in srgb, var(--eu-accent) 12%, transparent)",
                  color: "var(--eu-ink)",
                }}
              >
                当前为本机地址 ({new URL(currentUrl).host})，车机浏览器需访问公网 HTTPS 或同一局域网地址才能通过剧场通道加载。
              </div>
            )}

            {fsError && (
              <div
                role="status"
                className="px-2.5 py-2 text-[11px]"
                style={{
                  border: "1px solid var(--eu-alert)",
                  color: "var(--eu-alert)",
                }}
              >
                {fsError}
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-stretch gap-1.5">
                <button
                  type="button"
                  onClick={() => handleLaunchRedirect("qq")}
                  className="eva-btn eva-btn-solid flex-1 justify-between"
                >
                  <span>国内剧场全屏（腾讯视频通道）</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyUrl("qq")}
                  title="复制国内剧场全屏链接"
                  aria-label="复制国内剧场全屏链接"
                  className="eva-btn px-2.5"
                >
                  {copiedTarget === "qq" ? (
                    <Check className="w-3.5 h-3.5" style={{ color: "var(--eu-mint)" }} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <div className="text-[11px] leading-relaxed" style={{ color: "var(--eu-muted)" }}>
                国行车机直连通道（借腾讯视频 → 1905 二次跳转触发无地址栏全屏，需挂入 P 挡）。
              </div>

              <div className="flex items-stretch gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleLaunchRedirect("youtube")}
                  className="eva-btn flex-1 justify-between"
                >
                  <span>海外剧场全屏（YouTube 通道）</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyUrl("youtube")}
                  title="复制 YouTube 剧场全屏链接"
                  aria-label="复制 YouTube 剧场全屏链接"
                  className="eva-btn px-2.5"
                >
                  {copiedTarget === "youtube" ? (
                    <Check className="w-3.5 h-3.5" style={{ color: "var(--eu-mint)" }} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <div className="text-[11px] leading-relaxed" style={{ color: "var(--eu-muted)" }}>
                需车机可访问 YouTube，在跳转确认页点击「前往网站 / Go to site」即可进入全屏。
              </div>

              <div className="flex items-stretch gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleCopyUrl("direct")}
                  className="eva-btn flex-1 justify-between"
                >
                  <span>
                    {copiedTarget === "direct" ? "已复制大屏直达链接" : "复制大屏直达链接 (?tesla_fs=1)"}
                  </span>
                  {copiedTarget === "direct" ? (
                    <Check className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--eu-mint)" }} />
                  ) : (
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>
              </div>
            </div>

            <div
              className="pt-2.5 flex flex-wrap gap-2"
              style={{ borderTop: "1px solid var(--eu-border-soft)" }}
            >
              {supportsNativeFs && (
                <button
                  type="button"
                  onClick={handleToggleNative}
                  className="eva-btn flex-1"
                  data-active={nativeFs}
                  data-tone="mint"
                >
                  {nativeFs ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                  {nativeFs ? "退出原生全屏" : "浏览器原生全屏"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setWideLayout((w) => !w)}
                aria-pressed={wideLayout}
                className="eva-btn flex-1"
                data-active={wideLayout}
                data-tone="mint"
              >
                大屏铺满布局:{wideLayout ? "ON" : "OFF"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
