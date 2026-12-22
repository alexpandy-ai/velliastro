const lastCall = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchText(url, options = {}) {
  const {
    minIntervalMs = 500,
    retries = 3,
    timeoutMs = 25000,
    headers = {},
    source = url,
  } = options;

  const host = new URL(url).host;
  const waitKey = `${host}`;
  const last = lastCall.get(waitKey) || 0;
  const wait = minIntervalMs - (Date.now() - last);
  if (wait > 0) await sleep(wait);

  let lastError = null;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    lastCall.set(waitKey, Date.now());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": "HorsePrediction/1.0 (local analysis; authorized sources only)",
          Accept: "text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8",
          ...headers,
        },
        redirect: "follow",
        signal: controller.signal,
      });
      clearTimeout(timer);
      const text = await response.text();
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`${source} HTTP ${response.status}`);
        await sleep(400 * attempt * attempt);
        continue;
      }
      return {
        ok: response.ok,
        status: response.status,
        url: response.url,
        text,
        fetchedAt: new Date().toISOString(),
      };
    } catch (error) {
      clearTimeout(timer);
      lastError = error;
      await sleep(400 * attempt * attempt);
    }
  }
  throw lastError || new Error(`Failed to fetch ${url}`);
}

export async function fetchJson(url, options = {}) {
  const result = await fetchText(url, {
    ...options,
    headers: { Accept: "application/json", ...(options.headers || {}) },
  });
  if (!result.ok) {
    const err = new Error(`HTTP ${result.status} for ${url}`);
    err.status = result.status;
    err.body = result.text;
    throw err;
  }
  return { ...result, json: JSON.parse(result.text) };
}
