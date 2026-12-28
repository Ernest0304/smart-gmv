/* Smart GMV Checker: the figures.
   What a day, a week or a month comes to for a licensee, a site and all of them, who is expected, what is missing and
   what looks odd. No page, no network, no clock: CheckerCore.model(D) turns the entries that GET /api/checker sent into
   answers, and is called again whenever newer entries arrive. js/checker.js draws them, and only adds rows together again
   where a filter leaves some of them out. */
const CheckerCore = (() => {
  'use strict';
  const DAY = 86400000;
  const FIRST_DAY = '2026-04-01';                 // entries begin here
  const FIRST_REC_MONTH = '2026-04';              // months before this one have a typed total per licensee, no entries
  const FIRST_TYPED_MONTH = '2024-11';
  const LOOK_DAY = '2026-12-01';                  // odd figures are looked for from here on

  /* ---------- days: 'YYYY-MM-DD' everywhere, so they compare as text ---------- */
  const iso = (n) => { const s = String(n); return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6); };
  const t = (d) => Date.parse(d + 'T00:00:00Z');
  const addDays = (d, n) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);
  const diffDays = (a, b) => Math.round((t(b) - t(a)) / DAY);
  const dow = (d) => new Date(t(d)).getUTCDay();                       // 0 = Sunday
  const weekStart = (d) => addDays(d, -((dow(d) + 6) % 7));            // Monday
  const monthOf = (d) => d.slice(0, 7);
  const addMonths = (m, n) => {
    const k = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n;
    return Math.floor(k / 12) + '-' + String((k % 12) + 1).padStart(2, '0');
  };
  const monthEnd = (m) => addDays(addMonths(m, 1) + '-01', -1);

  /* ---------- how figures and days are written ---------- */
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
  const two = (n) => String(n).padStart(2, '0');
  /* dollars with cents are not exact in a computer: a hair less than the limit is the limit, and half a cent goes up */
  const HAIR = 1e-9;
  const atLeast = (x, y) => x > y - HAIR;
  const fmt = {
    int: (x) => (x == null ? '–' : Math.round(x).toLocaleString('en-SG')),
    money: (x) => (x == null ? '–' : '$' + Math.round(x).toLocaleString('en-SG')),
    money2: (x) => (x == null ? '–'
      : '$' + (Math.abs(x) < 0.005 ? 0 : Number(x)).toLocaleString('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
    k: (x) => {
      if (x == null) return '–';
      const a = Math.abs(x);
      if (a >= 1e6) return '$' + (x / 1e6).toFixed(2) + 'M';
      return a >= 1e4 ? '$' + (x / 1e3).toFixed(0) + 'k' : a >= 1e3 ? '$' + (x / 1e3).toFixed(1) + 'k' : '$' + Math.round(x);
    },
    pct: (x) => {
      if (x == null || !isFinite(x)) return '–';
      const a = Math.abs(x * 100).toFixed(1);
      return (a === '0.0' ? '' : x > 0 ? '+' : '−') + a + '%';
    },
    day: (d) => +d.slice(8) + ' ' + MON[+d.slice(5, 7) - 1],
    dayY: (d) => +d.slice(8) + ' ' + MON[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4),
    wd: (d) => WD[dow(d)],
    wd1: (d) => WD[dow(d)][0],
    month: (m) => MON[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4),
    mon: (m) => MON[+m.slice(5, 7) - 1],
    /* minutes from the start of the sales day -> clock time */
    time: (min) => (min == null ? null : two(Math.floor((((min % 1440) + 1440) % 1440) / 60)) + ':' + two(((min % 60) + 60) % 60)),
  };

  const STATUS = ['Operated', 'Not operated', 'No sales', 'Locked', 'No status'];
  /* an entry: [licensee, yyyymmdd, status, orders and GMV per channel, saved, flags, photos, staff] */
  const DATE = 1, KITCHEN = 2, SAVED = 13, FLAGS = 14, PHOTOS = 15, STAFF = 16;
  const CH = [['grab', 'GrabFood', 3], ['fp', 'foodpanda', 5], ['oth', 'Other channels', 7], ['dine', 'Dine-in', 9], ['promo', 'Promo dine-in', 11]];
  const DELIVERY = CH.slice(0, 3);
  const EDITED = 1, NO_BASELINE = 2, CHECK = 4, BY_HAND = 8, OLD_FORM = 16, UNREAD = 32, BARE = 64;      // flags
  const gmvOf = (r) => r[4] + r[6] + r[8] + r[10] + r[12];
  const ordOf = (r) => r[3] + r[5] + r[7] + r[9] + r[11];
  const dgmvOf = (r) => r[4] + r[6] + r[8];                            // delivery only
  const dordOf = (r) => r[3] + r[5] + r[7];
  const median = (a) => {
    if (!a.length) return null;
    const s = a.slice().sort((x, y) => x - y), h = s.length >> 1;
    return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
  };
  /* works a thing out once and keeps it: the page asks for thousands of days at every drawing. Whoever gets it must not change it */
  const keep = (fn) => {
    const kept = new Map();
    return (...of) => {
      const key = of.join();
      if (!kept.has(key)) kept.set(key, fn(...of));
      return kept.get(key);
    };
  };

  /* D: {sites, staff, lic, hist, recs, notes, lastDay}. recs sorted by date, licensee, sheet row, and none after lastDay */
  function model(D) {
    const R = D.recs, RD = R.map((r) => iso(r[DATE]));
    const lic = D.lic.map((x, i) => ({ i, ...x }));
    const cellIx = lic.map(() => new Map());                           // licensee -> day -> its entries
    R.forEach((r, k) => {
      const m = cellIx[r[0]], d = RD[k];
      if (m.has(d)) m.get(d).push(k); else m.set(d, [k]);
    });
    const api = {
      D, lic, STATUS, fmt, addDays, diffDays, dow, weekStart, monthOf, addMonths, monthEnd, r2,
      sites: D.sites.map(([id, name]) => ({ id, name })), siteName: Object.fromEntries(D.sites), lastDay: D.lastDay, firstDay: FIRST_DAY,
      running: null,       // the day whose round is not over yet: what is not in is not missing
      without: null,       // a day whose entries are left out for the moment
    };
    const visible = (k) => RD[k] !== api.without;
    const entriesOf = (i, d) => cellIx[i].get(d) || [];
    const total = (ks, of) => ks.reduce((s, k) => s + of(R[k]), 0);

    api.rec = (k) => {
      const r = R[k], ext = D.notes[k] || {}, flag = (f) => !!(r[FLAGS] & f);
      const saved = flag(BY_HAND) && r[SAVED] < 0 ? null : r[SAVED];   // a time before its own day was copied down from an older row
      return {
        k, lic: lic[r[0]], date: RD[k], status: STATUS[r[KITCHEN]], orders: ordOf(r), gmv: r2(gmvOf(r)),
        ch: CH.map(([id, label, c]) => ({ id, label, orders: r[c], gmv: r[c + 1] })).filter((c) => c.orders || c.gmv || c.id === 'grab' || c.id === 'fp' || (c.id === 'oth' && r[PHOTOS] & 4)),
        savedMin: saved, saved: fmt.time(saved), edited: flag(EDITED), noBaseline: flag(NO_BASELINE), check: flag(CHECK), manual: flag(BY_HAND), old: flag(OLD_FORM), unread: flag(UNREAD),
        hasPhoto: { grab: !!(r[PHOTOS] & 1), fp: !!(r[PHOTOS] & 2), oth: !!(r[PHOTOS] & 4), dine: !!(r[PHOTOS] & 8) },
        staff: r[STAFF] >= 0 ? D.staff[r[STAFF]] : null, note: ext.note || '', ext,
      };
    };
    /* one licensee, one day -> null when there is no entry. dgmv, dorders: delivery only */
    api.cell = (i, d) => {
      const ks = entriesOf(i, d).filter(visible);
      if (!ks.length) return null;
      return {
        n: ks.length, gmv: r2(total(ks, gmvOf)), orders: total(ks, ordOf), dgmv: r2(total(ks, dgmvOf)), dorders: r2(total(ks, dordOf)),
        status: STATUS[R[ks[0]][KITCHEN]], recs: ks,
      };
    };
    /* does this licensee have to be entered on that day? */
    /* after a pause a licensee begins anew: of the days before it only those with an entry count */
    const begun = (l) => (l.pauses ? l.pauses[l.pauses.length - 1][1] : l.first);
    api.expected = (l, d) => !!l.first && !l.irregular && (begun(l) <= d ? l.on || d <= l.last : entriesOf(l.i, d).length > 0);
    /* switched off for two weeks or more and entered again later: [the last entry before, the first one after] */
    api.pause = (l, d) => (l.pauses && l.pauses.find(([a, b]) => a < d && d < b)) || null;
    /* there now: in the list, or entered in the last 30 days under a name that is not in it */
    api.isCurrent = (l) => !!l.first && (l.on || (!l.inMap && l.last >= addDays(D.lastDay, -29)));
    const typeOk = (l, type) => !type || type === 'all' || l.type === type;
    const siteOk = (l, sites) => !sites || !sites.length || sites.includes(l.site);

    /* totals of any range of days */
    api.range = ({ from, to, type, sites, licensee }) => {
      let n = 0, gmv = 0, orders = 0;
      for (let k = 0; k < R.length; k++) {
        const r = R[k], d = RD[k];
        if (d < from || d > to || !visible(k)) continue;
        const l = lic[r[0]];
        if ((licensee != null && l.i !== licensee) || !typeOk(l, type) || !siteOk(l, sites)) continue;
        n++; gmv += gmvOf(r); orders += ordOf(r);
      }
      return { n, gmv: r2(gmv), orders, avg: orders ? gmv / orders : null, days: diffDays(from, to) + 1 };
    };
    api.cols = (by, from, to) => {
      const out = [];
      if (by === 'day') for (let d = from; d <= to; d = addDays(d, 1)) out.push({ key: d, from: d, to: d, label: fmt.day(d), sub: fmt.wd(d) });
      if (by === 'week') for (let d = weekStart(from); d <= to; d = addDays(d, 7)) out.push({ key: d, from: d, to: addDays(d, 6), label: fmt.day(d), sub: 'to ' + fmt.day(addDays(d, 6)) });
      if (by === 'month') for (let m = monthOf(from); m <= monthOf(to); m = addMonths(m, 1)) out.push({ key: m, from: m + '-01', to: monthEnd(m), label: fmt.mon(m), sub: m.slice(0, 4) });
      return out;
    };

    /* rows x columns. rows: 'lic' (a row per site, then its licensees) or 'site'. left: also a row for licensees that have left.
       Without it they are still inside the totals, and hiddenLeft says how many */
    api.table = ({ by, from, to, type, sites, left, rows }) => {
      const cols = api.cols(by, from, to), keyOf = by === 'day' ? (d) => d : by === 'week' ? weekStart : monthOf, at = new Map(cols.map((c, j) => [c.key, j]));
      const blank = () => cols.map(() => ({ n: 0, gmv: 0, orders: 0 }));
      const L = new Map(), S = new Map(), T = blank();
      const three = (l, j) => {
        if (!L.has(l.i)) L.set(l.i, blank());
        if (!S.has(l.site)) S.set(l.site, blank());
        return [L.get(l.i)[j], S.get(l.site)[j], T[j]];
      };
      const lo = cols[0].from, hi = cols[cols.length - 1].to;
      R.forEach((r, k) => {
        const d = RD[k];
        if (d < lo || d > hi || !visible(k)) return;
        const l = lic[r[0]];
        if (!typeOk(l, type) || !siteOk(l, sites)) return;
        if (d < FIRST_DAY) return;                     // a few entries of March 2026: they are inside the typed month
        const j = at.get(keyOf(d));
        if (j == null) return;
        for (const a of three(l, j)) { a.n++; a.gmv += gmvOf(r); a.orders += ordOf(r); }
      });
      if (by === 'month') {
        /* the old history tabs also hold a total per site. It counts licensees that had left and have no row there any more,
           but not by type, so with a type the rows are added up */
        const whole = !type || type === 'all', typedTotal = (id, m) => (whole ? (D.hist[id] || {})[m] : null);
        const add = (a, g) => { a.gmv += g; a.typed = true; a.n = null; a.orders = null; };
        lic.forEach((l) => {
          const h = D.hist[l.name];
          if (!h || !typeOk(l, type) || !siteOk(l, sites)) return;
          cols.forEach((c, j) => {
            if (c.key >= FIRST_REC_MONTH || h[c.key] == null) return;
            const [row, site, all] = three(l, j);
            add(row, h[c.key]);
            if (typedTotal(l.site, c.key) == null) { add(site, h[c.key]); add(all, h[c.key]); }
          });
        });
        D.sites.forEach(([id]) => {
          if (!siteOk({ site: id }, sites)) return;
          cols.forEach((c, j) => {
            const t = c.key < FIRST_REC_MONTH ? typedTotal(id, c.key) : null;
            if (t == null) return;
            if (!S.has(id)) S.set(id, blank());
            add(S.get(id)[j], t); add(T[j], t);
          });
        });
      }
      const fin = (v) => v.map((a) => Object.assign(a, { gmv: r2(a.gmv) }));
      const sum = (v) => v.reduce((s, a) => ({ n: s.n + (a.n || 0), gmv: r2(s.gmv + a.gmv), orders: s.orders + (a.orders || 0) }), { n: 0, gmv: 0, orders: 0 });
      const out = [{ kind: 'total', label: 'All sites', vals: fin(T), sum: sum(T) }];
      D.sites.forEach(([id, name]) => {
        const ls = lic.filter((l) => l.site === id && typeOk(l, type) && siteOk(l, sites) && (L.has(l.i) || (api.isCurrent(l) && l.first <= hi)) && (left || api.isCurrent(l)));
        if (!S.has(id) && !ls.length) return;
        const gone = lic.filter((l) => l.site === id && L.has(l.i) && !ls.includes(l)).length;
        const v = S.get(id) || blank();
        out.push({ kind: 'site', site: id, label: name, count: ls.length, hiddenLeft: gone, vals: fin(v), sum: sum(v) });
        if (rows !== 'site') ls.forEach((l) => { const w = L.get(l.i) || blank(); out.push({ kind: 'lic', site: id, lic: l, label: l.brand, vals: fin(w), sum: sum(w) }); });
      });
      return { cols, rows: out };
    };

    /* ---------- what is usual ---------- */
    const mondayOf = keep(weekStart);
    /* the days with delivery sales in the eight weeks before a Monday, each as its entries */
    const soldBefore = keep((i, monday) => {
      const from = addDays(monday, -56), out = [];
      cellIx[i].forEach((ks, d) => { if (d >= from && d < monday && total(ks, dgmvOf) > 0) out.push(ks); });
      return out;
    });
    /* a licensee's usual day in the week of d, delivery only, in GMV or in orders: the middle one of those days before that week, so what
       comes later never changes how a day is judged. null when there are fewer than 7 */
    const usualIn = keep((i, metric, monday) => {
      const days = soldBefore(i, monday);
      return days.length < 7 ? null : median(days.map((ks) => (metric === 'gmv' ? r2(total(ks, dgmvOf)) : total(ks, dordOf))));
    });
    api.usual = (i, metric, d) => usualIn(i, metric, mondayOf(d));
    /* what a channel usually sells in a day. null unless it sells on 9 of 10 of those days (7 or more), and $100 or more */
    const usualOn = keep((i, c, monday) => {
      const days = soldBefore(i, monday), sold = days.map((ks) => r2(total(ks, (r) => r[c + 1]))).filter((g) => g > 0), u = median(sold);
      return days.length >= 7 && sold.length * 10 >= days.length * 9 && atLeast(u, 100) ? u : null;
    });
    /* what one order usually brings, per channel. null when there are fewer than 8 entries to go by */
    api.usualOrder = keep((i, chId) => {
      const c = CH.find((x) => x[0] === chId)[2], v = [];
      cellIx[i].forEach((ks) => ks.forEach((k) => { if (R[k][c] > 0 && R[k][c + 1] > 0) v.push(R[k][c + 1] / R[k][c]); }));
      return v.length >= 8 ? median(v) : null;
    });

    /* ---------- worth a second look ----------
       The rules and the words are those of the Checker in Google Sheets: both have to name the same days. Only entries of the app are looked at,
       from LOOK_DAY on and at most twenty weeks back, the running one included. What they are compared with may be older, and from the old form.
       Only delivery counts: some enter the dine-in of a whole month as one sum. */
    const weeks = addDays(weekStart(D.lastDay), -7 * 19);
    api.lookFrom = weeks > LOOK_DAY ? weeks : LOOK_DAY;
    const before = keep((d) => [1, 2, 3, 4, 5, 6, 7].map((n) => addDays(d, -n)));
    const mates = keep((site) => lic.filter((l) => l.site === site).sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)));
    const orders = (n) => n + (n === 1 ? ' order' : ' orders');
    const cents = (x) => fmt.money2(r2(x + HAIR));
    const dollars = (x) => fmt.money(x + HAIR);

    /* whose figures these are when they are not its own: the same orders and GMV on this channel on a day before, or at another licensee of the
       site. Most likely the wrong screen was photographed. A single order at CloudRetail is often the same as the day before.
       Of several licensees the one before it by name, for the first the one after */
    const sameAs = (i, d, r, c) => {
      const l = lic[i], sold = (x, day) => entriesOf(x, day).some((k) => R[k][c] === r[c] && R[k][c + 1] === r[c + 1]);
      const [yesterday, ...older] = before(d);
      if (sold(i, yesterday) && !(l.type === 'CR' && r[c] < 2)) return 'the day before';
      const day = r[c] >= 20 && older.find((x) => sold(i, x));
      if (day) return 'on ' + fmt.day(day);
      const all = mates(l.site).filter((x) => x === l || sold(x.i, d)), at = all.indexOf(l);
      return all.length > 1 ? (all[at - 1] || all[at + 1]).brand : null;
    };
    /* one channel of one entry -> [code, rank, words] or null */
    const channelLook = (i, d, r, [id, , c], j) => {
      const o = r[c], g = r[c + 1];
      if (o > 0 && g > 0) {
        const same = sameAs(i, d, r, c), u = api.usualOrder(i, id);
        if (same) return ['same', 1, 'same as ' + same + ': ' + orders(o) + ', ' + cents(g)];
        const high = atLeast(g, 4 * u * o) && atLeast(g - u * o, 150), low = atLeast(u * o, 5 * g) && atLeast(u * o - g, 150);
        return u && (high || low) ? ['order', 2, cents(g / o) + ' per order, usually ' + cents(u) + ' (' + orders(o) + ')'] : null;
      }
      if (o > 0 || g > 0) return lic[i].irregular ? null : ['half', 2, o > 0 ? orders(o) + ' but no GMV' : cents(g) + ' but no orders'];
      return r[PHOTOS] & (16 << j) ? ['photo', 1, 'photo, but no figures'] : null;
    };
    /* nothing on GrabFood or foodpanda though it sells there nearly every day, and no photo that shows it */
    const silentLook = (i, d, r, [, , c], j) => {
      if (r[c] || r[c + 1] || r[PHOTOS] & (1 << j) || dgmvOf(r) <= 0) return null;
      const u = usualOn(i, c, mondayOf(d));
      return u && ['nophoto', 1, '0 and no photo, usually ' + dollars(u) + ' a day'];
    };
    /* the whole day far above or far below a usual one, unless the same weekday a week before was like that too */
    const dayLook = (i, d, ks) => {
      const u = lic[i].irregular ? null : api.usual(i, 'gmv', d);
      if (!u) return null;
      const g = r2(total(ks, dgmvOf)), week = entriesOf(i, before(d)[6]), then = r2(total(week, dgmvOf));
      const high = (x) => atLeast(x, 3 * u), low = (x) => atLeast(u, 3 * x), closed = (k) => R[k][KITCHEN] === 1;
      const up = high(g) && atLeast(g - u, 150) && !high(then);
      const down = low(g) && atLeast(u - g, 150) && !(g === 0 && ks.every(closed)) && !(week.length && low(then));
      if (!up && !down) return null;
      const grab = R[ks[0]][4], fp = R[ks[0]][6], both = grab > 0 && fp > 0 && r2(grab + fp) === g;
      return [up ? 'up' : 'down', up ? 3 : 4, (g ? cents(g) + ' in all' : 'No sales') + ', usually ' + dollars(u) + ' a day'
        + (both ? ' (Grab ' + cents(grab) + ', panda ' + cents(fp) + ')' : '')];
    };
    const lookAt = keep((i, d) => {
      const ks = entriesOf(i, d), out = [], said = new Set();
      if (!ks.length || d < api.lookFrom || ks.some((k) => R[k][FLAGS] & OLD_FORM)) return out;
      const add = (k, ch, x) => { if (x) out.push({ code: x[0], rank: x[1], ch: ch && ch[0], rec: k, text: (ch ? ch[1] + ' ' : '') + x[2] }); };
      DELIVERY.slice(0, 2).forEach((ch, j) => ks.forEach((k) => add(k, ch, silentLook(i, d, R[k], ch, j))));
      DELIVERY.forEach((ch, j) => ks.forEach((k) => add(k, ch, channelLook(i, d, R[k], ch, j))));
      const bare = ks.filter((k) => R[k][FLAGS] & BARE);
      bare.forEach((k) => add(k, null, ['bare', 2, 'Operated, but no figures yet']));
      if (!bare.length) add(ks[0], null, dayLook(i, d, ks));
      return out.sort((a, b) => a.rank - b.rank).filter((x) => !said.has(x.text) && said.add(x.text));
    });
    /* why a licensee's day deserves a second look ([] = fine): [{code, rank, ch, rec, text}], rank 1 first. Never for a day that is in the old
       form. rec: the entry it is about, the first one of the day when it is about the whole day */
    api.why = (i, d) => (d === api.without ? [] : lookAt(i, d));
    /* what else there is to say about an entry, without putting its day into the list */
    api.aside = (k) => {
      const r = R[k], flags = r[FLAGS], x = D.notes[k] || {}, out = [];
      if (flags & (NO_BASELINE | CHECK)) {
        /* open 24 hours: what the screens showed at 10 am is taken off. A platform where that cannot be done is left out of the figures */
        const both = [['GrabFood', x.sgo, x.sgg, x.ogo, x.ogg], ['foodpanda', x.sfo, x.sfg, x.ofo, x.ofg]];
        const none = both.filter((c) => c[2] != null && c[4] == null).map((c) => c[0]);
        const less = both.filter((c) => c[4] != null && (c[1] < c[3] || c[2] < c[4])).map((c) => c[0]);
        if (less.length) out.push({ code: 'less', left: less, text: less.join(' and ') + ' left out: less at closing than at 10 am' });
        if (none.length) out.push({ code: 'nobase', left: none, text: none.join(' and ') + ' left out: no 10 am reading that day' });
        if (!less.length && !none.length) out.push(flags & CHECK ? { code: 'late', text: 'The 10 am reading was put in or changed late, see the note' } : { code: 'nobase', text: 'No 10 am reading that day' });
      }
      /* the app made this row when the dine-in of the month was saved */
      if (r[KITCHEN] === 0 && !r.slice(3, 9).some((v) => v > 0) && /no delivery capture/.test(x.note)) {
        out.push({ code: 'dineonly', text: 'Only the dine-in was entered, nothing for GrabFood and foodpanda' });
      }
      if (r[KITCHEN] === 3) out.push({ code: 'locked', text: 'Locked: nobody could read its figures that evening' });
      if (flags & UNREAD) out.push({ code: 'unread', text: 'A figure is written as text in the sheet and counts as 0' });
      return out;
    };

    /* one day: how many are due and in, per site, and the same weekday a week before */
    api.day = (d) => {
      const bySite = [], missing = [];
      let expected = 0, got = 0;
      D.sites.forEach(([id, name]) => {
        const s = { site: id, name, expected: 0, got: 0, gmv: 0, orders: 0 }, staff = new Set();
        let n = 0;
        lic.filter((l) => l.site === id).forEach((l) => {
          const c = api.cell(l.i, d), due = api.expected(l, d);
          if (due) s.expected++;
          if (!c) { if (due) missing.push(l); return; }
          n += c.n; s.gmv += c.gmv; s.orders += c.orders;
          if (due) s.got++;
          c.recs.forEach((k) => { if (R[k][STAFF] >= 0) staff.add(D.staff[R[k][STAFF]]); });
        });
        if (s.expected || n) bySite.push({ ...s, gmv: r2(s.gmv), staff: [...staff] });
        expected += s.expected; got += s.got;
      });
      const all = api.range({ from: d, to: d }), week = addDays(d, -7);
      return { date: d, expected, got, missing, bySite, gmv: all.gmv, orders: all.orders, lastWeek: api.range({ from: week, to: week }) };
    };
    /* who normally does the round at a site: most entries in the last 14 days */
    api.regular = (site) => {
      const c = {}, since = addDays(D.lastDay, -14);
      R.forEach((r, k) => { if (lic[r[0]].site === site && r[STAFF] >= 0 && RD[k] > since) c[D.staff[r[STAFF]]] = (c[D.staff[r[STAFF]]] || 0) + 1; });
      return Object.entries(c).sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || null;
    };
    /* everything that needs a person, newest first. Names that are not in the list and second looks only from lookFrom on */
    api.issues = (from, to) => {
      const out = [], days = [];
      for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
      lic.forEach((l) => days.forEach((d) => {
        const ks = entriesOf(l.i, d).filter(visible);
        if (!ks.length) {
          if (api.expected(l, d) && d !== api.running) out.push({ kind: 'missing', date: d, lic: l, text: 'No entry for this day' });
          return;
        }
        if (ks.length > 1) out.push({ kind: 'dup', date: d, lic: l, recs: ks, text: ks.length + ' entries for the same day' });
        if (!l.inMap && d >= api.lookFrom) out.push({ kind: 'unmapped', date: d, lic: l, recs: ks, text: 'Name is not in the licensee list' });
        const why = api.why(l.i, d);
        if (why.length) out.push({ kind: 'check', date: d, lic: l, rec: why[0].rec, why, text: why.map((x) => x.text).join('; ') });
      }));
      return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.lic.i - b.lic.i));
    };
    /* a licensee's months. src: 'typed' = copied from the old history tabs, 'records' = added up from entries */
    api.history = (i) => {
      const h = D.hist[lic[i].name] || {}, out = [];
      for (let m = FIRST_TYPED_MONTH; m <= monthOf(D.lastDay); m = addMonths(m, 1)) {
        if (m < FIRST_REC_MONTH) { out.push({ m, gmv: h[m] == null ? null : h[m], orders: null, n: null, src: 'typed' }); continue; }
        const x = api.range({ from: m + '-01', to: monthEnd(m), licensee: i });
        out.push({ m, gmv: x.n ? x.gmv : null, orders: x.n ? x.orders : null, n: x.n, src: 'records' });
      }
      return out;
    };
    return api;
  }

  return { model, fmt, addDays, diffDays, dow, weekStart, monthOf, addMonths, monthEnd, iso, firstDay: FIRST_DAY, lookDay: LOOK_DAY };
})();
