export interface FetchJsonOptions {
  /** Number of retries after the initial attempt (default: 2, i.e. 3 total attempts). */
  retries?: number;
  /** Backoff delays in ms between retries (default: [600, 1500]). */
  retryDelaysMs?: number[];
  /** Per-attempt timeout in ms (default: 25000). */
  timeoutMs?: number;
  /** Prefix used when formatting HTTP status errors (default: "请求失败"). */
  httpErrorPrefix?: string;
}

const RETRYABLE_HTTP = new Set([408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);

class HttpStatusError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = "HttpStatusError";
    this.status = status;
    this.retryable = RETRYABLE_HTTP.has(status);
  }
}

class AttemptTimeoutError extends Error {
  constructor() {
    super("请求超时，气象遥测服务响应较慢，请稍后重试");
    this.name = "AttemptTimeoutError";
  }
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function sleepAbortable(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function formatFetchError(err: unknown, fallback = "请求失败，请稍后重试"): string {
  if (err instanceof HttpStatusError || err instanceof AttemptTimeoutError) {
    return err.message;
  }
  if (isOffline()) {
    return "当前网络已断开，请检查网络连接后重试";
  }
  if (err instanceof Error) {
    const msg = err.message.trim();
    // Normalize native browser network error strings across Chromium, Safari, and Firefox.
    if (
      err.name === "TypeError" ||
      /failed to fetch|load failed|networkerror|network request failed|fetch failed/i.test(msg)
    ) {
      return "网络连接中断，无法连接扫描服务，请检查网络或稍后重试";
    }
    return msg || fallback;
  }
  return fallback;
}

/**
 * Fetch JSON with per-attempt timeout and automatic retry for transient network
 * interruptions (e.g. "Failed to fetch" / "Load failed") and gateway errors.
 */
export async function fetchJsonWithRetry<T>(
  url: string,
  init: RequestInit = {},
  options: FetchJsonOptions = {},
): Promise<T> {
  const retries = options.retries ?? 2;
  const delays = options.retryDelaysMs ?? [600, 1500];
  const timeoutMs = options.timeoutMs ?? 25_000;
  const httpErrorPrefix = options.httpErrorPrefix ?? "请求失败";
  const callerSignal = init.signal;

  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (callerSignal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const attemptController = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => attemptController.abort();
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            attemptController.abort();
          }, timeoutMs)
        : null;

    try {
      const res = await fetch(url, {
        ...init,
        signal: attemptController.signal,
      });

      if (!res.ok) {
        let serverMessage: string | null = null;
        try {
          const data = (await res.json()) as { error?: unknown };
          if (typeof data?.error === "string" && data.error.trim()) {
            serverMessage = data.error.trim();
          }
        } catch {
          // Response body was not JSON (e.g. proxy HTML error page).
        }
        throw new HttpStatusError(
          serverMessage ?? `${httpErrorPrefix} HTTP ${res.status}`,
          res.status,
        );
      }

      const data = (await res.json()) as T;
      if (
        data &&
        typeof data === "object" &&
        "error" in data &&
        typeof (data as { error?: unknown }).error === "string" &&
        (data as { error: string }).error.trim()
      ) {
        throw new HttpStatusError((data as { error: string }).error.trim(), 500);
      }
      return data;
    } catch (err) {
      if (callerSignal?.aborted) {
        throw err;
      }

      const normalized = timedOut ? new AttemptTimeoutError() : err;
      lastError = normalized;

      const retryable =
        normalized instanceof AttemptTimeoutError ||
        (normalized instanceof HttpStatusError ? normalized.retryable : !isAbortError(normalized));

      if (!retryable || attempt >= retries || isOffline()) {
        throw new Error(formatFetchError(normalized, httpErrorPrefix));
      }

      const delay = delays[Math.min(attempt, delays.length - 1)] ?? 600;
      await sleepAbortable(delay, callerSignal);
    } finally {
      if (timer != null) clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    }
  }

  throw new Error(formatFetchError(lastError, httpErrorPrefix));
}
