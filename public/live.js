(function () {
  'use strict';

  const API = 'https://codeforces.com/api/';
  const CACHE_KEY = 'daily-ac:codeforces-pool:v2';
  const RETRY_KEY = 'daily-ac:codeforces-retry:v1';
  const REQUEST_GAP = 2100;
  const REQUEST_TIMEOUT = 6500;
  const ACCOUNT_TIMEOUT = 20_000;
  const MAX_ACCOUNT_RETRY_DELAY = 20_000;
  const RETRY_DELAY = 15 * 60 * 1000;
  const MAX_PER_RATING = 90;
  const retryableStatuses = new Set([429, 502, 503]);
  const unsupportedTags = new Set(['interactive', 'output only', '*special']);
  const methods = new Set(['problemset.problems', 'contest.list', 'user.info', 'user.status']);
  let cache = readStored(CACHE_KEY);
  let attemptedAt = readStored(RETRY_KEY) || 0;
  let lastRequestAt = -Infinity;
  let pendingSlot = Promise.resolve();
  let inFlight = null;

  function readStored(key) {
    try {
      return JSON.parse(globalThis.localStorage.getItem(key));
    } catch {
      return null;
    }
  }

  function writeStored(key, value) {
    try {
      globalThis.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // The current tab can continue when browser storage is restricted.
    }
  }

  function currentData(today) {
    if (Array.isArray(cache?.problems) && cache.problems.length) {
      return {
        problems: cache.problems,
        checkedAt: cache.checkedAt,
        source: cache.checkedDay === today ? 'live' : 'cached',
      };
    }
    return { problems: globalThis.PCPC_ARCHIVE || [], checkedAt: null, source: 'archive' };
  }

  function waitForRequestSlot(signal) {
    const slot = pendingSlot.then(async () => {
      signal?.throwIfAborted();
      const remaining = REQUEST_GAP - (performance.now() - lastRequestAt);
      if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.ceil(remaining)));
      signal?.throwIfAborted();
      lastRequestAt = performance.now();
    });
    pendingSlot = slot.catch(() => {});
    return slot;
  }

  function retryDelay(header) {
    if (!header) return 0;
    if (/^\d+$/.test(header)) return Number(header) * 1000;
    return Math.max(0, Date.parse(header) - Date.now()) || 0;
  }

  function waitToRetry(delay, signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      function cancel() {
        clearTimeout(timer);
        reject(signal.reason);
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }, delay);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  async function requestOnce(url, account, signal) {
    await waitForRequestSlot(signal);
    const timeout = AbortSignal.timeout(account ? ACCOUNT_TIMEOUT : REQUEST_TIMEOUT);
    const activeSignal = signal ? AbortSignal.any([timeout, signal]) : timeout;
    let response;
    let payload;
    try {
      response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: activeSignal });
      if (retryableStatuses.has(response.status)) {
        response.body?.cancel().catch(() => {});
      } else {
        payload = await response.json().catch(error => {
          if (activeSignal.aborted || error?.name === 'TimeoutError') throw error;
          return null;
        });
      }
    } catch (error) {
      signal?.throwIfAborted();
      const expired = timeout.aborted || error?.name === 'TimeoutError';
      throw Object.assign(new Error('Codeforces request failed'), { code: expired ? 'timeout' : 'network', retryable: expired });
    }

    if (!response.ok || payload?.status !== 'OK' || !payload.result) {
      const comment = payload?.comment ?? '';
      const limited = response.status === 429 || /call limit exceeded/i.test(comment);
      const missing = account && /not found|does not exist/i.test(comment);
      const code = limited ? 'rate-limited' : missing ? 'not-found' : 'network';
      throw Object.assign(new Error('Codeforces did not return data'), {
        code,
        retryable: limited || retryableStatuses.has(response.status),
        delay: retryDelay(response.headers.get('Retry-After')),
      });
    }
    return payload.result;
  }

  async function request(method, params = {}, { signal } = {}) {
    if (!methods.has(method)) throw new Error('Unsupported Codeforces request');
    const url = new URL(method, API);
    url.search = new URLSearchParams({ lang: 'en', ...params });
    const account = method.startsWith('user.');
    try {
      return await requestOnce(url, account, signal);
    } catch (error) {
      const delay = Math.max(REQUEST_GAP, error?.delay ?? 0);
      if (!account || !error?.retryable || delay > MAX_ACCOUNT_RETRY_DELAY) throw error;
      await waitToRetry(delay, signal);
      return requestOnce(url, account, signal);
    }
  }

  function normalize(problems, contests, today) {
    const dates = new Map();
    for (const contest of contests) {
      if (contest.phase !== 'FINISHED' || !Number.isFinite(contest.startTimeSeconds)) continue;
      const day = globalThis.PCPC_MODEL.dayKey(new Date(contest.startTimeSeconds * 1000));
      if (day <= today) dates.set(contest.id, day);
    }

    const eligible = problems.filter(problem => (
      problem.type === 'PROGRAMMING' && dates.has(problem.contestId)
      && Number.isInteger(problem.rating) && problem.rating >= 800 && problem.rating <= 2300
      && typeof problem.index === 'string' && typeof problem.name === 'string'
      && Array.isArray(problem.tags) && !problem.tags.some(tag => unsupportedTags.has(tag))
    ));
    eligible.sort((first, second) => (
      dates.get(second.contestId).localeCompare(dates.get(first.contestId))
      || second.contestId - first.contestId || first.index.localeCompare(second.index)
    ));

    const counts = new Map();
    const seen = new Set();
    const pool = [];
    for (const { contestId, index, name, rating, tags } of eligible) {
      const id = `${contestId}${index}`;
      const count = counts.get(rating) || 0;
      if (seen.has(id) || count >= MAX_PER_RATING) continue;
      counts.set(rating, count + 1);
      seen.add(id);
      pool.push({ contestId, index, name, rating, tags, published: dates.get(contestId) });
    }
    return pool;
  }

  async function refresh(today) {
    try {
      const result = await request('problemset.problems');
      const contests = await request('contest.list', { gym: 'false' });
      const problems = normalize(result.problems, contests, today);
      if (problems.length) {
        cache = { problems, checkedAt: new Date().toISOString(), checkedDay: today };
        writeStored(CACHE_KEY, cache);
      }
    } catch {
      // The last successful scan or the included archive remains available.
    }
    return currentData(today);
  }

  function load({ today = globalThis.PCPC_MODEL.dayKey(), force = false } = {}) {
    if (inFlight) return inFlight;
    const alreadyChecked = cache?.checkedDay === today;
    const recentlyAttempted = Date.now() - attemptedAt < RETRY_DELAY;
    if (globalThis.navigator?.onLine === false || (!force && (alreadyChecked || recentlyAttempted))) {
      return Promise.resolve(currentData(today));
    }

    attemptedAt = Date.now();
    writeStored(RETRY_KEY, attemptedAt);
    inFlight = refresh(today).finally(() => { inFlight = null; });
    return inFlight;
  }

  globalThis.PCPC_LIVE = { load, request };
}());
