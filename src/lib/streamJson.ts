const encoder = new TextEncoder();
const SPACE = encoder.encode(" ");

/**
 * Streams a JSON response immediately with HTTP 200 headers and periodic
 * RFC 8259 leading-whitespace heartbeats so intermediate proxies/CDNs/ISPs
 * never drop long-running cold requests due to idle TTFB timeouts.
 */
export function streamJson<T>(
  compute: () => Promise<T>,
  fallbackError: string,
  heartbeatMs = 1500,
): Response {
  let timer: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const stopTimer = () => {
    if (timer != null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // Flush headers and 1 whitespace byte immediately for instant TTFB.
      controller.enqueue(SPACE);

      if (heartbeatMs > 0) {
        timer = setInterval(() => {
          if (closed) {
            stopTimer();
            return;
          }
          try {
            controller.enqueue(SPACE);
          } catch {
            closed = true;
            stopTimer();
          }
        }, heartbeatMs);
      }

      void compute().then(
        (payload) => {
          stopTimer();
          if (closed) return;
          closed = true;
          try {
            controller.enqueue(encoder.encode(JSON.stringify(payload)));
            controller.close();
          } catch {
            // Stream was already cancelled by the client.
          }
        },
        (err) => {
          stopTimer();
          console.error("[streamJson]", err);
          if (closed) return;
          closed = true;
          try {
            controller.enqueue(encoder.encode(JSON.stringify({ error: fallbackError })));
            controller.close();
          } catch {
            // Stream was already cancelled by the client.
          }
        },
      );
    },
    cancel() {
      closed = true;
      stopTimer();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
