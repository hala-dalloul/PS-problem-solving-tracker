const assert = require('node:assert/strict');
const test = require('node:test');

require('../public/model.js');
const model = globalThis.PCPC_MODEL;

test('the training date changes at midnight in Hebron', () => {
  assert.equal(model.dayKey(new Date('2026-12-14T21:59:59Z')), '2026-12-14');
  assert.equal(model.dayKey(new Date('2026-12-14T22:00:00Z')), '2026-12-15');
  assert.equal(model.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(model.dateDistance('2026-12-30', '2027-01-02'), 3);
});

test('stages advance after exactly 14 days and keep the final rating band', () => {
  assert.equal(model.getStageIndex('2026-12-14', '2026-12-27'), 0);
  assert.equal(model.getStageIndex('2026-12-14', '2026-12-28'), 1);
  assert.equal(model.getStageIndex('2026-12-14', '2027-02-21'), 4);
  assert.equal(model.getStageIndex('2026-12-14', '2027-02-22'), 5);
  assert.equal(model.getStageIndex('2026-12-14', '2027-04-18'), 8);
  assert.equal(model.getStageIndex('2026-12-14', '2027-04-19'), 9);
  assert.equal(model.getStageIndex('2026-12-14', '2027-06-01'), 9);
  assert.equal(model.getStageIndex('2026-12-14', '2026-12-13'), 0);
  assert.deepEqual(model.getStages().map(({ min, max }) => [min, max]), [
    [1000, 1200], [1100, 1300], [1200, 1400],
    [1300, 1500], [1400, 1600], [1500, 1700],
    [1600, 1800], [1700, 1900], [1800, 2000], [1900, 2100],
  ]);
});

function problem(contestId, rating, tags, published) {
  return { contestId, index: 'B', name: `Example ${contestId}`, rating, tags, published };
}

const stage = { min: 1000, max: 1200, tags: ['greedy'] };
const today = '2026-12-14';

test('a rated practice choice favors the current band, topic, then publication date', () => {
  const olderTopicMatch = problem(201, 1000, ['greedy'], '2026-11-01');
  const latestTopicMatch = problem(202, 1200, ['greedy'], '2026-11-02');
  const newestWithoutTopic = problem(203, 1100, ['math'], '2026-11-03');
  const tooHard = problem(204, 1300, ['greedy'], '2026-11-04');
  const problems = [newestWithoutTopic, olderTopicMatch, tooHard, latestTopicMatch];
  assert.equal(model.selectProblem({ problems, stage, today }), latestTopicMatch);
  assert.equal(model.selectProblem({ problems: problems.toReversed(), stage, today }), latestTopicMatch);
});

test('an undated archive row can be newer than an older dated contest', () => {
  const oldest = problem(200, 1100, ['greedy'], '2026-11-01');
  const earlier = problem(201, 1100, ['greedy'], '2026-11-02');
  const undated = problem(202, 1100, ['greedy']);
  const latest = problem(203, 1100, ['greedy'], '2026-11-05');
  const problems = [oldest, earlier, undated, latest];
  assert.equal(model.selectProblem({ problems, stage, today }), latest);
  const excludedIds = ['203B'];
  assert.equal(model.selectProblem({ problems, stage, today, excludedIds }), undated);
  assert.equal(model.selectProblem({ problems: problems.toReversed(), stage, today, excludedIds }), undated);
});

test('future, unrated, and previously assigned problems are ineligible', () => {
  const alreadySeen = problem(202, 1100, ['greedy'], '2026-12-14');
  const future = problem(203, 1100, ['greedy'], '2026-12-15');
  const unrated = problem(204, undefined, ['greedy'], '2026-12-14');
  const eligible = problem(201, 1100, ['greedy'], '2026-11-01');
  const excludedIds = [model.getProblemId(alreadySeen)];
  assert.equal(excludedIds[0], '202B');
  assert.equal(model.selectProblem({ problems: [alreadySeen, future, unrated, eligible], stage, today, excludedIds }), eligible);
  assert.equal(model.selectProblem({ problems: [alreadySeen, future, unrated], stage, today, excludedIds }), null);
});

test('the easier action uses a lower band and skips problems rated above it', () => {
  const easier = problem(201, 900, ['greedy'], '2026-11-01');
  const hardest = problem(202, 1200, ['greedy'], '2026-12-14');
  assert.equal(model.selectProblem({ problems: [hardest, easier], stage, today, easier: true }), easier);
  assert.equal(model.selectProblem({ problems: [hardest], stage, today, easier: true }), null);
});
