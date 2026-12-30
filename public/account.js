(() => {
  'use strict';

  const STORAGE_KEY = 'daily-ac:codeforces-account:v1';
  const PAGE_SIZE = 1000;
  const HANDLE = /^[a-z0-9_.-]{1,64}$/i;
  let snapshot = readStored();
  let inFlight = null;

  function parseHandle(raw) {
    if (typeof raw !== 'string') return null;
    const text = raw.trim();
    if (HANDLE.test(text)) return text;

    try {
      const url = new URL(text);
      if (url.protocol !== 'https:' || !['codeforces.com', 'www.codeforces.com'].includes(url.hostname) ||
          url.username || url.password || url.port) return null;
      const handle = decodeURIComponent(url.pathname.match(/^\/profile\/([^/]+)\/?$/)?.[1] ?? '');
      return HANDLE.test(handle) ? handle : null;
    } catch {
      return null;
    }
  }

  function failure(code, message) {
    return Object.assign(new Error(message), { code });
  }

  function readStored() {
    try {
      const data = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY));
      return HANDLE.test(data?.profile?.handle ?? '') && Array.isArray(data.problems) && data.days ? data : null;
    } catch {
      return null;
    }
  }

  function save(next) {
    try {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      next.persisted = false;
    }
    snapshot = next;
  }

  function normalizeProblem(submission) {
    const { problem } = submission;
    if (!problem || typeof problem.index !== 'string' || !problem.index || typeof problem.name !== 'string') return null;

    const { index, name, rating } = problem;
    const contestId = problem.contestId ?? (problem.problemsetName ? undefined : submission.contestId);
    const problemsetName = typeof problem.problemsetName === 'string' ? problem.problemsetName : undefined;
    const tags = Array.isArray(problem.tags) ? problem.tags.filter(tag => typeof tag === 'string') : [];
    const data = { index, name, tags };
    if (Number.isSafeInteger(contestId) && contestId > 0) data.contestId = contestId;
    if (problemsetName) data.problemsetName = problemsetName;
    if (Number.isFinite(rating)) data.rating = rating;
    return data;
  }

  function aggregateSubmission(submission, days, problems) {
    const updatedAt = submission.creationTimeSeconds * 1000;
    const date = new Date(updatedAt);
    if (!Number.isFinite(date.getTime())) return;

    const day = globalThis.PCPC_MODEL.dayKey(date);
    const accepted = submission.verdict === 'OK';
    if (accepted || !days[day]) days[day] = accepted ? 'solved' : 'attempted';

    const problem = normalizeProblem(submission);
    if (!problem) return;
    const scope = problem.contestId ?? problem.problemsetName ?? problem.name;
    const key = `${scope}/${problem.index}`;
    const row = problems.get(key);
    if (!row) {
      problems.set(key, {
        problem, day, updatedAt, status: accepted ? 'solved' : 'attempted',
        ...(accepted ? { acceptedDay: day } : {}),
      });
      return;
    }

    if (updatedAt > row.updatedAt) Object.assign(row, { problem, day, updatedAt });
    if (accepted) {
      row.status = 'solved';
      if (!row.acceptedDay || day < row.acceptedDay) row.acceptedDay = day;
    }
  }

  async function synchronize(operation) {
    const { handle, controller: { signal }, listeners } = operation;
    const request = (method, params) => globalThis.PCPC_LIVE.request(method, params, { signal });

    try {
      const [user] = await request('user.info', { handles: handle });
      signal.throwIfAborted();
      if (!user || !HANDLE.test(user.handle ?? '')) throw failure('not-found', 'Codeforces user not found');

      const days = {};
      const problems = new Map();
      const submissions = new Set();
      let page;
      let pages = 0;
      do {
        page = await request('user.status', { handle: user.handle, from: pages * PAGE_SIZE + 1, count: PAGE_SIZE });
        signal.throwIfAborted();
        if (!Array.isArray(page)) throw failure('network', 'Unexpected submission data');

        const before = submissions.size;
        for (const submission of page) {
          if (!Number.isSafeInteger(submission?.id) || submissions.has(submission.id)) continue;
          submissions.add(submission.id);
          aggregateSubmission(submission, days, problems);
        }
        if (page.length === PAGE_SIZE && before === submissions.size) throw failure('network', 'Repeated submission page');
        pages += 1;
        for (const listener of listeners) listener({ submissionCount: submissions.size, pages });
      } while (page.length === PAGE_SIZE);

      signal.throwIfAborted();
      const next = {
        profile: {
          handle: user.handle,
          rating: Number.isFinite(user.rating) ? user.rating : null,
          maxRating: Number.isFinite(user.maxRating) ? user.maxRating : null,
        },
        problems: [...problems.values()],
        days,
        submissionCount: submissions.size,
        checkedAt: Date.now(),
        persisted: true,
      };
      save(next);
      return next;
    } catch (error) {
      if (signal.aborted) throw failure('aborted', 'Account synchronization cancelled');
      if (['not-found', 'network', 'timeout', 'rate-limited'].includes(error?.code)) throw error;
      throw failure('network', 'Codeforces is temporarily unavailable');
    }
  }

  function sync(rawHandle, { onProgress } = {}) {
    const handle = parseHandle(rawHandle);
    if (!handle) return Promise.reject(failure('invalid', 'Invalid Codeforces handle'));
    const listener = typeof onProgress === 'function' ? onProgress : null;
    if (inFlight?.handle.toLowerCase() === handle.toLowerCase()) {
      if (listener) inFlight.listeners.add(listener);
      return inFlight.promise;
    }

    inFlight?.controller.abort();
    const operation = { handle, controller: new AbortController(), listeners: new Set(listener ? [listener] : []) };
    inFlight = operation;
    operation.promise = synchronize(operation).finally(() => {
      if (inFlight === operation) inFlight = null;
    });
    return operation.promise;
  }

  function clear() {
    inFlight?.controller.abort();
    inFlight = null;
    snapshot = null;
    try {
      globalThis.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // The current session is still detached if browser storage is disabled.
    }
  }

  globalThis.addEventListener?.('storage', event => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    const next = readStored();
    if (inFlight && next?.profile.handle.toLowerCase() !== inFlight.handle.toLowerCase()) {
      inFlight.controller.abort();
      inFlight = null;
    }
    snapshot = next;
  });

  globalThis.PCPC_ACCOUNT = { parseHandle, read: () => snapshot, sync, clear };
})();
