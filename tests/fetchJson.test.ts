import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchJsonWithRetry, formatFetchError } from "../src/lib/fetchJson";

test("fetchJsonWithRetry recovers from transient Failed to fetch and HTTP 503 errors", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1) throw new TypeError("Failed to fetch");
    if (calls === 2) return new Response(null, { status: 503 });
    return Response.json({ ok: true, attempt: calls });
  });

  const data = await fetchJsonWithRetry<{ ok: boolean; attempt: number }>(
    "https://example.test/api/scan",
    { method: "POST" },
    { retries: 2, retryDelaysMs: [1, 1], timeoutMs: 2000 },
  );
  assert.deepEqual(data, { ok: true, attempt: 3 });
  assert.equal(calls, 3);
});

test("fetchJsonWithRetry replaces raw Failed to fetch with localized network error after exhausting retries", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw new TypeError("Failed to fetch");
  });

  await assert.rejects(
    () =>
      fetchJsonWithRetry(
        "https://example.test/api/scan",
        { method: "POST" },
        { retries: 2, retryDelaysMs: [1, 1], timeoutMs: 2000, httpErrorPrefix: "扫描失败" },
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(!/failed to fetch/i.test(err.message));
      assert.match(err.message, /网络连接中断/);
      return true;
    },
  );
  assert.equal(calls, 3);
});

test("fetchJsonWithRetry retries per-attempt timeouts and reports localized timeout error", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
    calls++;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
    });
  });

  await assert.rejects(
    () =>
      fetchJsonWithRetry(
        "https://example.test/api/scan",
        { method: "POST" },
        { retries: 1, retryDelaysMs: [1], timeoutMs: 25 },
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /请求超时/);
      return true;
    },
  );
  assert.equal(calls, 2);
});

test("fetchJsonWithRetry surfaces server error message and skips retry on HTTP 400", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ error: "坐标参数无效" }, { status: 400 });
  });

  await assert.rejects(
    () =>
      fetchJsonWithRetry(
        "https://example.test/api/scan",
        { method: "POST" },
        { retries: 2, retryDelaysMs: [1, 1] },
      ),
    /坐标参数无效/,
  );
  assert.equal(calls, 1);
});

test("fetchJsonWithRetry stops immediately when caller aborts", async (t) => {
  let calls = 0;
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
    calls++;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
      controller.abort();
    });
  });

  await assert.rejects(
    () =>
      fetchJsonWithRetry(
        "https://example.test/api/scan",
        { method: "POST", signal: controller.signal },
        { retries: 2, retryDelaysMs: [1, 1] },
      ),
    (err: unknown) => err instanceof Error && err.name === "AbortError",
  );
  assert.equal(calls, 1);
});

test("formatFetchError normalizes Safari and Firefox network error strings", () => {
  assert.match(formatFetchError(new TypeError("Load failed")), /网络连接中断/);
  assert.match(formatFetchError(new Error("NetworkError when attempting to fetch resource.")), /网络连接中断/);
});
