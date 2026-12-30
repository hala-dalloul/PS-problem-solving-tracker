const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'live.js'), 'utf8');

function api(fetchNext) {
  let elapsed = 0;
  const requests = [];
  const deadlines = [];
  const context = vm.createContext({
    URL, URLSearchParams, clearTimeout,
    performance: { now: () => elapsed },
    setTimeout(callback, delay) {
      elapsed += delay;
      queueMicrotask(callback);
    },
    AbortSignal: { timeout(ms) {
      deadlines.push(ms);
      return new AbortController().signal;
    }, any: AbortSignal.any },
    fetch(url) {
      requests.push({ method: url.pathname, at: elapsed });
      return fetchNext(requests.length);
    },
  });
  vm.runInContext(source, context);
  return { request: context.PCPC_LIVE.request, requests, deadlines };
}

const success = { status: 'OK', result: [] };
function response(status, payload, retryAfter) {
  return new Response(JSON.stringify(payload), {
    status, headers: retryAfter ? { 'Retry-After': retryAfter } : {},
  });
}

test('the account gets a longer deadline and one timeout retry while the daily catalog does not', async () => {
  const timeout = new DOMException('The request timed out', 'TimeoutError');
  const account = api(attempt => {
    if (attempt === 1) throw timeout;
    return response(200, success);
  });
  await account.request('user.status', { handle: 'PublicHandle' });
  assert.deepEqual(account.deadlines, [20_000, 20_000]);
  assert.ok(account.requests[1].at - account.requests[0].at >= 2_100);

  const catalog = api(() => { throw timeout; });
  await assert.rejects(catalog.request('problemset.problems'), { code: 'timeout' });
  assert.deepEqual(catalog.deadlines, [6500]);
});

test('rate-limited account retries honor Retry-After, including declining an early retry', async () => {
  const limit = { status: 'FAILED', comment: 'Call limit exceeded' };
  const short = api(attempt => attempt === 1 ? response(429, limit, '5') : response(200, success));
  await short.request('user.info', { handles: 'PublicHandle' });
  assert.ok(short.requests[1].at - short.requests[0].at >= 5000);

  const long = api(() => ({
    status: 429,
    ok: false,
    headers: new Headers({ 'Retry-After': '120' }),
    json: async () => { throw new DOMException('Body timed out', 'TimeoutError'); },
  }));
  await assert.rejects(long.request('user.info', { handles: 'PublicHandle' }), { code: 'rate-limited' });
  assert.equal(long.requests.length, 1);

  const officialBody = api(() => response(200, limit));
  await assert.rejects(officialBody.request('user.info', { handles: 'PublicHandle' }), { code: 'rate-limited' });
  assert.equal(officialBody.requests.length, 2);
});
