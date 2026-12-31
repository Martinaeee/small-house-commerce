// Kick Next's image optimizer disk-cache LRU scan at container start.
//
// Next 16 rebuilds the LRU by sequentially reading every cached file the
// first time `/_next/image` hits a fresh process, and all concurrent image
// requests wait for that scan. Started from docker-entrypoint.sh in the
// background, this script retries until the standalone server is listening
// and issues one optimizer request, so the scan runs while the container is
// still booting instead of on a real visitor's or crawler's first image.
"use strict";

const DEFAULT_BASE_URL = "http://127.0.0.1:3000";
// /about/* is allow-listed by images.localPatterns and bundled in the runner
// image, so this never depends on the backend or object storage.
const DEFAULT_PATH = "/_next/image?url=%2Fabout%2Fwhy-luwag.jpg&w=96&q=75";

async function warmImageOptimizer({
  baseUrl = DEFAULT_BASE_URL,
  path = DEFAULT_PATH,
  attempts = 240,
  delayMs = 250,
  timeoutMs = 30000,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const url = baseUrl.replace(/\/+$/, "") + path;
  let lastStatus = 0;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      // Drain the body so the optimizer finishes before this process exits.
      await res.arrayBuffer();
      lastStatus = res.status;
      if (res.ok) return { ok: true, status: res.status, attempts: attempt };
      // A 4xx means the URL/params are wrong; retrying cannot fix that.
      if (res.status >= 400 && res.status < 500) {
        return { ok: false, status: res.status, attempts: attempt };
      }
    } catch {
      lastStatus = 0; // server not listening yet (or still booting)
    }
    await sleep(delayMs);
  }
  return { ok: false, status: lastStatus, attempts };
}

module.exports = { warmImageOptimizer, DEFAULT_BASE_URL, DEFAULT_PATH };

if (require.main === module) {
  const startedAt = Date.now();
  warmImageOptimizer()
    .then((result) => {
      const ms = Date.now() - startedAt;
      if (result.ok) {
        console.log(`image cache warm-up ok: status=${result.status} attempts=${result.attempts} elapsedMs=${ms}`);
      } else {
        console.error(`image cache warm-up failed: ${JSON.stringify(result)} elapsedMs=${ms}`);
      }
    })
    .catch(() => {});
}
