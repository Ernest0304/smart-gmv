/* Smart GMV demo layer — answers every api() call locally when CONFIG.demo.
   Invented facility, invented brands, invented figures. Nothing here touches
   the network, the backend or the sheet; "saving" mutates this page only. */

const DEMO = (() => {
  const MERCHANTS = [
    { facility: 'S1', kitchen: 'K4',  brand: 'Kaya Toast Club',        sfdcId: 'DEMO-004' },
    { facility: 'S1', kitchen: 'K7',  brand: 'Bao Department',         sfdcId: 'DEMO-007' },
    { facility: 'S1', kitchen: 'K11', brand: 'Green Curry Lab',        sfdcId: 'DEMO-011', overnight: true },
    { facility: 'S1', kitchen: 'K13', brand: 'Wok & Ladle',            sfdcId: 'DEMO-013' },
    { facility: 'S1', kitchen: 'K19', brand: 'Satay After Dark',       sfdcId: 'DEMO-019' },
    { facility: 'S1', kitchen: 'K21', brand: 'Pandan Bakehouse',       sfdcId: 'DEMO-021' },
    { facility: 'S1', kitchen: 'CR',  brand: 'Cloud Bakehouse',        sfdcId: 'DEMO-901' },
    { facility: 'S1', kitchen: 'CR',  brand: 'Midnight Mochi',         sfdcId: 'DEMO-902' },
  ].map((m) => ({ site: 'Tampines (demo)', grabOn: true, fpOn: true, catering: false,
                  overnight: false, disabled: false, aigens: false, ...m }));

  /* deterministic per-brand "AI readings" so retakes look stable */
  const READS = {
    'Kaya Toast Club':  { grab: [31, 742.50],  fp: [12, 268.40] },
    'Bao Department':   { grab: [47, 1284.60], fp: [23, 612.40] },
    'Green Curry Lab':  { grab: [18, 466.20],  fp: [4, 88.90] },
    'Wok & Ladle':      { grab: [26, 703.10],  fp: [9, 201.10] },
    'Satay After Dark': { grab: [40, 958.00],  fp: [15, 344.25] },
    'Pandan Bakehouse': { grab: [12, 288.90],  fp: [6, 132.60] },
    'Cloud Bakehouse':  { grab: [9, 214.00],   fp: [6, 143.75] },
    'Midnight Mochi':   { grab: [7, 168.40],   fp: [3, 71.20] },
    'Laksa Lane':       { grab: [16, 352.00],  fp: [7, 148.40] },     // only the Checker still knows it
  };

  const today = (() => {                     // the business day, as in the app: it turns at 06:00
    const d = new Date(Date.now() - 6 * 3600 * 1000); const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  })();
  const stamp = (hhmm) => `${today} ${hhmm}:00`;

  const ch = (orders, gmv) => ({ aiOrders: orders, aiGmv: gmv, orders, gmv,
    summaryOrders: orders, summaryGmv: gmv, photoLink: '', photoId: '',
    extras: [], noSales: false });

  /* two closings already in (one flagged), plus this morning's opening for the
     24-hour brand — so the list shows every state the redesign cares about */
  const TODAY_RECORDS = [
    { recordId: 'S1-K4-kayatoastclub-demo-C', recordType: 'closing', salesDate: today,
      timestamp: stamp('20:41'), kitchen: 'K4', brand: 'Kaya Toast Club', sfdcId: 'DEMO-004',
      status: 'Operated', staff: 'Demo User (st-demo)',
      channels: { grab: ch(31, 742.50), fp: ch(12, 268.40) },
      edited: false, baselineRef: '', billables: { grab: { orders: 31, gmv: 742.50 },
      fp: { orders: 12, gmv: 268.40 } }, billingFlag: 'OK', notes: '' },
    { recordId: 'S1-K7-baodepartment-demo-C', recordType: 'closing', salesDate: today,
      timestamp: stamp('21:04'), kitchen: 'K7', brand: 'Bao Department', sfdcId: 'DEMO-007',
      status: 'Operated', staff: 'Demo User (st-demo)',
      channels: { grab: ch(47, 1284.60), fp: ch(23, 612.40) },
      edited: true, baselineRef: '', billables: { grab: { orders: 47, gmv: 1284.60 },
      fp: { orders: 23, gmv: 612.40 } }, billingFlag: 'CHECK', notes: 'demo: flagged for review' },
    { recordId: 'S1-K11-greencurrylab-demo-B', recordType: 'baseline', salesDate: today,
      timestamp: stamp('10:12'), kitchen: 'K11', brand: 'Green Curry Lab', sfdcId: 'DEMO-011',
      status: 'Operated', staff: 'Demo User (st-demo)',
      channels: { grab: ch(5, 121.30), fp: ch(2, 44.10) },
      edited: false, baselineRef: '', billables: {}, billingFlag: '', notes: '' },
  ];

  /* A month of invented billing, so the billing page can be walked through in
     the preview. Built from the demo readings x the days elapsed this month
     (opened on the 3rd it never claims 20 days recorded), and it covers every
     row shape: both platforms, Grab only, foodpanda only, hand-typed, and one
     record waiting for review. Only ever served under ?demo=1. */
  function demoBilling(query) {
    const dom = Number(today.slice(8, 10));
    const r2 = (x) => Math.round(x * 100) / 100;
    const SPEC = [            // brand, days behind today, Grab?, foodpanda?, hand-typed per day
      ['Kaya Toast Club', 0, 1, 1, null],
      ['Bao Department', 0, 1, 1, null],
      ['Green Curry Lab', 1, 1, 1, null],
      ['Wok & Ladle', 2, 1, 0, null],
      ['Satay After Dark', 0, 1, 1, null],
      ['Pandan Bakehouse', 5, 0, 1, null],
      ['Cloud Bakehouse', 3, 1, 1, [2, 96.50]],
      ['Midnight Mochi', 8, 1, 0, [1, 58.00]],
    ];
    const totals = { totalOrders: 0, totalGmv: 0, billableGrabOrders: 0, billableGrabGmv: 0,
      billableFpOrders: 0, billableFpGmv: 0, othersOrders: 0, othersGmv: 0,
      cateringOrders: 0, cateringGmv: 0, dineinOrders: 0, dineinGmv: 0,
      promoDineinOrders: 0, promoDineinGmv: 0 };
    const merchants = SPEC.map(([brand, behind, g, f, hand]) => {
      const m = MERCHANTS.find((x) => x.brand === brand);
      const days = Math.max(1, dom - behind);
      const go = g ? READS[brand].grab[0] * days : 0, gg = g ? r2(READS[brand].grab[1] * days) : 0;
      const fo = f ? READS[brand].fp[0] * days : 0, fg = f ? r2(READS[brand].fp[1] * days) : 0;
      const ho = hand ? hand[0] * days : 0, hg = hand ? r2(hand[1] * days) : 0;
      totals.billableGrabOrders += go; totals.billableGrabGmv = r2(totals.billableGrabGmv + gg);
      totals.billableFpOrders += fo; totals.billableFpGmv = r2(totals.billableFpGmv + fg);
      totals.othersOrders += ho; totals.othersGmv = r2(totals.othersGmv + hg);
      totals.totalOrders += go + fo + ho; totals.totalGmv = r2(totals.totalGmv + gg + fg + hg);
      return { kitchen: m.kitchen, brand, days, totalOrders: go + fo + ho, totalGmv: r2(gg + fg + hg),
        billableGrabOrders: go, billableGrabGmv: gg, billableFpOrders: fo, billableFpGmv: fg,
        othersGmv: hg, cateringGmv: 0, dineinGmv: 0, promoDineinGmv: 0 };
    });
    const from = query.get('from'), to = query.get('to');
    return { month: from ? undefined : today.slice(0, 7), label: from ? `${from} → ${to}` : undefined,
      merchants, totals,
      flags: [{ date: today, kitchen: 'K7', brand: 'Bao Department', flag: 'CHECK', edited: true }] };
  }

  /* ---------- the days before, for Review and for the Checker ----------
     The same brand and day always give the same figures, busier from Friday to Sunday, since 1 Apr 2026. On the
     9th of a month one brand was left out, and on the 17th the opening GMV of the 24-hour brand could not be
     deducted. Planted for the Checker as well: a brand that left, a day nobody entered, a day entered twice,
     and what is odd in reading(). */
  const ALL = [...MERCHANTS.slice(0, 2), { kitchen: 'K9', brand: 'Laksa Lane', last: '2026-08-31' },
    ...MERCHANTS.slice(2)];                  // in the order of the kitchens
  const CREW = ['Demo User', 'Nur', 'Wei', 'Ravi'];
  const STATUS = ['Operated', 'Not operated', 'No Sales'];
  const OPENING = { grab: [5, 121.30], fp: [2, 44.10] };         // its 10 am reading, on every day
  const FIRST = '2026-04-01', OLD_FORM_UNTIL = '2026-08-12';
  const cents = (x) => Math.round(x * 100) / 100;
  const daysAgo = (n, from = today) => new Date(Date.parse(from) - n * 864e5).toISOString().slice(0, 10);
  const dice = (key) => {                    // 0 to 1, always the same for the same key
    let h = 2166136261;
    for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
  const evening = (date) => {                // one past day, as GET /api/records sends it
    const weekday = new Date(date).getUTCDay(), dom = date.slice(8);
    const at = (m, brand, ago) => m.brand === brand && date === daysAgo(ago);
    const reading = (m, k, day = date) => {   // what a channel sold: [orders, GMV]
      if (k === 'grab' && day === date && at(m, 'Kaya Toast Club', 2)) return reading(m, k, daysAgo(3));       // same as the day before
      if (k === 'fp' && (at(m, 'Cloud Bakehouse', 6) || at(m, 'Cloud Bakehouse', 7))) return [1, 23.45];       // the same as well, but one order at CloudRetail: normal
      const [o, g] = READS[m.brand][k], quiet = at(m, 'Satay After Dark', 5) ? 0.6 : 1;      // entered twice: both together are still no odd day
      const orders = Math.max(1, Math.round(o * [1.2, 0.8, 0.9, 0.95, 1, 1.2, 1.3][new Date(day).getUTCDay()] * quiet * (0.8 + 0.4 * dice(m.brand + day + k))));
      /* the cents come from brand and day: no two evenings or brands are the same by chance, which is what the Checker looks for */
      const gmv = cents(Math.floor(orders * g / o * (0.94 + 0.12 * dice(k + day + m.brand)))
        + (13 * orders + 37 * ALL.indexOf(m) + 41 * Date.parse(day) / 864e5) % 100 / 100);
      return [orders, k === 'grab' && at(m, 'Pandan Bakehouse', 9) ? cents(gmv * 10) : gmv];     // one digit too many
    };
    const row = (m, type, hour, rest) => ({
      recordId: `S1-${m.kitchen}-${m.brand.toLowerCase().replace(/[^a-z]/g, '')}-demo-${date.replace(/-/g, '')}-${type === 'closing' ? 'C' : 'B'}`,
      recordType: type, salesDate: date, timestamp: `${date} ${hour}:${String(10 + Math.floor(49 * dice(date + m.brand)))}:00`,
      kitchen: m.kitchen, brand: m.brand, sfdcId: m.sfdcId, status: 'Operated',
      staff: `${CREW[1 + Math.floor(3 * dice(date))]} (st-demo)`, channels: {},
      edited: false, baselineRef: '', billables: {}, billingFlag: type === 'closing' ? 'OK' : '', notes: '', ...rest });
    const leftOut = (m) => m.last < date || (m.brand === 'Wok & Ladle' && dom === '09') || at(m, 'Wok & Ladle', 3);
    return ALL.filter((m) => !leftOut(m)).flatMap((m) => {
      if (m.brand === 'Midnight Mochi' && weekday === 1) return [row(m, 'closing', '21', { status: 'Not operated' })];
      const channels = {}, billables = {}, notes = [];
      const stuck = m.overnight && dom === '17';
      ['grab', 'fp'].forEach((k) => {
        const none = k === 'fp' && at(m, 'Bao Department', 1);      // 0 and no photo
        const [orders, gmv] = none ? [0, 0] : reading(m, k), [oo, og] = m.overnight ? OPENING[k] : [0, 0];
        channels[k] = { ...ch(orders + oo, cents(gmv + og)), noSales: none };
        if (!stuck) billables[k] = { orders, gmv };
      });
      if (m.brand === 'Satay After Dark' && weekday > 4) {        // two orders were still waiting for a rider
        const extras = [['GF-318', 24.60], ['GF-322', 31.90]].map(([orderRef, gmv]) => ({ gmv, aiGmv: gmv, conf: 'high', orderRef, photo: '', photoId: '' }));
        const c = channels.grab;
        channels.grab = { ...c, extras, orders: c.orders + 2, gmv: cents(c.gmv + 56.50) };
        billables.grab = { orders: channels.grab.orders, gmv: channels.grab.gmv };
        notes.push('incl. 2 pending-pickup orders $56.50 — see Grab Extras photos');
      }
      if (m.overnight) notes.push(stuck ? 'NO MORNING BASELINE — flagged for supervisor review' : '24H: opening deducted');
      const closing = row(m, 'closing', '21', { channels, billables, edited: dice(m.brand + date) < 0.05,
        baselineRef: m.overnight && !stuck ? 'demo-B' : '', billingFlag: stuck ? 'NO_BASELINE' : 'OK', notes: notes.join('; ') });
      return [closing, ...(at(m, 'Satay After Dark', 5) ? [{ ...closing, recordId: `${closing.recordId}-2` }] : []),
        ...(m.overnight && !stuck ? [row(m, 'baseline', '10', { status: '', channels: { grab: ch(...OPENING.grab), fp: ch(...OPENING.fp) } })] : [])];
    });
  };
  const savedHere = new Map();               // record id -> what was saved in this preview, until it is reloaded
  const rowsOf = (date) => {
    const rows = (date === today ? TODAY_RECORDS : evening(date)).map((r) => savedHere.get(r.recordId) || r);
    return rows.concat([...savedHere.values()].filter((r) => r.salesDate === date && !rows.includes(r)));
  };
  function keep(p) {                         // it shows up in the next read
    const day = rowsOf(p.salesDate), closing = p.recordType === 'closing';
    const before = day.find((r) => r.recordId === p.recordId);     // corrected: the time of the first save stays
    const opening = closing && day.find((r) => r.recordType === 'baseline' && r.brand === p.brand);
    const stuck = closing && !opening && MERCHANTS.find((m) => m.brand === p.brand).overnight;
    const channels = {}, billables = {};
    Object.entries(p.channels).forEach(([k, c]) => {
      const extras = c.extras || [];
      const orders = (c.finalOrders || 0) + extras.length, gmv = cents(extras.reduce((t, e) => t + e.gmv, c.finalGmv || 0));
      channels[k] = { ...ch(c.finalOrders, c.finalGmv), orders, gmv, extras, noSales: !!c.noSales };
      const at10 = (opening && opening.channels[k]) || { orders: 0, gmv: 0 };
      if (closing && OPENING[k] && !stuck) billables[k] = { orders: Math.max(0, orders - at10.orders), gmv: Math.max(0, cents(gmv - at10.gmv)) };
    });
    savedHere.set(p.recordId, { recordId: p.recordId, recordType: p.recordType, salesDate: p.salesDate,
      timestamp: before ? before.timestamp : p.confirmedAt, kitchen: p.kitchen, brand: p.brand, sfdcId: p.sfdcId,
      status: p.kitchenStatus, staff: `${p.staffName} (st-demo)`, channels, edited: !!before,
      baselineRef: opening ? opening.recordId : '', billables, billingFlag: stuck ? 'NO_BASELINE' : closing ? 'OK' : '',
      notes: before ? before.notes : '' });
  }
  const marks = [];
  let changes = 0;
  const licName = (m) => `S1 - ${m.kitchen === 'CR' ? 'CloudRetail' : m.kitchen} - ${m.brand}`;
  function demoChecker(query) {
    const block = (from, to) => {
      const recs = [], notes = {};
      for (let d = from; d <= to; d = daysAgo(-1, d)) {
        rowsOf(d).filter((r) => r.recordType === 'closing').map((r) => ({ i: ALL.findIndex((m) => m.brand === r.brand), r }))
          .sort((a, b) => a.i - b.i).forEach(({ i, r }) => {
            const read = (k, from = r.channels) => { const c = from[k] || {}; return [c.orders || 0, c.gmv || 0]; };
            const [sgo, sgg, sfo, sfg] = [...read('grab'), ...read('fp')], sold = [...read('grab', r.billables), ...read('fp', r.billables)];
            const opened = r.baselineRef && { ogo: sgo - sold[0], ogg: cents(sgg - sold[1]), ofo: sfo - sold[2], ofg: cents(sfg - sold[3]) };
            const stuck = r.billingFlag === 'NO_BASELINE';
            if (r.notes || opened) notes[recs.length] = { note: r.notes, ...(opened || stuck ? { sgo, sgg, sfo, sfg, ...opened } : {}) };
            const savedMin = Math.floor((Date.parse(`${r.timestamp.replace(' ', 'T')}Z`) - Date.parse(d)) / 6e4);     // counted from 00:00 of the sales day
            recs.push([i, Number(d.replace(/-/g, '')), Math.max(0, STATUS.indexOf(r.status)),
              ...sold, ...read('others'), ...read('dinein'), ...read('promodinein'), savedMin,
              (r.edited ? 1 : 0) | (stuck ? 2 | 64 : 0) | (r.billingFlag === 'CHECK' ? 4 : 0) | (d <= OLD_FORM_UNTIL ? 16 : 0),
              d <= OLD_FORM_UNTIL ? 0 : (sgo || sgg ? 1 : 0) | (sfo || sfg ? 2 : 0),       // where there are sales there is a photo
              CREW.indexOf(r.staff.replace(/ \(st-.*/, ''))]);
          });
      }
      return { recs, notes };
    };
    const said = { version: `demo-${today}-${changes}`, now: `${today}T21:20:00+08:00`, readAt: `${today} 21:19`,
      behind: false, problem: false };       // always 21:20, so that the round is half done at any hour
    if (query.get('v') === said.version) return { ...said, unchanged: true };
    const months = [...Array(17)].map((_, i) => new Date(Date.UTC(2024, 10 + i, 1)).toISOString().slice(0, 7));
    const typed = (m, i) => Object.fromEntries(months.slice(i > 6 ? 8 : 0).map((mon) => [mon,
      Math.round(30 * (READS[m.brand].grab[1] + READS[m.brand].fp[1]) * (0.8 + 0.4 * dice(m.brand + mon)))]));
    const hist = Object.fromEntries(ALL.map((m, i) => [licName(m), typed(m, i)]));
    hist.S1 = Object.fromEntries(months.map((mon) => [mon,            // the site's own total: one that left before is still in it
      Math.round(1.06 * Object.values(hist).reduce((t, h) => t + (h[mon] || 0), 0))]));
    const out = { ...said, head: {
      sites: [['S1', 'Tampines (demo)']], staff: CREW,
      lic: ALL.map((m) => ({ name: licName(m), site: 'S1', unit: m.kitchen, brand: m.brand, type: m.kitchen === 'CR' ? 'CR' : 'K',
        on: !m.last, inMap: true, h24: !!m.overnight, first: FIRST, last: m.last || today, irregular: false })),
      histMonths: months, hist, marks: [...marks], unread: [], editDays: 30 },
      new: block(daysAgo(31), today) };
    const version = `demo-old-${today}`;
    if (query.get('old') !== version) out.old = { version, ...block(FIRST, daysAgo(32)) };
    return out;
  }
  function demoMark({ licensee, date, gmv, orders, checked, reason }) {      // it belongs to exactly these figures
    const mark = [licensee, Number(date.replace(/-/g, '')), gmv, orders];
    const at = marks.findIndex((x) => mark.every((v, i) => v === x[i]));
    if (at >= 0) marks.splice(at, 1);
    if (checked) marks.push([...mark, 'Demo User', `${today} 21:20`, reason.trim()]);
    changes += 1;
  }

  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const reply = (body, status = 200) =>
    ({ ok: status < 400, status, json: async () => body });

  async function fetch_(path, opts) {
    const method = (opts && opts.method) || 'GET';
    const p = path.split('?')[0];
    const query = new URLSearchParams(path.split('?')[1] || '');

    if (p === '/api/catalog') {
      return reply({ sites: [{ id: 'S1', name: 'Tampines (demo)' }],
        staff: [{ id: 'st-demo', name: 'Demo User', homeSites: ['S1'],
                  needsPin: false, partTimer: false, reports: true }],
        customers: [], merchants: MERCHANTS });
    }
    /* Every staff endpoint must be answered here, not only the ones the happy
       path uses: "I'm not on the list" is one tap away on the demo login screen,
       and before this it wrote a real row to the live Staff sheet. */
    if (p === '/api/staff/verify' || p === '/api/staff/pin') {
      await wait(350);
      return reply({ ok: true, token: 'demo-session',
        staff: { id: 'st-demo', name: 'Demo User', reports: true } });
    }
    if (p === '/api/staff' && method === 'POST') {
      await wait(400);
      let name = 'Demo User';
      try { name = JSON.parse(opts.body || '{}').name || name; } catch (e) { /* keep */ }
      return reply({ ok: true, token: 'demo-session',
        staff: { id: 'st-demo-new', name, home: 'S1', homeSites: ['S1'],
                 partTimer: false, needsPin: false, reports: true } });
    }
    if (p === '/api/records/today') {
      await wait(400);
      return reply({ records: rowsOf(today) });
    }
    if (p === '/api/records' && method === 'GET') {
      await wait(400);
      const from = query.get('from'), to = query.get('to'), records = [];
      // a week and a month come without yesterday, as if nobody had entered it: Review has a day to fill in
      for (let d = from; d <= to; d = daysAgo(-1, d)) if (from === to || d !== daysAgo(1)) records.push(...rowsOf(d));
      return reply({ records });
    }
    if (p === '/api/checker') {
      await wait(500);
      return reply(demoChecker(query));
    }
    if (p === '/api/checker/photos') {
      return reply({ entries: rowsOf(query.get('date')).filter((r) => r.recordType === 'closing' && licName(r) === query.get('licensee'))
        .map(() => ({ extras: {} })) });      // no pictures in the preview
    }
    if (p === '/api/checker/marks' && method === 'POST') {
      const mark = JSON.parse(opts.body);
      if (mark.checked && !mark.reason.trim()) return reply({ detail: 'Write the reason first' }, 400);
      demoMark(mark);
      return reply({ ok: true });
    }
    if (p === '/api/extract') {
      await wait(1200);                       // feel of the real read
      let body = {};
      try { body = JSON.parse(opts.body || '{}'); } catch (e) { /* keep {} */ }
      const read = (READS[body.brand] || { grab: [11, 264.80], fp: [5, 118.20] })[body.channel]
        || [11, 264.80];
      return reply({ orders: read[0], gmv: read[1], confidence: 'high',
        screen_summary: 'demo read — invented figures', zero_sales: false,
        wrong_channel: false, notes: '', photoLink: '', photoId: '' });
    }
    if (p === '/api/records' && method === 'POST') {
      await wait(550);
      keep(JSON.parse(opts.body));
      changes += 1;
      return reply({ ok: true, replay: false, photoLinks: {}, extrasLinks: {},
        billing: 'OK', warnings: [] });
    }
    if (p === '/api/billing') {
      return reply(demoBilling(query));
    }
    // staff registration, pin change, merchants … — not part of the preview
    return reply({ error: 'not in the demo' }, 404);
  }

  return { fetch: fetch_ };
})();
