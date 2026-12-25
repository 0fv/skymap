export type TeslaRedirectProvider = "youtube" | "qq";

export const TESLA_FS_PARAM = "tesla_fs";
export const TESLA_PREVIEW_PARAM = "tesla";

/**
 * Detect Tesla's in-car Chromium browser via User-Agent.
 * Matches both modern `Tesla/<firmware>` and legacy `QtCarBrowser`.
 */
export function isTeslaBrowser(userAgent: string): boolean {
  return /Tesla\/|QtCarBrowser/i.test(userAgent);
}

/**
 * Returns true if the URL indicates the page was opened via Tesla fullscreen mode.
 */
export function isTeslaFullscreenParam(search: string): boolean {
  const params = new URLSearchParams(search);
  const value = params.get(TESLA_FS_PARAM);
  return value === "1" || Boolean(value && value.startsWith("1-"));
}

/**
 * Returns true if the URL explicitly enables Tesla UI preview mode (`?tesla=1`).
 */
export function isTeslaPreviewParam(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.get(TESLA_PREVIEW_PARAM) === "1";
}

/**
 * Appends `tesla_fs=1` to a target URL while preserving existing query parameters and hash.
 */
export function withTeslaFullscreenFlag(rawUrl: string, suffix?: string): string {
  const url = new URL(rawUrl);
  url.searchParams.set(TESLA_FS_PARAM, suffix ? `1-${suffix}` : "1");
  return url.toString();
}

/**
 * Builds a Tesla Theater redirect URL that opens the target page inside Tesla's
 * borderless fullscreen container (requires vehicle to be in Park).
 *
 * - `youtube`: Standard YouTube redirect (`youtube.com/redirect?q=...`), works on
 *   global Tesla vehicles or when YouTube is reachable.
 * - `qq`: Mainland China double-redirect via Tencent Video (`v.qq.com`) and
 *   `www.1905.com/api/redirec.html` (intentionally spelled without `t`, and
 *   embeds `www.1905.com` in the query value without `&` so the intermediate
 *   redirector passes host substring checks).
 */
export function buildTeslaFullscreenUrl(
  currentUrl: string,
  provider: TeslaRedirectProvider = "youtube",
): string {
  if (provider === "qq") {
    const target = withTeslaFullscreenFlag(currentUrl, "www.1905.com");
    const intermediate = `https://www.1905.com/api/redirec.html?redirect_url=${target}`;
    return `https://v.qq.com/search_redirect.html?url=${encodeURIComponent(intermediate)}`;
  }
  const target = withTeslaFullscreenFlag(currentUrl);
  return `https://www.youtube.com/redirect?q=${encodeURIComponent(target)}`;
}

/**
 * Returns true if the URL points to localhost or loopback (which cannot be reached
 * directly from a Tesla vehicle unless using a reachable LAN/public address).
 */
export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const { hostname } = new URL(rawUrl);
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export function getFullscreenElement(doc: Document | undefined = typeof document !== "undefined" ? document : undefined): Element | null {
  if (!doc) return null;
  const fsDoc = doc as FullscreenDocument;
  return fsDoc.fullscreenElement ?? fsDoc.webkitFullscreenElement ?? null;
}

export function canUseNativeFullscreen(doc: Document | undefined = typeof document !== "undefined" ? document : undefined): boolean {
  if (!doc) return false;
  const fsDoc = doc as FullscreenDocument;
  const root = doc.documentElement as FullscreenElement | null;
  const enabled = fsDoc.fullscreenEnabled ?? fsDoc.webkitFullscreenEnabled ?? true;
  return Boolean(enabled && root && (typeof root.requestFullscreen === "function" || typeof root.webkitRequestFullscreen === "function"));
}

export async function toggleNativeFullscreen(
  doc: Document | undefined = typeof document !== "undefined" ? document : undefined,
): Promise<boolean> {
  if (!doc) return false;
  const fsDoc = doc as FullscreenDocument;
  const active = getFullscreenElement(doc);

  if (active) {
    if (typeof fsDoc.exitFullscreen === "function") {
      await fsDoc.exitFullscreen();
    } else if (typeof fsDoc.webkitExitFullscreen === "function") {
      await fsDoc.webkitExitFullscreen();
    }
    return false;
  }

  const root = doc.documentElement as FullscreenElement;
  if (typeof root.requestFullscreen === "function") {
    await root.requestFullscreen({ navigationUI: "hide" }).catch(() => root.requestFullscreen());
    return true;
  }
  if (typeof root.webkitRequestFullscreen === "function") {
    await root.webkitRequestFullscreen();
    return true;
  }
  return false;
}
