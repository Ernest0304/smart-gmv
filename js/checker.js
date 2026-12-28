/* Smart GMV Checker: which licensees are in, what they sold, what is missing and what needs a second look.
   For people with the Reports permission, opened from the menu of the app (js/app.js loads this file then).

   js/checker-core.js   the entries, every total and the rules for what is missing or odd. Here its rows are only added
                        together again where a filter leaves some of them out
   css/checker.css      the looks. Everything is drawn inside a shadow root in #view-checker, so neither side disturbs the other
   ctx, given to open() everything that needs the app or the server: see the end of this file

   The place somebody is at is one line of text, "#page=daily&date=2026-12-08", kept in `here`. The address bar and the
   browser's history belong to the app: its Back asks Checker.back(). */
window.Checker = (() => {
  'use strict';
  const F = CheckerCore.fmt,
    FIRST = CheckerCore.firstDay,
    LOOK = CheckerCore.lookDay,
    TYPED = CheckerCore.monthOf(FIRST); // months before this one come from the old history tabs: GMV only, no orders
  const METRIC = { n: 'Entries', gmv: 'GMV', orders: 'Orders' };
  const PAPER = { n: 24, gmv: 22, orders: 24, months: 13 }; // so many days of Daily, or months of Licensees, fit on a sheet: --pn in the style sheet
  const TYPE = { all: 'All', K: 'Kitchens', CR: 'CloudRetail' };
  const PAGE = { overview: 'Overview', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', licensees: 'Licensees' };
  const narrow = matchMedia('(max-width:719px)');
  let onPaper = false; // while it is printed: Safari does not tell the page that the paper is wider than the window
  const phone = {
    get matches() {
      return narrow.matches && !onPaper;
    },
  };

  let host = null, // #view-checker
    root = null, // the shadow root in it
    ctx = null; // what the app does for the Checker
  /* the figures. build() sets all of these together, every time newer ones arrive or the day changes */
  let C = null, // the answers of CheckerCore
    LAST = '', // the newest day
    TODAY = '', // the sales day that is running: the newest day, or before the evening the day after it
    SITES = [], // sites that have licensees now
    HAY = [], // what the search box looks through, per licensee
    ODD = [], // licensees typed in by hand now and then
    DINE = new Map(), // entries that hold the dine-in of a whole month
    AHEAD = [], // entries dated after today: not counted yet
    EARLY = new Set(); // who has an entry of today, as long as the newest day is still the one before

  /* ---------- small helpers ---------- */
  const $ = (q, r) => (r || root).querySelector(q),
    $$ = (q, r) => [...(r || root).querySelectorAll(q)];
  /* h('a', {href, on:{click}}, 'text', node): strings always become text nodes, so names and notes can never be markup */
  function h(tag, a, ...kids) {
    const e = document.createElement(tag);
    for (const k in a) {
      const v = a[k];
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'on') for (const ev in v) e.addEventListener(ev, v[ev]);
      else if (k === 'tt') {
        e.tt = v;
        e.setAttribute('data-tt', '');
      } else e.setAttribute(k, v === true ? '' : v);
    }
    add(e, kids);
    return e;
  }
  function add(e, kids) {
    for (const c of kids)
      if (Array.isArray(c)) add(e, c);
      else if (c != null && c !== false) e.append(c);
    return e;
  }
  const NS = 'http://www.w3.org/2000/svg';
  function sv(tag, a, ...kids) {
    const e = document.createElementNS(NS, tag);
    for (const k in a)
      if (a[k] != null) {
        if (k === 'tt') {
          e.tt = a.tt;
          e.setAttribute('data-tt', '');
        } else e.setAttribute(k, a[k]);
      }
    add(e, kids);
    return e;
  }
  const ICON = {
    back: 'M20 12H5M11 5.5 4.5 12l6.5 6.5',
    warn: 'M12 4.5 21 19.5H3zM12 10v4.4M12 17.1v.1',
    search: 'M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.8 15.8 20 20',
    left: 'M14.5 6l-6 6 6 6',
    right: 'M9.5 6l6 6-6 6',
    close: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
    check: 'M5 12.6l4.4 4.4L19 7.4',
    flag: 'M6 21V4.5h11.5l-2.4 4 2.4 4H6',
    miss: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM9 9l6 6M15 9l-6 6',
    camera: 'M4 8.2h3.4L9 5.8h6l1.6 2.4H20V19H4zM12 10.2a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2z',
    cal: 'M4.5 6.5h15v13h-15zM4.5 10.5h15M8.5 4v4M15.5 4v4',
    down: 'M12 4.5v10M7.8 10.6l4.2 4.2 4.2-4.2M5 19.5h14',
    print: 'M7 9V4.5h10V9M7 17H4.5V9h15v8H17M7 14h10v5.5H7z',
    half: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 4v16',
    overview: 'M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z',
    daily: 'M4.5 5.5h15v13h-15zM4.5 10h15M9.5 5.5v13',
    weekly: 'M4.5 19.5h15M7 16.5v-5M12 16.5v-10M17 16.5v-7',
    monthly: 'M6 4.5h12v15H6zM9 9h6M9 12.5h6M9 16h3',
    licensees: 'M4.5 10 6 5h12l1.5 5M5.5 10.5v9h13v-9M4.5 10h15M10 19.5v-5h4v5',
  };
  const ic = (name, size = 18) =>
    sv(
      'svg',
      {
        class: 'ic',
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': ((1.5 * 24) / size).toFixed(2),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
      },
      sv('path', { d: ICON[name] }),
    ); // 1.5px on screen at every size
  /* every figure on screen says what it is, so a script can check it */
  const fig = (row, col, metric, v) => ({
    'data-row': row,
    'data-col': col,
    'data-metric': metric,
    'data-v': v == null ? '' : v,
  });
  const figAll = (...a) => Object.assign({ 'data-type': 'all' }, fig(...a)); // figures that do not follow the Kitchens / CloudRetail switch
  const dm = F.day,
    wdm = (d) => F.wd(d) + ' ' + F.day(d),
    wdmy = (d) => F.wd(d) + ' ' + F.dayY(d);
  const span = (a, b) =>
    a === b ? dm(a) : C.monthOf(a) === C.monthOf(b) ? +a.slice(8) + ' to ' + dm(b) : dm(a) + ' to ' + dm(b);
  const maxD = (a, b) => (a > b ? a : b),
    minD = (a, b) => (a < b ? a : b);
  const money = (v) => (v == null ? '–' : (v < 0 ? '−' : '') + '$' + Math.round(Math.abs(v)).toLocaleString('en-SG'));
  const show = (m, v) => (v == null ? '–' : m === 'gmv' ? money(v) : F.int(v));
  const plural = (n, one, many) => F.int(n) + ' ' + (n === 1 ? one : many);
  const unitOf = (l) => (l.type === 'CR' ? 'CR' : l.unit);
  const unitName = (l) => (l.type === 'CR' ? 'CloudRetail' : 'Kitchen ' + l.unit);
  const change = (a, b) => (b ? a / b - 1 : null);
  const pct = (x) => (x != null && Math.abs(x) < 0.0005 ? '0.0%' : F.pct(x)); // never a signed zero

  /* a save time in minutes from the start of day d: 21:40, or 13:33 on 1 Sep when it was saved on another day */
  const sameDay = (min) => min >= 0 && min < 1440,
    savedOn = (min, d) => dm(C.addDays(d, Math.floor(min / 1440)));
  const timeOn = (min, d) => F.time(min) + (sameDay(min) ? '' : ' on ' + savedOn(min, d));
  /* the column of a month that is only counted up to a day */
  const monthCol = (m, to) => (to >= minD(C.monthEnd(m), LAST) ? m : m + '-01..' + to);
  const known = (l) => !!(l.first || C.D.hist[l.name]); // has entries, or at least figures in the old history tabs
  const listOf = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const nth = (n) =>
    n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
  const LONG = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ],
    longMonth = (m) => LONG[+m.slice(5, 7) - 1];
  const BEGIN = 'Entries begin on ' + F.dayY(FIRST);

  /* ---------- finding a licensee: every word typed must be somewhere in its unit, name or site, in any order. Apostrophes of either kind count for nothing; S6, K7 and CR are whole words ---------- */
  const plain = (t) =>
    t
      .toLowerCase()
      .replace(/['\u2018\u2019\u02bc\u0060\u00b4]/g, '')
      .replace(/[-\u2013/,.:()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const matches = (l, q) =>
    plain(q)
      .split(' ')
      .every((w) => HAY[l.i].includes(/^([sk]\d+|cr)$/.test(w) ? ' ' + w + ' ' : w));
  /* the licensees that the filters of a page leave in: type, site and name. Without a name, licensees that have left still count in the totals */
  const pick = (s) => (l) =>
    (s.type === 'all' || l.type === s.type) &&
    (!s.site.length || s.site.includes(l.site)) &&
    (!s.q || ((s.left || C.isCurrent(l)) && matches(l, s.q)));

  /* ---------- fair comparisons ----------
   Two things are not part of an ordinary day and bend every comparison they fall into: what is typed in by hand now and then,
   and the dine-in of a site that enters it once a month, as one sum for the whole month. */
  const isDine = (c) => c.id === 'dine' || c.id === 'promo';
  const dineOf = (r) => DINE.get(r.k) || null;
  /* how much of the two falls into a period, for the licensees let through. who, at: whose and where it is */
  function extras(from, to, only = () => true) {
    const odd = { gmv: 0, orders: 0, n: 0, who: [] },
      dine = { gmv: 0, orders: 0, n: 0, of: [], at: [] };
    ODD.filter(only).forEach((l) => {
      const r = C.range({ from, to, licensee: l.i });
      odd.n += r.n;
      odd.gmv += r.gmv;
      odd.orders += r.orders;
      if (r.n) odd.who.push(l);
    });
    DINE.forEach((x) => {
      // who is typed in by hand is out already, with the whole entry
      if (x.date >= from && x.date <= to && only(x.lic) && !x.lic.irregular) {
        dine.gmv = C.r2(dine.gmv + x.gmv);
        dine.orders += x.orders;
        dine.of.push(x);
        dine.at.push(C.siteName[x.lic.site]);
      }
    });
    return { odd, dine };
  }
  const once = (a) => listOf([...new Set(a)]);
  const LUMP = 'the monthly dine-in';
  const whose = (...xs) => once(xs.flatMap((x) => x.odd.who.map((l) => l.brand)).sort());
  const takenOut = (xs, lump) => listOf([whose(...xs), lump ? LUMP : ''].filter(Boolean));
  /* two totals against each other. p: the change to show first; bent: the plain change differs from it by a point or more, because of `why`. Dine-in is taken out when one side has it and the other has not, or next to nothing: that of April came without its orders */
  function versus(m, now, was, x, y) {
    const dx = x.dine[m],
      dy = y.dine[m],
      late = Math.min(dx, dy) < 0.1 * Math.max(dx, dy),
      raw = change(now, was),
      fair = change(now - x.odd[m] - (late ? x.dine[m] : 0), was - y.odd[m] - (late ? y.dine[m] : 0));
    const bent = fair != null && (raw == null || Math.abs(raw - fair) >= 0.01),
      months = [...y.dine.of, ...x.dine.of].filter((e) => e[m]).map((e) => F.mon(C.monthOf(e.date)) + '\u2019s'),
      why = [x.odd[m] || y.odd[m] ? whose(x, y) : '', late ? once(months) + ' dine-in' : '']
        .filter(Boolean)
        .join(' and ');
    return { p: bent || fair == null ? fair : raw, raw, bent, why, late };
  }
  /* the same in words: the fair change in bold, and below it the plain one with its reason */
  const versusText = (v, than) =>
    v.p == null
      ? ['nothing to compare with']
      : [
          [h('b', null, pct(v.p)), ' against ' + than],
          v.bent ? 'without ' + v.why + ' (with: ' + (v.raw == null ? '–' : pct(v.raw)) + ')' : null,
        ].filter(Boolean);
  const BY_HAND = 'Typed in by hand now and then, a few orders at a time: averages and percentages would mean nothing';
  const during = (t) => (/ to /.test(t) ? 'from ' : /^\d/.test(t) ? 'on ' : 'in ') + t; // on 1 Nov, from 1 to 21 Nov, in Oct
  /* the usual day of a licensee in the week of day d. Delivery only, and none for who is typed in by hand now and then */
  const usual = (l, m, d) => (l.irregular ? null : C.usual(l.i, m, d));
  const allByHand = (only) => {
    const L = C.lic.filter((l) => l.first && only(l));
    return L.length > 0 && L.every((l) => l.irregular);
  };
  /* licensees that have left but are inside the totals of a site */
  const goneIn = (site, type, from, to) =>
    C.lic.filter(
      (l) =>
        l.site === site &&
        (type === 'all' || l.type === type) &&
        l.first &&
        !C.isCurrent(l) &&
        l.last >= from &&
        l.first <= to &&
        C.range({ from, to, licensee: l.i }).n > 0,
    );
  const goneTip = (L) =>
    L.map((l) => l.brand + ' left on ' + dm(l.last)).join(', ') +
    '. Its entries are inside the totals'.replace('Its', L.length > 1 ? 'Their' : 'Its');
  const hasLeft = (n) => '+ ' + n + (n === 1 ? ' that has left' : ' that have left');

  /* ---------- the time ---------- */
  let ahead = 0; // how far the server's clock is ahead of this device's, in ms
  let status = {}; // of the last answer: {now, readAt, behind, problem, lost}
  const sgt = (ms) => new Date(ms + 8 * 3600000).toISOString(); // Singapore time, read as text
  /* the time the figures stand for: now, or when the sheet was read as long as newer entries are on their way */
  const asOf = () => (status.behind || status.problem || status.lost ? status.readAt : status.now).slice(11, 16);
  /* times that move on without a redraw */
  const LIVE = {
    at: asOf,
    read: () => F.dayY(status.readAt.slice(0, 10)) + ' at ' + status.readAt.slice(11, 16),
  };
  const live = (what) => h('span', { 'data-live': what }, LIVE[what]());

  /* ---------- the evening round while it is running: null once every licensee that is due is in ---------- */
  let RUN = null;
  function roundNow(only) {
    if (!C.running) return null;
    let got = 0,
      exp = 0;
    C.lic.forEach((l) => {
      if (only(l) && C.expected(l, LAST)) {
        exp++;
        if (C.cell(l.i, LAST)) got++;
      }
    });
    return got < exp ? { got, exp } : null;
  }
  const waits = (l) => !!RUN && C.expected(l, LAST) && !C.cell(l.i, LAST);
  /* the last day that is finished */
  const lastDone = () => (RUN ? C.addDays(LAST, -1) : LAST);
  /* the month of the Monthly report. On the evening of the 1st no day of the new month is finished yet: it is still the one before */
  const reportMonth = (d) => C.monthOf(d === LAST ? lastDone() : d);
  /* the same, but only for figures of finished days: tonight's entries are left out for the moment */
  function finished(fn) {
    if (!RUN) return fn();
    C.without = LAST;
    try {
      return fn();
    } finally {
      C.without = null;
    }
  }
  /* every page that shows the running day says so */
  const runText = () => RUN.got + ' of ' + RUN.exp + ' in at ' + asOf();
  const runLine = (r = RUN) => h('b', null, r.got + ' of ' + r.exp + ' in at ', live('at'));
  const runNote = (more) => (RUN ? [runLine(), (more || '') + '. '] : []);

  /* ---------- the place ---------- */
  const KEYS = [
    'page',
    'date',
    'metric',
    'type',
    'site',
    'left',
    'span',
    'from',
    'to',
    'q',
    'lic',
    'day',
    'rec',
    'round',
  ];
  const SPAN = { '': 'Last 31 days', month: 'This month', last: 'Last month', '7d': 'Last 7 days' };
  /* away from the newest month the two months are called by their names */
  const spanName = (k) => {
    const m = C.monthOf(S.date);
    return m === C.monthOf(LAST) || (k !== 'month' && k !== 'last')
      ? SPAN[k]
      : F.mon(k === 'last' ? C.addMonths(m, -1) : m);
  };
  const HOME = '#page=overview';
  let S = {}, // the place, taken apart: see parse()
    here = HOME,
    trail = []; // the places before it, for Back: {at, y, in, all}: the address, how far the page was scrolled, what was scrolled inside it, whether its list showed every line
  const isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '') && !isNaN(Date.parse(d)) && C.addDays(d, 0) === d;
  const inData = (d) => minD(maxD(d, FIRST), LAST);
  function params(u) {
    const p = {};
    u.slice(1)
      .split('&')
      .forEach((x) => {
        const i = x.indexOf('=');
        if (i > 0) p[x.slice(0, i)] = decodeURIComponent(x.slice(i + 1));
      });
    return p;
  }
  const address = (p) =>
    '#' +
    KEYS.filter((k) => p[k] != null && String(p[k]) !== '')
      .map((k) => k + '=' + encodeURIComponent(p[k]).replace(/%3A/g, ':').replace(/%2C/g, ','))
      .join('&');
  function parse(u = here) {
    const p = params(u);
    const s = {
      page: PAGE[p.page] ? p.page : 'overview',
      date: isDay(p.date) ? inData(p.date) : LAST,
      metric: METRIC[p.metric] ? p.metric : '',
      type: TYPE[p.type] ? p.type : 'all',
      site: (p.site || '').split(',').filter((x) => SITES.some((t) => t.id === x)),
      left: p.left === '1' ? '1' : '',
      span: SPAN[p.span] ? p.span : '',
      from: isDay(p.from) ? p.from : '',
      to: isDay(p.to) ? p.to : '',
      q: p.q || '',
      lic: /^\d+$/.test(p.lic || '') && C.lic[+p.lic] && known(C.lic[+p.lic]) ? +p.lic : null,
      day: isDay(p.day) ? inData(p.day) : '',
      rec: /^\d+$/.test(p.rec || '') && +p.rec < C.D.recs.length ? +p.rec : null,
      round: C.siteName[p.round] ? p.round : '',
    };
    if (s.from && s.to && s.from > s.to) [s.from, s.to] = [s.to, s.from];
    if (s.span === 'last' && C.addMonths(C.monthOf(s.date), -1) < C.monthOf(FIRST)) s.span = '';
    return s;
  }
  function url(patch) {
    const n = Object.assign({}, S, patch);
    if (n.date === LAST) n.date = '';
    if (n.type === 'all') n.type = '';
    return address(n);
  }
  /* the days the totals on Daily stand for. A preset is kept by its name and moves with the day; days picked by hand stay as they are. cut: part of the period lies before the first entry */
  function period(s) {
    const m = C.monthOf(s.date),
      prev = C.addMonths(m, -1),
      of = (from, to, hand) => ({ from: inData(from), to: inData(to), hand: !!hand, cut: from < FIRST });
    if (s.from || s.to) {
      const to = s.to || maxD(s.from, s.date),
        from = s.from || C.monthOf(to) + '-01';
      return of(from, to, true);
    }
    return s.span === 'last'
      ? of(prev + '-01', C.monthEnd(prev))
      : s.span === 'month'
        ? of(m + '-01', s.date)
        : of(C.addDays(s.date, s.span === '7d' ? -6 : -30), s.date);
  }
  /* The panel is one step back, however many days one walks through inside it, so Back and the close button do the same.
   An entry opened from a site's round is a second step: Back returns to the round, the close button closes both */
  const SHUT = { rec: null, day: '', round: '' }; // closes the panel
  const hasPanel = (s) => s.rec != null || !!s.round || (s.lic != null && !!s.day);
  /* soft: the same place shown in another way, no step of its own */
  function visit(u, soft) {
    if (u === here) return render(true);
    const n = parse(u),
      was = hasPanel(S),
      will = hasPanel(n),
      deeper = was && will && !!S.round && !n.round;
    if (!soft && (!(was && will) || deeper)) trail.push({ at: here, y: scrollY, in: inside(), all: allLines });
    if (n.page !== S.page) allLines = false;
    here = u;
    render();
  }
  const go = (patch, soft) => visit(url(patch), soft);
  const shutPatch = () => Object.assign({}, SHUT, { lic: S.page === 'licensees' ? S.lic : null });
  function shut() {
    let n = trail.length;
    while (n && hasPanel(parse(trail[n - 1].at)) && parse(trail[n - 1].at).page === S.page) n--;
    /* a day without an entry brings the page of its licensee with it: back to the one on which the panel was opened */
    const under = n ? parse(trail[n - 1].at) : {},
      u = url(
        Object.assign(
          shutPatch(),
          S.page === 'licensees' && under.page === 'licensees' && under.lic != null ? { lic: under.lic } : null,
        ),
      );
    trail.length = n && trail[n - 1].at === u ? n - 1 : n;
    here = u;
    render();
  }
  function back() {
    if (!C) return false;
    const to = trail.pop();
    if (!to && hasPanel(S)) {
      shut();
      return true;
    }
    if (!to) return false;
    const n = parse(to.at),
      page = n.page !== S.page || (n.page === 'licensees' && n.lic !== S.lic),
      day = n.date !== S.date;
    here = to.at;
    allLines = to.all;
    if ((page || n.q !== S.q) && root.activeElement) root.activeElement.blur(); // a box with the cursor in it would keep the text of the place that is left
    render();
    if (page || day) putBack(to.in);
    if (page) scrollTo(0, to.y);
    return true;
  }
  /* a link inside the Checker is a step inside the Checker, also with the middle button or a key held down: in a tab of its own it would only open the app */
  function follow(e) {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    if (a.id === 'skip') $('#main').focus();
    else if (e.type === 'click') visit(a.getAttribute('href'));
  }
  const metricOf = (s) => s.metric || (s.page === 'overview' ? 'n' : 'gmv');
  /* link to one licensee on one day, whether there is an entry or not */
  function entry(i, d) {
    const c = C.cell(i, d),
      keep = S.page === 'licensees' ? S.lic : null;
    return c ? { rec: c.recs[0], lic: keep, day: '', round: '' } : { rec: null, lic: i, day: d, round: '' };
  }
  const licPage = (i) => url(Object.assign({}, SHUT, { page: 'licensees', lic: i, q: '', span: '', from: '', to: '' }));

  /* ---------- what one cell means ---------- */
  /* how strong its colour is: the delivery of the day against a usual one. Without a usual day it is the one in the middle, and .plain has the legend say so */
  function level(m, c, l, d) {
    if (!(c[m] > 0)) return 0;
    const u = usual(l, m, d);
    if (!u) return '3 plain';
    const r = c['d' + m] / u;
    return r < 0.5 ? 1 : r < 0.8 ? 2 : r <= 1.25 ? 3 : r < 2 ? 4 : 5;
  }
  /* where a row stands that only the sheet itself can change */
  const sheet = (r) => 'the sheet Smart GMV Raw Data, tab ' + (r && r.old ? 'Checker History' : 'GMV Raw Data');
  /* two entries of one day, and one of them is nothing but dine-in: its row goes, but the right figure must not go with it */
  function dineAlone(c) {
    const only = c.recs.map((k) => !C.D.recs[k].slice(3, 9).some(Boolean) && C.D.recs[k].slice(9, 13).some(Boolean)),
      j = only.indexOf(true);
    return c.n > 2 || only[0] === only[1]
      ? null
      : 'Entry ' +
          (j + 1) +
          ' is only dine-in. In ' +
          sheet(C.rec(c.recs[j])) +
          ', put the right dine-in into entry ' +
          (2 - j) +
          ', then delete the row of entry ' +
          (j + 1);
  }
  /* A tick belongs to a licensee's day with exactly these figures of delivery: dine-in that is added later changes nothing. Once the
   figures are others it does not hold any more, but the reason can still be read */
  let reasons = new Map(); // licensee -> [{licensee, date, gmv, orders, by, when, reason}], the newest day first and of one day the last word: see readMarks()
  const reasonsIn = (l, from, to) => (reasons.get(l.name) || []).filter((x) => x.date >= from && x.date <= to);
  const reasonsOf = (l, d) => reasonsIn(l, d, d);
  const isFor = (x, gmv, orders) => Math.abs(x.gmv - gmv) < 0.005 && x.orders === orders;
  const holds = (x, c) => !!c && isFor(x, c.dgmv, c.dorders);
  const tickOf = (l, d) => reasonsOf(l, d).find((x) => holds(x, C.cell(l.i, d)));
  /* a reason in words, after `lead`: "Checked: party order". With the figure it was written for when the day has another one now */
  function reasonText(l, x, lead) {
    const c = C.cell(l.i, x.date),
      same = c && isFor(x, c.dgmv, x.orders),
      was = holds(x, c) ? '' : 'for ' + (same ? plural(x.orders, 'order', 'orders') : F.money2(x.gmv)),
      head = [lead, was].filter(Boolean).join(' ');
    return (head && head + ': ') + x.reason;
  }
  const writtenBy = (x) => ' (' + x.by + ', ' + F.dayY(x.when.slice(0, 10)) + ')';
  /* none: no entry due · wait: tonight, not in yet · miss · dup · in · zero: no sales · off: not operated, or locked.
   look: worth a second look, and nobody has ticked it. said: somebody wrote a reason */
  function stateOf(l, d) {
    const c = C.cell(l.i, d);
    if (!c) return { k: !C.expected(l, d) ? 'none' : d === C.running ? 'wait' : 'miss', c: null };
    return {
      k:
        c.n > 1
          ? 'dup'
          : c.gmv > 0 || c.orders > 0
            ? 'in'
            : c.status === 'Not operated' || c.status === 'Locked'
              ? 'off'
              : 'zero',
      c,
      look: C.why(l.i, d).length > 0 && !tickOf(l, d),
      said: reasonsOf(l, d).length > 0,
    };
  }
  /* its mark: an open question goes before a reason */
  const markOf = (st) => (st.look ? ' look' : st.said ? ' said' : '');
  /* a cell in words, for those who hear the page */
  function cellName(l, d, m, st) {
    const c = st.c,
      v = m === 'n' ? 'entered' : c && show(m, c[m]);
    return (
      [
        l.brand,
        dm(d),
        !c
          ? noEntry(l, d, st.k)
          : st.k === 'in'
            ? v
            : st.k === 'dup'
              ? c.n + ' entries' + (m === 'n' ? '' : ', ' + v)
              : c.status === 'Operated'
                ? 'no sales'
                : c.status.toLowerCase(),
      ].join(', ') + (st.look ? ', needs a look' : st.said ? ', checked, with a reason' : '')
    );
  }
  /* days in a row without an entry are one thing to look at: {date: the newest, from: the first, days}; so are all entries under a name that is not in the list */
  function runs(items) {
    const out = [],
      open = new Map();
    items
      .filter((x) => x.kind === 'missing')
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .forEach((x) => {
        const r = open.get(x.lic.i);
        if (r && C.addDays(r.date, 1) === x.date) {
          r.date = x.date;
          r.days++;
          r.text = 'No entry for ' + r.days + ' days, ' + span(r.from, r.date);
          return;
        }
        const n = Object.assign({}, x, { from: x.date, days: 1 });
        open.set(x.lic.i, n);
        out.push(n);
      });
    const odd = new Map();
    items
      .filter((x) => x.kind === 'unmapped')
      .forEach((x) => {
        const o = odd.get(x.lic.i);
        if (!o) return odd.set(x.lic.i, Object.assign({}, x, { from: x.date, days: 1 }));
        o.from = minD(o.from, x.date);
        o.date = maxD(o.date, x.date);
        o.days++;
        o.text = x.text + ', ' + o.days + ' entries';
      });
    return out.concat(
      [...odd.values()],
      items.filter((x) => x.kind !== 'missing' && x.kind !== 'unmapped'),
    );
  }
  /* missing first, then what was entered twice and names that are not in the list, then the second looks. Each with the newest day
   first, and the licensees of a day in their order */
  const RANK = { missing: 0, dup: 1, unmapped: 1, check: 2 };
  const ranked = (items) =>
    runs(items).sort(
      (a, b) => RANK[a.kind] - RANK[b.kind] || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || a.lic.i - b.lic.i,
    );
  const isOpen = (x) => !(x.kind === 'check' && tickOf(x.lic, x.date));
  const lookEnd = () => 'Odd figures are looked for from ' + F.dayY(C.lookFrom) + ' on';

  /* ---------- shared controls ---------- */
  const seg = (label, opts, cur, pickOne, hue) =>
    h(
      'div',
      { class: 'seg', role: 'group', 'aria-label': label },
      Object.entries(opts).map(([k, t]) =>
        h(
          'button',
          {
            class: hue ? 'hue-' + k : null,
            'aria-pressed': String(k === cur),
            'data-k': label + k,
            on: { click: () => pickOne(k) },
          },
          hue && h('span', { class: 'sw' }),
          t,
        ),
      ),
    );
  const metricSeg = () => seg('Figure', METRIC, metricOf(S), (k) => go({ metric: k }, true), true);
  const typeSeg = () => seg('Licensees shown', TYPE, S.type, (k) => go({ type: k }, true));
  /* boxes for words survive a redraw, so typing is never interrupted: see fill() */
  const kept = {};
  let held = null;
  const standIn = document.createElement('i');
  const keep = (key, make) => {
    const e = kept[key] || (kept[key] = make());
    return e === held ? standIn : e;
  };
  /* A button that says a day and opens the calendar of the device. An iPhone opens it only for a tap on the input itself:
   on touch screens the input lies over the button (css/checker.css). A calendar closes when its input goes away, so the
   input stays through every redraw */
  function dayPicker(button, label, choose) {
    const wait = () => {
      still = performance.now() + 20000; // nothing says when a calendar is closed without a choice
    };
    const inp = h('input', {
      type: 'date',
      min: FIRST,
      tabindex: '-1',
      'aria-label': label,
      on: {
        click: wait,
        change: (e) => {
          if (isDay(e.target.value)) choose(inData(e.target.value));
        },
      },
    });
    button.addEventListener('click', () => {
      wait();
      inp.showPicker();
    });
    return h('span', { class: 'pick' }, button, inp);
  }
  function dateButton(label, value, choose, title) {
    const key = 'day' + label,
      box = keep(key, () =>
        dayPicker(h('button', { class: 'dbtn', 'data-k': label }), label, (d) => kept[key].choose(d)),
      ),
      [button, inp] = kept[key].children;
    kept[key].choose = choose;
    button.replaceChildren(h('span', null, label), F.dayY(value));
    button.setAttribute('aria-label', label + ': ' + F.dayY(value));
    button.title = title || '';
    inp.max = LAST;
    if (root.activeElement !== inp) inp.value = value;
    return box;
  }
  let toastT = 0,
    told = ''; // the mark that the message is about
  function toast(text, act, fn) {
    const t = $('#toast');
    told = '';
    t.replaceChildren(
      h('span', null, text),
      ...(act
        ? [
            h(
              'button',
              {
                on: {
                  click: () => {
                    t.hidden = true;
                    fn();
                  },
                },
              },
              act,
            ),
          ]
        : []),
    );
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(
      () => {
        t.hidden = true;
      },
      act ? 8000 : Math.max(4500, text.length * 55), // as long as it takes to read, like the messages of the app
    );
  }
  /* ---------- export: what is on screen, gaps left empty, the remarks in the last line ---------- */
  const cell1 = (x) => (/[",\n]/.test(String(x)) ? '"' + String(x).replace(/"/g, '""') + '"' : String(x));
  const csvLine = (a) => a.map((x) => cell1(x == null ? '' : x)).join(',');
  /* a table as rows of text: an empty field where nothing was entered, never a 0 */
  const csvTable = (T, m, notes) =>
    [['Site', 'Unit', 'Licensee', ...T.cols.map((c) => c.key), 'Total']]
      .concat(
        T.rows
          .filter((r) => !(r.named && r.kind === 'site'))
          .map((r) => [
            r.site || '',
            r.lic ? r.lic.unit : '',
            r.label.replace(/^[=+\-@]/, "'$&"), // or a spreadsheet would take the name for a formula
            ...r.vals.map((v) => (v[m] == null || !(v.n || v.typed) ? '' : v[m])),
            r.sum[m],
          ]),
      )
      .concat(notes && notes.length ? [['Note: ' + notes.join(' ')]] : [])
      .map(csvLine)
      .join('\n');
  /* the name says which figures, which filters and which days, so that one file never replaces another */
  const csvName = (what, m, s, a, b) =>
    [
      'gmv-checker',
      what,
      m && METRIC[m].toLowerCase(),
      s && s.type !== 'all' && TYPE[s.type].toLowerCase(),
      s && s.site.join('-'),
      s && s.q && plain(s.q).replace(/[^\p{L}\p{N}]+/gu, '-'),
      s && s.left && 'with-left',
      a + '-to-' + b,
      RUN && b >= LAST.slice(0, b.length) && 'at-' + asOf().replace(':', ''),
      (status.lost || status.problem) && 'read-' + status.readAt.replace(' ', '-').replace(':', ''), // not the newest
    ]
      .filter(Boolean)
      .join('-') + '.csv';
  function save(name, text) {
    const a = h('a', {
      href: URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' })),
      download: name,
    });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Saved ' + name);
  }
  const exportBtn = (make, title) =>
    h(
      'button',
      {
        class: 'btn',
        'data-k': 'export',
        title,
        on: {
          click: () => {
            const [name, text] = make();
            save(name, text);
          },
        },
      },
      ic('down', 16),
      'Export CSV',
    );

  /* ---------- tooltip: enhances, never the only place a figure can be read ---------- */
  const ln = (c, ...k) => h('div', { class: c }, ...k);
  function cellTip(l, d) {
    const st = stateOf(l, d),
      c = st.c,
      out = [ln('a', wdmy(d) + ' · ' + C.siteName[l.site] + ' ' + unitOf(l)), ln('n', h('b', null, l.brand))];
    if (c) {
      const u = usual(l, 'gmv', d),
        dine = c.recs.map((k) => dineOf(C.rec(k))).find(Boolean);
      out.push(ln('v', F.money2(c.gmv) + ' ', h('small', null, plural(c.orders, 'order', 'orders'))));
      out.push(
        ln(
          'a',
          c.n > 1 ? c.n + ' entries for this day' : c.status + (u && c.gmv > 0 ? ' · usual day ' + money(u) : ''),
        ),
      );
      if (dine) out.push(ln('a', 'With the dine-in of the whole of ' + longMonth(d)));
      if (!l.inMap && d >= C.lookFrom) out.push(ln('w', 'Name is not in the licensee list'));
      C.why(l.i, d).forEach((w) => out.push(ln(st.look ? 'w' : 'a', w.text)));
    } else out.push(ln(st.k === 'miss' ? 'w' : 'a', noEntry(l, d, st.k)));
    reasonsOf(l, d).forEach((x) => out.push(ln(null, reasonText(l, x, 'Checked') + writtenBy(x))));
    return out;
  }
  function noEntry(l, d, k) {
    if (k === 'miss') return 'No entry for this day';
    if (k === 'wait') return 'Not in yet at ' + asOf();
    if (!l.first) return 'Left before entries were kept';
    if (l.irregular) return 'Typed in now and then, not part of the nightly round';
    const p = C.pause(l, d);
    if (p)
      return (
        'No entries from ' +
        span(C.addDays(p[0], 1), C.addDays(p[1], -1)) +
        ': two weeks or more count as a pause, not as missing'
      );
    if (d < l.first) return 'Before the first entry on ' + F.dayY(l.first);
    if (d > l.last) return 'After the last entry on ' + F.dayY(l.last);
    const q = l.pauses[l.pauses.length - 1];
    return (
      'No entry. Not counted as missing: there was a pause later, ' + span(C.addDays(q[0], 1), C.addDays(q[1], -1))
    );
  }
  function entryBefore(l, d) {
    let x = minD(C.addDays(d, -1), l.last);
    while (!C.cell(l.i, x)) x = C.addDays(x, -1);
    return x;
  }
  function showTip(t) {
    let nodes;
    if (t.tt) nodes = t.tt();
    else if (t.dataset.i != null) nodes = cellTip(C.lic[+t.dataset.i], t.dataset.col);
    if (!nodes) return untip();
    const tipEl = $('#tip');
    tipEl.replaceChildren(...nodes);
    tipEl.hidden = false;
    const r = t.getBoundingClientRect(),
      w = tipEl.offsetWidth,
      hh = tipEl.offsetHeight;
    tipEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    tipEl.style.top =
      (r.top - hh - 9 > 6 ? r.top - hh - 9 : Math.max(6, Math.min(innerHeight - hh - 6, r.bottom + 9))) + 'px';
  }
  const untip = () => {
    $('#tip').hidden = true;
  };
  const tipTarget = (e) => e.target.closest('[data-i],[data-tt]');

  /* ---------- masthead ---------- */
  function masthead() {
    const step = (n) => () => go(Object.assign({}, SHUT, { date: stepDate(n) }));
    $('#mast').append(
      h(
        'button',
        {
          class: 'ib',
          'data-k': 'home',
          'aria-label': 'Back to Smart GMV',
          title: 'Back to Smart GMV',
          on: { click: () => ctx.home() },
        },
        ic('back', 20),
      ),
      h('a', { class: 'brand', href: '#page=overview', 'data-nav': 'overview' }, 'GMV Checker'),
      h(
        'nav',
        { class: 'tabs', 'aria-label': 'Pages' },
        Object.entries(PAGE).map(([k, t]) => h('a', { 'data-nav': k, 'data-t': t }, t)),
      ),
      h(
        'div',
        { class: 'step', id: 'step' },
        h('button', { class: 'go', id: 'prev', on: { click: step(-1) } }, ic('left', 18)),
        dayPicker(h('button', { class: 'when', id: 'when' }), 'Go to a day', (d) =>
          go(Object.assign({}, SHUT, { date: d, from: '', to: '' })),
        ),
        h('button', { class: 'go', id: 'next', on: { click: step(1) } }, ic('right', 18)),
      ),
      findBox('find'),
    );
    $('#bnav').append(...Object.entries(PAGE).map(([k, t]) => h('a', { 'data-nav': k }, ic(k, 20), t)));
  }
  /* the arrows move by day, by week or by month, whichever the page shows */
  const byMonth = () => S.page === 'monthly' || (S.page === 'daily' && S.span === 'last' && !period(S).hand);
  const monthNow = () => (S.page === 'monthly' ? reportMonth(S.date) : C.monthOf(S.date));
  function stepDate(n) {
    if (S.page === 'weekly') return inData(C.addDays(C.weekStart(S.date), 7 * n));
    if (byMonth()) return inData(C.monthEnd(C.addMonths(monthNow(), n)));
    return inData(C.addDays(S.date, n));
  }
  function paintMast() {
    $$('[data-nav]').forEach((a) => {
      const k = a.dataset.nav;
      a.href = url(Object.assign({}, SHUT, { page: k, lic: null, q: '', span: '', from: '', to: '' }));
      if (k === S.page && !a.classList.contains('brand')) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    const every = S.page === 'licensees' && S.lic == null,
      whole = 'This table always shows every month',
      w = S.page === 'weekly',
      m = byMonth(),
      hand = S.page === 'daily' && period(S).hand,
      unit = w ? 'week' : m ? 'month' : 'day',
      cur = w ? C.weekStart(S.date) : m ? monthNow() : S.date,
      newestMonth = S.page === 'monthly' ? reportMonth(LAST) : C.monthOf(LAST);
    const day = $('#when + input');
    day.max = LAST;
    day.disabled = every;
    if (root.activeElement !== day) day.value = S.date;
    const when = w ? 'Week of ' + dm(cur) : S.page === 'monthly' ? F.month(cur) : '';
    $('#when').textContent = when || wdm(S.date);
    $('#when').setAttribute('aria-label', 'Choose a day, now ' + (when || wdmy(S.date)));
    $('#when').disabled = every;
    $('#when').title = every ? whole : '';
    const first = w || !m ? FIRST : S.page === 'monthly' ? C.monthOf(FIRST) : C.addMonths(C.monthOf(FIRST), 1);
    [
      ['#prev', 'Previous ', cur <= first],
      ['#next', 'Next ', w ? cur >= C.weekStart(LAST) : m ? cur >= newestMonth : cur >= LAST],
    ].forEach(([q, t, end]) => {
      const b = $(q);
      b.disabled = every || hand || end;
      b.setAttribute('aria-label', t + unit);
      b.title = every
        ? whole
        : hand
          ? 'The dates were picked by hand and stay as they are. Press ' + spanName('') + ' to step by day again'
          : t + unit;
    });
  }
  /* the same search box twice: in the masthead, and on the phone in the first line of the wall */
  function findBox(id) {
    const list = h('ul', {
      class: 'hits',
      id: id + '-l',
      role: 'listbox',
      'aria-label': 'Licensees',
      hidden: true,
      // a press on the list must not take the focus from the box: that closes the list, and an iPhone does it before the click
      on: { mousedown: (e) => e.preventDefault() },
    });
    let hits = [],
      at = 0;
    const open = (on) => {
      list.hidden = !on;
      inp.setAttribute('aria-expanded', String(on));
      inp.removeAttribute('aria-activedescendant');
    };
    const pickIt = (l) => {
      inp.value = '';
      draw();
      inp.blur();
      const now = C.lic.find((x) => x.name === l.name); // the lists may have changed while the hits were on screen
      if (now) visit(licPage(now.i));
    };
    /* a name that holds what was typed comes before a site that does, and who is here now before who has left */
    const rank = (l, q) => (plain(l.brand).includes(plain(q)) ? 0 : 3) + (C.isCurrent(l) ? 0 : l.first ? 1 : 2);
    const draw = () => {
      const q = inp.value.trim();
      hits = plain(q)
        ? C.lic.filter((l) => known(l) && matches(l, q)).sort((a, b) => rank(a, q) - rank(b, q) || a.i - b.i)
        : [];
      at = 0;
      open(!!q);
      list.replaceChildren(
        ...(hits.length
          ? hits.map((l, j) =>
              h(
                'li',
                {
                  role: 'option',
                  id: id + j,
                  'aria-selected': String(j === at),
                  title: l.name,
                  on: { click: () => pickIt(l) },
                },
                h('span', { class: 'unit' }, unitOf(l)),
                h('span', { class: 'el' }, l.brand),
                h('span', { class: 'mute' }, C.siteName[l.site] + (C.isCurrent(l) ? '' : ', left')),
              ),
            )
          : [h('li', { class: 'none' }, 'No licensee found')]),
      );
    };
    const mark = () => {
      [...list.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === at)));
      inp.setAttribute('aria-activedescendant', id + at);
      if (list.children[at]) list.children[at].scrollIntoView({ block: 'nearest' });
    };
    const inp = h('input', {
      type: 'search',
      placeholder: 'Find a licensee',
      'aria-label': 'Find a licensee',
      role: 'combobox',
      'aria-expanded': 'false',
      'aria-controls': id + '-l',
      autocomplete: 'off',
      spellcheck: 'false',
      id,
      on: {
        input: draw,
        focus: () => {
          if (inp.value) draw();
        },
        blur: () => open(false),
        keydown: (e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (hits.length) {
              at = (at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
              mark();
            }
          } else if (e.key === 'Enter' && hits[at]) pickIt(hits[at]);
          else if (e.key === 'Escape') {
            inp.value = '';
            draw();
          }
        },
      },
    });
    return h('div', { class: 'find', role: 'search' }, ic('search', 16), inp, list);
  }

  /* ---------- overview ---------- */
  function savedMax(d, only) {
    // the minute of the last entry saved for a day, and every site that shares it
    let min = null,
      at = new Set();
    C.lic.forEach((l) => {
      if (l.irregular || !only(l)) return;
      const c = C.cell(l.i, d);
      if (c)
        c.recs.forEach((k) => {
          const r = C.rec(k);
          if (r.manual || r.savedMin == null || (r.savedMin < min && min != null)) return;
          if (r.savedMin !== min) {
            min = r.savedMin;
            at = new Set();
          }
          at.add(l.site);
        });
    });
    return min == null ? null : { min, sites: C.sites.filter((x) => at.has(x.id)).map((x) => x.name) };
  }
  function ring(got, exp, over) {
    const left = exp - got,
      r = 29,
      c = 2 * Math.PI * r,
      part = exp ? got / exp : 0;
    return h(
      'div',
      { class: 'ring', 'aria-hidden': 'true' },
      sv(
        'svg',
        { width: 64, height: 64, viewBox: '0 0 64 64', fill: 'none', 'stroke-width': 6 },
        sv('circle', { cx: 32, cy: 32, r, stroke: '#35373C' }),
        part > 0
          ? sv('circle', {
              cx: 32,
              cy: 32,
              r,
              stroke: '#FFE600',
              'stroke-linecap': part < 1 ? 'round' : 'butt',
              'stroke-dasharray': (part < 1 ? Math.min(c * part, c - 12) : c).toFixed(1) + ' ' + c.toFixed(1),
              transform: 'rotate(-90 32 32)',
            })
          : null,
      ),
      h(
        'div',
        null,
        left
          ? [h('b', null, left), h('span', null, over ? 'NOT IN' : 'LEFT')]
          : exp
            ? ic('check', 30)
            : h('b', null, '–'),
      ),
    );
  }
  /* the licensees of the sites chosen, whatever else is chosen for the table below */
  const atSites = (s) => pick({ type: 'all', site: s.site });
  /* one day at the sites chosen. A site without anything that day has its card too: it was asked for */
  function dayAt(d, s) {
    const D = C.day(d);
    if (!s.site.length) return D;
    const bySite = C.sites
        .filter((x) => s.site.includes(x.id))
        .map(
          (x) =>
            D.bySite.find((y) => y.site === x.id) || {
              site: x.id,
              name: x.name,
              expected: 0,
              got: 0,
              gmv: 0,
              orders: 0,
              staff: [],
            },
        ),
      sum = (k) => bySite.reduce((t, x) => t + x[k], 0),
      week = C.addDays(d, -7);
    return {
      bySite,
      expected: sum('expected'),
      got: sum('got'),
      missing: D.missing.filter(atSites(s)),
      gmv: C.r2(sum('gmv')),
      orders: sum('orders'),
      lastWeek: C.range({ from: week, to: week, sites: s.site }),
    };
  }
  function overview(s) {
    const d = s.date,
      only = atSites(s),
      D = dayAt(d, s),
      row = s.site.join('+') || 'all', // what a script that checks the figures calls the total
      night = d === C.running,
      left = D.expected - D.got,
      run = night && left > 0;
    const from = maxD(C.addDays(d, -29), FIRST),
      items = C.issues(from, d).filter((x) => only(x.lic) && isOpen(x)),
      of = (kind) => items.filter((x) => x.kind === kind);
    /* headline */
    const num = (v, m) => h('span', figAll(row, d, m, v), F.int(v));
    const where = D.bySite.length > 2 ? D.bySite.length + ' sites' : listOf(D.bySite.map((x) => x.name)),
      lead = s.site.length ? where + ': ' : '';
    const head = !D.expected
      ? [lead + 'none expected']
      : left
        ? [lead, num(D.got, 'in'), ' of ', num(D.expected, 'expected'), ' in']
        : [lead ? lead + 'all ' : 'All ', num(D.expected, 'expected'), ' in'];
    const bySite = D.bySite
      .filter((x) => x.expected > x.got)
      .map((x) => x.name + ' ' + (x.expected - x.got))
      .join(', ');
    const last = savedMax(d, only),
      saved = last
        ? ['Last entry saved at ', h('b', null, timeOn(last.min, d)), ', ' + listOf(last.sites) + '.']
        : 'Save times and names were not kept yet.';
    const say = run
      ? [h('b', null, left + ' still to come'), ': ' + bySite + '.']
      : left
        ? [
            h('b', null, left + ' missing'),
            ': ' +
              D.missing
                .slice(0, 2)
                .map((l) => l.brand + ' (' + C.siteName[l.site] + ')')
                .join(', ') +
              (left > 2 ? ' and ' + (left - 2) + ' more' : '') +
              '.',
          ]
        : D.expected
          ? ['The round is complete. ', saved]
          : ['Nobody is expected in the nightly round.'];
    if (d !== LAST)
      say.push(
        '\u2002',
        h(
          'button',
          { 'data-k': 'newest', on: { click: () => go(Object.assign({}, SHUT, { date: LAST })) } },
          'Go to ' + dm(LAST),
        ),
      );
    else if (run) say.push(' As of ', live('at'), '.');
    else if (TODAY > LAST) {
      const due = C.lic.filter((l) => only(l) && C.expected(l, TODAY)),
        came = due.filter((l) => EARLY.has(l.i)).length;
      if (due.length) say.push(' ' + dm(TODAY) + ' has begun: ' + came + ' of ' + due.length + ' in so far.');
    }
    /* the day against the same weekday last week. While the round is running: the round alone, and what was typed in by hand beside it */
    const wk = C.addDays(d, -7),
      P = D.lastWeek,
      x = extras(d, d, only),
      y = extras(wk, wk, only),
      hand = run && x.odd.gmv > 0;
    const sub = (m) =>
      allByHand(only)
        ? ['typed in by hand now and then']
        : wk < FIRST
          ? ['entries begin on ' + dm(FIRST)]
          : !P.n
            ? ['no entries on ' + wdm(wk)]
            : run
              ? [(phone.matches ? dm(wk) : wdm(wk)) + ' in all: ' + show(m, C.r2(P[m] - y.odd[m]))]
              : versusText(versus(m, D[m], P[m], x, y), wdm(wk));
    const money1 = (m) => {
      const v = hand ? C.r2(D[m] - x.odd[m]) : D[m];
      return h('span', figAll(hand ? (s.site.length ? row + '/' : '') + 'round' : row, d, m, v), show(m, v));
    };
    const K = (label, v, subs, hot, to) =>
      h(
        hot ? 'button' : 'div',
        hot ? { 'data-k': 'k' + to, on: { click: () => point(to) } } : null,
        h('div', { class: 'cap' }, label),
        h('div', { class: 'v' + (hot ? ' hot' : '') }, v),
        subs.map((t) => h('div', { class: 's' }, t)),
      );
    /* a: the first day that is looked at */
    const count = (label, kind, v, a) =>
      K(
        label,
        h('span', figAll(row, a + '..' + d, kind, v), v),
        [a > C.addDays(d, -29) ? 'since ' + dm(a) : 'last 30 days'],
        v > 0,
        kind,
      );
    const figs = h(
      'div',
      { class: 'figs' },
      count('Missing days', 'missing', of('missing').length, from),
      count('Entered twice', 'dup', of('dup').length, from),
      d < C.lookFrom
        ? K('Odd entries', '–', ['from ' + dm(C.lookFrom) + ' on'])
        : count(
            'Odd entries',
            'check',
            of('check').length + new Set(of('unmapped').map((x) => x.lic.i)).size,
            maxD(from, C.lookFrom),
          ),
      K(
        run ? 'GMV so far' : 'GMV',
        money1('gmv'),
        (hand
          ? [
              [
                'plus ',
                h('span', figAll(once(x.odd.who.map((l) => l.name)), d, 'gmv', x.odd.gmv), money(x.odd.gmv)),
                ' typed in for ' + whose(x),
              ],
            ]
          : []
        ).concat(sub('gmv')),
      ),
      K(run ? 'Orders so far' : 'Orders', money1('orders'), sub('orders')),
    );
    return [
      h(
        'div',
        { class: 'band' },
        h('div', { class: 'wrap sites scr' }, siteChips()),
        h(
          'div',
          { class: 'wrap lead' },
          ring(D.got, D.expected, !night),
          h('div', { class: 'txt' }, h('h1', null, head), h('p', null, say)),
          figs,
        ),
      ),
      h('div', { class: 'wrap strad' }, h('div', { class: 'cards by' }, siteCards(D, d, night))),
      h(
        'div',
        { class: 'wrap cols' },
        phone.matches ? [lookCard(items, from), wallPhone(s)] : [wallCard(s, from), lookCard(items, from)],
      ),
      foot(),
    ];
  }
  /* a count in the headline leads to the items behind it */
  function point(kind) {
    const hits = () =>
      $$(kind === 'check' ? '#look [data-kind=check],#look [data-kind=unmapped]' : '#look [data-kind="' + kind + '"]');
    if (hits()[0].matches('.rest')) showAll();
    const hit = hits();
    $('#look').scrollIntoView({ block: 'nearest' });
    hit.forEach((e) => e.classList.add('flash'));
    $('button', hit[0]).focus({ preventScroll: true });
    setTimeout(() => hit.forEach((e) => e.classList.remove('flash')), 1800);
  }
  function siteCards(D, d, night) {
    const inRound = D.bySite.filter((x) => x.expected),
      other = D.bySite.filter((x) => !x.expected);
    return inRound.concat(other).map((x) => {
      const due = x.expected,
        done = x.got >= x.expected,
        st = !due
          ? ['', '']
          : done
            ? ['ok', 'Done']
            : x.got
              ? ['', night ? 'Under way' : x.expected - x.got + ' missing']
              : ['', night ? 'Not started' : 'No entries'];
      const who = x.staff.length
          ? x.staff.join(', ')
          : !due
            ? ''
            : night && C.regular(x.site)
              ? 'usually ' + C.regular(x.site)
              : '',
        at = savedMax(d, (l) => l.site === x.site);
      const here = due ? null : C.lic.filter((l) => l.site === x.site && C.cell(l.i, d));
      return h(
        'button',
        {
          class: 'card site' + (due ? '' : ' out'),
          'data-k': 'site' + x.site,
          on: { click: () => go(Object.assign({}, SHUT, { round: x.site })) },
        },
        h(
          'span',
          { class: 'r' },
          h('span', { class: 'cap' }, x.site + ' ' + x.name),
          h('span', { class: 'st ' + (st[0] || '') }, st[0] === 'ok' ? ic('check', 14) : null, st[1]),
        ),
        h(
          'span',
          { class: 'r' },
          due
            ? h(
                'span',
                { class: 'big' },
                h('span', figAll(x.site, d, 'in', x.got), x.got),
                h('small', null, ' of ' + x.expected + ' in'),
              )
            : h('span', { class: 'big' }, h('small', null, here.map((l) => l.brand).join(', ') || 'No entry')),
          h('span', Object.assign({ class: 'g' }, figAll(x.site, d, 'gmv', x.gmv)), x.got || !due ? money(x.gmv) : '–'),
        ),
        due
          ? h(
              'span',
              { class: 'meter', style: 'display:block' },
              h('i', { style: 'width:' + ((100 * x.got) / x.expected).toFixed(1) + '%' }),
            )
          : null,
        who || at || !due
          ? h(
              'span',
              { class: 'r who' },
              h('span', { class: 'el', title: who || null }, due ? who : 'By hand, outside the round'),
              at
                ? h(
                    'span',
                    { class: 'mono', title: 'Last entry saved at ' + timeOn(at.min, d) },
                    sameDay(at.min) ? F.time(at.min) : savedOn(at.min, d),
                  )
                : null,
            )
          : null,
      );
    });
  }
  const foot = () =>
    h(
      'div',
      { class: 'wrap foot' },
      h(
        'span',
        null,
        'Figures read on ',
        live('read'),
        '.',
        h(
          'span',
          { class: 'scr' }, // not on paper
          ' Entries saved in the app appear here within about a minute, changes typed into the sheet within about 6 minutes, for days more than ' +
            (HEAD.editDays + 5) +
            ' days back within an hour.',
        ),
      ),
    );

  /* ---------- the wall: every licensee, thirty days ---------- */
  function cellEl(l, d, m, now) {
    const st = stateOf(l, d),
      c = st.c,
      v = c ? c[m] : null;
    let cls = 'c' + (now ? ' now' : '');
    cls += st.k === 'in' ? ' l' + (m === 'n' ? 3 : level(m, c, l, d)) : st.k === 'zero' ? ' l0' : ' ' + st.k;
    const e = document.createElement('span');
    e.className = cls + markOf(st);
    const a = e.dataset;
    a.i = l.i;
    a.row = l.name;
    a.col = d;
    a.metric = m;
    a.v = v == null ? '' : v;
    e.setAttribute('role', 'gridcell');
    e.tabIndex = -1;
    e.setAttribute('aria-label', cellName(l, d, m, st));
    if (st.k === 'dup') e.textContent = c.n;
    return e;
  }
  function legend(m, night, from, plain) {
    const k = (cls, t) => h('span', null, h('i', { class: 'c ' + cls }, cls === 'dup' ? '2' : null), t);
    return h(
      'div',
      { class: 'key hue-' + m },
      m === 'n'
        ? [k('l3', 'Entered'), k('l0', 'Entered, no sales'), k('off', 'Entered, not operated')]
        : [
            k('off', 'Not operated'),
            h(
              'span',
              null,
              'No sales',
              h(
                'span',
                { class: 'ramp' },
                [0, 1, 2, 3, 4, 5].map((j) => h('i', { class: 'c l' + j })),
              ),
              'twice its own usual day, or more',
            ),
            plain ? k('l3', 'No usual day known') : null,
          ],
      k('look', 'Needs a look'),
      k('l3 said', 'Checked, with a reason'),
      k('miss', 'Missing'),
      k('dup', 'Entered twice'),
      night ? k('wait', 'Not in yet') : null,
      h('span', { class: 'mute' }, 'Blank: no entry due'),
      from < C.lookFrom ? h('span', { class: 'mute' }, lookEnd()) : null,
    );
  }
  function wallData(s, from) {
    const to = s.date,
      mon = C.monthOf(to),
      m1 = mon + '-01',
      start = minD(from, maxD(m1, FIRST));
    const T = C.table({ by: 'day', from: start, to, type: s.type, sites: s.site }),
      off = C.diffDays(start, from),
      at = C.diffDays(start, m1),
      m = metricOf(s);
    const groups = [];
    T.rows.forEach((r) => {
      if (r.kind === 'site')
        groups.push({ site: r, rows: [], gone: r.hiddenLeft ? goneIn(r.site, s.type, start, to) : [] });
      else if (r.kind === 'lic') groups[groups.length - 1].rows.push(r);
    });
    return {
      groups,
      days: T.cols.slice(off).map((c) => c.key),
      off,
      mon,
      col: monthCol(mon, to),
      m,
      sum: (r) => C.r2(r.vals.slice(Math.max(0, at)).reduce((t, v) => t + v[m], 0)),
    };
  }
  /* sites into two columns of about the same height, the first site on the left */
  function halves(groups) {
    const H = (g) => g.rows.length + 2,
      all = groups.reduce((t, g) => t + H(g), 0);
    let best = 1,
      diff = 1e9;
    for (let b = 1; b < 1 << groups.length; b += 2) {
      const x = Math.abs(all - 2 * groups.reduce((t, g, j) => t + ((b >> j) & 1 ? H(g) : 0), 0));
      if (x < diff) {
        diff = x;
        best = b;
      }
    }
    return [groups.filter((g, j) => (best >> j) & 1), groups.filter((g, j) => !((best >> j) & 1))].filter(
      (x) => x.length,
    );
  }
  function wallCard(s, from) {
    const W = wallData(s, from),
      m = W.m,
      days = W.days,
      N = days.length,
      night = s.date === C.running,
      grid = [];
    const count = W.groups.reduce((t, g) => t + g.rows.length, 0);
    const col = (groups) => {
      const ax = h('div'),
        bg = h('div'),
        left = (j) => (j === N - 1 ? `calc(var(--p)*${j} + 3px)` : `calc(var(--p)*${j})`);
      let seen = '',
        long = false;
      days.forEach((d, j) => {
        const now = j === N - 1,
          mo = C.monthOf(d),
          t = mo !== seen ? dm(d) : String(+d.slice(8));
        if (now) ax.append(h('span', { class: 'now' }, +d.slice(8)));
        else if (C.dow(d) === 1 && (N - 1 - j) * 8 > t.length * 6 + 8) {
          const tight = (long && t.length < 3) || (N - 1 - j) * 6 < t.length * 6 + 3;
          ax.append(h('span', { class: tight ? 'tight' : null, style: 'left:' + left(j) }, t));
          seen = mo;
          long = !tight && t.length > 5;
        } // the Mondays, unless the newest day is too close; .tight goes when a day is only 6 px
        if (C.dow(d) === 6)
          bg.append(h('i', { style: `left:calc(${left(j)} - 1px);width:calc(var(--p)*${now ? 1 : 2} + 1px)` }));
        if (d.slice(8) === '01') bg.append(h('i', { class: 'm', style: `left:calc(${left(j)} - 1px)` }));
      });
      const axis = h(
        'div',
        { class: 'wax', 'aria-hidden': 'true' },
        h('i'),
        ax,
        m !== 'n' && s.date < C.monthEnd(W.mon)
          ? h(
              'b',
              { class: 'two' },
              h('em', null, F.mon(W.mon) + (m === 'gmv' ? ', $' : '')),
              h('em', null, 'to ' + +s.date.slice(8)),
            )
          : h('b', null, F.mon(W.mon) + (m === 'gmv' ? ', $' : '')),
      );
      return h(
        'div',
        { class: 'wcol', style: '--n:' + (N - 1) },
        axis,
        h('div', { class: 'wbg', 'aria-hidden': 'true' }, h('i'), bg, h('b')),
        groups.map((g) =>
          h(
            'div',
            { class: 'wsite', role: 'rowgroup' },
            h(
              'div',
              { class: 'wr h' },
              h(
                'span',
                { class: 'nm' },
                h('span', { class: 'el' }, g.site.site + ' ' + g.site.label),
                g.gone.length ? h('em', { title: goneTip(g.gone) }, hasLeft(g.gone.length)) : null,
              ),
              siteStrip(g, W, night),
              h('span', Object.assign({ class: 't' }, fig(g.site.site, W.col, m, W.sum(g.site))), F.int(W.sum(g.site))),
            ),
            g.rows.map((r, j) => {
              const line = days.map((d, q) => cellEl(r.lic, d, m, q === N - 1));
              grid.push(line);
              return h(
                'div',
                { class: 'wr', role: 'row' },
                h('span', { class: 'u' }, j && unitOf(g.rows[j - 1].lic) === unitOf(r.lic) ? '' : unitOf(r.lic)),
                h(
                  'a',
                  { class: 'nm el', href: licPage(r.lic.i), 'data-k': 'lic' + r.lic.name, title: r.lic.name },
                  r.label,
                ),
                h('div', { class: 'cs' }, line),
                h('span', Object.assign({ class: 't' }, fig(r.lic.name, W.col, m, W.sum(r))), F.int(W.sum(r))),
              );
            }),
          ),
        ),
      );
    };
    const body = h(
      'div',
      {
        class: 'wall hue-' + m,
        role: 'grid',
        'aria-label': 'Every licensee, ' + span(from, s.date) + ', ' + METRIC[m],
      },
      h('div', { class: 'wgrid' + (W.groups.length > 1 ? '' : ' one') }, halves(W.groups).map(col)),
    );
    if (grid[0]) grid[0][grid[0].length - 1].tabIndex = 0;
    body.addEventListener('keydown', (e) => gridKeys(e, grid));
    body.addEventListener('click', openCell);
    return h(
      'section',
      { class: 'card', 'aria-label': 'Last 30 days', id: 'wall' },
      h(
        'div',
        { class: 'sec-h' },
        h('h2', null, N < 30 ? 'Since ' + dm(FIRST) : 'Last 30 days'),
        h('span', { class: 'n' }, span(from, s.date) + ', ' + plural(count, 'licensee', 'licensees')),
        h('span', { class: 'sp' }),
        h('span', { class: 'sw2' }, metricSeg(), typeSeg()),
      ),
      legend(m, night, from, !!$('.plain', body)),
      body,
    );
  }
  /* the heading row of a site: its total for each day */
  function siteStrip(g, W, night) {
    const N = W.days.length,
      vals = W.days.map((d, j) => g.site.vals[W.off + j]),
      top = Math.max(1, ...vals.map((v) => v[W.m])),
      there = C.lic.filter((l) => l.site === g.site.site && (S.type === 'all' || l.type === S.type));
    return h(
      'div',
      { class: 'cs' },
      W.days.map((d, j) => {
        const v = vals[j][W.m],
          were = there.filter((l) => C.expected(l, d)), // also those that have left since: the total holds them too
          due = were.length,
          got = were.filter((l) => C.cell(l.i, d)).length,
          wait = night && j === N - 1 && got < due,
          bad = got < due && !wait;
        return h(
          'span',
          Object.assign(
            {
              class: 'sb' + (j === N - 1 ? ' now' : '') + (bad ? ' bad' : wait ? ' wait' : v ? '' : ' nil'),
              tt: () => [
                ln('a', wdmy(d)),
                ln('n', h('b', null, g.site.site + ' ' + g.site.label)),
                ln('v', money(vals[j].gmv) + ' ', h('small', null, plural(vals[j].orders, 'order', 'orders'))),
                ln(bad ? 'w' : 'a', due ? got + ' of ' + due + ' in' : plural(vals[j].n, 'entry', 'entries')),
              ],
            },
            fig(g.site.site, d, W.m, v),
          ),
          h('i', { style: `height:${v > 0 ? Math.max(1.5, (14 * v) / top).toFixed(1) : 0}px` }),
        );
      }),
    );
  }
  function openCell(e) {
    const t = e.target.closest('[data-i]');
    if (!t || t.classList.contains('none')) return;
    go(entry(+t.dataset.i, t.dataset.col));
  }
  function gridKeys(e, grid) {
    const t = e.target.closest('.c,td.dy');
    if (!t) return;
    let r = grid.findIndex((x) => x.includes(t)),
      c = r < 0 ? -1 : grid[r].indexOf(t);
    if (r < 0) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      return t.click();
    }
    const k = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
    if (k) {
      r += k[0];
      c += k[1];
    } else if (e.key === 'Home') c = 0;
    else if (e.key === 'End') c = grid[r].length - 1;
    else return;
    e.preventDefault();
    const n = grid[r] && grid[r][c],
      far = n && n.closest('.frame');
    if (!n) return;
    t.tabIndex = -1;
    n.tabIndex = 0;
    n.focus({ preventScroll: !!far });
    if (far) n.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  /* on the phone: one site at a time, two weeks, cells big enough for a thumb */
  let wallSite = ''; // of the sites on the page the one in the wall, chosen there
  function wallPhone(s) {
    const from = maxD(C.addDays(s.date, -13), FIRST),
      W = wallData(s, from),
      m = W.m,
      night = s.date === C.running,
      cur = W.groups.find((g) => g.site.site === wallSite) || W.groups[0],
      grid = cur ? cur.rows.map((r) => W.days.map((d) => cellEl(r.lic, d, m, false))) : [];
    if (grid[0]) grid[0][grid[0].length - 1].tabIndex = 0;
    return h(
      'section',
      { class: 'card', id: 'wall', 'aria-label': 'Last 14 days' },
      h(
        'div',
        { class: 'sec-h' },
        h('h2', null, W.days.length < 14 ? 'Since ' + dm(FIRST) : 'Last 14 days'),
        h('span', { class: 'n' }, span(from, s.date)),
      ),
      h(
        'div',
        { class: 'pbar' },
        keep('find2', () => findBox('find2')),
      ),
      h('div', { class: 'pbar' }, metricSeg(), typeSeg()),
      W.groups.length > 1
        ? h(
            'div',
            { class: 'pbar chips', role: 'group', 'aria-label': 'Site shown below', 'data-scroll': 'wchips' },
            W.groups.map((g) =>
              h(
                'button',
                {
                  'aria-pressed': String(g === cur),
                  'data-k': 'ps' + g.site.site,
                  on: {
                    click: () => {
                      wallSite = g.site.site;
                      render(true);
                    },
                  },
                },
                g.site.label,
              ),
            ),
          )
        : null,
      legend(
        m,
        night,
        from,
        grid.some((x) => x.some((e) => e.matches('.plain'))),
      ),
      cur
        ? h(
            'div',
            {
              class: 'pwall hue-' + m,
              role: 'grid',
              'aria-label': cur.site.label + ', ' + span(from, s.date) + ', ' + METRIC[m],
              on: { click: openCell, keydown: (e) => gridKeys(e, grid) },
            },
            h(
              'div',
              { class: 'pax', 'aria-hidden': 'true' },
              W.days.map((d, j) =>
                h(
                  'span',
                  { class: j === W.days.length - 1 ? 'now' : C.dow(d) % 6 === 0 ? 'we' : '' },
                  F.wd1(d),
                  h('b', null, +d.slice(8)),
                ),
              ),
            ),
            cur.rows.map((r, j) =>
              h(
                'div',
                { class: 'pr', role: 'row' },
                h(
                  'div',
                  { class: 'r' },
                  h('span', { class: 'unit' }, unitOf(r.lic)),
                  h(
                    'a',
                    { class: 'el', href: licPage(r.lic.i), 'data-k': 'lic' + r.lic.name, title: r.lic.name },
                    r.label,
                  ),
                  h(
                    'span',
                    Object.assign({ class: 't' }, fig(r.lic.name, W.col, m, W.sum(r))),
                    show(m, W.sum(r)) + ' in ' + F.mon(W.mon),
                  ),
                ),
                h('div', { class: 'cs' }, grid[j]),
              ),
            ),
          )
        : null,
    );
  }

  /* ---------- needs a look ---------- */
  /* what the sheet holds but no figure on this page can show. On the newest day only */
  function sayings() {
    const who = (l) => C.siteName[l.site] + ' ' + unitOf(l) + ', ' + l.brand,
      out = [];
    const only = atSites(S),
      here = (name) => {
        const l = C.lic.find((x) => x.name === name);
        return !l || only(l);
      };
    const rows = (what, one, many) => {
      const L = HEAD.unread.filter((x) => x[2] === what && here(x[1]));
      if (L.length)
        out.push(
          (L.length === 1 ? 'Row ' : 'Rows ') +
            listOf(L.slice(0, 3).map(([row, name]) => row + ' (' + name + ')')) +
            (L.length > 3 ? ' and ' + (L.length - 3) + ' more' : '') +
            ' of the sheet: ' +
            (L.length === 1 ? one : many),
        );
    };
    rows(
      'date',
      'the sales date cannot be read or is before ' + F.dayY(FIRST) + ', so the entry is not counted',
      'the sales date cannot be read or is before ' + F.dayY(FIRST) + ', so these entries are not counted',
    );
    rows('figure', 'a figure is written as text and counts as 0', 'figures are written as text and count as 0');
    const by = new Map();
    AHEAD.filter(([l]) => only(l)).forEach(([l, d]) => by.set(l, (by.get(l) || []).concat(d)));
    by.forEach((days, l) =>
      out.push(
        who(l) +
          ': ' +
          (days.length === 1 ? 'an entry is' : days.length + ' entries are') +
          ' dated later than today, ' +
          F.dayY(days[0]) +
          (days.length > 1 ? ' to ' + F.dayY(days[days.length - 1]) : '') +
          ', and not counted yet',
      ),
    );
    const never = C.lic.filter((l) => l.on && !known(l) && only(l));
    if (never.length)
      out.push(
        listOf(never.map(who)) + (never.length === 1 ? ' is' : ' are') + ' in the licensee list but never had an entry',
      );
    return out;
  }
  let allLines = false; // the list shows every line, until its page is left
  function showAll() {
    allLines = true;
    render(true);
  }
  function lookCard(items, from) {
    const list = ranked(items),
      few = phone.matches ? 6 : 12, // lines before the button
      rest = !allLines && list.length > few,
      gone = list.reduce((n, x) => n + (x.kind === 'missing' ? x.days : 0), 0), // days, as in the headline
      has = (kind) => list.some((x) => x.kind === kind),
      yes = (t) => h('li', null, ic('check', 16), t),
      since = C.diffDays(from, S.date) < 29 ? 'since ' + dm(from) : 'last 30 days';
    return h(
      'section',
      { class: 'card', id: 'look', 'aria-label': 'Needs a look', tabindex: '-1' },
      h(
        'div',
        { class: 'sec-h' },
        h('h2', null, 'Needs a look'),
        h('span', { class: 'sp' }),
        h(
          'span',
          { class: 'n' },
          list.length
            ? list.length +
                (since === 'last 30 days' ? ' in 30 days' : ' ' + since) +
                (gone ? ', ' + gone + ' missing' : '')
            : since,
        ),
      ),
      has('check')
        ? h(
            'p',
            { class: 'how scr' },
            'Look at the date on the photo first. Fine? Write the reason and tick it. Wrong? Correct the entry.',
          )
        : null,
      list.length
        ? h(
            'ul',
            { class: 'look-l' },
            list.map((x, j) => {
              const l = x.lic,
                open = () => go(entry(l.i, x.date));
              return h(
                'li',
                { 'data-kind': x.kind, class: rest && j >= few ? 'rest' : null },
                h(
                  'button',
                  { class: 'o', 'data-k': 'look' + x.kind + l.name + x.date, on: { click: open } },
                  h(
                    'i',
                    { class: 'c hue-n ' + (x.kind === 'missing' ? 'miss' : x.kind === 'dup' ? 'dup' : 'look l3') },
                    x.kind === 'dup' ? x.recs.length : null,
                  ),
                  h('span', { class: 'nm el', title: l.name }, l.brand),
                  h('span', { class: 'dt' }, x.days > 1 ? x.days + ' days' : wdm(x.date)),
                  h('span', { class: 'wh' }, C.siteName[l.site] + ', ' + unitName(l)),
                  h('span', { class: 'why' }, x.text),
                ),
                x.kind === 'missing' && !tooOld(x.date)
                  ? h(
                      'button',
                      {
                        class: 'lnk add',
                        'data-k': 'add' + l.name + x.date,
                        'aria-label': 'Add entry: ' + l.brand + ', ' + dm(x.date),
                        on: { click: open },
                      },
                      'Add entry',
                    )
                  : null,
              );
            }),
          )
        : null,
      rest
        ? h(
            'button',
            {
              class: 'all scr',
              'data-k': 'all',
              on: {
                click: () => {
                  showAll();
                  $$('#look .o')[few].focus({ preventScroll: true }); // the keyboard goes on with the first line that was added
                },
              },
            },
            'Show all ' + list.length,
          )
        : null,
      h(
        'ul',
        { class: 'zero' },
        S.date === LAST ? sayings().map((t) => h('li', { class: 'say' }, ic('flag', 16), t)) : null,
        list.length || S.date < C.lookFrom ? null : yes('Nothing left to look at'),
        has('dup') ? null : yes('Nothing entered twice'),
        has('unmapped') || S.date < C.lookFrom ? null : yes('Every name is in the licensee list'),
        from < C.lookFrom ? h('li', null, lookEnd()) : null,
      ),
    );
  }
  /* ---------- "Fine", with a reason: kept in the sheet, so that everybody can read it and nobody has to ask again ---------- */
  const mine = new Map(); // what was pressed here and is not among the marks of the server yet
  let sending = Promise.resolve(); // one after the other: the last word counts
  let untold = []; // what could not be kept while nobody looked at the Checker: said when it is on the screen again
  const tell = () => untold.length && toast(untold.splice(0).join(' · '));
  function readMarks() {
    reasons = new Map();
    const put = (x) => {
      const others = (reasons.get(x.licensee) || []).filter((y) => y.date !== x.date || !isFor(y, x.gmv, x.orders));
      reasons.set(x.licensee, x.checked ? [x].concat(others) : others);
    };
    HEAD.marks.forEach(([licensee, day, gmv, orders, by, when, reason]) =>
      put({ licensee, date: CheckerCore.iso(day), gmv, orders, checked: true, reason, by, when }),
    );
    mine.forEach(put);
    reasons.forEach((L) => L.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)));
  }
  const markKey = (x) => [x.licensee, x.date, x.gmv, x.orders].join('|');
  /* reason '': the tick is taken away */
  function mark({ licensee, date, gmv, orders }, reason) {
    const sent = { licensee, date, gmv, orders, checked: !!reason, reason },
      key = markKey(sent),
      m = Object.assign({ by: 'you', when: sgt(Date.now() + ahead), before: mine.get(key) }, sent),
      who = C.lic.find((l) => l.name === licensee).brand + ', ' + dm(date),
      visit = life;
    if (!reason && told === key) $('#toast').hidden = true; // it says "checked"
    const say = (word) => {
      if (word) mine.set(key, word);
      else mine.delete(key);
      readMarks();
      redraw();
    };
    say(m);
    sending = sending
      .then(() => (visit === life ? ctx.mark(sent) : null))
      .then(
        () => {
          m.kept = performance.now();
          const at = boxKey(licensee, date),
            box = kept[at];
          /* the words are in the sheet, the box need not hold them any more, unless they are being changed again */
          if (reason && mine.get(key) === m && box && !box.isConnected && wordsIn(box) === reason) delete kept[at];
        },
        (e) => {
          m.failed = true;
          if (mine.get(key) !== m) return; // something else was said meanwhile, or somebody signed out
          let first = m; // of those that were refused one after the other
          while (first.before && first.before.failed) first = first.before;
          say(first.before);
          const text =
            who +
            (first.checked ? ': the tick was not kept. ' : ': still ticked. ') +
            (e.expired ? 'The session was over' : e.message);
          if (watching() && !e.expired) return toast(text);
          untold.push(text);
          if (!visible() && !e.expired) ctx.say(text);
        },
      );
  }
  /* After a press something else may lie under the finger, or the same box ticked. A second press in the same breath, or a
   key held down, is not meant for that */
  let markT = -1e9;
  const tooSoon = () => {
    const now = performance.now(),
      soon = now - markT < 600;
    markT = now;
    return soon;
  };
  const COMPOSING = 229; // the code of every key that belongs to the window in which Chinese is put together
  /* The box for the words: one for each licensee's day. It keeps them until they are in the sheet or somebody signs out */
  const boxKey = (name, d) => 'why' + name + '|' + d;
  function reasonBox(words, fixed) {
    const need = h('span', { class: 'need', id: 'need', role: 'alert' }),
      inp = h('input', {
        class: 'fld',
        id: 'why',
        type: 'text',
        maxlength: 300,
        placeholder: 'e.g. party order, 5 boxes',
        autocomplete: 'off',
        enterkeyhint: 'next',
        readonly: fixed,
        'aria-describedby': 'need',
        'data-k': 'why',
        on: {
          input: () => (need.textContent = inp.value.length < 300 ? '' : 'No more than 300 characters'),
          keydown: (e) => {
            if (e.key === 'Enter' && e.keyCode !== COMPOSING) $('#fine').focus();
          },
        },
      });
    inp.value = words;
    return h('div', { class: 'reason' }, h('label', { class: 'cap', for: 'why' }, 'Reason'), need, inp);
  }
  const wordsIn = (box) => $('input', box).value.trim();
  const ownBox = (name, d) => keep(boxKey(name, d), () => reasonBox(''));
  const typing = (l, d) => !!held && held === kept[boxKey(l.name, d)]; // in the box of this day, at this moment
  /* The first row at the foot of the panel. Once a day is ticked the box shows the words of the tick, but never takes the place of one that is typed in */
  function fineRow(l, d) {
    const tick = tickOf(l, d);
    return h(
      'div',
      { class: 'fine' },
      tick && !typing(l, d) ? reasonBox(tick.reason, true) : ownBox(l.name, d),
      h(
        'label',
        { class: 'tick' },
        h('input', {
          type: 'checkbox',
          id: 'fine',
          'data-k': 'fine',
          checked: !!tick,
          on: { change: (e) => pressFine(l, d, e.target) },
        }),
        'Fine',
      ),
    );
  }
  function pressFine(l, d, box) {
    const tick = tickOf(l, d),
      reason = $('#why').value.trim();
    if (!tick && !reason) {
      box.checked = false;
      $('#need').textContent = 'Write the reason first';
      return $('#why').focus();
    }
    if (!tick && changed.has(dayOf(l, d))) {
      box.checked = false; // it would be for the figures of before the correction
      $('#need').textContent = 'The corrected figures are on their way. Tick again in half a minute';
      return;
    }
    box.focus({ preventScroll: true }); // Safari leaves it, and the keyboard of an iPhone, in the box with the words
    if (tooSoon()) {
      box.checked = !!tick;
      return;
    }
    if (tick && $('#why').readOnly) return untick(tick); // else somebody ticked it while a reason was written here: the last word counts
    const c = C.cell(l.i, d),
      x = { licensee: l.name, date: d, gmv: c.dgmv, orders: c.dorders, reason };
    mark(x, reason);
    toast(l.brand + ', ' + dm(d) + ': checked', 'Undo', () => untick(x));
    told = markKey(x);
  }
  /* the words go back into the box, but not over others that were written there meanwhile */
  function untick(x) {
    const box = ownBox(x.licensee, x.date);
    if (!wordsIn(box)) $('input', box).value = x.reason;
    mark(x, '');
  }
  /* ---------- the panel: one entry, or one site's round ---------- */
  let opener = null, // what was pressed to open it: the keyboard returns there. {it, row}: its place in the list "Needs a look"
    listed = null, // the licensee whose page was drawn last
    inPanel = ''; // what it shows
  function panel(s) {
    if (!visible()) return; // open() draws it
    const p = $('#panel'),
      r = s.rec != null ? C.rec(s.rec) : null,
      sel = r ? { i: r.lic.i, d: r.date } : s.lic != null && s.day ? { i: s.lic, d: s.day } : null;
    if (opening && !(sel && dayOf(C.lic[sel.i], sel.d) === opening.key)) opening = null; // somebody moved on: that form is not wanted any more
    $$('.sel').forEach((e) => e.classList.remove('sel'));
    document.body.classList.toggle('ck-locked', !!(sel || s.round));
    clearTimeout(shotT);
    if (!sel && !s.round) {
      inPanel = '';
      pics.clear();
      if (!p.hidden) {
        p.hidden = true;
        p.replaceChildren();
        /* a line that was ticked is gone: the one that took its place, or the last one */
        const rows = opener && opener.row >= 0 ? $$('#look .o') : [],
          b =
            opener && ($(opener.it) || rows[Math.min(opener.row, rows.length - 1)] || (opener.row >= 0 && $('#look')));
        if (b) {
          if (b.tabIndex < 0) b.tabIndex = -1;
          b.focus({ preventScroll: true });
        }
        opener = null;
      }
      return;
    }
    const fresh = p.hidden,
      a = root.activeElement,
      inside = !fresh && p.contains(a),
      key = inside && a.dataset.k;
    if (fresh) {
      const it =
        a && a.dataset && a.dataset.k
          ? `[data-k="${CSS.escape(a.dataset.k)}"]`
          : sel
            ? `[data-i="${sel.i}"][data-col="${sel.d}"]`
            : null;
      opener = it && { it, row: $$('#look li').findIndex((x) => x.contains(a)) };
    }
    const thing = sel
        ? dayOf(C.lic[sel.i], sel.d) + '|' + (r ? C.cell(sel.i, sel.d).recs.indexOf(r.k) : '')
        : s.round + s.date,
      same = thing === inPanel,
      y = same ? $('.p-b', p).scrollTop : 0;
    fill(p, () => (sel ? entryPanel(sel.i, sel.d, s.rec) : roundPanel(s.round, s.date)));
    p.setAttribute('aria-modal', String(phone.matches)); // there it covers the whole page
    p.hidden = false;
    $('.p-b', p).scrollTop = y;
    if (!same && $('#need')) $('#need').replaceChildren();
    inPanel = thing;
    if (sel) askPhotos(C.lic[sel.i], sel.d);
    pics.forEach((e, id) => p.contains(e) || pics.delete(id));
    /* the keyboard follows into the panel, and stays on the same button when the day changes, but not in the box: on a phone it would cover that day */
    if (inside ? !p.contains(root.activeElement) : loaded && fresh)
      ((key && (same || key !== 'why') && $(`[data-k="${CSS.escape(key)}"]`, p)) || p).focus({ preventScroll: true });
    if (sel) $$(`[data-i="${sel.i}"][data-col="${sel.d}"]`).forEach((e) => e.classList.add('sel'));
  }
  const closeBtn = () =>
    h('button', { class: 'ib lt x', 'aria-label': 'Close', 'data-k': 'close', on: { click: shut } }, ic('close', 18));
  function keys(e) {
    if (!C || !visible() || $('#panel').hidden || document.querySelector('.overlay:not(.hidden)')) return;
    const target = e.composedPath()[0],
      p = $('#panel'),
      inside = p.contains(target),
      typing = /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) && target.type !== 'checkbox';
    if ((typing && !inside) || e.keyCode === COMPOSING) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (typing) p.focus({ preventScroll: true });
      else shut();
    }
    if (e.key === 'Tab') {
      /* every step is taken here: Safari goes from one text box to the next, past the tick and out of the panel */
      const f = $$('a[href],button:not([disabled]),input,[tabindex="0"]', p).filter((x) => x.offsetParent),
        i = f.indexOf(root.activeElement);
      e.preventDefault();
      f[(f.length + (e.shiftKey ? Math.max(i, 0) - 1 : i + 1)) % f.length].focus();
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && inside && !typing) {
      const b = $(e.key === 'ArrowLeft' ? '#pd' : '#nd');
      if (b && !b.hasAttribute('aria-disabled')) {
        e.preventDefault();
        b.click();
      }
    }
  }

  /* ---------- correcting: the entry form of the app, opened at this licensee and day ---------- */
  let opening = null; // {key}: the licensee and day for which it is being opened, until the panel shows something else
  const changed = new Map(); // the days it was opened for, until figures read after the return are here: day -> moment of the return
  async function openForm(l, d) {
    const key = dayOf(l, d),
      ask = { key },
      wanted = () => opening === ask,
      { at, next: n } = way(l.i, d);
    if (at >= 0) mended = { key, to: n && dayOf(n.lic, n.date) };
    opening = ask;
    panel(S);
    try {
      if (await ctx.edit({ site: l.site, kitchen: unitOf(l), brand: l.brand, date: d, wanted }))
        changed.set(key, Infinity);
    } catch (e) {
      if (wanted() && !e.expired) toast(e.message);
    }
    if (!wanted()) return;
    opening = null;
    if (visible()) panel(S);
  }
  const formBtn = (l, d, text, main) =>
    h(
      'button',
      {
        class: 'btn' + (main ? ' pri' : ''),
        'data-k': 'fix',
        disabled: !!opening,
        on: { click: () => openForm(l, d) },
      },
      opening ? 'Opening the form…' : text,
    );
  const tooOld = (d) => C.diffDays(d, TODAY) > HEAD.editDays;
  const savedAt = (r) => (r.savedMin == null ? null : timeOn(r.savedMin, r.date));
  /* what else there is to say about an entry */
  const aside = (r) =>
    [
      r.manual
        ? 'Typed into the sheet by hand' + (r.savedMin == null ? '' : ' at ' + savedAt(r)) + ', no photo'
        : r.savedMin == null && !r.staff
          ? 'Entered before the app kept save times and names'
          : null,
      r.ext.at
        ? 'Changed by ' + r.ext.by + ' on ' + dm(r.ext.at.slice(0, 10)) + ' at ' + r.ext.at.slice(11)
        : r.edited
          ? 'Figures typed or changed by hand, when it was saved or later'
          : null,
      r.note ? 'Note: ' + r.note : null,
      r.manual
        ? 'It has to be corrected in ' + sheet(r) + ': the app only opens entries that were saved in it'
        : r.old || tooOld(r.date)
          ? 'Entries can be corrected in the app for ' +
            HEAD.editDays +
            ' days. This one has to be corrected in ' +
            sheet(r) +
            '. It then shows here within an hour'
          : null,
    ].filter(Boolean);
  const waiting = (l, d) =>
    changed.has(dayOf(l, d))
      ? h(
          'div',
          { class: 'why-b calm' },
          ic('half', 18),
          'If the entry was saved in the form just now, it appears here within half a minute',
        )
      : null;
  /* the way through what needs a look: all of it up to this day, and the place this day has in it */
  function way(i, d) {
    const to = maxD(S.date, d),
      only = atSites(S), // as on the page behind it
      seen = new Set(),
      /* with the ticked ones: a tick does not change what comes next. A licensee's day only once, however many things are wrong with it: the button leads to the day */
      list = ranked(C.issues(maxD(C.addDays(to, -29), FIRST), to)).filter((x) => {
        const k = dayOf(x.lic, x.date);
        return only(x.lic) && !seen.has(k) && seen.add(k);
      }),
      hit = list.findIndex((x) => x.lic.i === i && x.date === d),
      at = hit >= 0 ? hit : list.findIndex((x) => x.lic.i === i && d <= x.date && d >= (x.from || x.date)),
      /* corrected or added: the day is out of the list or at another place in it, and the way goes on where it was left */
      left = isMended(i, d) ? list.findIndex((x) => dayOf(x.lic, x.date) === mended.to) : -1,
      from = left >= 0 ? left : at + 1;
    return {
      at,
      next: list
        .slice(from)
        .concat(list.slice(0, from))
        .find((x) => x !== list[at] && isOpen(x)),
    };
  }
  let mended = null; // {key, to}: the day of that list the form was opened for last, and the one that came next
  const isMended = (i, d) => mended && mended.key === dayOf(C.lic[i], d);
  function nextLook(i, d) {
    const n = way(i, d).next;
    if (!n) return null;
    return h(
      'a',
      {
        class: 'btn nxt',
        'data-k': 'nxt',
        href: url(entry(n.lic.i, n.date)),
        'aria-label': 'Next to look at: ' + n.lic.brand + ', ' + dm(n.date),
      },
      h('span', { class: 'lg' }, 'Next to look at'),
      h('span', { class: 'sh' }, 'Next'),
      ic('right', 16),
    );
  }
  const onRound = (l, d) => {
    const x = C.day(d).bySite.find((b) => b.site === l.site);
    return x && x.staff.length
      ? listOf(x.staff) + (x.staff.length > 1 ? ' are' : ' is') + ' doing'
      : (C.regular(l.site) || 'Someone') + ' usually does';
  };
  function thatRound(l, d) {
    const x = C.day(d).bySite.find((b) => b.site === l.site);
    if (!x || !x.expected) return '';
    return (
      '. ' +
      x.got +
      ' of ' +
      x.expected +
      ' at ' +
      C.siteName[l.site] +
      ' were entered that day' +
      (x.staff.length ? ', by ' + listOf(x.staff) : '')
    );
  }
  function entryPanel(i, d, rec) {
    const l = C.lic[i],
      c = C.cell(i, d),
      st = stateOf(l, d),
      k = c ? (c.recs.includes(rec) ? rec : c.recs[0]) : null,
      r = k == null ? null : C.rec(k),
      why = C.why(i, d),
      tick = tickOf(l, d),
      u = usual(l, 'gmv', d),
      hand = l.irregular ? BY_HAND : null;
    const nav = (n, id, icon, t) => {
      const to = C.addDays(d, n),
        ok = to >= FIRST && to <= LAST;
      return h(
        'a',
        {
          class: 'ib lt',
          id,
          'data-k': id,
          href: ok ? url(entry(i, to)) : null,
          'aria-disabled': ok ? null : 'true',
          'aria-label': t,
        },
        ic(icon, 16),
      );
    };
    const head = [
      h(
        'div',
        { class: 'p-h' },
        h(
          'div',
          { style: 'min-width:0' },
          h('h2', { id: 'p-title' }, l.brand),
          h(
            'p',
            null,
            C.siteName[l.site] + ', ' + unitName(l) + ' ',
            h('a', { class: 'lnk', href: licPage(i), 'data-k': 'tolic' }, 'All months'),
          ),
        ),
        closeBtn(),
      ),
    ];
    const day = h(
      'div',
      { class: 'p-day' },
      nav(-1, 'pd', 'left', 'Previous day'),
      h('b', null, wdmy(d)),
      nav(1, 'nd', 'right', 'Next day'),
      h(
        'span',
        { class: 'stt' },
        r
          ? [
              r.status + (r.savedMin != null && !r.manual ? ', saved ' + savedAt(r) : ''),
              r.staff && !r.manual ? [h('br'), ' by ', r.staff] : null,
            ]
          : '',
      ),
    );
    const said = reasonsOf(l, d).map((x) =>
      h(
        'div',
        { class: 'why-b calm said' },
        ic('check', 16),
        h('span', null, h('b', null, reasonText(l, x, 'Checked')), writtenBy(x)),
      ),
    );
    if (!r)
      return head.concat(
        h(
          'div',
          { class: 'p-b' },
          day,
          waiting(l, d),
          h(
            'div',
            { class: 'why-b' + (st.k === 'miss' ? ' red' : ' calm') },
            ic(st.k === 'miss' ? 'miss' : 'half', 18),
            h(
              'span',
              null,
              h('b', null, noEntry(l, d, st.k)),
              st.k === 'wait'
                ? '. ' + onRound(l, d) + ' the round at ' + C.siteName[l.site]
                : st.k === 'miss'
                  ? thatRound(l, d)
                  : '',
            ),
          ),
          said,
          st.k === 'none' && l.first && !l.irregular && !C.expected(l, d)
            ? h(
                'p',
                { class: 'kv' },
                h(
                  'a',
                  {
                    class: 'lnk',
                    href: url(entry(i, d < l.first ? maxD(l.first, FIRST) : entryBefore(l, d))),
                    'data-k': 'edge',
                  },
                  d < l.first
                    ? 'Open its first entry'
                    : d < l.last
                      ? 'Open its last entry before that'
                      : 'Open its last entry',
                ),
              )
            : null,
          st.k === 'miss' && tooOld(d)
            ? h(
                'p',
                { class: 'kv' },
                'Entries can be added in the app for ' +
                  HEAD.editDays +
                  ' days. This one has to be added in ' +
                  sheet(),
              )
            : null,
          around(l, d, u),
        ),
        st.k === 'wait'
          ? h(
              'div',
              { class: 'p-f' },
              h(
                'a',
                {
                  class: 'btn',
                  'data-k': 'rnd',
                  href: url(
                    Object.assign({}, SHUT, { lic: S.page === 'licensees' ? S.lic : null, round: l.site, date: d }),
                  ),
                },
                'See the round at ' + C.siteName[l.site],
              ),
            )
          : st.k === 'miss'
            ? h(
                'div',
                { class: 'p-f' },
                nextLook(i, d),
                tooOld(d) ? null : formBtn(l, d, 'Add the missing entry', true),
              )
            : [],
      );
    const which = c.n > 1 ? ', entry ' + (c.recs.indexOf(k) + 1) : '',
      one = (m, v) => (c.n > 1 ? {} : fig(l.name, d, m, v)),
      dine = dineOf(r);
    /* of two entries the photos and remarks of the one that is shown, but the reasons of both: the tick is for the day */
    const flagged = new Set(why.filter((w) => w.rec === k).map((w) => w.ch)),
      chs = r.ch.slice().sort((a, b) => (flagged.has(b.id) ? 1 : 0) - (flagged.has(a.id) ? 1 : 0)),
      remarks = C.aside(k),
      under = (x) => x.left && why.find((w) => w.rec === k && leftOut(x, w)), // the reason that a remark explains
      whose = (w) =>
        w.rec === k || w.code === 'up' || w.code === 'down' ? '' : 'Entry ' + (c.recs.indexOf(w.rec) + 1) + ': ';
    const footer = [
      why.length || typing(l, d) ? fineRow(l, d) : null,
      why.length || c.n > 1 || (!l.inMap && d >= C.lookFrom) || isMended(i, d) ? nextLook(i, d) : null,
      r.manual || r.old || c.n > 1 || tooOld(d) ? null : formBtn(l, d, 'Correct this entry', why.length > 0 && !tick),
    ];
    return head.concat(
      h(
        'div',
        { class: 'p-b' },
        day,
        waiting(l, d),
        l.inMap || d < C.lookFrom
          ? null
          : h(
              'div',
              { class: 'why-b' },
              ic('flag', 16),
              h(
                'span',
                null,
                h('b', null, 'Name is not in the licensee list'),
                '. Check how it is written, or add it in the app: menu, Add new brand.',
              ),
            ),
        c.n > 1
          ? h(
              'div',
              { class: 'why-b twice' },
              ic('flag', 16),
              h(
                'div',
                null,
                h('b', null, c.n + ' entries for the same day'),
                h(
                  'ul',
                  null,
                  c.recs.map((x, j) => {
                    const q = C.rec(x),
                      t = 'Entry ' + (j + 1);
                    return h(
                      'li',
                      null,
                      x === k
                        ? h('b', null, t + ', shown')
                        : h('a', { class: 'lnk', href: url({ rec: x }), 'data-k': 'e' + x }, t),
                      h('span', null, F.money2(q.gmv)),
                      h('span', null, plural(q.orders, 'order', 'orders')),
                    );
                  }),
                  h(
                    'li',
                    null,
                    h('span', null, 'Together'),
                    h('span', fig(l.name, d, 'gmv', c.gmv), F.money2(c.gmv)),
                    h('span', fig(l.name, d, 'orders', c.orders), plural(c.orders, 'order', 'orders')),
                  ),
                ),
                h(
                  'p',
                  null,
                  dineAlone(c) ||
                    'Only one can stay. The ' +
                      (c.n > 2 ? 'others have' : 'other has') +
                      ' to be deleted in ' +
                      sheet(r),
                ),
              ),
            )
          : null,
        h(
          'div',
          { class: 'p-nums' },
          h(
            'div',
            null,
            h('div', { class: 'cap' }, 'GMV' + which),
            h('div', Object.assign({ class: 'v' }, one('gmv', r.gmv)), F.money2(r.gmv)),
          ),
          h(
            'div',
            null,
            h('div', { class: 'cap' }, 'Orders'),
            h('div', Object.assign({ class: 'v' }, one('orders', r.orders)), F.int(r.orders)),
          ),
          h(
            'div',
            { title: hand },
            h('div', { class: 'cap' }, 'Usual day'),
            h('div', { class: 'v sm' }, u ? money(u) : hand ? '–' : 'not enough days'),
          ),
        ),
        dine
          ? h(
              'div',
              { class: 'why-b calm' },
              ic('cal', 18),
              h(
                'span',
                null,
                h('b', null, 'Dine-in of the whole of ' + longMonth(d) + ', booked on the ' + nth(+d.slice(8))),
                ': ' +
                  F.money2(dine.gmv) +
                  ', ' +
                  plural(dine.orders, 'order', 'orders') +
                  '. The day itself has ' +
                  F.money2(C.r2(r.gmv - dine.gmv)) +
                  ', ' +
                  plural(r.orders - dine.orders, 'order', 'orders'),
              ),
            )
          : null,
        said,
        why.map((w) =>
          h(
            'div',
            { class: 'why-b' + (tick ? ' calm' : '') },
            ic('flag', 16),
            h(
              'span',
              null,
              h('b', null, whose(w) + w.text),
              hint(w),
              remarks.filter((x) => under(x) === w).map((x) => '. ' + x.text + atClosing(r, x)),
            ),
          ),
        ),
        remarks
          .filter((x) => !under(x))
          .map((x) =>
            h('div', { class: 'why-b calm' }, ic('half', 18), h('span', null, x.text, x.left ? atClosing(r, x) : '')),
          ),
        chs.filter((x) => r.hasPhoto[x.id]).map((x) => photo(r, x, flagged.has(x.id), !tick)),
        h(
          'table',
          { class: 'tb' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              ['Channel', 'Orders', 'GMV', 'Per order', ['Usual', h('br'), 'per order']].map((t) => h('th', { scope: 'col' }, t)),
            ),
          ),
          h(
            'tbody',
            null,
            r.ch.map((x) => {
              const o = !hand && C.usualOrder(i, x.id);
              return h(
                'tr',
                null,
                h('td', null, x.label),
                h('td', null, F.int(x.orders)),
                h('td', null, F.money2(x.gmv)),
                h('td', { title: hand }, x.orders && !hand ? F.money2(x.gmv / x.orders) : '–'),
                h('td', { class: 'mute', title: hand }, o ? F.money2(o) : '–'),
              );
            }),
          ),
        ),
        around(l, d, u),
        aside(r).length
          ? h(
              'div',
              { class: 'p-s kv' },
              aside(r).map((t) => h('p', null, t)),
            )
          : null,
      ),
      footer.some(Boolean) ? h('div', { class: 'p-f' }, footer) : [],
    );
  }
  /* GMV on the photo of the screen (k: g GrabFood, f foodpanda). The sheet's figure also holds the orders that were not on the screen yet */
  const onScreen = (e, k) => C.r2(e['s' + k + 'g'] - (e['x' + k + 'g'] || 0));
  /* one more plain sentence for a reason about the value of an order */
  function hint(w) {
    if (w.code !== 'order') return '';
    const r = C.rec(w.rec),
      c = r.ch.find((x) => x.id === w.ch);
    return (
      '. ' +
      plural(c.orders, 'order', 'orders') +
      ' would usually bring about ' +
      money(c.orders * C.usualOrder(r.lic.i, w.ch))
    );
  }
  /* what the app left out of the figures says why a channel has none */
  const leftOut = (x, w) =>
    w.code === 'bare' || (w.code === 'photo' && x.left.includes({ grab: 'GrabFood', fp: 'foodpanda' }[w.ch]));
  function atClosing(r, x) {
    const e = r.ext,
      of = (t, k) =>
        t + plural(e['s' + k + 'o'] - (e['x' + k + 'o'] || 0), 'order', 'orders') + ', ' + F.money2(onScreen(e, k)),
      [a, b] = x.left.map((t) => ({ GrabFood: 'g', foodpanda: 'f' })[t]);
    return b
      ? '. At closing ' + of('GrabFood showed ', a) + ', and ' + of('foodpanda ', b)
      : '. The screen at closing showed ' + of('', a);
  }
  /* ---------- photos: asked for once the panel has stayed on a day for a moment ---------- */
  const CHANNEL = { grab: 'grab', fp: 'fp', oth: 'others', dine: 'dinein' }; // what the app calls them
  const shots = new Map(), // licensee and day -> {list: the photos of each entry, error, old}
    pics = new Map(), // photo -> its <img>. Used again when the panel is redrawn, so nothing is loaded twice
    broken = new Set();
  const dayOf = (l, d) => l.name + '|' + d;
  let shotT = 0;
  function askPhotos(l, d) {
    clearTimeout(shotT);
    const key = dayOf(l, d),
      c = C.cell(l.i, d),
      had = shots.get(key);
    if ((had && !had.old) || !c || !c.recs.some((k) => Object.values(C.rec(k).hasPhoto).includes(true))) return;
    shotT = setTimeout(async () => {
      const visit = life,
        x = { list: had && had.list };
      shots.set(key, x);
      try {
        x.list = await ctx.photos({ licensee: l.name, date: d });
      } catch (e) {
        if (e.expired) x.old = true;
        else Object.assign(x, { error: e.message, list: null }); // an older list may belong to other figures
      }
      if (visit === life && inPanel.startsWith(key + '|')) panel(S);
    }, 250);
  }
  function picture(id, alt) {
    if (!pics.has(id))
      pics.set(
        id,
        h('img', {
          src: ctx.photoUrl(id),
          alt,
          on: {
            error: () => {
              broken.add(id);
              if (pics.has(id)) panel(S);
            },
          },
        }),
      );
    return pics.get(id);
  }
  const shot = (id, title) =>
    h(
      'button',
      {
        class: 'shot',
        'data-k': 'ph' + id,
        title: 'Open the photo',
        on: { click: () => ctx.photo(ctx.photoUrl(id), title) },
      },
      picture(id, title),
    );
  /* big: something is odd about this channel. open: and nobody has ticked it */
  function photo(r, c, big, open) {
    const key = dayOf(r.lic, r.date),
      got = shots.get(key),
      own = (got && got.list && got.list[C.cell(r.lic.i, r.date).recs.indexOf(r.k)]) || {},
      id = own[CHANNEL[c.id]],
      more = (own.extras && own.extras[CHANNEL[c.id]]) || [],
      title = c.label + ', ' + r.lic.brand + ', ' + dm(r.date),
      wide = big && (id || !(got && (got.list || got.error)));
    const x = r.ext,
      sc = { grab: 'g', fp: 'f' }[c.id],
      open24 = sc && x['s' + sc + 'g'] != null,
      later = open24 && x['x' + sc + 'g'],
      morning = open24 ? x['o' + sc + 'g'] : null;
    const again = (one) => () => {
      if (one) {
        broken.delete(one);
        pics.delete(one);
      } else shots.delete(key);
      panel(S);
    };
    const failed = id ? broken.has(id) : got && got.error && !got.list;
    const pic =
      id && !failed
        ? shot(id, title)
        : h(
            'div',
            { class: 'nophoto' },
            ic('camera', 22),
            failed ? 'The photo could not be loaded' : got && got.list ? 'No photo found' : 'Loading the photo…',
            failed && h('button', { class: 'again', 'data-k': 'again' + c.id, on: { click: again(id) } }, 'Try again'),
          );
    return h(
      'div',
      { class: 'ph' + (wide ? '' : ' side') + (big && open ? ' odd' : '') },
      pic,
      h(
        'div',
        { class: 'f' },
        h('span', { class: 'cap' }, c.label + ', entered'),
        h('span', { class: 'v' }, F.money2(c.gmv)),
        h('span', { class: 'o' }, plural(c.orders, 'order', 'orders')),
        open24
          ? h(
              'span',
              { class: 'o' },
              'Screen ' +
                F.money2(onScreen(x, sc)) +
                (later ? ', plus ' + F.money2(later) + ' not on it yet' : '') +
                (morning != null ? ', less ' + F.money2(morning) + ' at 10 am' : ', no 10 am reading'),
            )
          : null,
      ),
      more.length
        ? h(
            'div',
            { class: 'more' },
            h(
              'p',
              null,
              more.length === 1
                ? 'One of these orders was not on the screen yet. It has a photo of its own'
                : more.length + ' of these orders were not on the screen yet. Each has a photo of its own',
            ),
            more.map((e) =>
              e.id && !broken.has(e.id)
                ? h('div', null, shot(e.id, title + ', order of ' + F.money2(e.gmv)), F.money2(e.gmv))
                : h(
                    'div',
                    { class: 'nophoto' },
                    F.money2(e.gmv),
                    e.id
                      ? [
                          'could not be loaded',
                          h(
                            'button',
                            { class: 'again', 'data-k': 'again' + e.id, on: { click: again(e.id) } },
                            'Try again',
                          ),
                        ]
                      : 'no photo',
                  ),
            ),
          )
        : null,
    );
  }
  /* two weeks around the day, against the usual day */
  function around(l, d, u) {
    // nothing to draw when none of these days has an entry
    const end = minD(C.addDays(d, 6), LAST),
      days = Array.from({ length: 14 }, (x, j) => C.addDays(end, j - 13)).filter((x) => x >= FIRST),
      cells = days.map((x) => stateOf(l, x)),
      top = Math.max(1, u || 0, ...cells.map((x) => (x.c ? x.c.gmv : 0)));
    if (!cells.some((x) => x.c)) return null;
    if (!cells.some((x) => x.c && x.c.gmv > 0))
      return h('p', { class: 'p-s kv' }, 'No sales in the days around it, ' + span(days[0], end));
    return h(
      'div',
      { class: 'p-s hue-gmv' },
      h(
        'div',
        { class: 'p-hd' },
        h('h3', null, 'GMV in the days around it'),
        u ? h('span', null, 'dashed line: its usual day ' + money(u)) : null,
      ),
      h(
        'div',
        { class: 'around' },
        days.map((x, j) =>
          h(
            'a',
            {
              href: cells[j].k === 'none' ? null : url(entry(l.i, x)),
              'data-k': 'bar' + x,
              class: (x === d ? 'on' : '') + (cells[j].k === 'miss' ? ' gap' : ''),
              'aria-label': wdm(x) + ', ' + (cells[j].c ? money(cells[j].c.gmv) : noEntry(l, x, cells[j].k)),
              tt: () => cellTip(l, x),
            },
            cells[j].c && cells[j].c.gmv > 0
              ? h('i', { style: `height:${Math.max(2, (66 * cells[j].c.gmv) / top).toFixed(1)}px` })
              : null,
          ),
        ),
        u ? h('span', { class: 'us', style: `bottom:${((66 * u) / top).toFixed(1)}px` }) : null,
      ),
      h(
        'div',
        { class: 'ax' },
        days.map((x, j) =>
          h(
            'span',
            { class: x === d ? 'on' : '' },
            +x.slice(8),
            !j || x.slice(8) === '01' ? h('small', null, F.mon(x)) : null,
          ),
        ),
      ),
    );
  }
  function roundPanel(id, d) {
    const D = C.day(d),
      x = D.bySite.find((b) => b.site === id),
      night = d === C.running,
      all = C.lic.filter((l) => l.site === id),
      due = all.filter((l) => C.expected(l, d) && !C.cell(l.i, d));
    const inn = all
      .filter((l) => C.cell(l.i, d))
      .map((l) => ({ l, c: C.cell(l.i, d) }))
      .map((o) => Object.assign(o, { r: C.rec(o.c.recs[0]) }))
      .sort((a, b) => (b.r.savedMin || 0) - (a.r.savedMin || 0));
    const row = (l, end) =>
      h(
        'li',
        null,
        h(
          'a',
          { href: url(entry(l.i, d)), 'data-k': 'r' + l.i },
          h('span', { class: 'unit' }, unitOf(l)),
          h('span', { class: 'el', title: l.name }, l.brand),
          end,
        ),
      );
    return [
      h(
        'div',
        { class: 'p-h' },
        h(
          'div',
          null,
          h('h2', { id: 'p-title' }, id + ' ' + C.siteName[id]),
          h('p', null, wdmy(d), night ? [', at ', live('at')] : null),
        ),
        closeBtn(),
      ),
      h(
        'div',
        { class: 'p-b' },
        x && x.expected
          ? h(
              'div',
              { class: 'p-nums', style: 'padding-top:14px' },
              h('div', null, h('div', { class: 'cap' }, 'In'), h('div', { class: 'v' }, x.got + ' of ' + x.expected)),
              h(
                'div',
                null,
                h('div', { class: 'cap' }, 'Orders'),
                h('div', Object.assign({ class: 'v' }, fig(id, d, 'orders', x.orders)), F.int(x.orders)),
              ),
              h(
                'div',
                null,
                h('div', { class: 'cap' }, 'GMV'),
                h('div', Object.assign({ class: 'v' }, fig(id, d, 'gmv', x.gmv)), money(x.gmv)),
              ),
            )
          : null,
        h(
          'p',
          { class: 'kv' },
          x && x.staff.length
            ? ['Round by ', h('b', null, x.staff.join(', '))]
            : C.regular(id)
              ? ['Usually ', h('b', null, C.regular(id)), ' does the round here']
              : 'Not part of the nightly round',
        ),
        due.length
          ? h(
              'div',
              { class: 'p-s' },
              h('h3', null, (night ? 'Still to come' : 'Missing') + ', ' + due.length),
              h(
                'ul',
                { class: 'rl' },
                due.map((l) => row(l)),
              ),
            )
          : null,
        inn.length
          ? h(
              'div',
              { class: 'p-s' },
              h('h3', null, 'In, ' + inn.length),
              h(
                'ul',
                { class: 'rl' },
                inn.map((o) =>
                  row(o.l, [
                    h(
                      'span',
                      { class: 'tm' },
                      o.r.manual
                        ? 'by hand'
                        : o.r.savedMin == null
                          ? ''
                          : sameDay(o.r.savedMin)
                            ? o.r.saved
                            : savedOn(o.r.savedMin, o.r.date),
                    ),
                    h(
                      'span',
                      { class: 'gm' },
                      o.c.gmv
                        ? money(o.c.gmv)
                        : h(
                            'span',
                            { class: 'mute', style: 'font-weight:400' },
                            o.c.status === 'Operated' ? '$0' : o.c.status,
                          ),
                    ),
                  ]),
                ),
              ),
            )
          : null,
      ),
    ];
  }

  /* ---------- tables: shared pieces ---------- */
  const siteChips = () =>
    h(
      'div',
      { class: 'chips', role: 'group', 'aria-label': 'Site', 'data-scroll': 'chips' },
      h(
        'button',
        { 'aria-pressed': String(!S.site.length), 'data-k': 'sall', on: { click: () => go({ site: [] }, true) } },
        'All sites',
      ),
      SITES.map((x) =>
        h(
          'button',
          {
            'aria-pressed': String(S.site.includes(x.id)),
            'data-k': 's' + x.id,
            title: x.id + ' ' + x.name,
            on: {
              click: () =>
                go(
                  {
                    site: S.site.includes(x.id)
                      ? S.site.filter((y) => y !== x.id)
                      : SITES.map((y) => y.id).filter((y) => y === x.id || S.site.includes(y)),
                  },
                  true,
                ),
            },
          },
          h('span', { class: 'cd' }, x.id + ' '),
          x.name,
        ),
      ),
    );
  const leftToggle = () =>
    h(
      'label',
      { class: 'tgl' },
      h('input', {
        type: 'checkbox',
        role: 'switch',
        checked: S.left ? true : null,
        'data-k': 'left',
        on: { change: (e) => go({ left: e.target.checked ? '1' : '' }, true) },
      }),
      'Show licensees that have left',
    );
  function nameFilter() {
    const f = keep('q', () => {
      let t = 0;
      const send = (e) => {
        if (e.isComposing) return;
        clearTimeout(t);
        t = setTimeout(() => {
          go({ q: f0.value.trim() }, true);
          if (!visible()) outdated = true; // drawn without a width: once more when it is shown again
        }, 160);
      };
      const f0 = h('input', {
        class: 'fld',
        type: 'search',
        placeholder: 'Filter by name',
        'aria-label': 'Filter by licensee name',
        'data-k': 'q',
        autocomplete: 'off',
        spellcheck: 'false',
        on: { input: send, compositionend: send },
      });
      return f0;
    });
    if (root.activeElement !== f) f.value = S.q;
    return f;
  }
  /* keep only the licensees whose name matches; the first row becomes their sum, site rows lose their totals */
  function byName(T, q) {
    if (S.site.length) T.rows[0].label = 'Total';
    if (!q) return T;
    const L = T.rows.filter((r) => r.kind === 'lic' && matches(r.lic, q));
    const add2 = (a, v) => ({
        n: a.n + (v.n || 0),
        gmv: C.r2(a.gmv + v.gmv),
        orders: a.orders + (v.orders || 0),
        typed: a.typed || v.typed,
      }),
      zero = () => ({ n: 0, gmv: 0, orders: 0 });
    const total = {
      kind: 'total',
      named: true,
      label: plural(L.length, 'licensee', 'licensees') + ' with “' + q + '”',
      vals: T.cols.map((c, j) => L.reduce((a, r) => add2(a, r.vals[j]), zero())),
      sum: L.reduce((a, r) => add2(a, r.sum), zero()),
    };
    return {
      cols: T.cols,
      rows: [total].concat(
        T.rows
          .filter((r) => r.kind === 'site' && L.some((x) => x.site === r.site))
          .flatMap((r) =>
            [
              Object.assign({}, r, {
                named: true,
                vals: r.vals.map(() => ({})),
                sum: {},
                count: L.filter((x) => x.site === r.site).length,
                hiddenLeft: 0,
              }),
            ].concat(L.filter((x) => x.site === r.site)),
          ),
      ),
    };
  }
  /* totals of a date range for what the filters leave: site, type and name */
  function rangeOf(s, from, to) {
    if (!s.q) return C.range({ from, to, type: s.type, sites: s.site });
    const R = { n: 0, gmv: 0, orders: 0 };
    C.lic.filter(pick(s)).forEach((l) => {
      const x = C.range({ from, to, licensee: l.i });
      R.n += x.n;
      R.orders += x.orders;
      R.gmv = C.r2(R.gmv + x.gmv);
    });
    R.avg = R.orders ? R.gmv / R.orders : null;
    return R;
  }
  function rowHead(r) {
    if (r.kind === 'total') return h('th', { scope: 'row', class: 'st1', title: r.named ? r.label : null }, r.label);
    if (r.kind === 'site')
      return h(
        'th',
        { scope: 'rowgroup', class: 'st1' },
        h(
          'span',
          { class: 'rw' },
          h('span', { class: 'el' }, r.site + ' ' + r.label),
          h(
            'em',
            {
              title:
                plural(r.count, 'licensee', 'licensees') +
                (r.hiddenLeft
                  ? ' now. The totals also hold ' +
                    r.hiddenLeft +
                    ' that ' +
                    (r.hiddenLeft === 1 ? 'has' : 'have') +
                    ' left'
                  : ''),
            },
            h('span', { class: 'ct' }, r.count + ' '),
            r.hiddenLeft ? hasLeft(r.hiddenLeft) : null,
          ),
        ),
      );
    const old = !C.isCurrent(r.lic);
    return h(
      'th',
      { scope: 'row', class: 'st1' + (old ? ' old' : '') },
      h(
        'span',
        { class: 'rw' },
        h('span', { class: 'u' }, unitOf(r.lic)),
        h('a', { class: 'el', href: licPage(r.lic.i), 'data-k': 'lic' + r.lic.name, title: r.lic.name }, r.label),
        old
          ? h(
              'span',
              {
                class: 'gone',
                title: r.lic.last ? 'Left, last entry on ' + F.dayY(r.lic.last) : 'Left before Apr 2026',
              },
              'left',
            )
          : null,
      ),
    );
  }
  const rowKey = (r) =>
    r.kind === 'total'
      ? r.named || S.site.length > 1
        ? 'filter'
        : S.site[0] || 'all'
      : r.kind === 'site'
        ? r.site
        : r.lic.name;
  function td(cls, text, row, col, m, v) {
    const e = document.createElement('td');
    if (cls) e.className = cls;
    if (text !== '') e.textContent = text;
    if (row == null) return e;
    const a = e.dataset;
    a.row = row;
    a.col = col;
    a.metric = m;
    a.v = v == null ? '' : v;
    return e;
  }
  const saidKey = () => h('span', null, h('i', { class: 'c said-c' }), 'Checked, with a reason');
  const tableKey = (m, night, from, twice, plain) => {
    const k = (cls, t, x) => h('span', null, h('i', { class: 'c ' + cls }, x), t);
    return h(
      'div',
      { class: 'key hue-' + m },
      m === 'n'
        ? [k('a4', 'Entered'), k('a1', 'No sales'), k('tx', 'Not operated', '1')]
        : [
            h(
              'span',
              null,
              'Under half its usual day',
              h(
                'span',
                { class: 'ramp' },
                [1, 2, 3, 4, 5].map((j) => h('i', { class: 'c a' + j })),
              ),
              'twice or more',
            ),
            plain ? k('a3', 'No usual day known') : null,
            k('tx', 'No sales', '0'),
            k('tx', 'Not operated', '–'),
          ],
      k('note-c', 'Needs a look'),
      saidKey(),
      k('miss', 'Missing'),
      twice ? k('dup', 'Entered twice', '2') : null,
      night ? k('wait', 'Not in yet') : null,
      from < C.lookFrom ? h('span', { class: 'mute' }, lookEnd()) : null,
    );
  };
  /* numbers in a narrow day column: whole dollars, no $ sign, 12.3k from ten thousand up, 123k from a hundred thousand up (the exact figure is in the tooltip and the export) */
  const tight = (m, v) =>
    v == null
      ? ''
      : m === 'gmv' && Math.abs(v) >= 9999.5
        ? (v / 1000).toFixed(Math.abs(v) < 99950 ? 1 : 0) + 'k'
        : String(Math.round(v));
  const sumTip = (r, label, v) => () => [
    ln('a', label),
    ln('n', h('b', null, r.kind === 'site' ? r.site + ' ' + r.label : r.label)),
    ln('v', F.money2(v.gmv) + ' ', h('small', null, plural(v.orders, 'order', 'orders'))),
    ln('a', plural(v.n, 'entry', 'entries')),
  ];
  /* for the last line of an export: licensees that have left are inside the totals although they have no line of their own */
  const leftNote = (T, s, from, to) => {
    const L = T.rows.filter((r) => r.hiddenLeft).flatMap((r) => goneIn(r.site, s.type, from, to));
    return L.length
      ? [
          'The totals also hold licensees that have left: ' +
            L.map((l) => l.site + ' ' + l.brand + ' (last entry ' + dm(l.last) + ')').join(', ') +
            '.',
        ]
      : [];
  };

  /* the controls above a table: what to show in the first row, narrowing it down in the second */
  const tools = (csv, extra, title) =>
    h(
      'div',
      { class: 'tools' },
      title && h('h2', { class: 'tt' }, title),
      title ? null : metricSeg(),
      typeSeg(),
      siteChips(),
      h('span', { class: 'sp' }),
      exportBtn(csv),
      h('span', { class: 'brk' }),
      nameFilter(),
      leftToggle(),
      h('span', { class: 'sp' }),
      extra,
    );

  /* ---------- whole columns ----------
   As many whole columns as fit share the width, and what is left over goes to the names, so that no number is ever cut by the edge.
   In the style: --nw the names, --mw and --k the fixed columns after them, --dw and --n the columns that move */
  function fit() {
    const f = $('.frame');
    if (!f) return;
    const t = $('table', f),
      k = f.dataset.scroll,
      W = f.clientWidth,
      css = getComputedStyle(t),
      px = (n) => parseFloat(css.getPropertyValue(n)) || 0;
    const names = px('--nw'),
      K = px('--k'),
      n = px('--n'),
      least = px('--least'),
      fixed = px('--mw') * K,
      still = k === 'daily' && !phone.matches ? fixed : 0,
      free = W - still - names;
    /* d: one of the columns that move, nw: the names, lead: what stands before those columns and moves along.
     The padding tells the browser what the header and the names cover. The rulers are as high as the table: however it is scrolled, it comes to rest on a whole column */
    const lay = (d, nw, lead, moves) => {
      const set = (v, x) => t.style.setProperty(v, x + 'px');
      set('--dw', d);
      set('--nw', nw);
      if (lead) set('--mw', lead / K);
      const tall = (sel) => ($(sel, t) ? $(sel, t).offsetHeight : 0),
        top = tall('thead') + tall('.tot');
      set('--at', top);
      f.style.scrollPadding = `${top + tall('.h')}px 0 0 ${nw + still}px`;
      if (moves)
        f.append(
          h(
            'div',
            {
              class: 'rulers',
              'aria-hidden': 'true',
              style: `left:${nw + still}px;height:${t.offsetHeight}px;grid-template-columns:${lead ? lead + 'px ' : ''}repeat(${n},${d}px)`,
            },
            Array.from({ length: n + (lead ? 1 : 0) }, () => h('i')),
          ),
        );
    };
    if (names + fixed + n * least <= W) {
      const share = Math.floor((W - names - fixed) / n);
      if (k !== 'daily') return lay(share, W - fixed - n * share);
      /* of a few days: neither the days nor the names grow so wide that a number stands far from its name */
      const d = Math.min(2 * least, share);
      return lay(d, Math.min(1.5 * names, W - fixed - n * d));
    }
    const see = Math.max(2, Math.min(still ? 28 : 99, Math.floor(free / least)));
    let d = Math.floor((free - Math.min(px('--room'), free - see * least)) / see),
      lead = 0;
    /* the trend is as wide as one week, and on the phone the month totals together as wide as a few days */
    if (K && !still) {
      const as = () => (k === 'weekly' ? 1 : Math.min(see * d < fixed - 6 * K ? 99 : see, Math.ceil(fixed / d)));
      while ((as() * d) % K) d--;
      lead = as() * d;
    }
    lay(d, W - still - see * d, lead, true);
  }
  /* The place in a table that was scrolled sideways: at its newest column, or the first column in view, counted from the last one.
   A narrower window keeps the first, a wider one or other figures keep the second */
  const atEnd = (f) => {
    f.dataset.right = f.scrollLeft + f.clientWidth >= f.scrollWidth - 2 ? 'yes' : '';
    f.dataset.w = f.clientWidth;
    f.dataset.col = firstSeen(f);
  };
  const firstSeen = (f) => {
    const c = $$('thead .d th:not(.st1)', f),
      x = f.getBoundingClientRect().left + parseFloat(f.style.scrollPaddingLeft),
      i = c.findIndex((e) => e.getBoundingClientRect().left >= x - 2);
    return i < 0 ? 0 : c.length - i;
  };
  const comeBack = (f, n) => {
    const c = $$('thead .d th:not(.st1)', f),
      e = c[c.length - n];
    if (e)
      f.scrollLeft +=
        e.getBoundingClientRect().left - f.getBoundingClientRect().left - parseFloat(f.style.scrollPaddingLeft);
  };
  /* the same for everything that scrolls inside a page: the tables, the sites on the phone, the list of licensees */
  const inside = () =>
    $$('#main [data-scroll]').map((e) => ({
      n: e.dataset.scroll,
      end: e.dataset.end,
      x: e.scrollLeft,
      y: e.scrollTop,
      right: !!e.dataset.right,
      col: +e.dataset.col, // of a table, as it was before the width changed
    }));
  /* back to it, but a table that now ends on another day opens at its newest day again */
  const putBack = (at) =>
    at.forEach((o) => {
      const e = $(`#main [data-scroll="${o.n}"]`);
      if (!e) return;
      e.scrollTop = o.y;
      if (!e.classList.contains('frame')) e.scrollLeft = o.x;
      else if (o.end === e.dataset.end && !o.right) {
        comeBack(e, o.col);
        atEnd(e);
      }
    });

  /* ---------- daily ---------- */
  function daily(s) {
    const P = period(s),
      rf = P.from,
      to = P.to,
      m = metricOf(s),
      mon = C.monthOf(to),
      months = [-2, -1, 0].map((n) => C.addMonths(mon, n)).filter((x) => x >= C.monthOf(FIRST)),
      run = RUN && to === LAST,
      open = run || to < C.monthEnd(mon), // the last month is not finished
      all = to === LAST ? roundNow(pick(Object.assign({}, s, { type: 'all' }))) : null; // the cards show every type
    const table = (a) => byName(C.table({ by: 'day', from: a, to, type: s.type, sites: s.site, left: !!s.left }), s.q),
      T = table(minD(rf, months[0] + '-01')), // it holds the three months whole, for their totals
      every = T.cols.map((c) => c.key),
      days = every.filter((d) => d >= rf),
      before = every.length - days.length,
      at = months.map((x) => every.map((d, j) => (C.monthOf(d) === x ? j : -1)).filter((j) => j >= 0));
    /* totals for the chosen dates */
    const where = [s.site.map((x) => C.siteName[x]).join(', '), s.q ? '“' + s.q + '”' : ''].filter(Boolean).join(', ');
    const sums = Object.keys(TYPE).map((ty) => {
      const q = Object.assign({}, s, { type: ty }),
        R = rangeOf(q, rf, to),
        hand = allByHand(pick(q)),
        col = rf + '..' + to,
        row = s.q ? 'filter/' + ty : s.site.length ? s.site.join('+') + '/' + ty : ty === 'all' ? 'all' : ty;
      return h(
        'div',
        { class: 'card sum' },
        h('div', { class: 'cap' }, TYPE[ty] + (where ? ', ' + where : '')),
        h('div', Object.assign({ class: 'v' }, fig(row, col, 'gmv', R.gmv)), money(R.gmv)),
        h(
          'div',
          { class: 's' },
          h('b', fig(row, col, 'orders', R.orders), F.int(R.orders)),
          ' orders, ',
          h('b', fig(row, col, 'n', R.n), F.int(R.n)),
          ' entries, ',
          hand
            ? h('span', { title: BY_HAND }, 'typed in by hand')
            : [h('b', fig(row, col, 'avg', R.avg), R.avg == null ? '–' : F.money2(R.avg)), ' per order'],
        ),
      );
    });
    /* a day that holds the dine-in of a whole month carries a star, and a line below the table says why */
    const lump = (a) => (m === 'n' ? [] : dineIn(a, to, pick(s))),
      starred = new Set(lump(rf).map((x) => x.date)),
      dineNote = (a) => {
        const L = lump(a);
        return L.length
          ? [
              once(L.flatMap((x) => x.at)) +
                (new Set(L.flatMap((x) => x.at)).size > 1 ? ' enter their' : ' enters its') +
                ' dine-in once a month, as one sum for the whole month: ' +
                L.map((x) => dm(x.date) + ', ' + money(x.gmv) + ' and ' + plural(x.orders, 'order', 'orders')).join(
                  '; ',
                ) +
                '.',
            ]
          : [];
      },
      notes = dineNote(rf);
    /* the table: exactly the days chosen, after the totals of the last three months */
    const spans = [];
    days.forEach((d) => {
      const x = C.monthOf(d);
      if (spans.length && spans[spans.length - 1][0] === x) spans[spans.length - 1][1]++;
      else spans.push([x, 1]);
    });
    const thead = h(
      'thead',
      null,
      h(
        'tr',
        { class: 'm' },
        h('td', { class: 'st1' }),
        months.map((x, j) => h('td', { class: 'st2 c' + j + (j === months.length - 1 ? ' ln' : '') })),
        spans.map(([x, n], j) =>
          h(
            'th',
            { colspan: n, class: 'mb', scope: 'colgroup', style: `width:calc(var(--dw)*${n})` },
            h('span', { class: 'ml' }, j < spans.length - 1 || n < 2 ? F.mon(x) : F.month(x)),
          ),
        ),
      ),
      h(
        'tr',
        { class: 'd' },
        h('th', { class: 'st1', scope: 'col' }, METRIC[m] + (m === 'gmv' ? ', $' : '')),
        months.map((x, j) =>
          h(
            'th',
            { class: 'st2 c' + j + (j === months.length - 1 ? ' ln' : ''), scope: 'col' },
            h('b', null, F.mon(x)),
            x === mon && open ? 'to ' + +to.slice(8) : 'total',
          ),
        ),
        days.map((d) =>
          h(
            'th',
            {
              scope: 'col',
              class: (d === to ? 'now ' : '') + (C.dow(d) % 6 === 0 ? 'we ' : '') + (d.slice(8) === '01' ? 'mb' : ''),
            },
            F.wd(d),
            h('b', null, starred.has(d) ? h('span', { class: 'star' }, +d.slice(8)) : +d.slice(8)),
          ),
        ),
      ),
    );
    const grid = [],
      tbody = h('tbody', { on: { click: openCell, keydown: (e) => gridKeys(e, grid) } });
    const frag = document.createDocumentFragment();
    T.rows.forEach((r) => {
      const key = rowKey(r),
        tr = document.createElement('tr');
      if (r.kind !== 'lic') tr.className = r.kind === 'site' ? 'h' : 'tot';
      tr.append(rowHead(r));
      const blank = r.kind === 'site' && r.named,
        line = [];
      if (r.kind === 'lic') grid.push(line);
      at.forEach((ix, j) => {
        const v = ix.reduce(
          (t, q) => ({ n: t.n + r.vals[q].n, gmv: C.r2(t.gmv + r.vals[q].gmv), orders: t.orders + r.vals[q].orders }),
          { n: 0, gmv: 0, orders: 0 },
        );
        const none = m !== 'n' && !v.n,
          e = td(
            'st2 c' + j + (j === at.length - 1 ? ' ln' : ''),
            blank || none ? '' : F.int(v[m]),
            blank ? null : key,
            monthCol(months[j], to),
            m,
            none ? null : v[m],
          );
        if (!blank) {
          e.tt = sumTip(r, F.month(months[j]) + (months[j] === mon && open ? ', to ' + dm(to) : ''), v);
          e.setAttribute('data-tt', '');
        }
        tr.append(e);
      });
      days.forEach((d, j) => {
        const mb = d.slice(8) === '01' ? ' mb' : '';
        if (r.kind !== 'lic') {
          const v = r.vals[before + j],
            none = m !== 'n' && !v.n,
            e = td('dy' + mb, blank || none ? '' : tight(m, v[m]), blank ? null : key, d, m, none ? null : v[m]);
          if (!blank) {
            e.tt = sumTip(r, wdmy(d), v);
            e.setAttribute('data-tt', '');
          }
          return tr.append(e);
        }
        const st = stateOf(r.lic, d),
          v = st.c ? st.c[m] : null;
        let cls = 'dy x' + mb,
          tx = '';
        if (st.k === 'none') cls = 'dy' + mb;
        else if (st.k === 'miss') {
          cls += ' miss';
          tx = '×';
        } else if (st.k === 'wait') cls += ' wait';
        else if (st.k === 'dup') {
          cls += ' dup';
          tx = m === 'n' ? String(st.c.n) : tight(m, v);
        } else {
          const q = m === 'n' ? (st.k === 'in' ? 4 : st.k === 'zero' ? 1 : 0) : level(m, st.c, r.lic, d);
          cls += q ? ' a' + q : ' z';
          tx = st.k === 'off' && m !== 'n' ? '–' : tight(m, v);
        }
        const e = td(cls + markOf(st), tx, key, d, m, v);
        if (st.k !== 'none') e.dataset.i = r.lic.i;
        if (markOf(st) || /miss|wait|dup/.test(st.k)) e.setAttribute('aria-label', cellName(r.lic, d, m, st));
        line.push(e);
        tr.append(e);
      });
      frag.append(tr);
    });
    tbody.append(frag);
    if (grid[0]) grid[0][grid[0].length - 1].tabIndex = 0;
    const frame = h(
      'div',
      {
        class: 'frame hue-' + m,
        'data-scroll': 'daily',
        'data-end': to,
        tabindex: '0',
        role: 'region',
        'aria-label': 'Every day, ' + span(rf, to),
      },
      h(
        'table',
        { class: 'gt dt', style: `--n:${days.length};--k:${months.length}` },
        h(
          'colgroup',
          null,
          h('col', { class: 'a' }),
          months.map(() => h('col', { class: 'b' })),
          days.map(() => h('col', { class: 'd' })),
        ),
        thead,
        tbody,
      ),
    );
    /* the export holds exactly the chosen days, so its total is the total above */
    const csv = () => {
      const X = table(rf);
      return [
        csvName('daily', m, s, rf, to),
        csvTable(
          X,
          m,
          [P.cut ? BEGIN + '.' : '', run ? F.dayY(LAST) + ': ' + runText() + '.' : '']
            .filter(Boolean)
            .concat(dineNote(rf), leftNote(X, s, rf, to)),
        ),
      ];
    };
    const noLast = C.addMonths(C.monthOf(s.date), -1) < C.monthOf(FIRST);
    /* on the phone nothing shows that the month totals stand before the days */
    const toTotals = () => {
      const f = $('.frame');
      f.scrollIntoView({ block: 'start' });
      f.scrollLeft = 0;
    };
    return [
      h(
        'div',
        { class: 'band' },
        h(
          'div',
          { class: 'wrap lead' },
          h(
            'div',
            { class: 'txt' },
            h('h1', null, 'Daily figures'),
            h(
              'p',
              null,
              'Totals for ' +
                span(rf, to) +
                ' ' +
                to.slice(0, 4) +
                ', ' +
                plural(C.diffDays(rf, to) + 1, 'day', 'days') +
                '. ',
              phone.matches ? null : h('span', { class: 'far', hidden: true }, 'Earlier days are to the left. '),
              C.diffDays(rf, to) >= PAPER[m]
                ? h('span', { class: 'pap' }, 'This sheet shows ' + span(C.addDays(to, 1 - PAPER[m]), to) + ' only. ')
                : null,
              P.cut ? BEGIN + '. ' : null,
              all ? [runLine(all), '. '] : null,
              phone.matches &&
                h(
                  'button',
                  { 'data-k': 'totals', on: { click: toTotals } },
                  'Month totals are at the far left of the table',
                ),
            ),
          ),
          h(
            'div',
            { class: 'ctl' },
            h(
              'div',
              { class: 'dk', role: 'group', 'aria-label': 'Dates' },
              Object.entries(SPAN).map(([k, t]) =>
                h(
                  'button',
                  {
                    'aria-pressed': String(!P.hand && s.span === k),
                    disabled: k === 'last' && noLast,
                    title: k === 'last' && noLast ? BEGIN : null,
                    'data-k': 'p' + t,
                    on: { click: () => go({ span: k, from: '', to: '' }, true) },
                  },
                  spanName(k),
                ),
              ),
            ),
            h(
              'span',
              { class: 'dates' },
              dateButton('From', rf, (d) => go({ span: '', from: d, to }, true), BEGIN),
              dateButton('To', to, (d) => go({ span: '', from: rf, to: d }, true)),
            ),
          ),
        ),
      ),
      h('div', { class: 'wrap strad' }, h('div', { class: 'cards' }, sums)),
      h(
        'div',
        { class: 'wrap', style: 'margin-top:16px' },
        h(
          'section',
          { class: 'card', 'aria-label': 'Every day' },
          tools(csv, tableKey(m, run, rf, !!$('td.dup', frame), !!$('td.plain', frame))),
          frame,
          notes.length
            ? h(
                'p',
                { class: 'note' },
                notes.map((t) => h('span', { class: 'fnl' }, '* ' + t)),
              )
            : null,
        ),
      ),
      foot(),
    ];
  }

  /* ---------- weekly ---------- */
  function spark(vals, w = 92, hh = 20) {
    const v = vals.filter((x) => x != null);
    if (v.length < 2) return h('span', { class: 'mute' }, '');
    const top = Math.max(...v),
      low = Math.min(...v),
      y = (x) => 3 + (hh - 6) * (1 - (top === low ? (top ? 0.5 : 0) : (x - low) / (top - low))),
      x = (j) => 3 + (j * (w - 6)) / (vals.length - 1),
      pts = vals.map((q, j) => (q == null ? null : [x(j), y(q)])).filter(Boolean),
      end = pts[pts.length - 1];
    /* it takes the width of its column; the line and the dot keep their shape */
    const ink = (o) =>
        Object.assign(
          {
            fill: 'none',
            'stroke-linejoin': 'round',
            'stroke-linecap': 'round',
            'vector-effect': 'non-scaling-stroke',
          },
          o,
        ),
      dot = (c, r) =>
        sv('path', ink({ d: `M${end[0].toFixed(1)} ${end[1].toFixed(1)}h.01`, stroke: c, 'stroke-width': r }));
    return sv(
      'svg',
      { viewBox: `0 0 ${w} ${hh}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      sv(
        'polyline',
        ink({
          points: pts.map((p) => p.map((z) => z.toFixed(1)).join(',')).join(' '),
          stroke: 'var(--key)',
          'stroke-width': 1.5,
        }),
      ),
      dot('#fff', 6.2),
      dot('var(--key)', 4.2),
    );
  }
  /* a change in a table is the plain one, so that it can be checked against the numbers beside it. A star and a title when something typed in by hand or a month's dine-in bends it */
  const noChange = (why) => h('span', { class: 'chg s', title: why }, '–');
  const chgEl = (V) =>
    h(
      'span',
      {
        class: 'chg' + (Math.abs(V.raw) < 0.05 ? ' s' : '') + (V.bent ? ' star' : ''),
        title: V.bent ? pct(V.p) + ' without ' + V.why : null,
      },
      pct(V.raw),
    );
  /* the dine-in of whole months that falls into a period, by the day it is booked on */
  function dineIn(from, to, only) {
    const by = {};
    DINE.forEach((x) => {
      if (x.date < from || x.date > to || !only(x.lic)) return;
      const o = (by[x.date] = by[x.date] || { date: x.date, gmv: 0, orders: 0, at: [] });
      o.gmv = C.r2(o.gmv + x.gmv);
      o.orders += x.orders;
      o.at.push(C.siteName[x.lic.site]);
    });
    return Object.values(by).sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  function weekly(s) {
    const m = metricOf(s),
      only = pick(s),
      byHand = allByHand(only),
      w1 = C.weekStart(s.date),
      T = byName(
        C.table({
          by: 'week',
          from: C.addDays(w1, -63),
          to: C.addDays(w1, 6),
          type: s.type,
          sites: s.site,
          left: !!s.left,
        }),
        s.q,
      ),
      W = T.cols,
      all = T.rows[0],
      name = rowKey(all);
    const some = (c) => c.to >= FIRST,
      whole = (c) => c.from >= FIRST && c.to <= lastDone(); // a week with entries; a week with all its seven days
    const open = W[9].to > lastDone(),
      a = open ? 8 : 9,
      b = a - 1,
      full = W.map((c, j) => j).filter((j) => whole(W[j])),
      days = open ? C.diffDays(W[9].from, LAST) + 1 : 7,
      run = open && RUN,
      pair = whole(W[a]) && whole(W[b]);
    const vs = (r, on) =>
        versus(m, r.vals[a][m], r.vals[b][m], extras(W[a].from, W[a].to, on), extras(W[b].from, W[b].to, on)),
      V = vs(all, only);
    const who = [s.type !== 'all' && TYPE[s.type], ...s.site.map((x) => C.siteName[x]), s.q && '“' + s.q + '”']
      .filter(Boolean)
      .join(', ');
    const card = (label, value, sub) =>
        h(
          'div',
          { class: 'card sum' },
          h('div', { class: 'cap' }, label + (who ? ', ' + who : '')),
          value,
          h(
            'div',
            { class: 's' },
            sub.filter(Boolean).map((t) => h('div', null, t)),
          ),
        ),
      unit = (v) =>
        m === 'gmv' || v == null
          ? null
          : h(
              'small',
              null,
              ' ' + (Math.round(v) === 1 ? { n: 'entry', orders: 'order' }[m] : METRIC[m].toLowerCase()),
            ),
      big = (v, col) =>
        h('div', Object.assign({ class: 'v', 'data-type': s.type }, fig(name, col, m, v)), show(m, v), unit(v));
    /* this week so far, against the same days of the week before */
    const f0 = C.addDays(W[9].from, -7),
      t0 = C.addDays(LAST, -7),
      was = rangeOf(s, f0, t0),
      x9 = extras(W[9].from, LAST, only),
      so = open && versus(m, all.vals[9][m], was[m], x9, extras(f0, t0, only));
    const soFar = byHand
      ? ['typed in by hand now and then']
      : run
        ? [
            runLine(),
            x9.odd[m] && m !== 'n'
              ? 'with ' +
                (m === 'gmv' ? money(x9.odd.gmv) : plural(x9.odd.orders, 'order', 'orders')) +
                ' typed in for ' +
                whose(x9)
              : null,
          ]
        : !was.n
          ? ['no entries a week before']
          : versusText(so, days === 1 ? wdm(t0) : span(f0, t0));
    /* the average of the full weeks, and what it is without the two things that bend it */
    const sum = full.reduce((t, j) => t + all.vals[j][m], 0),
      ten = full.length ? sum / full.length : null,
      xs = full.map((j) => extras(W[j].from, W[j].to, only)),
      ex = xs.reduce((t, x) => t + x.odd[m] + x.dine[m], 0),
      lift = !byHand && ten && ex / sum >= 0.01;
    const lifts = [xs.some((x) => x.odd[m]) ? whose(...xs) : '', xs.some((x) => x.dine[m]) ? LUMP : '']
      .filter(Boolean)
      .join(' and ');
    /* what the stars in the table mean */
    const lump = W.map((c) => (m === 'n' || !some(c) ? [] : dineIn(c.from, c.to, only))),
      notes = [];
    W.forEach((c, j) => {
      if (lump[j].length)
        notes.push(
          'The week of ' +
            dm(c.from) +
            ' holds the dine-in at ' +
            once(lump[j].flatMap((x) => x.at)) +
            ' for ' +
            lump[j]
              .map(
                (x) =>
                  'the whole of ' +
                  longMonth(x.date) +
                  ', ' +
                  money(x.gmv) +
                  ' and ' +
                  plural(x.orders, 'order', 'orders') +
                  ', booked on ' +
                  dm(x.date),
              )
              .join(', and for ') +
            '.',
        );
    });
    /* about the column with the change, which the file does not have */
    const bent =
      pair && V.bent && !byHand
        ? 'The change of ' +
          (all.named || s.site.length ? 'the total' : 'all sites') +
          ' is ' +
          pct(V.p) +
          ' without ' +
          V.why +
          '.'
        : null;
    const star = (j) => (lump[j].length ? ' star' : '');
    /* the reasons that were written for days of a week */
    const said = (e, r, c) => {
      const L = r.kind === 'lic' ? reasonsIn(r.lic, c.from, c.to).reverse() : [];
      if (!L.length) return e;
      const words = L.map((x) => reasonText(r.lic, x, dm(x.date)) + writtenBy(x));
      e.classList.add('said');
      e.tabIndex = 0;
      e.dataset.k = 'week' + r.lic.name + c.key;
      e.setAttribute('aria-label', [r.label, 'week of ' + c.label, e.textContent, ...words].join(', '));
      e.setAttribute('data-tt', '');
      e.tt = () =>
        [
          ln('a', 'Week of ' + c.label + ' · ' + C.siteName[r.site] + ' ' + unitOf(r.lic)),
          ln('n', h('b', null, r.label)),
          words.map((t) => ln(null, t)),
        ].flat();
      return e;
    };
    const head = h(
      'thead',
      null,
      h(
        'tr',
        { class: 'd' },
        h('th', { class: 'st1', scope: 'col' }, METRIC[m] + (m === 'gmv' ? ', $' : '')),
        h(
          'th',
          { scope: 'col', class: 'sp-c' },
          h('b', null, 'Trend'),
          full.length
            ? [full.length + ' ', h('span', { class: 'fw' }, 'full '), full.length === 1 ? 'week' : 'weeks']
            : '',
        ),
        W.slice(0, a + 1).map((c, j) =>
          h(
            'th',
            { scope: 'col', class: 'wk' + (some(c) ? '' : ' out') },
            h('b', null, h('span', { class: star(j) || null }, c.label)),
            whole(c) ? c.sub : some(c) ? 'part week' : 'no entries',
          ),
        ),
        h(
          'th',
          { scope: 'col', class: 'wk ln', title: pair ? 'Change against the week of ' + dm(W[b].from) : null },
          h('b', null, h('span', { class: 'lg' }, 'Change'), h('span', { class: 'sm' }, pair ? 'Against' : 'Change')),
          pair ? [h('span', { class: 'lg' }, 'against '), dm(W[b].from)] : '',
        ),
        open
          ? h(
              'th',
              { scope: 'col', class: 'wk now' },
              h('b', null, W[9].label),
              run ? RUN.got + ' of ' + RUN.exp + ' in' : days + ' of 7 days',
            )
          : null,
      ),
    );
    const body = h(
      'tbody',
      null,
      T.rows.map((r) => {
        const blank = r.kind === 'site' && r.named,
          l = r.lic,
          live = (c) => some(c) && (!l || (l.first <= c.to && (C.isCurrent(l) || l.last >= c.from))),
          v = r.vals.map((x, j) => (blank || (!x.n && (m !== 'n' || !live(W[j]))) ? null : x[m])),
          mine = l ? (x) => x.i === l.i : r.kind === 'site' ? (x) => only(x) && x.site === r.site : only;
        const tr = h(
          'tr',
          { class: r.kind === 'site' ? 'h' : r.kind === 'total' ? 'tot' : null },
          rowHead(r),
          h('td', { class: 'sp-c' }, blank ? '' : spark(v.slice(0, a + 1).map((x, j) => (whole(W[j]) ? x : null)))),
        );
        W.slice(0, a + 1).forEach((c, j) =>
          tr.append(
            said(
              td(
                'wk' + (v[j] === 0 ? ' z' : ''),
                v[j] == null ? '' : F.int(v[j]),
                blank ? null : rowKey(r),
                c.key,
                m,
                v[j],
              ),
              r,
              c,
            ),
          ),
        );
        let ch = '';
        if (!blank && v[a] != null) {
          const X = pair ? vs(r, mine) : null;
          ch = !X
            ? noChange('The week before is not complete. ' + BEGIN)
            : allByHand(mine)
              ? noChange(BY_HAND)
              : l && l.first > W[b].from
                ? h('span', { class: 'chg s', title: 'First entry on ' + F.dayY(l.first) }, 'new')
                : X.raw == null
                  ? noChange('No ' + (m === 'n' || !r.vals[b].n ? 'entries' : 'sales') + ' in the week before, so no percentage')
                  : chgEl(X);
        }
        tr.append(h('td', { class: 'wk ln' }, ch));
        if (open) {
          const out =
            run &&
            !blank &&
            C.lic.some((x) => mine(x) && waits(x)) &&
            !C.lic.some((x) => mine(x) && !x.irregular && C.cell(x.i, LAST)) &&
            !v[9];
          tr.append(
            said(
              td(
                'wk cur' + (out ? ' nt' : v[9] === 0 ? ' z' : ''),
                out ? 'not in yet' : v[9] == null ? '' : F.int(v[9]),
                blank ? null : rowKey(r),
                W[9].key,
                m,
                out ? null : v[9],
              ),
              r,
              W[9],
            ),
          );
        }
        return tr;
      }),
    );
    const csv = () => [
      csvName('weekly', m, s, maxD(W[0].from, C.weekStart(FIRST)), W[9].to),
      csvTable(
        T,
        m,
        (run ? [F.dayY(LAST) + ': ' + runText() + '.'] : []).concat(
          open ? 'The week of ' + dm(W[9].from) + ' is not finished: ' + plural(days, 'day', 'days') + ' so far.' : [],
          some(W[0]) && whole(W[0]) ? [] : BEGIN + '.',
          notes,
          leftNote(T, s, W[0].from, W[9].to),
        ),
      ),
    ];
    return [
      h(
        'div',
        { class: 'band' },
        h(
          'div',
          { class: 'wrap lead' },
          h(
            'div',
            { class: 'txt' },
            h('h1', null, 'Weekly figures'),
            h(
              'p',
              null,
              'Ten weeks, Monday to Sunday, ' + span(W[0].from, W[9].to) + '. ',
              some(W[0]) && whole(W[0]) ? null : BEGIN + '. ',
              open
                ? 'The week of ' + dm(W[9].from) + ' is not finished: ' + plural(days, 'day', 'days') + ' so far. '
                : null,
              run ? runNote() : null,
            ),
          ),
        ),
      ),
      h(
        'div',
        { class: 'wrap strad' },
        h(
          'div',
          { class: 'cards' },
          whole(W[a])
            ? card(
                (C.addDays(W[a].to, 7) <= lastDone() ? 'Week of ' : 'Last full week, ') + span(W[a].from, W[a].to),
                big(all.vals[a][m], W[a].key),
                byHand
                  ? ['typed in by hand now and then']
                  : pair
                    ? versusText(V, 'the week before')
                    : ['the week before is not complete'],
              )
            : card('Week of ' + dm(W[a].from), big(all.vals[a][m], W[a].key), [
                'a part week: ' + BEGIN.replace('E', 'e'),
              ]),
          open ? card('This week so far', big(all.vals[9][m], W[9].key), soFar) : null,
          card(
            'Average full week',
            h(
              'div',
              Object.assign(
                { class: 'v', title: byHand ? BY_HAND : null },
                full.length && !byHand
                  ? fig(name, W[full[0]].from + '..' + W[full[full.length - 1]].to, m + '-per-week', C.r2(ten))
                  : null,
              ),
              show(m, byHand ? null : ten),
              unit(byHand ? null : ten),
            ),
            byHand
              ? ['typed in by hand now and then']
              : full.length
                ? [
                    'over ' + plural(full.length, 'week', 'weeks'),
                    lift ? show(m, (sum - ex) / full.length) + ' without ' + lifts : null,
                  ]
                : ['no full week yet'],
          ),
        ),
      ),
      h(
        'div',
        { class: 'wrap', style: 'margin-top:16px' },
        h(
          'section',
          { class: 'card', 'aria-label': 'Ten weeks' },
          tools(csv, $('.said', body) && h('div', { class: 'key hue-' + m }, saidKey())),
          h(
            'div',
            {
              class: 'frame hue-' + m,
              'data-scroll': 'weekly',
              'data-end': W[9].key,
              tabindex: '0',
              role: 'region',
              'aria-label': 'Ten weeks',
            },
            h(
              'table',
              { class: 'gt wt', style: `--n:${a + 1 + (open ? 1 : 0) + 1};--k:1` },
              h(
                'colgroup',
                null,
                h('col', { class: 'a' }),
                h('col', { class: 'b' }),
                W.slice(0, a + 1).map(() => h('col', { class: 'd' })),
                h('col', { class: 'd' }),
                open ? h('col', { class: 'd' }) : null,
              ),
              head,
              body,
            ),
          ),
          notes.length || bent
            ? h(
                'p',
                { class: 'note' },
                notes.concat(bent || []).map((t) => h('span', { class: 'fnl' }, '* ' + t + ' ')),
              )
            : null,
        ),
      ),
      foot(),
    ];
  }

  /* ---------- monthly report ---------- */
  /* what bends a comparison of period a with period b, in words. only: the licensees of the report */
  function starText(X, a, b, only) {
    const odd = [
        [a, X.x],
        [b, X.y],
      ]
        .filter(([, e]) => e.odd.gmv)
        .map(([q, e]) => {
          const more = extras(q.from, C.monthEnd(q.m), only).odd.gmv > e.odd.gmv; // on a later day of that month than those compared
          return (more ? span(q.from, q.to) : F.mon(q.m)) + ' holds ' + money(e.odd.gmv);
        })
        .join(' and '),
      out = odd ? [odd + ' typed in for ' + whose(X.x, X.y)] : [];
    if (X.gmv.late) {
      const [lacks, has, e] = X.x.dine.gmv > X.y.dine.gmv ? [b, a, X.x] : [a, b, X.y],
        there = (l) => only(l) && e.dine.at.includes(C.siteName[l.site]),
        some = extras(lacks.from, lacks.to, there).dine.gmv,
        rest = dineIn(C.addDays(lacks.to, 1), C.monthEnd(lacks.m), there).map((x) => dm(x.date)); // booked on a later day of that month than those compared
      out.push(
        (rest.length ? span(lacks.from, lacks.to) : F.mon(lacks.m)) +
          (some ? ' has only ' + money(some) + ' of dine-in from ' : ' has no dine-in from ') +
          once(e.dine.at) +
          (rest.length
            ? ', ' + (some ? 'the rest' : 'that') + ' of ' + F.mon(lacks.m) + ' is booked on ' + listOf(rest)
            : some
              ? ' so far'
              : ' yet') +
          ' (' +
          span(has.from, has.to) +
          ': ' +
          money(e.dine.gmv) +
          ', ' +
          plural(e.dine.orders, 'order', 'orders') +
          ')',
      );
    } else if (X.orders.late) {
      const [few, more, e, some] =
        X.x.dine.orders > X.y.dine.orders ? [b, a, X.x, X.y.dine.orders] : [a, b, X.y, X.x.dine.orders];
      out.push(
        'the dine-in of ' +
          F.mon(few.m) +
          (some
            ? ' was entered with only ' + plural(some, 'order', 'orders') + ' ('
            : ' was entered without its orders (') +
          F.mon(more.m) +
          ': ' +
          F.int(e.dine.orders) +
          ')',
      );
    }
    return out.join('; ').replace(/^t/, 'T') + '. Without ' + (out.length > 1 ? 'both' : 'it') + ': ';
  }
  /* the changes with a star, without everything the note names: a dine-in that only the orders lack is then out of the GMV as well */
  const bothOf = (X) => {
    const late = X.gmv.late || X.orders.late,
      less = (m, t, e) => t[m] - e.odd[m] - (late ? e.dine[m] : 0);
    return ['gmv', 'orders']
      .filter((m) => X[m].bent)
      .map((m) => (m === 'gmv' ? 'GMV ' : 'orders ') + pct(change(less(m, X.p, X.x), less(m, X.q, X.y))))
      .join(', ');
  };
  function monthly(s) {
    const m3 = reportMonth(s.date),
      m2 = C.addMonths(m3, -1),
      m1 = C.addMonths(m3, -2),
      run = RUN && C.monthEnd(m3) >= LAST,
      end = minD(C.monthEnd(m3), lastDone()),
      open = end < C.monthEnd(m3),
      small = phone.matches;
    /* an unfinished month is only ever set against the same days of the month before */
    const whole = (m) => ({ m, from: m + '-01', to: C.monthEnd(m) }),
      A = { m: m3, from: m3 + '-01', to: end },
      B = open
        ? { m: m2, from: m2 + '-01', to: minD(C.addDays(m2 + '-01', +end.slice(8) - 1), C.monthEnd(m2)) }
        : whole(m2),
      months = [m1, m2, m3];
    const now = open ? span(A.from, end) : F.mon(m3),
      was = open ? span(B.from, B.to) : F.mon(m2),
      rows = finished(() =>
        Object.fromEntries(
          Object.keys(TYPE).map((ty) => [
            ty,
            C.table({ by: 'month', from: m1 + '-01', to: C.monthEnd(m3), type: ty, left: true, rows: 'site' }).rows,
          ]),
        ),
      );
    const filter = (ty, site) => (l) => (ty === 'all' || l.type === ty) && (!site || l.site === site),
      has = (v) => v.n > 0 || !!v.typed;
    /* two periods of one report, or of one of its sites. Months from the old history tabs have GMV only and are taken as they are */
    function pair(a, b, ty, site) {
      const only = filter(ty, site),
        old = b.m < TYPED,
        sum = (q) => {
          if (q.m >= TYPED) return C.range({ from: q.from, to: q.to, type: ty, sites: site ? [site] : [] });
          const r = rows[ty].find((z) => (z.site || null) === (site || null)),
            v = r && r.vals[months.indexOf(q.m)];
          return { n: v && v.typed ? 1 : 0, gmv: v ? v.gmv : 0, orders: null };
        };
      const p = sum(a),
        q = sum(b),
        x = extras(a.from, a.to, only),
        y = extras(b.from, b.to, only),
        as = (v) => ({ p: v, raw: v, bent: false, late: false, why: '' });
      return {
        p,
        q,
        x,
        y,
        hand: allByHand(only),
        gmv: old ? as(change(p.gmv, q.gmv)) : versus('gmv', p.gmv, q.gmv, x, y),
        orders: old ? as(null) : versus('orders', p.orders, q.orders, x, y),
      };
    }
    const cell = (cls, text, row, ty, col, m, v, title) =>
      h('td', Object.assign({ class: cls || null, 'data-type': ty, title }, fig(row, col, m, v)), text);
    /* on the phone the month in question comes first */
    const five = small ? ['c', 'cb', 'b', 'ba', 'a'] : ['a', 'b', 'ba', 'c', 'cb'],
      three = five.filter((k) => k.length < 2),
      ix = { a: 0, b: 1, c: 2 },
      key = { a: m1, b: m2, c: run ? A.from + '..' + end : m3 },
      nb = (t) => t.replace(/ /g, '\u00a0');
    const top = {
        a: F.mon(m1),
        b: F.mon(m2),
        ba: 'against ' + F.mon(m1),
        c: now.replace(/ (?=\S+$)/, '\u00a0'),
        cb: 'against ' + nb(was),
      },
      cls = (k, list) =>
        [k === list[0] ? 'bl' : '', k[0] === 'c' ? 'fairc' : '', k.length > 1 ? 'cg' : ''].filter(Boolean).join(' ');
    const csv = [
        [
          'Report',
          'Site',
          'Figure',
          F.month(m1),
          F.month(m2),
          open ? was + ' ' + m2.slice(0, 4) : null,
          now + ' ' + m3.slice(0, 4),
          F.mon(m2) + ' against ' + F.mon(m1) + ', %',
          now + ' against ' + was + ', %',
        ].filter((x) => x != null),
      ],
      remarks = [];
    const block = (ty, title, note) => {
      const overall = [],
        bySite = [];
      const line = (r) => {
        const site = r.kind === 'site' ? r.site : null,
          row = site || 'all',
          name = site ? site + ' ' + r.label : 'Total',
          only = filter(ty, site),
          late = pair(A, B, ty, site),
          early = pair(whole(m2), whole(m1), ty, site),
          hand = late.hand;
        /* the average order, and what it is without what bends it */
        const avg = r.vals.map((v, j) => {
          if (!v.orders || hand) return { v: null };
          const q = [whole(m1), whole(m2), A][j],
            e = extras(q.from, q.to, only),
            a = v.gmv / v.orders,
            f = (v.gmv - e.odd.gmv - e.dine.gmv) / (v.orders - e.odd.orders - e.dine.orders);
          return {
            v: a,
            f,
            bent: isFinite(f) && Math.abs(f / a - 1) >= 0.02,
            e,
          };
        });
        const chg = (k, X, m) => {
          const V = X[m],
            t = k === 'cb' ? was : F.mon(m1),
            title = hand
              ? BY_HAND
              : V.raw == null
                ? !X.p.n
                  ? null
                  : !X.q.n
                    ? 'No entries ' + during(t)
                    : X.q.orders == null
                      ? 'No orders kept for ' + t
                      : 'No sales ' + during(t)
                : V.bent
                  ? pct(V.p) + ' without ' + V.why
                  : null;
          return h(
            'td',
            { class: cls(k, five) + (V.bent && !hand ? ' star' : ''), title },
            hand || V.raw == null || !X.p.n ? '–' : pct(V.raw),
          );
        };
        const group = (m) =>
          five.map((k) => {
            if (k.length > 1) return chg(k, k === 'cb' ? late : early, m);
            const v = r.vals[ix[k]],
              w = has(v) ? v[m] : null;
            return cell(cls(k, five), w == null ? '–' : show(m, w), row, ty, key[k], m, w);
          });
        const means = three.map((k) => {
          const a = avg[ix[k]];
          return cell(
            cls(k, three) + (a.bent ? ' star' : ''),
            a.v == null ? '–' : F.money2(a.v),
            row,
            ty,
            key[k],
            'avg',
            a.v,
            hand ? BY_HAND : a.bent ? F.money2(a.f) + ' without ' + takenOut([a.e], a.e.dine.gmv) : null,
          );
        });
        /* the stars in words, below the table */
        const bent = (X) => !hand && (X.gmv.bent || X.orders.bent),
          mean = listOf(avg.map((a, j) => (a.bent ? F.money2(a.f) + ' in ' + F.mon(months[j]) : null)).filter(Boolean)),
          bends = avg.filter((a) => a.bent).map((a) => a.e),
          less = takenOut(
            bends,
            bends.some((e) => e.dine.gmv),
          ),
          front = ' for ' + F.mon(m3) + ' against ' + F.mon(m2),
          back = ' for ' + F.mon(m2) + ' against ' + F.mon(m1);
        if (site) {
          /* the changes and the average order can leave out different things: each stands behind the names of those */
          const left = (X) => takenOut([X.x, X.y], X.gmv.late || X.orders.late),
            t = new Map(),
            say = (names, what) => t.set(names, (t.get(names) || []).concat(what));
          if (bent(late)) say(left(late), bothOf(late) + front);
          if (bent(early)) say(left(early), bothOf(early) + back);
          if (mean) say(less, 'average order ' + mean);
          if (t.size)
            bySite.push(
              site + [...t].map(([names, what]) => ' without ' + names + ': ' + what.join(', ')).join(';') + '.',
            );
        } else {
          const why = bent(late) ? starText(late, A, B, only) : '',
            whyE = bent(early) ? starText(early, whole(m2), whole(m1), only) : '',
            once = why && why === whyE; // the same reason for both changes is told once
          if (why) overall.push(why + bothOf(late) + front + (once ? '; ' + bothOf(early) + back : '') + '.');
          if (whyE && !once) overall.push(whyE + bothOf(early) + back + '.');
          if (mean) overall.push('Average order without ' + less + ': ' + mean + '.'); // it can leave out more than what bends the changes
        }
        /* the same row for the export, changes in percent with one decimal */
        const per = (V) => (V.raw == null || hand ? '' : (100 * V.raw).toFixed(1).replace(/^-0\.0$/, '0.0')),
          put = (what, v, same, c1, c2) =>
            csv.push([title, name, what, v[0], v[1], open ? same : null, v[2], c1, c2].filter((x) => x != null)),
          of = (m) => r.vals.map((v) => (has(v) && v[m] != null ? v[m] : ''));
        put('GMV', of('gmv'), late.q.n ? late.q.gmv : '', per(early.gmv), per(late.gmv));
        put(
          'Orders',
          of('orders'),
          late.q.n && late.q.orders != null ? late.q.orders : '',
          per(early.orders),
          per(late.orders),
        );
        put(
          'Average order',
          avg.map((a) => (a.v == null ? '' : C.r2(a.v))),
          late.q.orders && !hand ? C.r2(late.q.gmv / late.q.orders) : '',
          '',
          '',
        );
        return h('tr', null, h('th', { scope: 'row' }, name), group('gmv'), group('orders'), means);
      };
      const [total, ...sites] = rows[ty],
        body = sites.filter((r) => r.vals.some(has)).map(line),
        last = line(total),
        text = overall.concat(bySite).join(' '),
        /* the report in the old Checker had this beside the orders of the retail brands */
        full = (r) => r.vals.slice(0, 2).every((v) => has(v) && v.orders != null),
        means =
          ty === 'CR' && full(total)
            ? 'Orders, average of ' +
              F.mon(m1) +
              ' and ' +
              F.mon(m2) +
              ': ' +
              sites
                .filter(full)
                .map((r) => r.site + ' ' + F.int((r.vals[0].orders + r.vals[1].orders) / 2))
                .join(', ') +
              '.'
            : '',
        /* months from the old history: the total of a site is the one typed there. It can hold more than the rows: licensees that had left, and at
         least one that is still here had no figure there */
        gone =
          ty === 'all'
            ? months
                .map((m, j) => [m, total.vals[j].gmv - rows.K[0].vals[j].gmv - rows.CR[0].vals[j].gmv])
                .filter(([m, v]) => m < TYPED && v >= 1)
            : [],
        left = gone.length
          ? listOf(gone.map(([m, v], j) => F.mon(m) + (j ? ' ' : ' holds ') + money(v))) +
            ' of licensees without a figure of their own in the old GMV Checker. That is in its site totals, but not in the two tables above.'
          : '',
        th = (list) =>
          list.map((k) => h('th', { scope: 'col', class: cls(k, list).replace(/ ?cg/, '') || null }, top[k]));
      if (text || means || left) remarks.push(title + ': ' + [text, means, left].filter(Boolean).join(' '));
      return h(
        'section',
        { class: 'card rep', 'aria-label': title },
        h('h2', null, title, note ? h('small', null, note) : null),
        h(
          'div',
          { class: 'rframe', 'data-scroll': title, tabindex: '0', role: 'region', 'aria-label': title + ', table' },
          h(
            'table',
            { class: 'rt' },
            h(
              'colgroup',
              null,
              h('col', { class: 'r0' }),
              five.concat(five, three).map((k, j) => h('col', { class: (j < 5 ? 'g' : j < 10 ? 'o' : 'm') + k })),
            ),
            h(
              'thead',
              null,
              h(
                'tr',
                { class: 'g1' },
                h('td'),
                [
                  ['GMV', 5],
                  ['Orders', 5],
                  ['Average order', 3],
                ].map(([x, n]) => h('th', { colspan: n, scope: 'colgroup' }, h('span', null, x))),
              ),
              h('tr', { class: 'g2' }, h('th', { scope: 'col' }, 'Site'), th(five), th(five), th(three)),
            ),
            h('tbody', null, body),
            h('tfoot', null, last),
          ),
        ),
        text || means || left
          ? h('p', { class: 'fn' }, [text && '* ' + text, means, left].filter(Boolean).join(' '))
          : null,
      );
    };
    const tile = (ty, label) => {
      const X = pair(A, B, ty),
        v = X.p;
      return h(
        'div',
        { class: 'card sum mo' },
        h('div', { class: 'cap' }, label + ', ' + (open ? now : F.month(m3))),
        h(
          'div',
          { class: 'v' },
          h('span', Object.assign({ 'data-type': ty }, fig('all', key.c, 'gmv', v.gmv)), money(v.gmv)),
          h(
            'small',
            Object.assign({ 'data-type': ty }, fig('all', key.c, 'orders', v.orders)),
            plural(v.orders, 'order', 'orders'),
          ),
        ),
        h(
          'div',
          { class: 's' },
          versusText(X.gmv, open ? was : F.month(m2)).map((t) => h('div', null, t)),
        ),
      );
    };
    const body = [
      block('K', 'Kitchens', 'licensees with a kitchen'),
      block('CR', 'CloudRetail', 'retail brands without a kitchen'),
      block('all', 'Kitchens and CloudRetail together', ''),
    ];
    const file = () => [
      csvName('monthly', '', null, m1, m3),
      csv
        .concat(
          remarks.length || run
            ? [
                [
                  'Note: ' +
                    (run ? [F.dayY(LAST) + ': ' + runText() + ', so the report runs to ' + dm(end) + '.'] : [])
                      .concat(remarks)
                      .join(' '),
                ],
              ]
            : [],
        )
        .map(csvLine)
        .join('\n'),
    ];
    return [
      h(
        'div',
        { class: 'band' },
        h(
          'div',
          { class: 'wrap lead' },
          h(
            'div',
            { class: 'txt' },
            h('h1', null, 'Monthly report'),
            h(
              'p',
              null,
              F.month(m1) + ' to ' + F.month(m3) + '. ',
              open
                ? F.mon(m3) +
                    ' runs to the ' +
                    nth(+end.slice(8)) +
                    (run ? ', the last finished day' : ' only') +
                    ', so it is compared with ' +
                    was +
                    '. '
                : null,
              m1 < TYPED
                ? (m2 < TYPED ? F.mon(m1) + ' and ' + F.mon(m2) + ' come' : F.mon(m1) + ' comes') +
                    ' from the old GMV Checker, which kept GMV only. '
                : null,
              run ? runNote() : null,
              h('span', { class: 'swipe' }, 'Swipe a table for the orders and the average order.'),
            ),
          ),
          h(
            'div',
            { class: 'ctl' },
            h('button', { class: 'dbtn', 'data-k': 'print', on: { click: () => print() } }, ic('print', 16), 'Print'),
            h(
              'button',
              { class: 'dbtn', 'data-k': 'export', on: { click: () => save(...file()) } },
              ic('down', 16),
              'Export CSV',
            ),
          ),
        ),
      ),
      h(
        'div',
        { class: 'wrap strad' },
        h('div', { class: 'cards' }, tile('all', 'All'), tile('K', 'Kitchens'), tile('CR', 'CloudRetail')),
      ),
      h('div', { class: 'wrap' }, body),
      foot(),
    ];
  }

  /* ---------- licensees ---------- */
  function licensees(s) {
    return s.lic == null ? everyMonth(s) : oneLicensee(s, C.lic[s.lic]);
  }
  function nameCheck() {
    const odd = C.issues(maxD(C.addDays(LAST, -29), FIRST), LAST).filter((x) => x.kind === 'unmapped');
    return odd.length
      ? h(
          'p',
          null,
          h(
            'b',
            null,
            plural(odd.length, 'entry', 'entries') +
              ' of the last 30 days ' +
              (odd.length === 1 ? 'has' : 'have') +
              ' a name that is not in the licensee list',
          ),
          ': ' + [...new Set(odd.map((x) => x.lic.name))].join(', ') + '. ',
          RUN ? runNote() : null,
        )
      : h(
          'p',
          { class: 'chk' },
          ic('check', 16),
          h(
            'span',
            null,
            'Every name of the last 30 days is in the licensee list. ',
            RUN ? runNote() : null,
          ),
        );
  }
  function everyMonth(s) {
    const T = finished(() =>
        byName(
          C.table({ by: 'month', from: '2024-11-01', to: lastDone(), type: s.type, sites: s.site, left: !!s.left }),
          s.q,
        ),
      ),
      M = T.cols,
      end = lastDone(),
      last = M[M.length - 1].key,
      cut = RUN && end < C.monthEnd(last),
      colOf = (k) => (cut && k === last ? k + '-01..' + end : k);
    const spans = [];
    M.forEach((c) => {
      const y = c.key.slice(0, 4);
      if (spans.length && spans[spans.length - 1][0] === y) spans[spans.length - 1][1]++;
      else spans.push([y, 1]);
    });
    const body = h(
      'tbody',
      null,
      T.rows.map((r) => {
        const blank = r.kind === 'site' && r.named,
          tr = h('tr', { class: r.kind === 'site' ? 'h' : r.kind === 'total' ? 'tot' : null }, rowHead(r));
        M.forEach((c, j) => {
          const v = r.vals[j],
            no = blank || !(v.typed || v.n);
          tr.append(
            td(
              'mo' + (c.key.slice(5) === '01' ? ' mb' : '') + (c.key < TYPED ? ' ty' : ''),
              no ? '' : F.int(v.gmv),
              blank ? null : rowKey(r),
              colOf(c.key),
              'gmv',
              no ? null : v.gmv,
            ),
          );
        });
        return tr;
      }),
    );
    const note = s.q
      ? 'Before Apr 2026 the figures are the ones typed in the old GMV Checker. Licensees that had left were taken out of them.'
      : s.type === 'all'
        ? 'Before Apr 2026 the site totals are the ones typed in the old GMV Checker. They can be higher than the rows together, for example because licensees that had left were taken out of the rows.'
        : 'Before Apr 2026 the totals add up the rows. Licensees that had left were taken out of the old GMV Checker, so they are not in them.';
    return [
      h(
        'div',
        { class: 'band' },
        h(
          'div',
          { class: 'wrap lead' },
          h(
            'div',
            { class: 'txt' },
            h('h1', null, 'Licensees'),
            M.length > PAPER.months
              ? h('p', { class: 'pap' }, 'This sheet shows ' + F.month(M[M.length - PAPER.months].key) + ' to ' + F.month(last) + ' only.')
              : null,
            nameCheck(),
          ),
        ),
      ),
      h(
        'div',
        { class: 'wrap strad months' },
        h(
          'section',
          { class: 'card', 'aria-label': 'GMV per month since November 2024' },
          tools(
            () => [
              csvName('months', 'gmv', s, M[0].key, last),
              csvTable(
                T,
                'gmv',
                [note].concat(
                  end < C.monthEnd(last) ? [F.month(last) + ' runs to ' + dm(end) + '.'] : [],
                  leftNote(T, s, FIRST, end),
                ),
              ),
            ],
            null,
            'GMV per month since Nov 2024, $',
          ),
          h(
            'div',
            {
              class: 'frame hue-gmv',
              'data-scroll': 'months',
              'data-end': last,
              tabindex: '0',
              role: 'region',
              'aria-label': 'GMV per month',
            },
            h(
              'table',
              { class: 'gt mt', style: `--n:${M.length}` },
              h(
                'colgroup',
                null,
                h('col', { class: 'a' }),
                M.map(() => h('col', { class: 'd' })),
              ),
              h(
                'thead',
                null,
                h(
                  'tr',
                  { class: 'm' },
                  h('td', { class: 'st1' }),
                  spans.map(([y, n]) =>
                    h(
                      'th',
                      { colspan: n, class: 'mb', scope: 'colgroup', style: `width:calc(var(--dw)*${n})` },
                      h('span', { class: 'ml' }, y),
                    ),
                  ),
                ),
                h(
                  'tr',
                  { class: 'd' },
                  h('th', { class: 'st1', scope: 'col' }, 'Licensee'),
                  M.map((c) =>
                    h(
                      'th',
                      { scope: 'col', class: (c.key.slice(5) === '01' ? 'mb' : '') + (c.to > end ? ' now' : '') },
                      h('b', null, c.label),
                      c.to > end ? 'to ' + +end.slice(8) : '',
                    ),
                  ),
                ),
              ),
              body,
            ),
          ),
          h('p', { class: 'note' }, note + ' Blank:\u00a0no\u00a0figure.'),
        ),
      ),
      foot(),
    ];
  }
  function barPath(x, y, w, hh, r) {
    r = Math.min(r, hh, w / 2);
    return `M${x} ${y + hh}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + hh}Z`;
  }
  function niceTop(v) {
    if (!(v > 0)) return { top: 1, step: 1 };
    const raw = v / 3,
      p = 10 ** Math.floor(Math.log10(raw)),
      step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw);
    return { top: Math.ceil(v / step) * step, step };
  }
  const axMoney = (v) =>
    v >= 1e6 ? '$' + v / 1e6 + 'M' : v >= 1e4 ? '$' + v / 1e3 + 'k' : '$' + v.toLocaleString('en-SG');
  /* The figures over the bars. bars: [middle, top, text], each bw wide, without a text where no figure is wanted. They are drawn after all bars
   and lines, so that nothing hides a part of them. Each stands right over its own bar; of two that would touch each other the one over the
   higher bar goes up, one line at most. A figure without such a place is left out, and so is one that would lie on a higher bar beside its
   own, over more than the edge, or over one whose own figure found no place: there it would be read as that bar's. A press on the bar
   still tells it. The scale left of L is kept clear. up: how far they then reach over the top of the chart. link: a finger is wider than a
   day, so on a figure it opens the day of that figure; a mouse goes through to the day below. behind: does a line from x1 to x2 at the
   height y touch a figure, or end so near before it that it is read as a minus sign */
  function overBars(L, bw, bars) {
    const without = new Set();
    let set, unclear;
    do {
      set = [];
      bars
        .filter((b) => b[2] && !without.has(b))
        .sort((a, b) => b[1] - a[1])
        .forEach((bar) => {
          const [middle, top, text, link] = bar;
          const half = 3.65 * text.length - (text.includes('.') ? 2 : 0),
            x = Math.max(middle, L - 6 + half),
            on = (y) => set.filter((f) => Math.abs(f.x - x) < f.half + half + 2 && Math.abs(f.y - y) < 11),
            own = top - 5,
            y = Math.min(own, ...on(own).map((f) => f.y - 12)),
            beside = bars.some((b) => b[0] !== middle && Math.abs(b[0] - x) < half + bw / 3 && b[1] < own + 2.5);
          if (own - y < 13 && !on(y).length && !beside) set.push({ x, y, half, top, text, link, bar });
        });
      unclear = set.find((f) =>
        bars.some(
          (b) =>
            b[2] &&
            b[2] !== f.text &&
            b[1] < f.top &&
            Math.abs(b[0] - f.x) < f.half + bw / 3 &&
            !set.some((g) => g.bar === b),
        ),
      );
      if (unclear) without.add(unclear.bar);
    } while (unclear); // each turn leaves one out: it comes to an end
    return {
      up: Math.max(0, ...set.map((f) => 9 - f.y)),
      behind: (x1, x2, y) =>
        set.some((f) => x1 < f.x + f.half + 2 && x2 > f.x - f.half - 5 && Math.abs(f.y - 4 - y) < 8),
      el: sv(
        'g',
        { class: 'over', 'aria-hidden': 'true' },
        set.map((f) => {
          const at = { x: f.x, y: f.y, 'text-anchor': 'middle', style: 'fill:var(--ink);font-weight:600' };
          return f.link ? sv('a', f.link, sv('text', at, f.text)) : sv('text', at, f.text);
        }),
      ),
    };
  }
  /* GMV per month since Nov 2024 */
  function monthChart(l, w) {
    const H = C.history(l.i),
      small = w < 560,
      L = 46,
      B = 34,
      hh = 210,
      Tp = small ? 24 : 30, // above the highest bar: its figure, and over that the two captions
      pw = w - L,
      ph = hh - B - Tp,
      slot = pw / H.length,
      bw = Math.min(24, slot - (small ? 2 : 8)),
      { top, step } = niceTop(Math.max(0, ...H.map((x) => x.gmv || 0))),
      y = (v) => Tp + ph * (1 - v / top),
      X = (j) => L + j * slot + (slot - bw) / 2,
      end = waits(l) ? lastDone() : LAST;
    const cut = H.findIndex((x) => x.src === 'records'),
      last = H.length - 1,
      peak = H.reduce((b, x, j) => (x.gmv != null && (b < 0 || x.gmv > H[b].gmv) ? j : b), -1),
      over = [],
      g = [];
    const lead = H.findIndex((x) => x.gmv != null),
      room = Math.min(lead, cut) * slot,
      told = room > 140,
      born = lead > 0 && l.first > FIRST && C.monthOf(l.first) === H[lead].m;
    for (let v = 0; v <= top + 1e-6; v += step)
      g.push(
        sv('line', { x1: L, x2: w, y1: y(v), y2: y(v), stroke: v ? '#ECEAE5' : '#C9C6BE', 'stroke-width': 1 }),
        sv('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, axMoney(v)),
      );
    g.push(
      sv('line', {
        x1: L + cut * slot,
        x2: L + cut * slot,
        y1: small ? 6 : 3,
        y2: Tp + ph,
        stroke: '#C9C6BE',
        'stroke-width': 1,
      }),
    );
    if (!small && !phone.matches)
      // otherwise the heading above the chart says it
      g.push(
        sv('text', { x: L + cut * slot - 8, y: 11, 'text-anchor': 'end' }, 'copied from the old GMV Checker'),
        sv('text', { x: L + cut * slot + 8, y: 11 }, 'added up from entries'),
      );
    if (told)
      g.push(
        sv(
          'text',
          { x: L + room / 2, y: Tp + ph - 12, 'text-anchor': 'middle' },
          born
            ? 'Before its first entry' + (room > 240 ? ' on ' + F.dayY(l.first) : '')
            : 'No figure before ' + F.month(H[lead].m),
        ),
      );
    H.forEach((x, j) => {
      const open = C.monthEnd(x.m) > end,
        kids = [],
        lab = F.mon(x.m),
        yr = j === 0 || x.m.slice(5) === '01';
      if (x.gmv == null)
        (told && j < lead) ||
          kids.push(
            sv('text', { class: 'gap', x: L + (j + 0.5) * slot, y: Tp + ph - 5, 'text-anchor': 'middle' }, '–'),
          );
      // a gap is not a zero
      else {
        const by = y(x.gmv),
          bh = Math.max(1.5, Tp + ph - by);
        kids.push(
          sv('path', {
            class: 'bar',
            d: barPath(X(j), Tp + ph - bh, bw, bh, 4),
            fill: x.src === 'typed' ? 'var(--s2)' : open ? 'var(--t2)' : 'var(--s4)',
            stroke: open && x.gmv ? 'var(--s4)' : null,
            'stroke-width': open && x.gmv ? 1.5 : null,
          }),
        );
        over.push([L + (j + 0.5) * slot, Tp + ph - bh, !small && (j === peak || j === last - 1) ? F.k(x.gmv) : '']);
      }
      if (slot >= 25 || j % 3 === 2)
        kids.push(sv('text', { x: L + (j + 0.5) * slot, y: hh - B + 15, 'text-anchor': 'middle' }, lab));
      if (yr && !(small && !j))
        kids.push(
          sv(
            'text',
            { x: L + j * slot + (small ? 0 : 6), y: hh - 4, style: 'font-weight:600;fill:var(--ink)' },
            x.m.slice(0, 4),
          ),
        );
      kids.push(sv('rect', { class: 'hit', x: L + j * slot, y: 0, width: slot, height: hh }));
      g.push(
        sv(
          'g',
          {
            class: 'b',
            tt: () =>
              [
                ln('a', F.month(x.m) + (open && C.monthOf(end) === x.m ? ', to ' + dm(end) : '')),
                ln('v', x.gmv == null ? 'No figure' : F.money2(x.gmv)),
                x.src === 'records'
                  ? ln(
                      'a',
                      x.n ? plural(x.orders, 'order', 'orders') + ', ' + plural(x.n, 'entry', 'entries') : 'No entries',
                    )
                  : x.gmv != null && ln('a', 'Copied from the old GMV Checker'),
              ].filter(Boolean),
          },
          kids,
        ),
      );
    });
    return sv(
      'svg',
      {
        class: 'chart hue-gmv',
        viewBox: `0 0 ${w} ${hh}`,
        width: w,
        height: hh,
        role: 'img',
        'aria-label': 'GMV per month since November 2024; the same figures are in the table below',
      },
      g,
      overBars(L, bw, over).el,
    );
  }
  function monthTable(l, w) {
    const H = C.history(l.i),
      years = [...new Set(H.map((x) => x.m.slice(0, 4)))],
      by = Object.fromEntries(H.map((x) => [x.m, x])),
      mm = Array.from({ length: 12 }, (x, j) => String(j + 1).padStart(2, '0'));
    const cell = (yy, k) => {
      const x = by[yy + '-' + k];
      return x
        ? h(
            'td',
            Object.assign(
              { class: x.gmv == null ? 'no' : x.src === 'typed' ? 'ty' : null },
              fig(l.name, x.m, 'gmv', x.gmv),
            ),
            x.gmv == null ? '–' : F.int(x.gmv),
          )
        : h('td');
    };
    const grid = (cols, rows, colT, rowT, at) =>
      h(
        'table',
        { class: 'yt' + (cols.length > 3 && w < 700 ? ' tight' : '') },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            h('td', { class: 'y0' }),
            cols.map((c) => h('th', { scope: 'col' }, colT(c))),
          ),
        ),
        h(
          'tbody',
          null,
          rows.map((r) =>
            h(
              'tr',
              null,
              h('th', { scope: 'row' }, rowT(r)),
              cols.map((c) => at(c, r)),
            ),
          ),
        ),
      );
    const mon = (k) => F.mon('2026-' + k),
      same = (x) => x;
    return w < 640 ? grid(years, mm, same, mon, cell) : grid(mm, years, mon, same, (k, yy) => cell(yy, k));
  }
  /* the last thirty days, one column each, against the usual day */
  function dayChart(l, d, w) {
    const from = maxD(C.addDays(d, -29), FIRST),
      days = C.cols('day', from, d).map((c) => c.key),
      cells = days.map((x) => stateOf(l, x)),
      u = usual(l, 'gmv', d),
      small = w < 560,
      L = 46,
      hh = 176,
      Tp = 14,
      B = 44,
      pw = w - L,
      ph = hh - B - Tp,
      slot = pw / days.length,
      bw = Math.min(24, slot - (small ? 2 : 8)),
      { top, step } = niceTop(Math.max(u || 0, ...cells.map((x) => (x.c ? x.c.gmv : 0)))),
      y = (v) => Tp + ph * (1 - v / top),
      first = (j) => !!days[j] && days[j].slice(8) === '01',
      turn = days.findIndex((x, j) => j && first(j)),
      /* on a phone every fifth day has its number. One that would stand over the name of the next month goes to the first of that month */
      numbered = (j) => !small || (j % 5 === 4 ? !first(j + 1) && !first(j + 2) : first(j) && j > 4 && j % 5 < 2),
      /* the name of a month stands below its first day in view, unless the next name begins there */
      named = (j) => first(j) || (!j && (turn < 0 || turn * slot > 26)),
      g = [];
    /* a figure for the days to look at, and for every day of who is typed in by hand */
    const { up, el, behind } = overBars(
      L,
      bw,
      cells.flatMap(({ c, look }, j) =>
        c && c.gmv > 0
          ? [
              [
                L + (j + 0.5) * slot,
                Math.min(y(c.gmv), Tp + ph - 1.5),
                look || l.irregular ? F.k(c.gmv) : '',
                { href: url(entry(l.i, days[j])), 'data-k': 'd' + days[j], tabindex: -1 },
              ],
            ]
          : [],
      ),
    );
    for (let v = 0; v <= top + 1e-6; v += step)
      g.push(
        sv('line', { x1: L, x2: w, y1: y(v), y2: y(v), stroke: v ? '#ECEAE5' : '#C9C6BE', 'stroke-width': 1 }),
        sv('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, axMoney(v)),
      );
    days.forEach((x, j) => {
      const st = cells[j],
        cx = L + (j + 0.5) * slot,
        kids = [];
      if (st.c && st.c.gmv > 0) {
        const bh = Math.max(1.5, Tp + ph - y(st.c.gmv));
        kids.push(sv('path', { class: 'bar', d: barPath(cx - bw / 2, Tp + ph - bh, bw, bh, 4), fill: 'var(--s4)' }));
      }
      const ey = Tp + ph + 6,
        ew = Math.min(14, bw);
      kids.push(
        st.k === 'none'
          ? null
          : st.k === 'wait'
            ? sv('rect', {
                x: cx - ew / 2,
                y: ey,
                width: ew,
                height: 9,
                rx: 2.5,
                fill: 'none',
                stroke: '#A7ABB3',
                'stroke-width': 1.5,
              })
            : st.k === 'off'
              ? sv('rect', { x: cx - ew / 2, y: ey + 3, width: ew, height: 3, rx: 1, fill: '#97BFE4' })
              : sv('rect', {
                  x: cx - ew / 2,
                  y: ey,
                  width: ew,
                  height: 9,
                  rx: 2.5,
                  fill:
                    st.k === 'miss'
                      ? 'var(--red)'
                      : st.k === 'dup'
                        ? 'var(--ink)'
                        : st.k === 'zero'
                          ? '#D3E4F4'
                          : '#79AADA',
                }),
      );
      if (st.k === 'miss')
        kids.push(
          sv('path', {
            d: `M${cx - 2} ${ey + 2.5}l4 4m0 -4l-4 4`,
            stroke: '#fff',
            'stroke-width': 1.5,
            'stroke-linecap': 'round',
          }),
        );
      if (st.look)
        kids.push(
          sv('rect', {
            x: cx - ew / 2 - 2,
            y: ey - 2,
            width: ew + 4,
            height: 13,
            rx: 4,
            fill: 'none',
            stroke: 'var(--amber-mark)',
            'stroke-width': 2,
          }),
        );
      if (numbered(j))
        kids.push(
          sv(
            'text',
            {
              x: cx,
              y: hh - 12,
              'text-anchor': 'middle',
              style: x === d ? 'font-weight:700;fill:var(--ink)' : C.dow(x) % 6 === 0 ? 'fill:var(--ink-3)' : null,
            },
            +x.slice(8),
          ),
        );
      if (named(j))
        kids.push(
          sv('text', { x: cx, y: hh, 'text-anchor': 'middle', style: 'fill:var(--ink);font-weight:600' }, F.mon(x)),
        );
      kids.push(
        sv('rect', {
          class: 'hit',
          x: L + j * slot,
          y: -up,
          width: slot,
          height: hh + up,
          'data-i': l.i,
          'data-col': x,
        }),
      );
      g.push(
        st.k === 'none'
          ? sv('g', { class: 'b' }, kids)
          : sv(
              'a',
              {
                href: url(entry(l.i, x)),
                'data-k': 'd' + x,
                'aria-label': wdm(x) + ', ' + (st.c ? money(st.c.gmv) : noEntry(l, x, st.k)),
              },
              kids,
            ),
      );
    });
    /* the usual day, dash by dash: without those behind a figure, where a piece of one between two digits is read as a point */
    if (u) {
      let dashes = '';
      for (let x = L; x < w; x += 10) if (!behind(x, x + 6, y(u))) dashes += `M${x} ${y(u)}H${Math.min(x + 6, w)}`;
      g.push(
        sv('path', {
          class: 'usual',
          d: dashes,
          stroke: 'var(--ink-3)',
          'stroke-width': 1.5,
          'pointer-events': 'none',
        }),
      );
    }
    return sv(
      'svg',
      {
        class: 'chart hue-gmv',
        viewBox: `0 ${-up} ${w} ${hh + up}`,
        width: w,
        height: hh + up,
        role: 'group',
        'aria-label': 'GMV per day, last 30 days',
      },
      g,
      el,
    );
  }
  function oneLicensee(s, l) {
    /* while tonight's entry is still to come, the month runs to the last finished day */
    const out = s.date === LAST && waits(l),
      d = out ? lastDone() : s.date,
      mon = C.monthOf(d),
      m1 = mon + '-01',
      pm = C.addMonths(mon, -1),
      p1 = pm + '-01',
      pEnd = minD(C.addDays(p1, +d.slice(8) - 1), C.monthEnd(pm)),
      pp = C.addMonths(pm, -1),
      gone = !C.isCurrent(l),
      mine = (x) => x.i === l.i,
      u = usual(l, 'gmv', s.date),
      shows = new Set(C.cols('day', maxD(C.addDays(s.date, -29), FIRST), s.date).map((c) => stateOf(l, c.key).k)); // what the last thirty days hold
    const H = C.history(l.i),
      old = H.find((x) => x.gmv != null && x.src === 'typed'),
      R = (from, to) => Object.assign(C.range({ from, to, licensee: l.i }), extras(from, to, mine)),
      full = (m) => {
        const x = m < TYPED && H.find((y) => y.m === m);
        return x ? { n: x.gmv == null ? 0 : 1, gmv: x.gmv, typed: true } : R(m + '-01', C.monthEnd(m));
      };
    const now = R(m1, d),
      same = R(p1, pEnd),
      prev = full(pm),
      prev2 = full(pp);
    let due = 0,
      got = 0,
      paused = 0;
    for (let x = m1; x <= d; x = C.addDays(x, 1))
      if (C.expected(l, x)) {
        due++;
        if (C.cell(l.i, x)) got++;
      } else if (l.first < x && x < l.last) paused++;
    const W = onPaper ? 1031 : innerWidth; // the width of the sheet, see css/checker.css
    const w = phone.matches ? W - 64 : W <= 980 ? W - 80 : Math.min(1360, W - 56) - (W <= 1180 ? 260 : 320) - 16 - 40;
    const any = R(maxD(C.addDays(s.date, -29), FIRST), s.date).n > 0;
    const items = runs(C.issues(LOOK, d).filter((x) => x.lic.i === l.i && isOpen(x))).sort((a, b) =>
        a.date < b.date ? 1 : -1,
      ),
      said = reasonsIn(l, FIRST, s.date);
    /* a, b: two periods, a in month m. t: the name of b */
    const against = (a, b, t, m) => {
      if (!a.n) return ['no entries'];
      if (!b.n) return ['no entries ' + during(t)];
      if (l.irregular) return [money(b.gmv) + ' ' + during(t)];
      if (!b.gmv) return ['no sales ' + during(t)];
      if (a.typed || b.typed) return [[h('b', null, pct(change(a.gmv, b.gmv))), ' against ' + t]];
      const V = versus('gmv', a.gmv, b.gmv, a, b),
        others = () => dineIn(m + '-01', C.monthEnd(m), (x) => x.site === l.site).length; // somebody at the site has it: it was entered
      return (V.p == null ? ['only dine-in ' + during(t)] : versusText(V, t)).concat(
        V.late && !a.dine.gmv && !gone && !others() ? ['dine-in for ' + F.mon(m) + ' is not in yet'] : [],
      );
    };
    const num = (label, m, v, col, sub) =>
        h(
          'div',
          null,
          h('div', { class: 'cap' }, label),
          h('div', Object.assign({ class: 'v' }, fig(l.name, col, m, v)), show(m, v)),
          h(
            'div',
            { class: 's' },
            sub.map((t) => h('div', null, t)),
          ),
        ),
      col = monthCol(mon, out ? d : s.date),
      days = span(m1, d);
    const inSub = l.irregular
      ? 'typed in now and then'
      : gone && l.last < d
        ? 'left on ' + dm(l.last) + (got < due ? ', ' + (due - got) + ' of ' + due + ' days missing' : '')
        : !due
          ? 'none due'
          : got < due
            ? due - got + ' of ' + due + ' days missing'
            : 'every day is in' + (paused ? ', except in a pause' : '');
    const ls = C.lic.filter((x) => known(x) && (s.left || C.isCurrent(x) || x.i === l.i) && (!s.q || matches(x, s.q)));
    return [
      h(
        'div',
        { class: 'band' },
        h(
          'div',
          { class: 'wrap lead' },
          h(
            'div',
            { class: 'txt' },
            h('h1', null, l.brand),
            h(
              'p',
              null,
              C.siteName[l.site] +
                ' (' +
                l.site +
                '), ' +
                unitName(l) +
                '. ' +
                (!l.first
                  ? 'Left before Apr 2026: only its monthly figures were kept'
                  : gone
                    ? 'Left, last entry ' + F.dayY(l.last)
                    : old
                      ? 'Entries since ' + F.dayY(maxD(l.first, FIRST)) + ', monthly figures since ' + F.month(old.m)
                      : 'First entry ' + F.dayY(l.first)) +
                (l.h24 ? '. Open 24 hours' : '') +
                (l.inMap || gone ? '' : '. This name is not in the licensee list') +
                '. ',
              RUN && s.date === LAST
                ? runNote(l.irregular || gone ? '' : out ? ', this one not yet' : ', this one is in')
                : null,
            ),
          ),
          h(
            'div',
            { class: 'ctl' },
            h(
              'a',
              { class: 'dbtn', href: url(Object.assign({}, SHUT, { lic: null, q: '' })), 'data-k': 'allm' },
              'All licensees by month',
            ),
          ),
        ),
      ),
      h(
        'div',
        { class: 'wrap strad lcols' },
        h(
          'nav',
          { class: 'card lside', 'aria-label': 'Licensees' },
          h('div', { class: 'tools' }, nameFilter(), leftToggle()),
          h(
            'div',
            { class: 'llist', 'data-scroll': 'llist' },
            SITES.concat(C.sites.filter((x) => !SITES.includes(x) && s.left)).map((x) => {
              const g = ls.filter((y) => y.site === x.id);
              return g.length
                ? [
                    h('h3', null, x.id + ' ' + x.name),
                    g.map((y) =>
                      h(
                        'a',
                        {
                          href: url(Object.assign({}, SHUT, { lic: y.i })),
                          'aria-current': y.i === l.i ? 'true' : null,
                          title: y.name,
                          'data-k': 'l' + y.name,
                          class: C.isCurrent(y) ? null : 'old',
                        },
                        h('span', { class: 'unit' }, unitOf(y)),
                        h('span', { class: 'el' }, y.brand),
                        C.isCurrent(y)
                          ? null
                          : h(
                              'span',
                              {
                                class: 'gone',
                                title: y.last ? 'Left, last entry on ' + F.dayY(y.last) : 'Left before Apr 2026',
                              },
                              'left',
                            ),
                      ),
                    ),
                  ]
                : null;
            }),
            ls.length ? null : h('p', { class: 'mute', style: 'padding:12px 10px' }, 'No licensee found'),
          ),
        ),
        h(
          'div',
          { class: 'card' },
          h(
            'div',
            { class: 'blk' },
            h(
              'div',
              { class: 'nums' },
              num('GMV, ' + days, 'gmv', now.n ? now.gmv : null, col, against(now, same, span(p1, pEnd), mon)),
              num('GMV, ' + F.month(pm), 'gmv', prev.n ? prev.gmv : null, pm, against(prev, prev2, F.mon(pp), pm)),
              num('Orders, ' + days, 'orders', now.n ? now.orders : null, col, [
                l.irregular && now.n
                  ? h('span', { title: BY_HAND }, 'typed in by hand, no average')
                  : now.avg != null
                    ? F.money2(now.avg) + ' per order'
                    : !now.n
                      ? 'no entries'
                      : gone
                        ? 'no sales in ' + F.mon(mon)
                        : 'no sales yet',
              ]),
              num('Entries, ' + days, 'n', now.n, col, [inSub]),
            ),
          ),
          h(
            'div',
            { class: 'blk' },
            h(
              'div',
              { class: 'hd' },
              h('h2', null, 'GMV per month'),
              h(
                'span',
                { class: 'n' },
                'Nov 2024 to ' +
                  F.dayY(waits(l) ? lastDone() : LAST) +
                  (phone.matches ? '. Left of the line: copied from the old GMV Checker' : ''),
              ),
            ),
            monthChart(l, w),
            monthTable(l, w),
          ),
          h(
            'div',
            { class: 'blk' },
            h(
              'div',
              { class: 'hd' },
              h('h2', null, 'Last 30 days'),
              any &&
                h(
                  'span',
                  { class: 'n' },
                  'GMV per day' +
                    (u
                      ? ', dashed line: its usual day in the week of ' + dm(C.weekStart(s.date)) + ', ' + money(u)
                      : '') +
                    '. Boxes: the entry is in; pale: no sales, thin: not operated' +
                    (shows.has('miss') ? ', red with a cross: missing' : '') +
                    (shows.has('dup') ? ', black: entered twice' : '') +
                    (shows.has('wait') ? ', hollow: not in yet' : ''),
                ),
            ),
            any
              ? dayChart(l, s.date, w)
              : h(
                  'p',
                  { class: 'kv' },
                  'No entries in these 30 days' + (l.last ? '. The last one was on ' + F.dayY(l.last) : ''),
                ),
          ),
          h(
            'div',
            { class: 'blk' },
            h(
              'div',
              { class: 'hd' },
              h('h2', null, 'Needs a look'),
              h('span', { class: 'n' }, 'since ' + F.dayY(LOOK)),
            ),
            items.length
              ? h(
                  'ul',
                  { class: 'fl' },
                  items.map((x) =>
                    h(
                      'li',
                      null,
                      h(
                        'a',
                        { href: url(entry(l.i, x.date)), 'data-k': 'f' + x.date },
                        h(
                          'i',
                          {
                            class: 'c ' + (x.kind === 'missing' ? 'miss' : x.kind === 'dup' ? 'dup' : 'look l3 hue-n'),
                          },
                          x.kind === 'dup' ? x.recs.length : null,
                        ),
                        h('span', null, wdm(x.date)),
                        h('span', null, x.text),
                      ),
                    ),
                  ),
                )
              : d < C.lookFrom
                ? null
                : h('p', { class: 'kv' }, 'Nothing to look at'),
            d < C.lookFrom || LOOK < C.lookFrom ? h('p', { class: 'kv end' }, lookEnd()) : null,
          ),
          said.length
            ? h(
                'div',
                { class: 'blk' },
                h('div', { class: 'hd' }, h('h2', null, 'Checked')),
                h(
                  'ul',
                  { class: 'fl' },
                  said.map((x) =>
                    h(
                      'li',
                      null,
                      h(
                        'a',
                        { href: url(entry(l.i, x.date)), 'data-k': 'c' + markKey(x) },
                        h('i', { class: 'c said l3 hue-n' }),
                        h('span', null, wdm(x.date)),
                        h('span', null, reasonText(l, x) + writtenBy(x)),
                      ),
                    ),
                  ),
                ),
              )
            : null,
        ),
      ),
      foot(),
    ];
  }

  /* ---------- draw ---------- */
  const VIEW = { overview, daily, weekly, monthly, licensees };
  const USES = {
    overview: ['date', 'metric', 'type', 'site'],
    daily: ['date', 'metric', 'type', 'site', 'left', 'span', 'from', 'to', 'q'],
    weekly: ['date', 'metric', 'type', 'site', 'left', 'q'],
    monthly: ['date'],
    licensees: ['date', 'type', 'site', 'left', 'q', 'lic'],
  };
  let shown = '', // the page and what it depends on, as last drawn
    page = '',
    loaded = false, // something has been drawn
    outdated = false; // something changed while the app showed another view
  function render(force) {
    S = parse();
    RUN = roundNow(
      S.page === 'overview'
        ? atSites(S)
        : S.page === 'monthly' || (S.page === 'licensees' && S.lic != null)
          ? () => true
          : pick(S),
    );
    const key = S.page + JSON.stringify(USES[S.page].map((k) => S[k])) + phone.matches;
    if (!loaded) showFrame(true);
    paintMast();
    untip();
    if (force === true || key !== shown) draw(key);
    panel(S);
    loaded = true;
    outdated = false;
  }
  const visible = () => !!host && !host.classList.contains('hidden');
  const redraw = () => {
    if (visible()) render(true);
    else outdated = true;
  };
  /* Puts the new page in the place of the old one, but leaves alone the box in which somebody is typing (`held`, for which
   keep() gave the new page a stand-in): taken out and put back, it would make a phone close its keyboard */
  function swap(old, now) {
    const a = [...old.childNodes].find((x) => x.contains(held)),
      b = [...now.childNodes].find((x) => x.contains(standIn));
    if (!a || !b || (a === held) !== (b === standIn)) return false;
    if (a !== held) {
      if (a.tagName !== b.tagName || !swap(a, b)) return false;
      [...a.attributes].forEach((x) => b.hasAttribute(x.name) || a.removeAttribute(x.name));
      [...b.attributes].forEach((x) => a.setAttribute(x.name, x.value));
    }
    const kids = [...now.childNodes],
      i = kids.indexOf(b);
    [...old.childNodes].forEach((x) => x === a || x.remove());
    a.before(...kids.slice(0, i));
    a.after(...kids.slice(i + 1));
    return true;
  }
  /* new content for a part of the page */
  function fill(part, make) {
    held = Object.values(kept).find((e) => part.contains(e) && e.contains(root.activeElement)) || null;
    const now = h(part.localName, null, make());
    if (!held || !swap(part, now)) {
      if (held && now.contains(standIn)) standIn.replaceWith(held);
      part.replaceChildren(...now.childNodes);
    }
    held = null;
  }
  function draw(key) {
    const main = $('#main'),
      same = S.page === page,
      a = root.activeElement,
      inMain = !!a && main.contains(a),
      spot = !inMain
        ? null
        : a.dataset.k
          ? `[data-k="${CSS.escape(a.dataset.k)}"]`
          : a.dataset.i != null
            ? `[data-row="${CSS.escape(a.dataset.row)}"][data-col="${a.dataset.col}"][data-i]`
            : a.dataset.scroll
              ? `[data-scroll="${a.dataset.scroll}"]`
              : null,
      at = same ? inside() : [];
    /* on the phone the list stands above the wall: when it grows, the wall stays under the finger */
    const was = same && phone.matches && $('#wall'),
      wallAt = was ? was.getBoundingClientRect().top : Infinity;
    fill(main, () => VIEW[S.page](S));
    fit();
    $$('.frame').forEach((f) => {
      f.scrollLeft = Math.round($('table', f).getBoundingClientRect().width - f.clientWidth);
      $$('#main .far').forEach((e) => (e.hidden = !f.scrollLeft));
      atEnd(f);
    });
    putBack(at); // what was scrolled stays where it was
    $$('#main .chips').forEach((c) => {
      if (loaded && key === shown) return; // newer figures: nobody pressed anything
      const b = (spot && $(spot, c)) || $('[aria-pressed=true]', c),
        r = b && b.getBoundingClientRect(),
        q = c.getBoundingClientRect();
      if (b && (r.left < q.left + 12 || r.right > q.right - 12))
        c.scrollLeft += r.left - q.left - (q.width - r.width) / 2;
    });
    const wall = $('#wall'),
      look = $('#look'); // two cards that end almost level end level
    if (wall && look && !phone.matches) {
      const x = wall.offsetHeight,
        y = look.offsetHeight;
      if (Math.abs(x - y) < 40) (x < y ? wall : look).style.minHeight = Math.max(x, y) + 'px';
    }
    if (wall && wallAt < innerHeight / 2) scrollBy(0, wall.getBoundingClientRect().top - wallAt);
    if (!at.some((x) => x.n === 'llist') || listed !== S.lic) {
      const c = $('.llist [aria-current]'),
        L = c && c.parentElement;
      if (c) {
        const x = c.getBoundingClientRect(),
          b = L.getBoundingClientRect();
        if (x.bottom > b.bottom - 20 || x.top < b.top + 40) {
          L.scrollTop += x.top - b.top - L.clientHeight / 2;
          const y = b.top + $('h3', L).offsetHeight,
            f = $$('a', L).find((e) => e.getBoundingClientRect().top > y - 15);
          if (f) L.scrollTop += f.getBoundingClientRect().top - y;
        }
      }
    }
    if (same && spot && !main.contains(root.activeElement)) {
      const at = $(spot, main),
        b = at && at.closest('.rest') ? $('#look .all') : at;
      if (b) {
        if (b.tabIndex < 0) b.tabIndex = 0;
        b.focus({ preventScroll: true });
      }
    }
    if (loaded && (!same || (S.page === 'licensees' && (S.lic == null) !== (listed == null)))) scrollTo(0, 0);
    if (inMain && !root.activeElement) {
      const top = $('h1', main);
      top.tabIndex = -1;
      top.focus({ preventScroll: true });
    }
    shown = key;
    page = S.page;
    listed = S.lic;
  }

  /* ---------- the figures: read when the Checker opens, and asked for again as long as somebody looks at them ---------- */
  let life = 0, // goes up with forget(): the answer to an earlier question counts for nothing
    HEAD = null, // the lists of the last answer
    ALL = [], // every entry, those after the newest day included
    NOTES = {},
    older = null, // the block of older entries. It is sent once and kept
    version = '',
    next = null, // the last answer, until it is drawn
    asking = false,
    stopped = false, // the session is over: nothing is asked until the app opens the Checker again
    askT = 0,
    again = false, // opened once more while an answer was on its way
    drawT = 0,
    styled = null; // the style sheet, on its way or there
  const watching = () => visible() && document.visibilityState === 'visible';

  /* The newest day, and whether its round is still going. The sales day runs until 06:00 and its entries come in from 18:00 on.
   Before that the newest day is the one before, unless ten entries are in already. After midnight what is not in is missing */
  function newest() {
    const now = Date.now() + ahead,
      time = sgt(now).slice(11, 16),
      today = sgt(now - 6 * 3600000).slice(0, 10),
      day = +today.replace(/-/g, ''),
      evening = time >= '18:00' || time < '06:00' || ALL.filter((r) => r[1] === day).length >= 10;
    return {
      today,
      last: evening ? today : CheckerCore.addDays(today, -1),
      running: evening && time >= '06:00' ? today : null,
    };
  }
  function build() {
    const day = newest(),
      end = +day.last.replace(/-/g, ''),
      n = ALL.findIndex((r) => r[1] > end),
      after = n < 0 ? [] : ALL.slice(n);
    LAST = day.last;
    TODAY = day.today;
    C = CheckerCore.model(
      Object.assign({}, HEAD, { recs: n < 0 ? ALL : ALL.slice(0, n), notes: NOTES, lastDay: LAST }),
    );
    C.running = day.running;
    SITES = C.sites.filter((s) => C.lic.some((l) => l.site === s.id && C.isCurrent(l)));
    HAY = C.lic.map((l) => ' ' + plain([l.site, C.siteName[l.site], unitOf(l), unitName(l), l.name].join(' ')) + ' ');
    ODD = C.lic.filter((l) => l.irregular);
    AHEAD = after.map((r) => [C.lic[r[0]], CheckerCore.iso(r[1])]).filter(([, d]) => d > TODAY);
    EARLY = new Set(after.filter((r) => CheckerCore.iso(r[1]) === TODAY).map((r) => r[0]));
    /* the dine-in of a whole month is one entry: as a rule the only one of its month, but a small one of a single evening can stand
   beside it. A month is about thirty evenings, and of two evenings one is hardly ever ten times the other. A licensee that enters its
   dine-in day by day has none */
    const months = new Map();
    C.D.recs.forEach((r, k) => {
      if (r[10] + r[12] > 0) {
        const m = r[0] + '|' + Math.floor(r[1] / 100);
        months.set(m, (months.get(m) || []).concat(k));
      }
    });
    DINE = new Map();
    months.forEach((ks) => {
      const sum = (k) => C.D.recs[k][10] + C.D.recs[k][12],
        [k, next] = ks.sort((a, b) => sum(b) - sum(a));
      if (next !== undefined && sum(k) < 10 * sum(next)) return;
      const r = C.rec(k),
        x = r.ch.filter((c) => isDine(c) && c.gmv > 0);
      DINE.set(k, {
        lic: r.lic,
        date: r.date,
        gmv: C.r2(x.reduce((t, c) => t + c.gmv, 0)),
        orders: x.reduce((t, c) => t + c.orders, 0),
      });
    });
    readMarks();
  }
  /* The places people are at name licensees and entries by their number in the lists. With other lists the numbers are others:
   taken down under the old ones, written again under the new ones */
  function named(u) {
    const p = params(u),
      l = p.lic && C.lic[+p.lic],
      r = p.rec && +p.rec < C.D.recs.length ? C.rec(+p.rec) : null;
    return { p, lic: l && l.name, rec: r && [r.lic.name, r.date, C.cell(r.lic.i, r.date).recs.indexOf(r.k)] };
  }
  function placed({ p, lic, rec }) {
    const at = (name) => C.lic.findIndex((l) => l.name === name),
      n = Object.assign({}, p);
    if (p.lic) n.lic = lic && at(lic) >= 0 ? at(lic) : '';
    if (p.rec) {
      const i = rec ? at(rec[0]) : -1,
        c = i >= 0 && rec[1] <= LAST ? C.cell(i, rec[1]) : null;
      n.rec = c ? (c.recs[rec[2]] == null ? c.recs[0] : c.recs[rec[2]]) : '';
      if (!c && i >= 0) Object.assign(n, { lic: i, day: rec[1] }); // the entry is gone: its day is still there
    }
    return address(n);
  }
  function rebuild() {
    const places = C && [here, ...trail.map((t) => t.at)].map(named);
    build();
    if (!places) return;
    here = placed(places[0]);
    trail.forEach((t, j) => {
      t.at = placed(places[j + 1]);
    });
  }

  async function ask() {
    clearTimeout(askT);
    if (stopped || !watching()) return;
    if (asking) {
      again = true; // what was saved just now may not be in that answer
      return;
    }
    const visit = life,
      at = performance.now();
    asking = true;
    again = false;
    try {
      const [r] = await Promise.all([ctx.load({ v: version, old: older ? older.version : '' }), styles()]);
      if (visit === life) heard(r, at);
    } catch (e) {
      if (visit === life) failed(e);
    }
    if (visit !== life) return;
    asking = false;
    if (again) ask();
    else askT = setTimeout(ask, (next ? next.status : status).behind ? 20000 : 60000); // next: read, but not drawn yet
  }
  function heard(r, at) {
    ahead = Date.parse(r.now) - Date.now();
    if (r.old) older = r.old;
    version = r.version;
    next = {
      at,
      status: { now: r.now, readAt: r.readAt, behind: r.behind, problem: r.problem, lost: false },
      figures: r.unchanged ? next && next.figures : { head: r.head, older, newer: r.new },
    };
    settle();
  }
  function failed(e) {
    if (e.expired)
      stopped = true; // the app is at the PIN pad and opens the Checker again afterwards
    else if (e.status === 403) {
      forget();
      frame();
      styles().catch(() => {}); // the message can be read without it
      stopped = true;
      message('No access', e.message);
    } else if (!C) message('The figures could not be read', e.message, true);
    else {
      status = Object.assign({}, status, { lost: true });
      if (next) next.status.lost = true;
      moment();
    }
  }
  /* newer figures are drawn as soon as that disturbs nobody */
  function settle() {
    clearTimeout(drawT);
    if (!next || !visible()) return;
    const wait = C ? calm() : 0;
    if (wait) {
      drawT = setTimeout(settle, wait);
      return;
    }
    const n = next;
    next = null;
    status = n.status;
    if (n.figures) {
      const { head, older: a, newer: b } = n.figures;
      HEAD = head;
      ALL = a.recs.concat(b.recs);
      NOTES = Object.assign({}, a.notes);
      Object.keys(b.notes).forEach((k) => {
        NOTES[+k + a.recs.length] = b.notes[k];
      });
      shots.forEach((x) => {
        x.old = true;
      });
    }
    if (!n.status.behind) {
      /* counted by now. Or somebody took it back before it was seen here: then the answer is "unchanged" */
      const said = mine.size;
      mine.forEach((m, key) => m.kept < n.at && mine.delete(key));
      if (mine.size < said && !n.figures) {
        readMarks();
        outdated = true;
      }
      const before = changed.size;
      if (!ctx.saving()) changed.forEach((back, key) => back < n.at && changed.delete(key));
      if (changed.size < before) {
        if ($('#need')) $('#need').replaceChildren();
        outdated = true;
      }
    }
    const day = newest();
    if (n.figures || !C || day.last !== LAST || day.today !== TODAY || day.running !== C.running) {
      rebuild();
      outdated = true;
    }
    if (outdated) render(true);
    moment();
  }
  /* what changes without a redraw: the time, and the line that says when the figures are not the newest */
  function moment() {
    $$('[data-live]').forEach((e) => {
      e.textContent = LIVE[e.dataset.live]();
    });
    const strip = $('#strip'),
      before = strip.hidden;
    strip.hidden = !(status.lost || status.problem);
    strip.replaceChildren(
      h(
        'div',
        { class: 'wrap' },
        ic('warn', 17),
        h('b', null, 'These figures are from ' + LIVE.read()),
        status.lost ? 'Smart GMV cannot be reached right now.' : 'The sheet cannot be read right now.',
        h('button', { class: 'again', 'data-k': 'again', on: { click: ask } }, 'Try again'),
      ),
    );
    if (before && !strip.hidden && (scrollY > strip.offsetTop || !$('#panel').hidden))
      toast('These figures are from ' + LIVE.read() + '. ' + (status.lost ? 'Smart GMV' : 'The sheet') + ' cannot be reached right now.');
  }

  /* how long, in ms, somebody still needs to finish what they are doing: typing, choosing a date, scrolling, holding something down */
  let still = 0, // the moment from which on the page may change
    pressed = 0,
    composing = false;
  const hold = (ms) => {
    still = Math.max(still, performance.now() + ms);
  };
  const calm = () =>
    Math.ceil(
      Math.max(0, still - performance.now(), composing || (pressed && performance.now() - pressed < 10000) ? 300 : 0),
    );

  /* ---------- the frame around the pages ---------- */
  const styles = () =>
    (styled =
      styled ||
      new Promise((ok, no) => {
        const css = h('link', {
          rel: 'stylesheet',
          href: 'css/checker.css?v=' + ctx.build,
          on: {
            load: ok,
            error: () => {
              css.remove();
              styled = null;
              no(new Error('Part of the page did not arrive. Check the connection.'));
            },
          },
        });
        root.prepend(css);
      }));
  function frame() {
    if (!root) {
      root = host.attachShadow({ mode: 'open' });
      listen();
    }
    root.replaceChildren(
      h(
        'div',
        { class: 'ck' },
        h('a', { id: 'skip', href: '#' }, 'Skip to the content'),
        h('header', { class: 'mast' }, h('div', { class: 'wrap mast-in', id: 'mast' })),
        h('div', { class: 'strip', id: 'strip', role: 'status', hidden: true }),
        h('main', { id: 'main', tabindex: '-1' }),
        h('nav', { class: 'bnav', id: 'bnav', 'aria-label': 'Pages' }),
        h('aside', {
          class: 'panel',
          id: 'panel',
          role: 'dialog',
          'aria-labelledby': 'p-title',
          tabindex: '-1',
          hidden: true,
        }),
        h('div', { class: 'tip', id: 'tip', role: 'tooltip', hidden: true }),
        h('div', { class: 'toast', id: 'toast', role: 'status', 'aria-live': 'polite', hidden: true }),
      ),
    );
    styled = null;
    masthead();
    message(null, 'Reading the figures…');
  }
  const showFrame = (on) =>
    $$('.mast,.bnav').forEach((e) => {
      e.hidden = !on;
    });
  /* instead of a page, as long as there are no figures. The style sheet may not be there yet either */
  function message(title, text, retry) {
    showFrame(false);
    $('#main').replaceChildren(
      h(
        'div',
        { class: 'first', style: 'text-align:center;font-family:system-ui,sans-serif' },
        title ? h('b', null, title) : h('i', { class: 'spin', 'aria-hidden': 'true' }),
        h('p', null, text),
        retry &&
          h(
            'button',
            {
              class: 'btn',
              on: {
                click: () => {
                  message(null, 'Reading the figures…');
                  ask();
                },
              },
            },
            'Try again',
          ),
        h('button', { class: 'lnk', on: { click: () => ctx.home() } }, 'Back to Smart GMV'),
      ),
    );
  }
  let scrolled = 0, // how far the page was scrolled when the app last showed it
    finger = false; // the last press was a touch
  /* once, for as long as the app is open */
  function listen() {
    /* the second half of a double click falls on whatever the first half brought there: it is not meant for that */
    let first = '';
    root.addEventListener(
      'click',
      (e) => {
        const b = e.target.closest('a,button'),
          now = b ? b.dataset.k || b.textContent : '';
        if (e.detail > 1 && now !== first) {
          e.preventDefault();
          e.stopPropagation();
        } else first = now;
      },
      true,
    );
    root.addEventListener('click', follow);
    root.addEventListener('auxclick', follow);
    root.addEventListener('input', () => hold(1500));
    root.addEventListener('compositionstart', () => {
      composing = true;
    });
    root.addEventListener('compositionend', () => {
      composing = false;
    });
    root.addEventListener('change', (e) => {
      if (e.target.type === 'date') still = 0;
    });
    root.addEventListener('pointerdown', (e) => {
      pressed = performance.now();
      finger = e.pointerType === 'touch';
    });
    /* a finger cannot hover: a tap on a total, or on a month in the chart, says what stands behind it */
    root.addEventListener('click', (e) => {
      const t = finger && e.target.closest('[data-tt]');
      if (t && !t.closest('a,button')) showTip(t);
      else if (finger) untip();
    });
    ['pointerup', 'pointercancel'].forEach((what) =>
      addEventListener(what, () => {
        if (pressed) hold(600);
        pressed = 0;
      }),
    );
    root.addEventListener('pointerover', (e) => {
      if (e.pointerType === 'touch') return;
      const t = tipTarget(e);
      if (t) showTip(t);
      else untip();
    });
    root.addEventListener('focusin', (e) => {
      const t = tipTarget(e);
      if (t && t.matches(':focus-visible')) showTip(t);
      else untip();
    });
    root.addEventListener(
      'scroll',
      (e) => {
        const f = e.target;
        hold(400);
        untip();
        if (f.classList.contains('frame') && +f.dataset.w === f.clientWidth) atEnd(f);
      },
      { capture: true, passive: true },
    );
    addEventListener(
      'scroll',
      () => {
        if (!C || !visible()) return;
        scrolled = scrollY;
        hold(400);
        untip();
      },
      { passive: true },
    );
    document.addEventListener('keydown', keys);
    document.addEventListener('visibilitychange', () => {
      if (!watching()) return;
      if (C) tell();
      ask();
    });
    new MutationObserver(() => {
      if (visible()) return;
      document.body.classList.remove('ck-locked');
      if (C) untip();
    }).observe(host, { attributes: true, attributeFilter: ['class'] });
    narrow.addEventListener('change', () => C && redraw());
    let t = 0,
      wide = innerWidth;
    addEventListener('resize', () => {
      if (innerWidth === wide) return;
      wide = innerWidth;
      const a = root.activeElement;
      /* an iPhone that is turned leaves the box of the reason behind its keyboard, and only a new tap brings it back */
      if (a && a.id === 'why' && matchMedia('(pointer:coarse)').matches) a.blur();
      clearTimeout(t);
      t = setTimeout(() => C && redraw(), 120);
    });
    /* on paper: landscape, and white around the page. Only while the Checker is what is printed */
    const paper = h('style', null, '@page{size:A4 landscape;margin:6mm 12mm}html,body{background:#fff}');
    let stood = null; // where everything was scrolled to: on the sheet nothing is scrolled
    const toPaper = (on) => {
      if (on) stood = { y: scrollY, in: C ? inside() : [] };
      onPaper = on;
      if (on) document.head.append(paper);
      else paper.remove();
      if (C && narrow.matches) redraw();
      if (on) return;
      const back = stood;
      setTimeout(() => {
        // once the page has been drawn again for the width of the window
        back.in.forEach((o) => {
          const e = $(`#main [data-scroll="${o.n}"]`);
          if (e) e.scrollTo(o.x, o.y);
        });
        scrollTo(0, back.y);
      }, 200);
    };
    addEventListener('beforeprint', () => visible() && toPaper(true));
    addEventListener('afterprint', () => onPaper && toPaper(false));
  }

  /* ---------- for the app (js/app.js) ----------
   open(el, app, at)  el, #view-checker, is on screen. The first time everything is made and read. After that the Checker is where it was
                      left, scrolled as it was, and asks for newer figures at once. at: a place to open instead, '#page=daily'
   back()             one step back inside the Checker. false: there is none, the app decides
   forget()           somebody signed out: figures, places and everything drawn are gone

   app.build                                  the version of the app, for the address of the style sheet
   app.load({v, old})                         the figures (GET /api/checker)
   app.photos({licensee, date})               which photos belong to a day (GET /api/checker/photos)
   app.mark({licensee, date, gmv, orders, checked, reason})   "Fine", with the reason for it (POST /api/checker/marks)
   app.photoUrl(id), app.photo(url, title)    the address of a photo; shows it full screen
   app.edit({site, kitchen, brand, date})     opens the entry form. true: it is on screen, false: the person chose to stay
   app.home()                                 leaves the Checker
   What fails rejects with an Error whose message can be shown; .expired: the app is at the PIN pad already; .status: that of the server */
  function open(el, app, at) {
    host = el;
    ctx = app;
    stopped = false;
    if (!root || !root.firstChild) frame();
    else if (!C) message(null, 'Reading the figures…');
    if (at) {
      here = at;
      trail = [];
    }
    changed.forEach((back, key) => changed.set(key, performance.now())); // also when the app has the answer to a save: it opens the Checker again then
    if (C) {
      const y = at ? 0 : scrolled;
      settle();
      render(outdated);
      scrollTo(0, y);
      tell();
    }
    ask();
  }
  function forget() {
    life++;
    [askT, drawT, shotT, toastT].forEach(clearTimeout);
    C = HEAD = older = next = mended = opener = listed = held = null;
    changed.clear();
    ALL = [];
    NOTES = {};
    version = shown = page = inPanel = '';
    opening = null;
    status = {};
    asking = again = loaded = outdated = allLines = false;
    here = HOME;
    trail = [];
    S = {};
    scrolled = 0;
    [mine, reasons, shots, pics, broken].forEach((x) => x.clear());
    untold = [];
    Object.keys(kept).forEach((k) => delete kept[k]);
    document.body.classList.remove('ck-locked');
    if (root) root.replaceChildren();
  }
  const onWay = () => [...mine.values()].filter((m) => !m.kept && !m.failed).length;
  return { open, back, forget, onWay };
})();
