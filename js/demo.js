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

  /* ---------- the days before, for Review ----------
     The same brand and day always give the same figures, busier from Friday to Sunday. Yesterday has no
     records at all: a round nobody entered. On the 9th of a month one brand was left out, and on the 17th the
     opening GMV of the 24-hour brand could not be deducted. */
  const OPENING = { grab: [5, 121.30], fp: [2, 44.10] };         // its 10 am reading, on every day
  const cents = (x) => Math.round(x * 100) / 100;
  const daysAgo = (n, from = today) => new Date(Date.parse(from) - n * 864e5).toISOString().slice(0, 10);
  const dice = (key) => {                    // 0 to 1, always the same for the same key
    let h = 2166136261;
    for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
  function evening(date) {                   // one past day, as GET /api/records sends it
    if (date >= daysAgo(1)) return [];
    const weekday = new Date(date).getUTCDay();
    const dom = date.slice(8);
    const row = (m, type, hour, rest) => ({
      recordId: `S1-${m.kitchen}-${m.brand.toLowerCase().replace(/[^a-z]/g, '')}-demo-${date.replace(/-/g, '')}-${type === 'closing' ? 'C' : 'B'}`,
      recordType: type, salesDate: date, timestamp: `${date} ${hour}:${String(10 + Math.floor(49 * dice(date + m.brand)))}:00`,
      kitchen: m.kitchen, brand: m.brand, sfdcId: m.sfdcId, status: 'Operated',
      staff: `${['Nur', 'Wei', 'Ravi'][Math.floor(3 * dice(date))]} (st-demo)`, channels: {},
      edited: false, baselineRef: '', billables: {}, billingFlag: type === 'closing' ? 'OK' : '', notes: '', ...rest });
    return MERCHANTS.filter((m) => !(m.brand === 'Wok & Ladle' && dom === '09')).flatMap((m) => {
      if (m.brand === 'Midnight Mochi' && weekday === 1) return [row(m, 'closing', '21', { status: 'Not operated' })];
      const channels = {}, billables = {}, notes = [];
      const stuck = m.overnight && dom === '17';
      ['grab', 'fp'].forEach((k) => {
        const [o, g] = READS[m.brand][k];
        const orders = Math.max(1, Math.round(o * [1.2, 0.8, 0.9, 0.95, 1, 1.2, 1.3][weekday] * (0.8 + 0.4 * dice(m.brand + date + k))));
        const gmv = cents(orders * g / o * (0.94 + 0.12 * dice(k + date + m.brand)));
        const [oo, og] = m.overnight ? OPENING[k] : [0, 0];
        channels[k] = ch(orders + oo, cents(gmv + og));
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
      return m.overnight && !stuck
        ? [closing, row(m, 'baseline', '10', { status: '', channels: { grab: ch(...OPENING.grab), fp: ch(...OPENING.fp) } })] : [closing];
    });
  }
  const savedHere = new Map();               // `date kitchen brand` -> what was saved in this preview, until it is reloaded
  const nightOf = (r) => `${r.salesDate} ${r.kitchen} ${r.brand}`;
  function rowsOf(date) {
    const rows = evening(date).map((r) => (r.recordType === 'closing' && savedHere.get(nightOf(r))) || r);
    return rows.concat([...savedHere.values()].filter((r) => r.salesDate === date && !rows.includes(r)));
  }
  function keep(p) {                         // a corrected or added past day shows up in the next read
    const before = evening(p.salesDate).find((r) => r.recordType === 'closing' && nightOf(r) === nightOf(p));
    const channels = {}, billables = {};
    Object.entries(p.channels).forEach(([k, c]) => {
      const extras = c.extras || [];
      const orders = (c.finalOrders || 0) + extras.length, gmv = cents(extras.reduce((t, e) => t + e.gmv, c.finalGmv || 0));
      channels[k] = { ...ch(c.finalOrders, c.finalGmv), orders, gmv, extras, noSales: !!c.noSales };
      const [oo, og] = before && before.baselineRef ? OPENING[k] || [0, 0] : [0, 0];
      if (k === 'grab' || k === 'fp') billables[k] = { orders: orders - oo, gmv: cents(gmv - og) };
    });
    savedHere.set(nightOf(p), { recordId: p.recordId, recordType: 'closing', salesDate: p.salesDate,
      timestamp: before ? before.timestamp : p.confirmedAt, kitchen: p.kitchen, brand: p.brand, sfdcId: p.sfdcId,
      status: p.kitchenStatus, staff: `${p.staffName} (st-demo)`, channels, edited: !!before,
      baselineRef: before ? before.baselineRef : '', billables, billingFlag: 'OK', notes: before ? before.notes : '' });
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
      return reply({ records: TODAY_RECORDS });
    }
    if (p === '/api/records' && method === 'GET') {
      await wait(400);
      const records = [];
      for (let d = query.get('from'); d <= query.get('to'); d = daysAgo(-1, d)) records.push(...rowsOf(d));
      return reply({ records });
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
      const saved = JSON.parse(opts.body);
      if (saved.recordType === 'closing' && saved.salesDate !== today) keep(saved);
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
