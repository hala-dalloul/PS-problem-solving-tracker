(() => {
  'use strict';

  const TIME_ZONE = 'Asia/Hebron';
  const STAGE_DAYS = 14;
  const DEFAULT_BASE = 1100;
  const MIN_RATING = 800;
  const MAX_RATING = 3500;
  const RATING_STEP = 100;
  const DAY_MS = 86_400_000;
  const dateFormatter = new Intl.DateTimeFormat('en', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const topics = [
    {
      title: 'العودة إلى التدريب',
      detail: 'التنفيذ والفرز والخوارزميات الجشعة',
      tags: ['implementation', 'sortings', 'greedy', 'brute force', 'strings', 'math'],
    },
    {
      title: 'تقنيات المصفوفات',
      detail: 'المؤشّران والمجاميع التراكمية والبحث الثنائي',
      tags: ['two pointers', 'binary search', 'data structures'],
    },
    {
      title: 'نظريّة الأعداد والعدّ',
      detail: 'القواسم والحساب بترديد والعدّ التوافقي',
      tags: ['number theory', 'combinatorics', 'bitmasks', 'math'],
    },
    {
      title: 'الرسوم البيانية والأشجار',
      detail: 'البحث في الرسوم البيانية والأشجار وأقصر المسارات',
      tags: ['graphs', 'dfs and similar', 'trees', 'shortest paths', 'dsu'],
    },
    {
      title: 'البرمجة الديناميكية',
      detail: 'صياغة الحالات والانتقالات وتحسينها',
      tags: ['dp', 'bitmasks', 'data structures'],
    },
    {
      title: 'مزيج المسابقة',
      detail: 'مسائل تجمع أفكاراً من أكثر من موضوع',
      tags: ['dp', 'graphs', 'greedy', 'data structures', 'binary search', 'constructive algorithms'],
    },
    {
      title: 'هياكل بيانات متقدّمة',
      detail: 'استعلامات النطاق وتقسيم المسألة والبحث',
      tags: ['data structures', 'binary search', 'divide and conquer', 'two pointers'],
    },
    {
      title: 'المسارات والحالات',
      detail: 'البرمجة الديناميكية على الرسوم البيانية والأشجار',
      tags: ['dp', 'graphs', 'trees', 'shortest paths', 'dsu'],
    },
    {
      title: 'العدّ المتقدّم',
      detail: 'دمج التوافقيات ونظريّة الأعداد والعمليات على البتّات',
      tags: ['combinatorics', 'number theory', 'bitmasks', 'math', 'dp'],
    },
    {
      title: 'محاكاة المسابقة',
      detail: 'مسائل من موضوعات مختلطة ضمن وقت محدّد',
      tags: ['greedy', 'dp', 'graphs', 'data structures', 'binary search', 'constructive algorithms', 'combinatorics'],
    },
  ];

  function dayKey(date = new Date()) {
    const parts = dateFormatter.formatToParts(date);
    const year = parts.find(({ type }) => type === 'year').value;
    const month = parts.find(({ type }) => type === 'month').value;
    const day = parts.find(({ type }) => type === 'day').value;
    return `${year.padStart(4, '0')}-${month}-${day}`;
  }

  function addDays(key, count) {
    return new Date(Date.parse(key) + count * DAY_MS).toISOString().slice(0, 10);
  }

  function dateDistance(from, to) {
    return (Date.parse(to) - Date.parse(from)) / DAY_MS;
  }

  function getStages(base = DEFAULT_BASE) {
    const roundedBase = Math.round(base / RATING_STEP) * RATING_STEP;
    const start = Number.isFinite(roundedBase)
      ? Math.max(MIN_RATING, Math.min(MAX_RATING - topics.length * RATING_STEP, roundedBase))
      : DEFAULT_BASE;

    return topics.map((topic, index) => {
      const target = start + index * RATING_STEP;
      return {
        ...topic,
        tags: [...topic.tags],
        min: Math.max(MIN_RATING, target - RATING_STEP),
        max: target + RATING_STEP,
      };
    });
  }

  function getStageIndex(start, today, stageCount = topics.length) {
    const elapsed = dateDistance(start, today);
    const index = Math.floor(elapsed / STAGE_DAYS) || 0;
    return Math.max(0, Math.min(stageCount - 1, index));
  }

  function getProblemId(problem) {
    return `${problem.contestId}${problem.index}`;
  }

  function getContestRecency(problems) {
    const ranks = new Map();
    const contestIds = new Set();
    for (const { contestId, published } of problems) {
      contestIds.add(contestId);
      const time = Date.parse(published);
      if (Number.isFinite(time)) ranks.set(contestId, Math.max(time, ranks.get(contestId) ?? -Infinity));
    }
    if (!ranks.size || ranks.size === contestIds.size) return ranks;

    // Use neighboring contest IDs to rank undated rows on the same timeline as dated rows.
    const byId = (a, b) => a - b;
    const datedIds = [...ranks.keys()].sort(byId);
    let nextIndex = 0;
    for (const contestId of [...contestIds].sort(byId)) {
      if (ranks.has(contestId)) continue;
      while (nextIndex < datedIds.length && datedIds[nextIndex] < contestId) nextIndex += 1;
      const earlierId = datedIds[nextIndex - 1];
      const laterId = datedIds[nextIndex];
      if (earlierId === undefined || laterId === undefined) {
        const nearestId = earlierId ?? laterId;
        ranks.set(contestId, ranks.get(nearestId) + contestId - nearestId);
      } else {
        const fraction = (contestId - earlierId) / (laterId - earlierId);
        const earlier = ranks.get(earlierId);
        ranks.set(contestId, earlier + fraction * (ranks.get(laterId) - earlier));
      }
    }
    return ranks;
  }

  function selectProblem({ problems, stage, today = dayKey(), excludedIds = [], easier = false, currentRating = Infinity }) {
    const max = easier ? Math.min(stage.max - RATING_STEP, currentRating - RATING_STEP) : stage.max;
    const min = easier ? Math.max(MIN_RATING, Math.min(stage.min - RATING_STEP, max)) : stage.min;
    const excluded = new Set(excludedIds);
    const stageTags = new Set(stage.tags);
    const target = (min + max) / 2;

    const candidates = problems.filter((problem) => (
      Number.isInteger(problem.contestId) && problem.contestId > 0 &&
      /^[A-Z][0-9]*$/.test(problem.index) &&
      Number.isFinite(problem.rating) && problem.rating >= MIN_RATING &&
      (!problem.published || problem.published <= today) &&
      !problem.tags?.includes('interactive') &&
      !excluded.has(getProblemId(problem)) &&
      (!easier || problem.rating <= max)
    ));

    const recency = getContestRecency(candidates);
    const distanceToBand = ({ rating }) => Math.max(min - rating, rating - max, 0);
    const matchesTopic = ({ tags }) => (tags ?? []).some((tag) => stageTags.has(tag));
    const recencyRank = ({ contestId }) => recency.get(contestId) ?? contestId;

    candidates.sort((a, b) => (
      distanceToBand(a) - distanceToBand(b) ||
      Number(matchesTopic(b)) - Number(matchesTopic(a)) ||
      recencyRank(b) - recencyRank(a) ||
      b.contestId - a.contestId ||
      Math.abs(a.rating - target) - Math.abs(b.rating - target) ||
      a.index.localeCompare(b.index, 'en')
    ));

    return candidates[0] ?? null;
  }

  globalThis.PCPC_MODEL = Object.freeze({
    TIME_ZONE,
    STAGE_DAYS,
    DEFAULT_BASE,
    MIN_RATING,
    addDays,
    dateDistance,
    dayKey,
    getProblemId,
    getStageIndex,
    getStages,
    selectProblem,
  });
})();
