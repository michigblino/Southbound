/* The Worn Road v2 – calculation core.
 * Pure functions only: no DOM, no network, no storage. Runs in the browser
 * (window.WornCore) and in Node tests (module.exports).
 * Money is EUR. Every estimate is a [low, high] range; an amount the person
 * entered or booked is exact; a missing amount stays unknown (null), never 0.
 */
(function (g) {
  'use strict';

  const DAY = 86400000;
  const ISO = /^\d{4}-\d{2}-\d{2}$/;

  // ---------- dates ----------
  const validDate = s => typeof s === 'string' && ISO.test(s) && new Date(s + 'T12:00:00Z').toISOString().slice(0, 10) === s;
  const toMs = s => Date.parse(s + 'T12:00:00Z');
  const addDays = (s, n) => new Date(toMs(s) + n * DAY).toISOString().slice(0, 10);
  const diffDays = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY);

  // ---------- geo ----------
  function km(a, b) {
    const r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const v = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(v)));
  }

  // ---------- price levels ----------
  // Rough backpacker price level per country, 1 (very cheap) to 5 (very expensive).
  // Model estimate as of 2026, not a quote. Subregion default, then country overrides.
  const SUBREGION_LEVEL = {
    'South America': 2, 'Central America': 2, 'Caribbean': 4, 'North America': 5,
    'Western Europe': 5, 'Northern Europe': 5, 'Southern Europe': 4, 'Eastern Europe': 3, 'Central Europe': 3, 'Southeast Europe': 2,
    'South-Eastern Asia': 2, 'Southern Asia': 1, 'Eastern Asia': 4, 'Central Asia': 2, 'Western Asia': 3,
    'Northern Africa': 2, 'Western Africa': 2, 'Middle Africa': 2, 'Eastern Africa': 2, 'Southern Africa': 3,
    'Australia and New Zealand': 5, 'Melanesia': 3, 'Micronesia': 4, 'Polynesia': 4
  };
  const COUNTRY_LEVEL = {
    BO: 1, PE: 2, CO: 2, EC: 2, AR: 3, BR: 3, CL: 4, UY: 4, PY: 2, VE: 2, GY: 3, SR: 3, GF: 4, FK: 5,
    MX: 2, CR: 4, PA: 3, BZ: 3, GT: 2, NI: 1, HN: 2, SV: 2, CU: 3, DO: 3, JM: 4, HT: 2, PR: 4,
    US: 5, CA: 5, GL: 5, BM: 5,
    PT: 3, ES: 4, IT: 4, GR: 3, HR: 4, SI: 4, ME: 3, AL: 2, MK: 2, RS: 2, BA: 2, XK: 2, BG: 2, RO: 2,
    HU: 3, PL: 3, CZ: 3, SK: 3, MD: 2, UA: 2, BY: 2, RU: 3, TR: 2, GE: 2, AM: 2, AZ: 2, CY: 4, MT: 4,
    EE: 3, LV: 3, LT: 3, CH: 5, NO: 5, IS: 5, IE: 5, GB: 5, DK: 5, SE: 5, FI: 5, NL: 5, BE: 4, LU: 5,
    FR: 4, DE: 4, AT: 4, MC: 5, LI: 5, AD: 4,
    VN: 1, LA: 1, KH: 1, MM: 1, TH: 2, ID: 2, MY: 2, PH: 2, SG: 5, BN: 4, TL: 2,
    IN: 1, NP: 1, BD: 1, PK: 1, LK: 2, MV: 4, BT: 5, CN: 3, JP: 4, KR: 4, TW: 3, HK: 5, MO: 4, MN: 2,
    KZ: 2, KG: 1, UZ: 1, TJ: 1, TM: 3, IL: 5, JO: 3, AE: 5, QA: 5, SA: 4, OM: 4, BH: 4, KW: 4, LB: 3,
    IR: 1, IQ: 2, SY: 2, YE: 2,
    MA: 2, EG: 2, TN: 2, DZ: 2, LY: 3, ZA: 3, NA: 3, BW: 4, ZW: 3, ZM: 3, MZ: 2, MW: 1, TZ: 3, KE: 3,
    UG: 2, RW: 3, ET: 2, MG: 1, SN: 2, GH: 2, NG: 2, CM: 2, SC: 5, MU: 4, CV: 3, RE: 4,
    AU: 5, NZ: 5, FJ: 3, PF: 5, NC: 5, WS: 3, TO: 3, VU: 3, PG: 3, AQ: 5
  };
  function priceLevel(cc, countries) {
    if (COUNTRY_LEVEL[cc]) return COUNTRY_LEVEL[cc];
    const sub = countries && countries[cc] ? countries[cc][3] : '';
    return SUBREGION_LEVEL[sub] || 3;
  }

  // Per person and day, hostel style, EUR: [low, high] for lodging, food, local transport + activities.
  const DAILY = {
    1: { lodging: [6, 12], food: [7, 12], other: [5, 12] },
    2: { lodging: [10, 18], food: [10, 17], other: [8, 18] },
    3: { lodging: [15, 28], food: [15, 25], other: [10, 22] },
    4: { lodging: [22, 40], food: [22, 35], other: [14, 30] },
    5: { lodging: [35, 60], food: [30, 50], other: [20, 40] }
  };
  const STYLES = {
    camping: { lodging: 0.6, food: 0.85, other: 1, shared: false },
    hostel: { lodging: 1, food: 1, other: 1, shared: false },
    budget: { lodging: 2, food: 1.15, other: 1.1, shared: true },
    midrange: { lodging: 3.5, food: 1.7, other: 1.4, shared: true }
  };

  /** Daily cost range for all travelers at one place. */
  function dailyCost(level, style, travelers, lodgingFree) {
    const base = DAILY[level] || DAILY[3];
    const s = STYLES[style] || STYLES.hostel;
    const n = Math.max(1, travelers | 0);
    // A private room is shared: from two people each pays ~55 % of the room.
    const roomShare = s.shared && n > 1 ? 0.55 * n : n;
    const lodging = lodgingFree ? [0, 0] : base.lodging.map(v => v * s.lodging * roomShare);
    const food = base.food.map(v => v * s.food * n);
    const other = base.other.map(v => v * s.other * n);
    return { lodging, food, other };
  }

  // ---------- transfers ----------
  const GROUND_PER_KM = { 1: [0.025, 0.05], 2: [0.035, 0.07], 3: [0.05, 0.1], 4: [0.07, 0.15], 5: [0.12, 0.28] };
  const MODES = ['auto', 'drive', 'ground', 'flight', 'ferry', 'none'];

  /** Estimate one leg. Returns mode actually used, hours, km and a [low, high] range for all travelers. */
  function estimateLeg(from, to, opts) {
    const o = opts || {};
    const n = Math.max(1, o.travelers | 0);
    const d = km(from, to);
    const lvl = Math.round(((o.levelFrom || 3) + (o.levelTo || 3)) / 2);
    let mode = MODES.includes(o.mode) ? o.mode : 'auto';
    const road = d * 1.35;
    const groundHours = road / 55 + 0.5;
    if (mode === 'auto') {
      if (d < 25) mode = 'ground';
      else if (o.sameRegion === false) mode = 'flight';
      // Longest bus ride that still counts as reasonable, by travel style.
      else mode = groundHours <= ({ camping: 20, hostel: 20, budget: 14, midrange: 10 }[o.style] || 14) ? 'ground' : 'flight';
    }
    let hours, low, high;
    if (mode === 'none') { hours = d < 25 ? 0.5 : groundHours; low = 0; high = 0; }
    else if (d < 25) { hours = 1; low = 2; high = 10; }
    else if (mode === 'ground') {
      const [a, b] = GROUND_PER_KM[lvl] || GROUND_PER_KM[3];
      hours = groundHours; low = Math.max(3, road * a); high = Math.max(8, road * b);
    } else if (mode === 'ferry') {
      const [a, b] = GROUND_PER_KM[lvl] || GROUND_PER_KM[3];
      hours = d / 30 + 1; low = Math.max(10, road * a * 1.5); high = Math.max(30, road * b * 1.5);
    } else {
      hours = d / 780 + 3; low = 40 + d * 0.045; high = 110 + d * 0.11;
    }
    return { mode, km: Math.round(d), hours: Math.round(hours * 10) / 10, range: [Math.round(low * n), Math.round(high * n)] };
  }

  /** Days a leg moves the calendar: short trips arrive the same day, long ones overnight or later. */
  const legDays = hours => (hours > 10 ? Math.ceil(hours / 24) : 0);

  // ---------- Claude's estimates, checked against the model ----------
  const AI_MODES = { bus: 'ground', train: 'ground', car: 'ground', shared: 'ground', taxi: 'ground', minibus: 'ground', flight: 'flight', plane: 'flight', ferry: 'ferry', boat: 'ferry', walk: 'none', none: 'none' };
  const pair = v => (Array.isArray(v) && v.length === 2 && v.every(x => Number.isFinite(Number(x)) && Number(x) >= 0) ? [Math.min(+v[0], +v[1]), Math.max(+v[0], +v[1])] : null);

  /** Accept Claude's transfer for a leg only if time and price are physically and economically plausible. */
  function checkAiLeg(ai, from, to, opts) {
    if (!ai || typeof ai !== 'object') return null;
    const mode = AI_MODES[String(ai.mode || '').toLowerCase()];
    const hours = Number(ai.hours);
    const eur = pair(ai.eur);
    if (!mode || !eur || !Number.isFinite(hours) || hours <= 0) return null;
    const d = km(from, to);
    // Fastest believable door-to-door average per mode, and a generous slowest one.
    const fastest = { flight: d / 850 + 1, ferry: d / 70, ground: d / 95, none: 0 }[mode];
    if (hours < fastest || (d > 30 && hours > d / 8 + 4)) return null;
    if (mode !== 'none') {
      const model = estimateLeg(from, to, { ...opts, mode, travelers: 1 });
      if (eur[1] < model.range[0] * 0.25 || eur[0] > model.range[1] * 4) return null;
    }
    return { mode, hours, eur };
  }

  /** Accept Claude's daily costs for a place only if they sit within a wide band around the country model. */
  function checkAiDaily(ai, level) {
    if (!ai || typeof ai !== 'object') return null;
    const bed = pair(ai.bed), food = pair(ai.food), local = pair(ai.local);
    if (!bed || !food || !local) return null;
    const base = DAILY[level] || DAILY[3];
    const lo = base.lodging[0] * 0.5 + base.food[0] + base.other[0];
    const hi = base.lodging[1] * 4 + base.food[1] + base.other[1];
    const aiLo = bed[0] + food[0] + local[0], aiHi = bed[1] + food[1] + local[1];
    if (aiHi < lo * 0.4 || aiLo > hi * 2.5) return null;
    return { bed, food, local };
  }
  const extrasTotal = list => (Array.isArray(list) ? list : []).reduce((n, x) => n + (Array.isArray(x) && Number.isFinite(Number(x[1])) && Number(x[1]) > 0 ? Math.min(5000, Number(x[1])) : 0), 0);

  // ---------- road trips with an own or rented vehicle ----------
  // Fuel EUR per litre [petrol, diesel], rough 2025/26 averages. Model estimates, not live prices.
  const FUEL = {
    DE: [1.75, 1.65], AT: [1.6, 1.55], CH: [1.85, 1.9], FR: [1.8, 1.7], IT: [1.85, 1.75], ES: [1.55, 1.45], PT: [1.75, 1.6], NL: [2.0, 1.75], BE: [1.75, 1.75],
    LU: [1.55, 1.45], DK: [1.95, 1.75], SE: [1.7, 1.75], NO: [2.0, 1.85], FI: [1.85, 1.75], IS: [2.1, 2.0], GB: [1.65, 1.7], IE: [1.8, 1.7], PL: [1.45, 1.45],
    CZ: [1.55, 1.5], SK: [1.6, 1.5], HU: [1.55, 1.55], SI: [1.5, 1.5], HR: [1.5, 1.45], BA: [1.4, 1.4], RS: [1.55, 1.55], ME: [1.5, 1.4], AL: [1.85, 1.75],
    MK: [1.35, 1.25], GR: [1.85, 1.65], BG: [1.3, 1.3], RO: [1.45, 1.5], TR: [1.3, 1.3], EE: [1.7, 1.6], LV: [1.65, 1.6], LT: [1.6, 1.55], CY: [1.45, 1.45],
    MT: [1.34, 1.21], MA: [1.3, 1.15], US: [0.9, 1.0], CA: [1.15, 1.25], MX: [1.15, 1.2], AU: [1.15, 1.2], NZ: [1.6, 1.2], CL: [1.25, 1.05], AR: [1.1, 1.1],
    BR: [1.15, 1.1], PE: [1.2, 1.1], BO: [0.5, 0.5], CO: [0.85, 0.65], EC: [0.65, 0.45], UY: [1.85, 1.55], ZA: [1.2, 1.15], NA: [1.05, 1.05], TH: [1.0, 0.85],
    VN: [0.85, 0.75], MY: [0.5, 0.55], ID: [0.6, 0.4], IN: [1.15, 1.05], JP: [1.05, 0.95], KR: [1.15, 1.05], AE: [0.7, 0.7], SA: [0.6, 0.45], GE: [1.05, 1.05],
    AM: [1.1, 1.1], KZ: [0.5, 0.55], MN: [0.8, 0.8], CR: [1.2, 1.1], PA: [0.95, 0.9], GT: [0.95, 0.85]
  };
  const FUEL_BY_LEVEL = { 1: [0.95, 0.9], 2: [1.15, 1.1], 3: [1.35, 1.3], 4: [1.6, 1.5], 5: [1.8, 1.7] };
  // Average toll per road km for a car, motorway share included; vignettes once per country (short-term, car or van up to 3.5 t).
  const TOLL_PER_KM = { FR: 0.05, IT: 0.045, ES: 0.015, PT: 0.05, HR: 0.035, GR: 0.04, PL: 0.01, NO: 0.03, IE: 0.01, US: 0.01, JP: 0.08, TR: 0.01, RS: 0.03, MK: 0.02, MA: 0.02, CL: 0.03, AR: 0.01, BR: 0.02, MX: 0.04, ZA: 0.01, AU: 0.005 };
  const VIGNETTE = { AT: 12, CH: 42, SI: 16, CZ: 13, SK: 12, HU: 15, BG: 8, RO: 4 };
  // Campsite per night for the vehicle and two people, by price level.
  const CAMP = { 1: [8, 16], 2: [12, 22], 3: [18, 32], 4: [25, 45], 5: [32, 60] };
  const VEHICLES = {
    car: { speed: 70, wear: 0.04, camp: 0.8, toll: 1, use: { petrol: 7, diesel: 6, electric: 18, lpg: 9 } },
    van: { speed: 65, wear: 0.06, camp: 1, toll: 1, use: { petrol: 10, diesel: 8.5, electric: 24, lpg: 12 } },
    motorhome: { speed: 60, wear: 0.09, camp: 1.2, toll: 1.6, use: { petrol: 13, diesel: 11, electric: 30, lpg: 15 } },
    moto: { speed: 65, wear: 0.04, camp: 0.7, toll: 0.6, use: { petrol: 5, diesel: 5, electric: 10, lpg: 5 } }
  };
  const SLEEP = { campsite: 1, mixed: 0.5, wild: 0.15, lodging: null };
  const FUELS = ['petrol', 'diesel', 'electric', 'lpg'];
  const EU_CHARGE = new Set(['DE', 'AT', 'CH', 'FR', 'IT', 'ES', 'PT', 'NL', 'BE', 'LU', 'DK', 'SE', 'NO', 'FI', 'IS', 'GB', 'IE', 'PL', 'CZ', 'SK', 'HU', 'SI', 'HR', 'GR', 'EE', 'LV', 'LT']);

  /** A trip's vehicle with defaults filled in, or null for travel by public transport. */
  function cleanVehicle(v) {
    if (!v || typeof v !== 'object' || !VEHICLES[v.kind]) return null;
    const fuel = FUELS.includes(v.fuel) ? v.fuel : 'diesel';
    const use = Number(v.consumption);
    return {
      kind: v.kind, rental: !!v.rental, fuel,
      consumption: Number.isFinite(use) && use > 0 && use < 80 ? use : VEHICLES[v.kind].use[fuel],
      sleep: Object.prototype.hasOwnProperty.call(SLEEP, v.sleep) ? v.sleep : 'campsite',
      maxDriveHours: Math.max(2, Math.min(12, Number(v.maxDriveHours) || 5)),
      rentalPerDay: num(v.rentalPerDay), fuelPrice: num(v.fuelPrice)
    };
  }
  /** Price per litre (or kWh) at a place: own setting, then Claude's local price if plausible, then the table. */
  function fuelPrice(cc, vehicle, level, aiPrice) {
    if (vehicle.fuelPrice !== null) return [vehicle.fuelPrice, vehicle.fuelPrice];
    let base;
    if (vehicle.fuel === 'electric') base = EU_CHARGE.has(cc) ? 0.55 : 0.4;
    else {
      const row = FUEL[cc] || FUEL_BY_LEVEL[level] || FUEL_BY_LEVEL[3];
      base = vehicle.fuel === 'diesel' ? row[1] : vehicle.fuel === 'lpg' ? row[0] * 0.55 : row[0];
    }
    const a = Number(aiPrice);
    if (Number.isFinite(a) && a > base * 0.4 && a < base * 2.5) return [Math.min(a, base), Math.max(a, base)];
    return [base * 0.95, base * 1.08];
  }
  /** A driving leg: road km, hours at the wheel, fuel, tolls and wear (wear only for an own vehicle). */
  function driveLeg(from, to, vehicle, o) {
    const spec = VEHICLES[vehicle.kind];
    const d = km(from, to);
    const road = d * 1.3;
    const hours = d < 25 ? 0.5 : road / spec.speed + 0.3;
    const pA = fuelPrice(from.cc, vehicle, o.levelFrom, o.fuelFrom), pB = fuelPrice(to.cc, vehicle, o.levelTo, o.fuelTo);
    const per = [(pA[0] + pB[0]) / 2, (pA[1] + pB[1]) / 2];
    const fuel = per.map(p => road / 100 * vehicle.consumption * p);
    const toll = road * (((TOLL_PER_KM[from.cc] || 0) + (TOLL_PER_KM[to.cc] || 0)) / 2) * spec.toll;
    const tolls = [toll * 0.8, toll * 1.3];
    const wear = vehicle.rental ? 0 : road * spec.wear;
    return { mode: 'drive', km: Math.round(d), roadKm: Math.round(road), hours: Math.round(hours * 10) / 10, range: [Math.round(fuel[0] + tolls[0]), Math.round(fuel[1] + tolls[1])], fuel: fuel.map(Math.round), tolls: tolls.map(Math.round), wear: Math.round(wear) };
  }
  /** A ferry that carries the vehicle and everyone in it. */
  function vehicleFerry(from, to, vehicle, travelers) {
    const d = km(from, to);
    const big = vehicle.kind === 'motorhome' ? 1.5 : vehicle.kind === 'moto' ? 0.5 : 1;
    const n = Math.max(1, travelers | 0);
    return { mode: 'ferry', km: Math.round(d), hours: Math.round((d / 30 + 1.5) * 10) / 10, range: [Math.round((40 + d * 0.2) * big + n * (10 + d * 0.03)), Math.round((120 + d * 0.5) * big + n * (30 + d * 0.08))], wear: 0 };
  }
  /** One night on a campsite (or the mix of free nights and campsites) for the vehicle and all travelers. */
  function campNight(level, vehicle, travelers, aiCamp) {
    const n = Math.max(1, travelers | 0);
    const people = n === 1 ? 0.85 : 1 + 0.15 * (n - 2);
    const base = (CAMP[level] || CAMP[3]).map(v => v * VEHICLES[vehicle.kind].camp * people);
    let night = base;
    const a = Array.isArray(aiCamp) && aiCamp.length === 2 ? aiCamp.map(Number) : null;
    if (a && a.every(Number.isFinite) && a[1] >= base[0] * 0.3 && a[0] <= base[1] * 3) night = [Math.min(a[0], a[1]), Math.max(a[0], a[1])];
    const share = SLEEP[vehicle.sleep] ?? 1;
    return night.map(v => v * share);
  }

  // ---------- trip ----------
  const FIXED_KEYS = ['outbound', 'return', 'insurance', 'visa', 'gear', 'other'];
  let idCounter = 0;
  const newId = prefix => (prefix || 'id') + '-' + Date.now().toString(36) + '-' + (idCounter++).toString(36) + Math.random().toString(36).slice(2, 6);

  function newTrip(fields) {
    const f = fields || {};
    return {
      kind: 'trip', v: 1, id: f.id || newId('trip'), name: f.name || '',
      start: validDate(f.start) ? f.start : null, travelers: f.travelers || 1, style: f.style || 'hostel',
      budget: { target: f.target ?? null, cap: f.cap ?? null, reserve: f.reserve ?? null },
      stops: [], legs: {},
      fixed: FIXED_KEYS.map(key => ({ key, amount: null, booked: false })),
      updatedAt: null
    };
  }
  const legKey = (a, b) => a.id + '>' + b.id;

  /** Lay the stops out on the calendar. */
  function schedule(trip, ctx) {
    const c = ctx || {};
    const stops = trip.stops || [];
    const out = [];
    const notes = [];
    let date = validDate(trip.start) ? trip.start : null;
    const vehicle = cleanVehicle(trip.vehicle);
    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];
      const level = priceLevel(s.place.cc, c.countries);
      let leg = null, transitDays = 0, waitNights = 0, lateDays = 0;
      if (i > 0) {
        const prev = stops[i - 1];
        const stored = (trip.legs || {})[legKey(prev, s)] || {};
        const regionA = c.countries && c.countries[prev.place.cc] ? c.countries[prev.place.cc][2] : null;
        const regionB = c.countries && c.countries[s.place.cc] ? c.countries[s.place.cc][2] : null;
        const chosen = stored.mode || 'auto';
        const est = vehicle && (chosen === 'auto' || chosen === 'drive')
          ? driveLeg(prev.place, s.place, vehicle, { levelFrom: out[i - 1].level, levelTo: level, fuelFrom: prev.ai && prev.ai.fuel, fuelTo: s.ai && s.ai.fuel })
          : vehicle && chosen === 'ferry' ? vehicleFerry(prev.place, s.place, vehicle, trip.travelers)
            : estimateLeg(prev.place, s.place, {
              mode: chosen === 'drive' ? 'ground' : chosen, travelers: trip.travelers, style: trip.style,
              levelFrom: out[i - 1].level, levelTo: level,
              sameRegion: regionA && regionB ? regionA === regionB : undefined
            });
        const price = num(stored.price);
        leg = { key: legKey(prev, s), from: prev, to: s, ...est, chosenMode: stored.mode || 'auto', price, booked: !!stored.booked && price !== null, source: 'model', how: '' };
        if (stored.ai && vehicle && est.mode === 'drive') {
          // With a vehicle the app prices driving itself; Claude's note on the route (passes, ferries, tolls) is kept.
          leg.how = String(stored.ai.how || '').slice(0, 160);
        } else if (stored.ai) {
          const chk = checkAiLeg(stored.ai, prev.place, s.place, { style: trip.style, levelFrom: out[i - 1].level, levelTo: level });
          if (chk && (!stored.mode || stored.mode === 'auto' || stored.mode === chk.mode)) {
            const n = Math.max(1, trip.travelers | 0);
            Object.assign(leg, { mode: chk.mode, hours: Math.round(chk.hours * 10) / 10, range: [Math.round(chk.eur[0] * n), Math.round(chk.eur[1] * n)], source: 'ai', how: String(stored.ai.how || '').slice(0, 160) });
          } else if (!chk) leg.aiRejected = true;
        }
        transitDays = vehicle && leg.mode === 'drive' ? Math.max(0, Math.ceil(leg.hours / vehicle.maxDriveHours) - 1) : legDays(leg.hours);
        if (date) date = addDays(date, transitDays);
      }
      const arrivalPlanned = date;
      if (i > 0 && date && validDate(s.fixedArrival)) {
        const gap = diffDays(date, s.fixedArrival);
        if (gap > 0) {
          waitNights = gap;
          out[i - 1].waitNights += gap;
          out[i - 1].departure = addDays(out[i - 1].departure, gap);
          notes.push({ type: 'wait', stop: i - 1, nights: gap, until: s.fixedArrival, forStop: i });
          date = s.fixedArrival;
        } else if (gap < 0) {
          lateDays = -gap;
          notes.push({ type: 'late', stop: i, days: lateDays, fixed: s.fixedArrival });
        }
      }
      const nights = Math.max(0, Math.round(Number(s.nights) || 0));
      const arrival = date;
      const departure = date ? addDays(date, nights) : null;
      out.push({ stop: s, index: i, level, leg, transitDays, arrival, arrivalPlanned, departure, nights, waitNights: 0, lateDays });
      if (date) date = departure;
    }
    const start = validDate(trip.start) ? trip.start : null;
    const end = out.length && out[out.length - 1].departure ? out[out.length - 1].departure : start;
    return { items: out, notes, start, end, days: start && end ? diffDays(start, end) : null, vehicle };
  }

  const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];

  /** Full budget from the schedule. */
  function budget(trip, ctx) {
    const sch = schedule(trip, ctx);
    const n = Math.max(1, trip.travelers | 0);
    const vehicle = sch.vehicle;
    const inVehicle = !!(vehicle && vehicle.sleep !== 'lodging');
    const cat = { lodging: [0, 0], food: [0, 0], other: [0, 0], transfers: [0, 0], vehicle: [0, 0], fixed: [0, 0], reserve: [0, 0] };
    const road = { km: 0, fuel: [0, 0], tolls: [0, 0], wear: 0, rental: 0, vignettes: [], driveDays: 0 };
    let booked = 0;
    let savings = [0, 0];
    const unknown = [];
    const perStop = [];
    for (const it of sch.items) {
      const s = it.stop;
      const nightsAll = it.nights + it.waitNights;
      let daily = dailyCost(it.level, trip.style, n, !!s.lodgingFree);
      let source = 'model';
      const aiDaily = s.ai ? checkAiDaily(s.ai, it.level) : null;
      if (aiDaily) {
        daily = { lodging: s.lodgingFree ? [0, 0] : aiDaily.bed.map(v => v * n), food: aiDaily.food.map(v => v * n), other: aiDaily.local.map(v => v * n) };
        source = 'ai';
      }
      if (inVehicle) {
        // Sleeping in or next to the vehicle: campsite instead of a bed, more self-catering.
        daily.lodging = s.lodgingFree ? [0, 0] : campNight(it.level, vehicle, n, s.ai && s.ai.camp);
        daily.food = daily.food.map(v => v * 0.85);
      }
      if (s.foodFree) daily.food = [0, 0];
      const override = num(s.dailyOverride);
      let lodging = daily.lodging.map(v => v * nightsAll);
      let food = daily.food.map(v => v * nightsAll);
      let other = daily.other.map(v => v * nightsAll);
      const extras = s.ai ? extrasTotal(s.ai.extras) * n : 0;
      if (extras) other = add(other, [extras, extras]);
      if (override !== null) {
        // Own estimate per person and day replaces the model for this place.
        const total = override * n * nightsAll;
        const lodgingShare = s.lodgingFree ? 0 : 0.4;
        lodging = [total * lodgingShare, total * lodgingShare];
        food = [total * 0.35, total * 0.35];
        other = [total * (1 - lodgingShare - 0.35) + extras, total * (1 - lodgingShare - 0.35) + extras];
        source = 'own';
      }
      const bookedLodging = num(s.bookedLodging);
      if (bookedLodging !== null) { lodging = [bookedLodging, bookedLodging]; booked += bookedLodging; source = 'booked'; }
      // What a volunteering place would save if a host confirms (never counted before that).
      let saving = [0, 0];
      if (s.volunteer && !s.lodgingFree && bookedLodging === null) saving = add(lodging, s.volunteer.meals && !s.foodFree ? food : [0, 0]);
      savings = add(savings, saving);
      // Travel days: food only, at the level of the place you leave.
      if (it.transitDays > 0 && it.index > 0) {
        const prevLevel = sch.items[it.index - 1].level;
        const f = dailyCost(prevLevel, trip.style, n, true).food.map(v => v * it.transitDays);
        food = add(food, f);
        // Driving days with a night on the road: one campsite (or bed) per night.
        if (vehicle && it.leg && it.leg.mode === 'drive') {
          const night = inVehicle ? campNight(prevLevel, vehicle, n) : dailyCost(prevLevel, trip.style, n, false).lodging;
          lodging = add(lodging, night.map(v => v * it.transitDays));
          road.driveDays += it.transitDays;
        }
      }
      let legRange = [0, 0];
      if (it.leg && vehicle && it.leg.mode === 'drive') {
        road.km += it.leg.roadKm || 0; road.fuel = add(road.fuel, it.leg.fuel || [0, 0]); road.tolls = add(road.tolls, it.leg.tolls || [0, 0]);
        road.wear += it.leg.wear || 0;
        cat.vehicle = add(cat.vehicle, [it.leg.wear || 0, it.leg.wear || 0]);
      }
      if (it.leg) {
        if (it.leg.price !== null) { legRange = [it.leg.price, it.leg.price]; if (it.leg.booked) booked += it.leg.price; }
        else legRange = it.leg.range;
      }
      cat.lodging = add(cat.lodging, lodging); cat.food = add(cat.food, food); cat.other = add(cat.other, other);
      cat.transfers = add(cat.transfers, legRange);
      perStop.push({ index: it.index, lodging, food, other, leg: legRange, stay: add(add(lodging, food), other), source, extras, aiRejected: !!(s.ai && !aiDaily), saving });
    }
    if (vehicle) {
      const days = sch.days || sch.items.reduce((m, it) => m + it.nights + it.waitNights + it.transitDays, 0);
      if (vehicle.rental && vehicle.rentalPerDay !== null) { road.rental = vehicle.rentalPerDay * days; cat.vehicle = add(cat.vehicle, [road.rental, road.rental]); }
      else if (vehicle.rental) unknown.push({ type: 'rental' });
      if (vehicle.kind !== 'moto') {
        for (const cc of [...new Set(trip.stops.map(s => s.place.cc))]) if (VIGNETTE[cc]) { road.vignettes.push([cc, VIGNETTE[cc]]); cat.vehicle = add(cat.vehicle, [VIGNETTE[cc], VIGNETTE[cc]]); }
      }
    }
    for (const f of trip.fixed || []) {
      const a = num(f.amount);
      if (a === null) unknown.push({ type: 'fixed', key: f.key });
      else { cat.fixed = add(cat.fixed, [a, a]); if (f.booked) booked += a; }
    }
    const reserve = num(trip.budget && trip.budget.reserve);
    if (reserve === null) unknown.push({ type: 'reserve' });
    else cat.reserve = [reserve, reserve];
    if (!sch.start) unknown.push({ type: 'start' });
    const total = Object.values(cat).reduce(add, [0, 0]).map(Math.round);
    const target = num(trip.budget && trip.budget.target);
    const cap = num(trip.budget && trip.budget.cap);
    let status;
    if (!trip.stops.length) status = 'empty';
    else if (unknown.length) status = 'incomplete';
    else if (target === null && cap === null) status = 'no-target';
    else if (target !== null && total[1] <= target) status = 'within';
    else if (cap !== null && total[0] > cap) status = 'over-cap';
    else if (cap !== null && total[1] > cap) status = 'risk-cap';
    else status = 'over-target';
    for (const k of Object.keys(cat)) cat[k] = cat[k].map(Math.round);
    road.fuel = road.fuel.map(Math.round); road.tolls = road.tolls.map(Math.round); road.wear = Math.round(road.wear); road.km = Math.round(road.km); road.rental = Math.round(road.rental);
    return { schedule: sch, categories: cat, total, booked: Math.round(booked), unknown, status, target, cap, perStop, volunteerSavings: savings.map(Math.round), road: vehicle ? road : null };
  }

  // ---------- links ----------
  function links(kind, a, b, extra) {
    const e = extra || {};
    const label = p => p.name + (e.countryName ? ', ' + e.countryName(p.cc) : '');
    const slug = p => encodeURIComponent(p.name.replace(/\s+/g, '-'));
    if (kind === 'stay') {
      const out = [];
      if (validDate(e.checkin) && validDate(e.checkout) && e.checkout > e.checkin) {
        const u = new URL('https://www.booking.com/searchresults.html');
        u.searchParams.set('ss', label(a)); u.searchParams.set('checkin', e.checkin); u.searchParams.set('checkout', e.checkout);
        u.searchParams.set('group_adults', String(e.travelers || 1)); u.searchParams.set('no_rooms', '1'); u.searchParams.set('group_children', '0');
        out.push({ id: 'booking', url: u.toString() });
      }
      out.push({ id: 'hostelworld', url: 'https://www.hostelworld.com/' });
      out.push({ id: 'wikivoyage', url: 'https://' + (e.lang === 'en' ? 'en' : 'de') + '.wikivoyage.org/wiki/Special:Search?search=' + encodeURIComponent(a.name) });
      out.push({ id: 'maps', url: 'https://www.google.com/maps/search/?api=1&query=' + a.lat + ',' + a.lon });
      out.push({ id: 'photos', url: 'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(label(a)) });
      if (e.camping) out.unshift({ id: 'campsites', url: 'https://www.google.com/maps/search/' + encodeURIComponent('camping') + '/@' + a.lat + ',' + a.lon + ',11z' });
      if (e.volunteer) {
        out.push({ id: 'worldpackers', url: 'https://www.google.com/search?q=' + encodeURIComponent('site:worldpackers.com ' + a.name) });
        out.push({ id: 'workaway', url: 'https://www.google.com/search?q=' + encodeURIComponent('site:workaway.info ' + a.name) });
      }
      return out;
    }
    if (e.drive) return [{ id: 'drive', url: 'https://www.google.com/maps/dir/?api=1&origin=' + a.lat + ',' + a.lon + '&destination=' + b.lat + ',' + b.lon + '&travelmode=driving' }];
    const out = [{ id: 'rome2rio', url: 'https://www.rome2rio.com/map/' + slug(a) + '/' + slug(b) }];
    const q = 'Flights from ' + label(a) + ' to ' + label(b) + (validDate(e.date) ? ' on ' + e.date : '');
    out.push({ id: 'flights', url: 'https://www.google.com/travel/flights?q=' + encodeURIComponent(q) });
    return out;
  }

  // ---------- import from The Worn Road v1 ----------
  // Built-in stops of the old app (public route data, no personal entries): name, country (German), lat, lon, default nights.
  const OLD_STOPS = [
    ['São Paulo', 'Brasilien', -23.55, -46.63, 3], ['Paraty', 'Brasilien', -23.22, -44.72, 4], ['Rio de Janeiro', 'Brasilien', -22.91, -43.2, 5],
    ['Salvador', 'Brasilien', -12.97, -38.51, 35], ['Chapada Diamantina', 'Brasilien', -12.56, -41.39, 6], ['São Luís', 'Brasilien', -2.53, -44.3, 3],
    ['Lençóis Maranhenses', 'Brasilien', -2.67, -42.86, 4], ['Belém', 'Brasilien', -1.46, -48.49, 4], ['Medellín', 'Kolumbien', 6.25, -75.56, 35],
    ['Salento', 'Kolumbien', 4.64, -75.57, 5], ['Minca / Tayrona', 'Kolumbien', 11.14, -74.12, 7], ['Lima', 'Peru', -12.05, -77.04, 4],
    ['Paracas', 'Peru', -13.84, -76.25, 3], ['Huacachina', 'Peru', -14.09, -75.76, 3], ['Cusco', 'Peru', -13.53, -71.97, 35],
    ['Arequipa / Colca', 'Peru', -16.4, -71.54, 6], ['La Paz', 'Bolivien', -16.5, -68.15, 5], ['Sucre', 'Bolivien', -19.04, -65.26, 35],
    ['Uyuni', 'Bolivien', -20.46, -66.83, 4], ['San Pedro de Atacama', 'Chile', -22.91, -68.2, 5], ['Valparaíso / Santiago', 'Chile', -33.05, -71.62, 35],
    ['Mendoza', 'Argentinien', -32.89, -68.83, 5], ['Buenos Aires', 'Argentinien', -34.6, -58.38, 8], ['Bariloche', 'Argentinien', -41.13, -71.31, 6],
    ['El Chaltén', 'Argentinien', -49.33, -72.89, 9], ['Torres del Paine', 'Chile', -50.94, -73.41, 8]
  ];

  /** Parse a v1 backup (or raw v1 state) into a new v2 trip. countries: code -> [de, en, ...]. */
  function importV1(raw, countries) {
    let state = raw;
    if (raw && typeof raw === 'object' && raw.state && Number.isInteger(raw.version)) state = raw.state;
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('not-v1');
    for (const k of Object.keys(state)) if (k === '__proto__' || k === 'constructor' || k === 'prototype') throw new Error('unsafe');
    const looksV1 = ['routeOrder', 'days', 'goal', 'customStops', 'tripStart', 'excluded'].some(k => k in state);
    if (!looksV1) throw new Error('not-v1');
    const byGerman = {};
    for (const [cc, row] of Object.entries(countries || {})) { byGerman[String(row[0]).toLowerCase()] = cc; byGerman[String(row[1]).toLowerCase()] = cc; }
    const all = OLD_STOPS.map(t => t.slice());
    for (const s of Array.isArray(state.customStops) ? state.customStops : []) {
      if (Array.isArray(s) && s.length >= 5 && typeof s[0] === 'string' && Number.isFinite(+s[2]) && Number.isFinite(+s[3])) all.push([s[0], s[1], +s[2], +s[3], +s[4] || 0, s[14]]);
    }
    const excluded = state.excluded && typeof state.excluded === 'object' ? state.excluded : {};
    const order = (Array.isArray(state.routeOrder) && state.routeOrder.length ? state.routeOrder : all.map((_, i) => i))
      .filter(k => Number.isInteger(k) && k >= 0 && k < all.length && !excluded[k]);
    const days = state.days && typeof state.days === 'object' ? state.days : {};
    const vol = state.vol && typeof state.vol === 'object' ? state.vol : {};
    const details = state.volunteerDetails && typeof state.volunteerDetails === 'object' ? state.volunteerDetails : {};
    const trip = newTrip({
      name: 'Südamerika (importiert)', start: validDate(state.tripStart) ? state.tripStart : '2026-12-28',
      target: num(state.goal), cap: num(state.cap), reserve: num(state.reserve)
    });
    const idByOld = {};
    for (const k of order) {
      const t = all[k];
      const cc = byGerman[String(t[1] || '').toLowerCase()] || '';
      const isReturn = t[5] === 'return';
      const nights = isReturn ? 0 : Math.max(0, Math.round(Number(days[k] ?? t[4]) || 0));
      const stop = {
        id: newId('stop'), place: { name: String(t[0]).slice(0, 120), cc, lat: +t[2], lon: +t[3], custom: true },
        nights, fixedArrival: null, dailyOverride: null,
        lodgingFree: vol[k] === true && !!(details[k] && details[k].confirmed === true),
        bookedLodging: null, note: ''
      };
      idByOld[k] = stop.id;
      trip.stops.push(stop);
    }
    const fixedMap = { return: 'return', insurance: 'insurance', visas: 'visa', equipment: 'gear' };
    const fc = state.fixedCosts && typeof state.fixedCosts === 'object' ? state.fixedCosts : {};
    for (const [oldKey, newKey] of Object.entries(fixedMap)) {
      const a = num(fc[oldKey]);
      if (a !== null) trip.fixed.find(f => f.key === newKey).amount = a;
    }
    // Confirmed bookings from the old ledger become booked amounts.
    let bookings = 0;
    for (const r of Array.isArray(state.bookingLedger) ? state.bookingLedger : []) {
      if (!r || r.status !== 'confirmed') continue;
      const ccy = String(r.currency || 'EUR').toUpperCase();
      const amount = ccy === 'EUR' ? num(r.totalAmount ?? r.totalEUR) : (num(r.totalAmount) !== null && num(r.rateEUR) ? num(r.totalAmount) * num(r.rateEUR) : num(r.totalEUR));
      if (amount === null) continue;
      const pos = trip.stops.findIndex(s => s.id === idByOld[r.stageId]);
      if (r.type === 'lodging' && pos >= 0) {
        const s = trip.stops[pos]; s.bookedLodging = Math.round(((s.bookedLodging || 0) + amount) * 100) / 100; bookings++;
      } else if (r.type === 'transport' && pos > 0) {
        const key = legKey(trip.stops[pos - 1], trip.stops[pos]);
        const prev = trip.legs[key] && trip.legs[key].price || 0;
        trip.legs[key] = { mode: 'auto', price: Math.round((prev + amount) * 100) / 100, booked: true }; bookings++;
      } else if (r.type === 'fixed') {
        const key = fixedMap[r.fixedKind];
        const f = key && trip.fixed.find(x => x.key === key);
        if (f) { f.amount = Math.round(((f.booked ? f.amount || 0 : 0) + amount) * 100) / 100; f.booked = true; bookings++; }
      }
    }
    return { trip, stats: { stops: trip.stops.length, bookings, unmatchedCountries: trip.stops.filter(s => !s.place.cc).length } };
  }

  // ---------- place search ----------
  const fold = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  /** places: array of [name, cc, lat, lon, popK, folded]. Returns best matches, prefix first, then by population. */
  function searchPlaces(places, query, opts) {
    const q = fold(query).trim();
    if (q.length < 2) return [];
    const limit = (opts && opts.limit) || 12;
    const ccFilter = opts && opts.cc;
    const prefix = [], inner = [];
    for (const p of places) {
      if (ccFilter && p[1] !== ccFilter) continue;
      const f = p[5];
      if (f.startsWith(q)) { prefix.push(p); if (prefix.length >= limit) break; }
      else if (inner.length < limit && f.includes(q)) inner.push(p);
    }
    return prefix.concat(inner).slice(0, limit);
  }
  function parsePlaces(tsv) {
    const out = [];
    for (const line of String(tsv).split('\n')) {
      if (!line) continue;
      const [name, cc, lat, lon, pop] = line.split('\t');
      out.push([name, cc, +lat, +lon, +pop, fold(name)]);
    }
    return out;
  }

  const api = {
    validDate, addDays, diffDays, km, priceLevel, dailyCost, estimateLeg, legDays, newTrip, newId, legKey,
    schedule, budget, links, importV1, checkAiLeg, checkAiDaily, AI_MODES, cleanVehicle, driveLeg, campNight, fuelPrice, VEHICLES: Object.keys(VEHICLES), FUELS, SLEEPS: Object.keys(SLEEP), searchPlaces, parsePlaces, fold, FIXED_KEYS, MODES, STYLES: Object.keys(STYLES), DAILY
  };
  g.WornCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
