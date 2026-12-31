(() => {
  'use strict';

  const model = globalThis.PCPC_MODEL;
  const archive = globalThis.PCPC_ARCHIVE;
  const account = globalThis.PCPC_ACCOUNT;
  const element = id => document.getElementById(id);
  const storageKey = 'daily-ac:training:v1';
  const accountStorageKey = 'daily-ac:codeforces-account:v1';
  const autoSyncInterval = 60_000;
  const historyBatch = 20;
  const statusLabels = { attempted: ['حاولت', 'Attempted'], solved: ['حلّيتها', 'Solved'] };
  const dayFormats = Object.fromEntries([['ar', 'ar-u-nu-latn'], ['en', 'en-GB']].map(([language, locale]) => [language, {
    long: new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }),
    short: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  }]));
  const englishStages = [
    ['Back to practice', 'Implementation, sorting, and greedy algorithms'],
    ['Array techniques', 'Two pointers, prefix sums, and binary search'],
    ['Number theory and counting', 'Divisors, modular arithmetic, and combinatorics'],
    ['Graphs and trees', 'Graph traversal, trees, and shortest paths'],
    ['Dynamic programming', 'Define and optimize states and transitions'],
    ['Contest mix', 'Problems that combine several topics'],
    ['Advanced data structures', 'Range queries, divide and conquer, and search'],
    ['Paths and states', 'Dynamic programming on graphs and trees'],
    ['Advanced counting', 'Combinatorics, number theory, and bit operations'],
    ['Contest simulation', 'Timed practice across mixed topics'],
  ];
  function linkFor(problem) {
    const index = encodeURIComponent(problem.index);
    if (problem.problemsetName === 'acmsguru' || problem.contestId === 99_999) {
      return `https://codeforces.com/problemsets/acmsguru/problem/99999/${index}`;
    }
    if (!Number.isInteger(problem.contestId)) return '';
    const path = problem.contestId >= 100_000 ? `gym/${problem.contestId}/problem` : `problemset/problem/${problem.contestId}`;
    return `https://codeforces.com/${path}/${index}`;
  }

  let today = model.dayKey();
  let storageError = false;
  const state = readState();
  let pool = archive;
  let feed = 'archive';
  let liveIds = new Set();
  let loading = false;
  let toastTimeout;
  let timer = state.clock?.day === today ? { ...state.clock } : { remaining: state.minutes * 60_000, deadline: 0 };
  const languageToggle = element('language-toggle');
  const localized = (ar, en) => state.language === 'en' ? en : ar;
  const statusText = status => localized(...statusLabels[status]);
  let accountSnapshot = account.read();
  let importedById = indexAccount(accountSnapshot);
  let accountPhase = 'idle';
  let syncProgress = 0;
  let lastSyncAttempt = 0;
  let syncGeneration = 0;
  let delayedSync;
  let visibleHistory = historyBatch;

  // Translate meaningful text nodes while preserving icons and live values in the same control.
  const staticCopy = [
    ['.skip-link', 'Skip to today’s problem'],
    ['.nav-link[href="#today"]', 'Today'],
    ['.nav-link[href="#plan"]', 'Training plan'],
    ['.nav-link[href="#history"]', 'History'],
    ['#daily-heading', 'Today’s problem'],
    ['#problem-link', 'Open on'],
    ['#timer-label', 'Timer', 'min'],
    ['#easier span', 'Easier problem'],
    ['#progress-heading', 'Your progress'],
    ['.week-label', 'Last 7 days'],
    ['.progress-summary', 'of 7 days practiced'],
    ['#total-solved + span', 'Problems solved'],
    ['#total-attempted + span', 'Unsolved attempts'],
    ['#account-heading', 'Codeforces account'],
    ['#account-label', 'Username or profile link'],
    ['#account-connect', 'Connect account'],
    ['#account-note', 'Uses your public profile and submissions. No password is needed.'],
    ['#account-sync', 'Refresh progress'],
    ['#account-disconnect', 'Disconnect'],
    ['#account-rating-label', 'Current rating'],
    ['#account-peak-label', 'Highest rating'],
    ['#account-solved-label', 'Problems solved'],
    ['#account-pending-label', 'Attempted, unsolved'],
    ['#account-submissions-label', 'Public submissions'],
    ['#account-insight-heading', 'Topics to revisit'],
    ['#plan-heading', 'Training plan'],
    ['#plan-settings', 'Settings'],
    ['#history-heading', 'Training history'],
    ['#history-more', 'Show more problems'],
    ['.site-footer > span:first-child', 'Progress is saved in this browser'],
    ['.site-footer > span:last-child', 'Problems and ratings from'],
    ['#settings-heading', 'Training settings'],
    ['label[for="base-rating"]', 'Starting rating'],
    ['label[for="minutes"]', 'Session length'],
    ['label[for="event-date"]', 'Contest date (optional)'],
    ['#event-note', 'Leave blank if you only know the contest will be in April.'],
    ['#settings-form button[type="submit"]', 'Save settings'],
    ['#timer-heading', 'Focus session'],
    ['#timer-reset', 'Reset timer'],
    ...[...document.querySelectorAll('#minutes option')].map(option => [`#minutes option[value="${option.value}"]`, `${option.value} minutes`]),
    ...[...document.querySelectorAll('[data-english]')].map(node => [node, node.dataset.english]),
  ].flatMap(([target, ...translations]) => {
    const container = typeof target === 'string' ? document.querySelector(target) : target;
    const textNodes = [...(container?.childNodes ?? [])].filter(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    return translations.flatMap((en, index) => {
      const node = textNodes[index];
      if (!node) return [];
      const ar = node.textContent;
      return [{ node, ar, en: `${ar.match(/^\s*/)[0]}${en}${ar.match(/\s*$/)[0]}` }];
    });
  });
  const accessibleCopy = [
    ['.brand', 'aria-label', 'PS – Problem Solving, today’s problem'],
    ['.navigation', 'aria-label', 'Training sections'],
    ['#theme-toggle', 'aria-label', 'Dark mode'],
    ['#open-settings', 'aria-label', 'Training settings and PCPC date'],
    ['.outcomes', 'aria-label', 'Solution steps'],
    ['#week', 'aria-label', 'Activity over the last seven days'],
    ['#weekly-progress', 'aria-label', 'Practice days out of seven'],
    ['[data-close="settings-dialog"]', 'aria-label', 'Close settings'],
    ['[data-close="timer-dialog"]', 'aria-label', 'Close timer'],
    ['[data-close="coach-dialog"]', 'aria-label', 'Close'],
    ['[data-close="day-dialog"]', 'aria-label', 'Close'],
    ['#timer-display', 'aria-label', 'Time remaining'],
    ['meta[name="description"]', 'content', 'One Codeforces problem a day on the road to PCPC in April 2027.'],
  ].map(([selector, attribute, en]) => {
    const node = document.querySelector(selector);
    return { node, attribute, ar: node?.getAttribute(attribute), en };
  });

  function renderLanguage() {
    document.documentElement.lang = state.language;
    document.documentElement.dir = localized('rtl', 'ltr');
    document.title = localized('PS – Problem Solving | تدريب PCPC', 'PS – Problem Solving | PCPC Training');
    for (const { node, ar, en } of staticCopy) node.textContent = localized(ar, en);
    for (const { node, attribute, ar, en } of accessibleCopy) {
      if (node && ar !== null) node.setAttribute(attribute, localized(ar, en));
    }
    if (languageToggle) {
      languageToggle.textContent = localized('EN', 'عربي');
      languageToggle.lang = localized('en', 'ar');
      languageToggle.setAttribute('aria-label', localized('Switch to English', 'التبديل إلى العربية'));
    }
    updateTimer();
  }

  function readState() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(storageKey)) ?? {};
    } catch {
      storageError = true;
    }
    return {
      start: /^\d{4}-\d{2}-\d{2}$/.test(saved.start) ? saved.start : today,
      base: [900, 1000, 1100, 1200, 1300].includes(saved.base) ? saved.base : model.DEFAULT_BASE,
      minutes: [10, 15, 20, 25, 30].includes(saved.minutes) ? saved.minutes : 25,
      event: /^2027-04-(0[1-9]|[12][0-9]|30)$/.test(saved.event) ? saved.event : '',
      language: saved.language === 'en' ? 'en' : 'ar',
      assignments: saved.assignments ?? {},
      results: saved.results ?? {},
      work: saved.work ?? {},
      clock: saved.clock,
      target: [2,3,4,5,6,7].includes(saved.target) ? saved.target : 3,
      replaced: saved.replaced ?? [],
    };
  }

  function saveState() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      storageError = true;
    }
  }

  function dayDescription(day, style = 'long') {
    return dayFormats[state.language][style].format(new Date(day));
  }

  function make(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content != null) node.textContent = content;
    return node;
  }

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }

  function recordKey(problem) {
    if (problem.problemsetName === 'acmsguru' || problem.contestId === 99_999) return `acmsguru:${problem.index}`;
    if (Number.isInteger(problem.contestId)) return model.getProblemId(problem);
    return `${problem.problemsetName || problem.name}:${problem.index}`;
  }

  function indexAccount(snapshot) {
    return new Map((snapshot?.problems ?? []).map(result => [recordKey(result.problem), result]));
  }

  function trainingResults() {
    const results = new Map(importedById);
    for (const local of Object.values(state.results)) {
      const key = recordKey(local.problem);
      const official = results.get(key);
      if (!official || (official.status !== 'solved' && local.status === 'solved')) results.set(key, local);
    }
    return [...results.values()];
  }

  function activeStages() {
    const stages = model.getStages(state.base);
    const eventDays = model.dateDistance(state.start, state.event || '2027-04-30');
    const stagesBeforeGoal = Math.max(1, Math.ceil((eventDays + 1) / model.STAGE_DAYS));
    return stages.slice(0, stagesBeforeGoal);
  }

  function currentStage() {
    const stages = activeStages();
    return stages[model.getStageIndex(state.start, today, stages.length)];
  }

  function excludedIds() {
    return [
      ...Object.keys(state.results),
      ...Object.values(state.assignments).map(assignment => model.getProblemId(assignment.problem)),
      ...state.replaced,
      ...[...importedById].filter(([, result]) => result.status === 'solved').map(([key]) => key),
    ];
  }

  function assign(day, easier = false) {
    const old = state.assignments[day];
    const options = {
      stage: currentStage(),
      today: day,
      easier,
      currentRating: old?.problem.rating,
      excludedIds: excludedIds(),
    };
    const problem = model.selectProblem({ ...options, problems: pool });
    if (!problem) return false;

    if (easier && old) state.replaced.push(model.getProblemId(old.problem));
    const source = feed !== 'archive' && liveIds.has(model.getProblemId(problem)) ? feed : 'archive';
    state.assignments[day] = { problem, source, easier };
    saveState();
    return true;
  }

  const steps = ['understood', 'attempted', 'solved'].map(element);
  const topics = [...element('topics').children];
  let activeTopic = 0;
  let openKey = '';
  let doneReview = false;

  function currentKey() {
    const assignment = state.assignments[today];
    return assignment ? recordKey(assignment.problem) : '';
  }

  function progressForProblem() {
    const key = currentKey();
    if ([state.results[key], importedById.get(key)].some(item => item?.status === 'solved')) return 3;
    if (state.results[key] || importedById.get(key)) return 2;
    return state.work[key]?.understood ? 1 : 0;
  }

  function renderJourney() {
    const key = currentKey();
    const stage = progressForProblem();
    const work = state.work[key];
    steps.forEach((button, index) => {
      const complete = stage > index;
      button.toggleAttribute('data-done', complete);
      button.toggleAttribute('data-next', stage === index);
      button.setAttribute('aria-pressed', String(complete));
      const dot = button.querySelector('.checkpoint');
      dot.setAttribute('aria-hidden','true');
      dot.replaceChildren(complete ? icon('check') : String(index + 1));
    });
    steps[0].disabled = !key || stage >= 2;
    if (stage === 3) steps[1].disabled = true;
    element('coach').disabled = !key;
    element('coach').textContent = work?.idea?.trim() ? localized('ملاحظتي', 'My note')
      : stage === 3 ? localized('تدوين الفكرة', 'Save the idea')
      : localized('بحاجة لمساعدة؟', 'Need a nudge?');
    const cues = [
      localized('شو النتيجة المطلوبة في أول مثال؟', 'Start small. What output does the example ask for?'),
      localized('هيك وضح المطلوب. شو أبسط فكرة ممكن تنجح؟', 'You know the goal. What’s the simplest approach?'),
      localized('محاولتك انحسبت! شو أصغر حالة بتختبر الفكرة؟', 'Attempt recorded! What’s the smallest test for your idea?'),
      localized('اكتمل تحدّي اليوم! شو الفكرة اللي فرقت معك؟', 'Daily challenge complete! What made it click?')
    ];
    element('cue').textContent = key ? cues[stage] : '';
    if (element('coach-dialog').open && openKey !== key) element('coach-dialog').close();
  }

  function celebrate(index) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dot = steps[index].querySelector('.checkpoint');
    dot.animate([{transform:'scale(.78)'},{transform:'scale(1.24)'},{transform:'scale(1)'}], {duration:370});
    if (index !== 2) return;
    const bounds = dot.getBoundingClientRect();
    const container = dot.closest('.journey');
    const area = container.getBoundingClientRect();
    for (let i = 0; i < 22; i++) {
      const piece = make('span', 'burst');
      piece.setAttribute('aria-hidden', 'true');
      piece.style.left = (bounds.left - area.left + 10) + 'px';
      piece.style.top = (bounds.top - area.top + 9) + 'px';
      container.append(piece);
      const direction = state.language === 'en' ? -1 : 1;
      const x = direction * (Math.random() * Math.min(area.width * .55, 170) - 16);
      const y = -40 - Math.random() * 70;
      const animation = piece.animate([
        {transform:'translate(0,0) scale(.6)', opacity:1},
        {transform:'translate(' + x * .6 + 'px,' + y + 'px) rotate(150deg)', opacity:1, offset:.45},
        {transform:'translate(' + x + 'px,12px) rotate(375deg)', opacity:0}
      ],{duration:740 + 320 * Math.random(), easing:'ease-out'});
      animation.onfinish = () => piece.remove();
    }
  }

  element('understood').addEventListener('click', () => {
    const key = currentKey();
    if (!key || progressForProblem() > 1) return;
    const work = state.work[key] ??= {};
    work.understood = !work.understood;
    state.assignments[today].started = true;
    saveState();
    renderJourney();
    if (work.understood) celebrate(0);
  });

  function selectTopic(index) {
    activeTopic = index;
    topics.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    const tags = state.assignments[today].problem.tags || [];
    let idea = localized('لو حجم المدخلات ٣ بس، كيف ممكن نجرّب كل الاحتمالات؟ أي خطوة عم تتكرّر؟', 'With just three items, how would you try every possibility? Which work repeats?');
    if (tags.includes('strings')) idea = localized('شو بيتغيّر لو بدّلنا حرف واحد في المثال؟ وشو بيضل ثابت؟', 'Change just one character in the example. What changes and what stays the same?');
    else if (tags.includes('graphs') || tags.includes('trees')) idea = localized('كيف بيطلع الرسم مع ثلاث عقد؟ شو المعلومات اللي لازم تنتقل من عقدة للثانية؟', 'Sketch three nodes. What information needs to pass between neighbors?');
    else if (tags.includes('dp')) idea = localized('شو أصغر حالة جوابها معروف؟ كيف بتفيدنا بالحالة اللي بعدها؟', 'Which small case has an obvious answer? How does it help with the next case?');
    const prompts = [
      localized('خلّينا نغطّي ناتج المثال ونحسبه بإيدنا. أي جملة في السؤال بتفسّر النتيجة؟', 'Cover the sample output and work it out by hand. Which sentence explains the result?'),
      idea,
      localized('شو أصغر مُدخل مسموح؟ قبل التشغيل، شو الناتج المتوقع؟ وين أول اختلاف عن الكود؟', 'Predict the answer for the smallest valid input. Where does the code first differ?')
    ];
    element('prompt').textContent = doneReview
      ? localized('لو رجعت لنفس النمط بعد أسبوع، شو أول إشارة رح تذكّرك بطريقة الحل؟', 'What clue would help you spot this pattern next week?')
      : prompts[index];
  }

  topics.forEach((button,index) => button.addEventListener('click', () => selectTopic(index)));
  element('coach').addEventListener('click', () => {
    openKey = currentKey();
    state.assignments[today].started = true;
    saveState();
    const work = state.work[openKey];
    const stage = progressForProblem();
    doneReview = stage === 3;
    element('coach-title').textContent = doneReview ? localized('فكرة من حلّ اليوم', 'Today’s takeaway') : localized('وين الصعوبة؟', 'Where are you stuck?');
    element('topics').hidden = doneReview;
    element('practice-five').hidden = doneReview || !!timer.deadline;
    element('idea-label').textContent = doneReview ? localized('الفكرة اللي بدي أتذكّرها', 'What I want to remember') : localized('من وين أكمّل؟', 'Where to pick up next');
    element('idea').value = work?.idea || '';
    element('save-note').textContent = localized('الملاحظة بتنحفظ تلقائيًا مع المسألة على هالمتصفّح.', 'Your note saves automatically with this problem in this browser.');
    selectTopic(work?.topic ?? Math.min(stage,2));
    element('coach-dialog').showModal();
  });
  element('idea').addEventListener('input', event => {
    const work = state.work[openKey] ??= {};
    work.idea = event.target.value;
    work.topic = activeTopic;
    state.assignments[today].started = true;
    saveState();
    element('save-note').textContent = storageError ? localized('الحفظ متاح لهالجلسة فقط.', 'Saved for this session only.') : localized('انحفظت الملاحظة.', 'Note saved.');
    renderJourney();
  });

  element('practice-five').addEventListener('click', () => {
    element('coach-dialog').close();
    timer = {remaining:300000, deadline:Date.now() + 300000};
    state.assignments[today].started = true;
    persistClock();
    updateTimer();
    element('timer-dialog').showModal();
  });

  function persistClock() {
    state.clock = { ...timer, day:today };
    saveState();
  }

  function renderTarget(count) {
    const target = state.target;
    const selector = element('goal-choice');
    selector.setAttribute('aria-label',localized('هدف التدريب خلال آخر سبعة أيام','Practice goal for the last seven days'));
    selector.replaceChildren(...[2,3,4,5,6,7].map(days => {
      const label = days === 2 ? 'هدفي يومين' : 'هدفي ' + days + ' أيام';
      return new Option(localized(label, 'Goal of ' + days + ' days'), days, false, days === target);
    }));
    element('goal-dots').replaceChildren(...Array.from({length:target}, (_,i) => make('span', i < count ? 'filled' : '')));
    const missing = target - count;
    const text = missing <= 0 ? localized('وصلت لهدفك! كل يوم إضافي إنجاز جديد.', 'Goal reached! Every extra day is a bonus.')
      : count === 0 ? localized('أول محاولة اليوم بتحسب يوم تدريب كامل.', 'Your first attempt counts as a day of practice.')
      : missing === 1 ? localized('باقي يوم تدريب واحد على هدفك.', 'One more practice day to reach your goal.')
      : localized(missing === 2 ? 'باقي يومين تدريب على هدفك.' : 'باقي ' + missing + ' أيام تدريب على هدفك.', missing + ' more practice days to reach your goal.');
    element('goal-copy').textContent = text;
  }
  element('goal-choice').addEventListener('change', event => {
    state.target = Number(event.target.value);
    saveState();
    renderTarget(element('weekly-progress').value);
  });

  function dayDetails(day, status) {
    element('day-title').textContent = dayDescription(day);
    const list = element('day-list');
    list.replaceChildren();
    const seen = new Set();
    const add = (problem, result) => {
      const key = recordKey(problem);
      if (seen.has(key)) return;
      seen.add(key);
      const link = make('a','',problem.name);
      link.href = linkFor(problem);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.dir = 'auto';
      list.append(link, make('p','',result ? statusText(result) : localized('بلا نتيجة مسجّلة','No result recorded')));
      if (state.work[key]?.idea) list.append(make('p','',state.work[key].idea));
    };
    for (const item of trainingResults()) {
      if (item.day === day || item.acceptedDay === day) add(item.problem, item.status === 'solved' && item.acceptedDay && item.acceptedDay > day ? 'attempted' : item.status);
    }
    const daily = state.assignments[day]?.problem;
    if (daily) add(daily);
    if (!seen.size) list.append(make('p','',status ? statusText(status) : localized('ما في تدريب مسجّل بهاليوم.','No practice recorded for this day.')));
    element('day-dialog').showModal();
  }

  function renderQuestion() {
    const assignment = state.assignments[today];
    const problem = assignment?.problem;
    const name = element('problem-name');
    const link = element('problem-link');
    const date = element('today-date');
    date.dateTime = today;
    date.textContent = dayDescription(today);
    element('question').setAttribute('aria-busy', String(loading && !problem));
    name.textContent = problem?.name ?? (loading
      ? localized('جارٍ اختيار مسألة اليوم…', 'Choosing today’s problem…')
      : localized('ما في مسألة جديدة متاحة اليوم', 'No new problem is available today'));
    if (problem) {
      name.lang = 'en';
      name.dir = 'ltr';
      link.href = linkFor(problem);
    } else {
      name.removeAttribute('lang');
      name.removeAttribute('dir');
      link.removeAttribute('href');
    }

    const rating = element('problem-rating');
    rating.hidden = !problem;
    rating.querySelector('bdi').textContent = problem?.rating ?? '';
    const id = element('problem-id');
    id.hidden = !problem;
    id.textContent = problem ? model.getProblemId(problem) : '';
    const tags = (problem?.tags ?? []).slice(0, 4).map(tag => {
      const node = make('bdi', 'tag', tag);
      node.lang = 'en';
      return node;
    });
    element('problem-tags').replaceChildren(...tags);
    link.hidden = !problem;

    const imported = problem ? importedById.get(recordKey(problem)) : undefined;
    const local = problem ? state.results[recordKey(problem)]?.status : undefined;
    const outcome = imported?.status === 'solved' ? 'solved' : local ?? imported?.status;
    element('easier').disabled = !problem || Boolean(assignment.easier) || outcome === 'solved' || problem.rating <= model.MIN_RATING;
    for (const status of Object.keys(statusLabels)) {
      const button = element(status);
      button.disabled = !problem || imported?.status === 'solved' || (status === 'attempted' && imported?.status === 'attempted');
      button.setAttribute('aria-pressed', String(status === outcome));
    }
    const confirmation = element('account-problem-state');
    confirmation.hidden = !imported;
    confirmation.textContent = imported?.status === 'solved'
      ? localized('مقبولة على Codeforces', 'Accepted on Codeforces')
      : localized('فيها محاولة على Codeforces', 'Attempted on Codeforces');

    const notes = {
      archive: localized('من الأرشيف', 'From the archive'),
      cached: localized('من آخر تحديث محفوظ', 'From the last saved update'),
      live: localized('تم تحديث مسائل Codeforces اليوم', 'Codeforces problems updated today'),
    };
    element('feed-status').textContent = problem
      ? `${notes[assignment.source] || notes.archive}${assignment.easier ? localized(' · خيار أسهل', ' · Easier option') : ''}`
      : loading ? localized('جارٍ جلب مسائل Codeforces', 'Checking Codeforces')
        : localized('تحديث المسائل متاح لاحقًا', 'Open the site again later to refresh the problems');
  }

  function renderProgress() {
    renderJourney();
    const byDay = new Map(Object.entries(accountSnapshot?.days ?? {}));
    const results = trainingResults();
    for (const result of Object.values(state.results)) {
      if (byDay.get(result.day) !== 'solved') byDay.set(result.day, result.status);
    }
    const dayNames = localized(['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    const days = Array.from({ length: 7 }, (_, index) => model.addDays(today, index - 6));
    const tiles = days.map(day => {
      const tile = make('button', 'week-day');
      const status = byDay.get(day);
      const when = new Date(day);
      if (status) tile.dataset.outcome = status;
      if (day === today) tile.setAttribute('aria-current', 'date');
      tile.title = status ? `${dayDescription(day)}${localized('، ', ', ')}${statusText(status)}` : dayDescription(day);
      tile.type = 'button';
      tile.setAttribute('aria-label',tile.title);
      tile.setAttribute('aria-haspopup','dialog');
      tile.addEventListener('click', () => dayDetails(day,status));
      const label = make('span', '', day === today ? localized('اليوم', 'Today') : dayNames[when.getUTCDay()]);
      const number = make('div', 'day-tile', status === 'solved' ? null : when.getUTCDate());
      if (status === 'solved') number.append(icon('check'));
      tile.append(label, number);
      return tile;
    });
    element('week').replaceChildren(...tiles);
    const count = days.filter(day => byDay.has(day)).length;
    element('weekly-count').textContent = count;
    element('weekly-progress').value = count;
    renderTarget(count);
    const solvedCount = results.filter(result => result.status === 'solved').length;
    element('total-solved').textContent = solvedCount;
    element('total-attempted').textContent = results.length - solvedCount;
  }

  function renderPlan() {
    const stages = activeStages();
    const current = model.getStageIndex(state.start, today, stages.length);
    element('goal-date').textContent = state.event ? dayDescription(state.event, 'short') : localized('أبريل 2027', 'April 2027');
    const daysInPhase = model.dateDistance(model.addDays(state.start, current * model.STAGE_DAYS), today);
    const phaseDay = Math.max(1, Math.min(model.STAGE_DAYS, daysInPhase + 1));
    element('plan-description').textContent = localized(
      `اليوم ${phaseDay} من المرحلة الحالية · كل مرحلة ${model.STAGE_DAYS} يومًا`,
      `Day ${phaseDay} of ${model.STAGE_DAYS} in the current stage`,
    );
    element('timer-duration').textContent = state.minutes;
    const cards = stages.map((stage, index) => {
      const card = make('article', 'stage');
      const sequence = make('div', 'stage-sequence');
      sequence.append(make('span', '', localized(`المرحلة ${index + 1}`, `Stage ${index + 1}`)));
      if (index === current) {
        card.setAttribute('aria-current', 'step');
        sequence.append(make('span', 'stage-status', localized('الحالية', 'Current')));
      }
      const range = make('bdi', 'stage-rating', `${stage.min}–${stage.max}`);
      const [title, detail] = localized([stage.title, stage.detail], englishStages[index]);
      card.append(sequence, make('h3', '', title), range, make('p', '', detail));
      return card;
    });
    element('stages').replaceChildren(...cards);
  }

  function renderHistory() {
    const resultDay = result => result.status === 'solved' ? result.acceptedDay ?? result.day : result.day;
    const results = trainingResults().sort((a, b) => resultDay(b).localeCompare(resultDay(a)) || b.updatedAt - a.updatedAt);
    const rows = results.slice(0, visibleHistory).map(result => {
      const row = make('div', 'history-row');
      const href = linkFor(result.problem);
      const title = make(href ? 'a' : 'span', 'history-problem', result.problem.name);
      if (href) {
        title.href = href;
        title.target = '_blank';
        title.rel = 'noopener noreferrer';
      }
      title.dir = 'ltr';
      title.lang = 'en';
      const day = resultDay(result);
      const date = make('time', '', dayDescription(day, 'short'));
      date.dateTime = day;
      row.append(title, date, make('span', 'history-status', statusText(result.status)));
      return row;
    });
    const empty = localized('بتظهر هون المسائل اللي جرّبت حلّها.', 'Record an attempt or a solve to add it to your history.');
    element('history-list').replaceChildren(...(rows.length ? rows : [make('p', 'empty-history', empty)]));
    element('history-more').hidden = results.length <= visibleHistory;
  }

  function renderInsights(problems) {
    const totals = new Map();
    for (const result of problems) {
      for (const tag of new Set(result.problem.tags ?? [])) {
        if (!tag || tag.startsWith('*') || tag === 'interactive') continue;
        const counts = totals.get(tag) ?? { tag, total: 0, pending: 0 };
        counts.total++;
        if (result.status !== 'solved') counts.pending++;
        totals.set(tag, counts);
      }
    }
    const rows = [...totals.values()]
      .filter(({ total, pending }) => total >= 3 && pending >= 2)
      .sort((a, b) => (b.pending / b.total) - (a.pending / a.total) || b.pending - a.pending || a.tag.localeCompare(b.tag))
      .slice(0, 3)
      .map(({ tag, total, pending }) => {
        const row = make('li', 'account-insight-row');
        const label = make('bdi', 'tag', tag);
        label.lang = 'en';
        const detail = localized(`${pending} من ${total} مسائل لسه بلا حلّ`, `${pending} of ${total} problems still unsolved`);
        row.append(label, make('span', '', detail));
        return row;
      });
    const empty = localized('رح تظهر المواضيع هون لما يتجمّع عدد كافٍ من المحاولات بلا حلّ.', 'Topics appear here when there are enough unsolved attempts to spot a pattern.');
    const list = make('ul', 'account-insight-list');
    list.append(...rows);
    element('account-insights').replaceChildren(rows.length ? list : make('p', '', empty));
  }

  function renderAccount() {
    const checking = accountPhase === 'syncing';
    const connected = Boolean(accountSnapshot);
    const shortcut = element('account-shortcut');
    const shortcutLabel = [...shortcut.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    const shortcutText = connected ? localized('تقدّم حساب Codeforces', 'Codeforces progress') : localized('ربط حساب Codeforces', 'Connect Codeforces');
    if (shortcutLabel) shortcutLabel.textContent = ` ${shortcutText}`;
    element('account-form').hidden = connected;
    element('account-summary').hidden = !connected;
    element('account-connect').disabled = checking;
    element('account-sync').disabled = checking;
    element('account-input').disabled = checking;
    element('account-input').setAttribute('aria-invalid', String(['invalid', 'not-found'].includes(accountPhase)));

    let status = '';
    if (connected) {
      const { profile, problems, submissionCount, checkedAt } = accountSnapshot;
      const profileLink = element('account-profile');
      profileLink.textContent = profile.handle;
      profileLink.href = `https://codeforces.com/profile/${encodeURIComponent(profile.handle)}`;
      element('account-rating').textContent = profile.rating ?? '—';
      element('account-peak').textContent = profile.maxRating ?? '—';
      const solved = problems.filter(result => result.status === 'solved').length;
      element('account-solved').textContent = solved;
      element('account-pending').textContent = problems.length - solved;
      element('account-submissions').textContent = submissionCount;
      renderInsights(problems);
      if (checkedAt) {
        const date = new Intl.DateTimeFormat(localized('ar-u-nu-latn', 'en-GB'), {
          timeZone: model.TIME_ZONE, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
        }).format(new Date(checkedAt));
        status = localized(`آخر تحديث ${date}`, `Last synced ${date}`);
      }
      if (accountSnapshot.persisted === false) status = localized('تم تحميل التقدّم لهذه الجلسة. المتصفّح ما قدر يحفظه.', 'Progress is loaded for this session. This browser could not save it.');
    }
    if (checking) status = syncProgress
      ? localized(`جارٍ تحليل الحساب… قرأنا ${syncProgress} إرسال`, `Analyzing the account… ${syncProgress} submissions read`)
      : localized('جارٍ قراءة الحساب وإرسالاته العامة…', 'Reading the public profile and submissions…');
    if (accountPhase === 'invalid') status = localized('المطلوب اسم حساب Codeforces أو رابط صفحته العامة.', 'Enter a Codeforces handle or its public profile link.');
    if (accountPhase === 'not-found') status = localized('ما لقينا هذا الحساب. قد يكون الخطأ في الاسم أو الرابط.', 'Account not found. Check the handle or profile link and try again.');
    if (accountPhase === 'storage') status = localized('ما في مساحة كافية لحفظ تقدّم الحساب في هذا المتصفّح.', 'This browser has insufficient space to save the account progress.');
    if (accountPhase === 'timeout') status = connected
      ? localized('Codeforces تأخّر بإرسال البيانات. معروض آخر تقدّم محفوظ.', 'Codeforces took too long to respond. Showing the last saved progress.')
      : localized('Codeforces تأخّر بإرسال البيانات. الربط متاح للمحاولة مجددًا بعد شوي.', 'Codeforces took too long to respond. Try connecting again shortly.');
    if (accountPhase === 'rate-limited') status = localized('Codeforces حدّ عدد الطلبات مؤقتًا. المحاولة متاحة بعد شوي.', 'Codeforces is temporarily limiting requests. Try again shortly.');
    if (accountPhase === 'error') status = connected
      ? localized('تعذّر تحديث الحساب. معروض التقدّم من آخر مزامنة ناجحة.', 'Could not refresh the account. Showing the last successful sync.')
      : localized('تعذّر الاتصال بـ Codeforces. الربط متاح للمحاولة مجددًا بعد شوي.', 'Could not reach Codeforces. Try connecting again shortly.');
    const statusNode = element('account-status');
    statusNode.textContent = status;
  }

  function reconsiderAccountProblem() {
    const old = state.assignments[today];
    const key = old && recordKey(old.problem);
    const official = importedById.get(key);
    if (official?.status !== 'solved' || !official.acceptedDay || official.acceptedDay >= today || old.started || state.results[key]) return;
    delete state.assignments[today];
    if (!assign(today)) state.assignments[today] = old;
  }

  async function syncAccount(handle, force = false) {
    if (!handle || accountPhase === 'syncing') return;
    const wasConnected = Boolean(accountSnapshot);
    const generation = ++syncGeneration;
    accountPhase = 'syncing';
    syncProgress = 0;
    lastSyncAttempt = Date.now();
    renderAccount();
    try {
      const snapshot = await account.sync(handle, {
        force,
        onProgress(progress) {
          if (generation !== syncGeneration) return;
          syncProgress = typeof progress === 'number' ? progress : progress?.submissionCount ?? progress?.scanned ?? 0;
          renderAccount();
        },
      });
      if (generation !== syncGeneration) return;
      accountSnapshot = snapshot;
      importedById = indexAccount(snapshot);
      accountPhase = 'idle';
      reconsiderAccountProblem();
    } catch (error) {
      if (generation !== syncGeneration) return;
      accountPhase = ['not-found', 'invalid', 'storage', 'timeout', 'rate-limited'].includes(error.code) ? error.code : 'error';
    }
    render();
    if (force && !wasConnected) element(accountSnapshot ? 'account-profile' : 'account-input').focus({ preventScroll: true });
  }

  function syncConnected() {
    if (document.hidden || !accountSnapshot || accountPhase === 'syncing') return;
    const remaining = autoSyncInterval - (Date.now() - lastSyncAttempt);
    clearTimeout(delayedSync);
    if (remaining > 0) delayedSync = setTimeout(syncConnected, remaining);
    else syncAccount(accountSnapshot.profile.handle);
  }

  function render() {
    renderQuestion();
    renderProgress();
    renderPlan();
    renderAccount();
    renderHistory();
  }

  function announce(message) {
    const toast = element('toast');
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => { toast.hidden = true; }, 3200);
  }

  function mark(status) {
    const assignment = state.assignments[today];
    if (!assignment) return;
    const { problem } = assignment;
    if (importedById.get(recordKey(problem))?.status === 'solved') return;
    assignment.started = true;
    const key = model.getProblemId(problem);
    const removing = state.results[key]?.status === status;
    const work = state.work[key] ??= {};
    if (status === 'attempted' && !removing) work.understood = true;
    if (removing) {
      const previous = state.results[key].previous;
      if (previous) state.results[key] = previous;
      else delete state.results[key];
      announce(localized('تم إلغاء تسجيل النتيجة.', 'Result removed.'));
    } else {
      const previous = state.results[key];
      state.results[key] = { problem, status, day: today, updatedAt: Date.now(), previous };
      announce(status === 'solved' ? localized('تسجّل الحل، يعطيك العافية!', 'Solution recorded.')
        : localized('تسجّلت محاولتك لليوم.', 'Attempt recorded.'));
    }
    saveState();
    render();
    if (!removing) {
      celebrate(status === 'solved' ? 2 : 1);
      if (status === 'solved') resetTimer();
    }
    if (storageError) announce(localized('تعذّر حفظ التقدّم بعد إغلاق المتصفّح.', 'Progress could not be saved beyond this session.'));
  }

  function setPool(scan) {
    feed = scan.source;
    liveIds = new Set(feed === 'archive' ? [] : scan.problems.map(model.getProblemId));
    const combined = new Map(archive.map(problem => [model.getProblemId(problem), problem]));
    for (const problem of scan.problems) combined.set(model.getProblemId(problem), problem);
    pool = [...combined.values()];
  }

  function setDailyAssignment(day) {
    const old = state.assignments[day];
    if (!old) return assign(day);
    if (feed !== 'live' || old.source === 'live' || old.started || old.easier || state.results[model.getProblemId(old.problem)]) {
      return false;
    }
    delete state.assignments[day];
    if (assign(day)) return true;
    state.assignments[day] = old;
    return false;
  }

  async function dailyCheck() {
    if (loading) return;
    const next = model.dayKey();
    if (today !== next) {
      feed = 'archive';
      today = next;
      resetTimer();
    }
    if (!state.assignments[today]) assign(today);
    loading = true;
    render();

    const scan = globalThis.PCPC_LIVE.load({ today: next }).catch(() => ({ problems: archive, source: 'archive' }));
    let timeout;
    const limit = new Promise(resolve => { timeout = setTimeout(resolve, 7200); });
    const quickResult = await Promise.race([scan, limit]);
    clearTimeout(timeout);
    if (quickResult) setPool(quickResult);
    if (today === next) setDailyAssignment(next);
    loading = false;
    render();

    if (!quickResult) {
      setPool(await scan);
      if (!loading && today === next && setDailyAssignment(next)) render();
    }
    if (model.dayKey() !== next) dailyCheck();
  }

  function syncNavigation() {
    const hash = location.hash || '#today';
    for (const link of document.querySelectorAll('.nav-link')) {
      const current = link.hash === hash;
      link.classList.toggle('is-current', current);
      if (current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }

  function openSettings() {
    element('base-rating').value = state.base;
    element('minutes').value = state.minutes;
    element('event-date').value = state.event;
    element('settings-dialog').showModal();
  }

  function updateTimer() {
    if (timer.deadline && timer.deadline <= Date.now()) {
      timer = { remaining: 0, deadline: 0 };
      persistClock();
      announce(localized('خلص وقت الجلسة. وين وصلت؟', 'Time’s up. Record how the session went.'));
    }
    const seconds = Math.ceil((timer.deadline ? timer.deadline - Date.now() : timer.remaining) / 1000);
    const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
    element('timer-display').textContent = `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
    const showClock = timer.deadline || timer.remaining !== state.minutes * 60000;
    element('timer-live').hidden = !showClock;
    element('timer-live').textContent = element('timer-display').textContent;
    element('timer-label').hidden = Boolean(showClock);
    const toggle = element('timer-toggle');
    toggle.querySelector('span').textContent = timer.deadline ? localized('إيقاف مؤقت', 'Pause') : localized('بدء', 'Start');
    toggle.querySelector('use').setAttribute('href', timer.deadline ? '#i-pause' : '#i-play');
    const note = seconds > 0 ? localized('المؤقّت بيضل شغّال بعد إغلاق هالنافذة.', 'Try an approach, then record how the session went.')
      : localized('خلص وقت الجلسة. وين وصلت؟', 'Time’s up. Record how the session went.');
    if (element('timer-note').textContent !== note) element('timer-note').textContent = note;
  }

  function resetTimer() {
    timer = { remaining: state.minutes * 60_000, deadline: 0 };
    persistClock();
    updateTimer();
  }

  element('attempted').addEventListener('click', () => mark('attempted'));
  element('solved').addEventListener('click', () => mark('solved'));
  element('problem-link').addEventListener('click', () => {
    if (state.assignments[today]) {
      state.assignments[today].started = true;
      saveState();
    }
  });
  element('easier').addEventListener('click', () => {
    if (assign(today, true)) {
      resetTimer();
      render();
      element('problem-link').focus();
      announce(localized('تم اختيار مسألة أسهل.', 'An easier problem is ready.'));
    } else {
      announce(localized('ما في مسألة أسهل متاحة في مجموعة اليوم.', 'No easier problem is available today.'));
    }
  });
  element('open-settings').addEventListener('click', openSettings);
  element('plan-settings').addEventListener('click', openSettings);
  element('settings-form').addEventListener('submit', event => {
    event.preventDefault();
    const base = Number(element('base-rating').value);
    const minutes = Number(element('minutes').value);
    const old = state.assignments[today];
    const canUpdate = old && !old.started && !state.results[model.getProblemId(old.problem)];
    const replace = base !== state.base && canUpdate;
    if (minutes !== state.minutes) {
      state.minutes = minutes;
      resetTimer();
    }
    state.base = base;
    state.event = element('event-date').value;
    if (replace) {
      delete state.assignments[today];
      if (!assign(today)) state.assignments[today] = old;
    }
    saveState();
    element('settings-dialog').close();
    render();
    announce(storageError ? localized('الإعدادات محفوظة لهذه الجلسة فقط.', 'Settings are saved for this session only.')
      : localized('تم حفظ الإعدادات.', 'Settings saved.'));
  });

  element('open-timer').addEventListener('click', () => {
    updateTimer();
    element('timer-dialog').showModal();
  });
  element('timer-toggle').addEventListener('click', () => {
    if (timer.deadline) {
      timer.remaining = Math.max(0, timer.deadline - Date.now());
      timer.deadline = 0;
    } else {
      if (!timer.remaining) resetTimer();
      timer.deadline = Date.now() + timer.remaining;
    }
    if (state.assignments[today]) state.assignments[today].started = true;
    persistClock();
    updateTimer();
  });
  element('timer-reset').addEventListener('click', resetTimer);
  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => element(button.dataset.close).close());
  }

  element('account-form').addEventListener('submit', event => {
    event.preventDefault();
    const input = element('account-input');
    const handle = account.parseHandle(input.value);
    if (!handle) {
      accountPhase = 'invalid';
      renderAccount();
      input.focus();
      return;
    }
    syncAccount(handle, true);
  });
  element('account-sync').addEventListener('click', () => syncAccount(accountSnapshot?.profile.handle, true));
  element('account-disconnect').addEventListener('click', () => {
    syncGeneration++;
    clearTimeout(delayedSync);
    account.clear();
    accountSnapshot = null;
    importedById.clear();
    accountPhase = 'idle';
    visibleHistory = historyBatch;
    element('account-input').value = '';
    render();
    element('account-input').focus();
    announce(localized('تم فصل حساب Codeforces.', 'Codeforces account disconnected.'));
  });
  element('history-more').addEventListener('click', () => {
    visibleHistory += historyBatch;
    renderHistory();
  });

  languageToggle?.addEventListener('click', () => {
    state.language = localized('en', 'ar');
    saveState();
    element('toast').hidden = true;
    renderLanguage();
    render();
  });

  window.addEventListener('hashchange', syncNavigation);
  window.addEventListener('online', dailyCheck);
  window.addEventListener('online', syncConnected);
  window.addEventListener('focus', syncConnected);
  window.addEventListener('storage', event => {
    if (event.key === accountStorageKey || event.key === null) {
      syncGeneration++;
      clearTimeout(delayedSync);
      accountSnapshot = account.read();
      importedById = indexAccount(accountSnapshot);
      accountPhase = 'idle';
      lastSyncAttempt = accountSnapshot?.checkedAt ?? 0;
      if (event.key === accountStorageKey) {
        render();
        return;
      }
    }
    if (event.key !== storageKey && event.key !== null) return;
    const saved = readState();
    const durationChanged = saved.minutes !== state.minutes;
    const languageChanged = saved.language !== state.language;
    Object.assign(state, saved);
    if (saved.clock?.day === today) {
      timer = { ...saved.clock };
      updateTimer();
    } else if (durationChanged && !timer.deadline) {
      resetTimer();
    }
    if (languageChanged) renderLanguage();
    render();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (model.dayKey() !== today || feed !== 'live')) dailyCheck();
    syncConnected();
  });
  setInterval(() => {
    if (timer.deadline) updateTimer();
  }, 250);
  setInterval(() => {
    if (!document.hidden && model.dayKey() !== today) dailyCheck();
  }, 15_000);
  setInterval(() => {
    if (!document.hidden && feed !== 'live') dailyCheck();
  }, 60_000);
  setInterval(syncConnected, 5 * 60_000);

  renderLanguage();
  syncNavigation();
  dailyCheck();
  syncConnected();
})();
