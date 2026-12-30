const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadAccount(request, store = new Map(), listeners = new Map()) {
  const context = vm.createContext({
    URL, AbortController, Intl,
    PCPC_LIVE: { request },
    addEventListener: (type, listener) => listeners.set(type, listener),
    localStorage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
      removeItem: key => store.delete(key),
    },
  });
  for (const file of ['model.js', 'account.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8'), context, { filename: file });
  }
  return context.PCPC_ACCOUNT;
}

const profile = { handle: 'Test_User', rating: 1300, maxRating: 1410 };
function submission(id, index, verdict, timestamp) {
  return { id, contestId: 123, creationTimeSeconds: Date.parse(timestamp) / 1000, verdict,
    problem: { contestId: 123, index, name: `Problem ${index}`, rating: 1100, tags: ['math'] } };
}

test('accepts a public Codeforces profile URL without accepting foreign or credentialed URLs', () => {
  const account = loadAccount();
  assert.equal(account.parseHandle(' Test_User '), 'Test_User');
  assert.equal(account.parseHandle('https://codeforces.com/profile/Test_User?locale=en'), 'Test_User');
  assert.equal(account.parseHandle('https://codeforces.com.invalid/profile/Test_User'), null);
  assert.equal(account.parseHandle('https://user@codeforces.com/profile/Test_User'), null);
  assert.equal(account.parseHandle('https://codeforces.com/contest/123'), null);
});

test('combines all pages without counting duplicate submissions or mistaking later attempts for lost solves', async () => {
  const store = new Map();
  const recent = submission(3001, 'A', 'WRONG_ANSWER', '2025-12-16T11:00:00Z');
  const rows = [recent, ...Array.from({ length: 999 }, (_, index) => (
    submission(3000 - index, 'B', 'TESTING', '2025-12-15T11:00:00Z')
  ))];
  const expectedOffsets = [];
  const account = loadAccount(async (method, params) => {
    if (method === 'user.info') return [profile];
    expectedOffsets.push(params.from);
    return params.from === 1 ? rows : [rows.at(-1),
      submission(2001, 'A', 'OK', '2025-12-15T09:00:00Z'),
      submission(1999, 'A', 'OK', '2025-12-13T22:01:00Z'),
    ];
  }, store);

  const snapshot = await account.sync('test_user');
  const solved = snapshot.problems.find(row => row.problem.index === 'A');
  assert.deepEqual(expectedOffsets, [1, 1001]);
  assert.equal(snapshot.profile.handle, 'Test_User');
  assert.equal(snapshot.submissionCount, 1002);
  assert.equal(snapshot.problems.length, 2);
  assert.equal(snapshot.problems.find(row => row.problem.index === 'B').status, 'attempted');
  assert.equal(solved.status, 'solved');
  assert.equal(solved.acceptedDay, '2025-12-14');
  assert.equal(solved.day, '2025-12-16');
  assert.equal(snapshot.days['2025-12-14'], 'solved');
  assert.equal(snapshot.days['2025-12-15'], 'solved');
  assert.equal(snapshot.days['2025-12-16'], 'attempted');
  assert.equal(loadAccount(undefined, store).read().submissionCount, 1002);
});

test('retains a verified snapshot after a failed update and cancels a detached account import', async () => {
  let fail = false;
  let completeProfile;
  const account = loadAccount(async (method, params) => {
    if (fail) throw Object.assign(new Error('offline'), { code: 'network' });
    if (params.handles === 'Pending') return new Promise(resolve => { completeProfile = resolve; });
    return method === 'user.info' ? [profile] : [];
  });
  const snapshot = await account.sync('Test_User');
  fail = true;
  await assert.rejects(account.sync('Test_User'), { code: 'network' });
  assert.equal(account.read(), snapshot);
  fail = false;
  const pending = account.sync('Pending');
  account.clear();
  completeProfile([{ handle: 'Pending' }]);
  await assert.rejects(pending, { code: 'aborted' });
  assert.equal(account.read(), null);
});

test('disconnecting in another tab cancels any active refresh', async () => {
  const store = new Map();
  const listeners = new Map();
  let hold = false;
  let release;
  const account = loadAccount(async method => {
    if (hold && method === 'user.info') return new Promise(resolve => { release = resolve; });
    return method === 'user.info' ? [profile] : [];
  }, store, listeners);
  await account.sync('Test_User');
  hold = true;
  const pending = account.sync('Test_User');
  loadAccount(undefined, store).clear();
  listeners.get('storage')?.({ key: 'daily-ac:codeforces-account:v1' });
  const detached = account.read() === null;
  release([profile]);
  await assert.rejects(pending, { code: 'aborted' });
  assert.equal(detached, true);
  assert.equal(store.size, 0);
});

test('preserves distinct reasons for account timeouts, rate limits, and missing handles', async () => {
  for (const code of ['timeout', 'rate-limited', 'not-found']) {
    const account = loadAccount(async () => { throw Object.assign(new Error(code), { code }); });
    await assert.rejects(account.sync('Test_User'), { code });
  }
});
