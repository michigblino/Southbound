'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../core.js');
const P = require('../plan-core.js');
const countries = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'countries.json'), 'utf8'));
const places = C.parsePlaces('Cusco\tPE\t-13.522\t-71.967\t312\nLima\tPE\t-12.043\t-77.028\t7737\nPuno\tPE\t-15.840\t-70.022\t116\nLa Paz\tBO\t-16.500\t-68.150\t812\nLa Paz\tMX\t24.142\t-110.31\t172\n');

const form = { start: '2027-03-01', days: 16, travelers: 1, style: 'hostel', pace: 'balanced', offbeat: 'medium', target: 2000, cap: 2500, outbound: 0, returnTrip: 0, reserve: 0, interests: ['nature'] };
const variant = P.cleanVariant({
  title: 'Anden', idea: 'x', stops: [
    { name: 'Lima', country: 'pe', lat: -12, lon: -77, nights: 3, offbeat: false, climateFit: 4 },
    { name: 'Cusco', country: 'PE', lat: -13.5, lon: -72, nights: 5, offbeat: false, climateFit: 4 },
    { name: 'Puno', country: 'PE', nights: 2, offbeat: true, climateFit: 3 },
    { name: 'La Paz', country: 'BO', lat: -16.5, lon: -68.1, nights: 4, offbeat: false, climateFit: 3 },
    { name: 'Nowhere Village', country: 'BO', nights: 2 }
  ]
});

test('prompt carries the wishes, the daily budget and the JSON format', () => {
  const p = P.buildPlanPrompt({ ...form, where: 'Peru und Bolivien', outbound: 600, returnTrip: 600, reserve: 200 }, { lang: 'de', today: '2026-11-29' });
  assert.match(p, /Peru und Bolivien/);
  assert.match(p, /Heute ist 2026-11-29/);
  assert.match(p, /etwa 38 EUR pro Person und Tag/); // (2000-1400)/16
  assert.match(p, /JSON Lines/);
  assert.match(p, /Etwa \d+–\d+ Stopps pro Variante/);
  assert.match(p, /Schlage DREI unterschiedliche Routen vor/);
  assert.match(p, /Unterkunft: Hostel/);
});

test('clean variants: codes upper-cased, junk dropped, limits applied', () => {
  assert.equal(variant.stops[0].country, 'PE');
  assert.equal(variant.stops[2].lat, null);
  assert.equal(P.cleanVariants({ variants: [{ stops: [] }, { title: 'ok', stops: [{ name: 'Lima' }] }] }).length, 1);
  assert.equal(P.cleanVariants({ variant: { title: 'one', stops: [{ name: 'Lima' }] } }).length, 1);
  assert.deepEqual(P.cleanVariants('nonsense'), []);
});

test('resolve: place list wins, country disambiguates, far-off match falls back to Claude coordinates', () => {
  assert.equal(P.resolveStop({ name: 'La Paz', country: 'BO', lat: null, lon: null }, places).lat, -16.5);
  assert.equal(P.resolveStop({ name: 'La Paz', country: 'MX', lat: null, lon: null }, places).cc, 'MX');
  const far = P.resolveStop({ name: 'Cusco', country: 'PE', lat: 10, lon: 10 }, places);
  assert.equal(far.aiCoords, true);
  assert.equal(P.resolveStop({ name: 'Nowhere', country: 'BO', lat: null, lon: null }, places), null);
});

test('evaluate: unresolved stops are reported, budget and pace are checked', () => {
  const e = P.evaluate(variant, form, places, { countries, lang: 'de' });
  assert.deepEqual(e.unresolved, ['Nowhere Village']);
  assert.equal(e.trip.stops.length, 4);
  assert.ok(e.days >= 14);
  assert.ok(e.score > 0 && e.score <= 100);
  assert.ok(e.issues.some(i => i.includes('Nowhere Village')));
});

test('evaluate: over the cap is a named issue with the amount to save', () => {
  const e = P.evaluate(variant, { ...form, target: 100, cap: 200 }, places, { countries, lang: 'de' });
  assert.equal(e.fit, 'over-cap');
  assert.match(e.issues[0], /Obergrenze/);
  assert.equal(e.parts.budget, 0);
});

test('refine prompt includes the issues and the wish', () => {
  const p = P.buildRefinePrompt(form, variant, ['zu teuer'], 'mehr Natur', { lang: 'de', today: '2026-11-29' });
  assert.match(p, /zu teuer/);
  assert.match(p, /mehr Natur/);
  assert.match(p, /EINER Zeile/);
});

test('variantToTrip reuses existing stops so bookings survive', () => {
  const kept = { id: 'stop-keep', place: { name: 'Cusco', cc: 'PE', lat: -13.522, lon: -71.967 }, nights: 9, bookedLodging: 200, fixedArrival: null, dailyOverride: null, lodgingFree: false, note: 'mine' };
  const { trip } = P.variantToTrip(variant, form, places, p => (p.name === 'Cusco' ? kept : null));
  const c = trip.stops.find(s => s.id === 'stop-keep');
  assert.equal(c.bookedLodging, 200);
  assert.equal(c.nights, 5);
  assert.equal(c.note, 'mine');
});

test('JSON Lines: finished variants come out while the next one is still being written', () => {
  const a = JSON.stringify({ title: 'A', stops: [{ name: 'Lima', country: 'PE', nights: 2 }] });
  const partial = '{"title":"B","idea":"x","stops":[{"name":"Cusco","country":"PE"},{"name":"Pu';
  const r = P.parseVariantLines(a + '\n' + partial);
  assert.equal(r.variants.length, 1);
  assert.equal(r.writing.title, 'B');
  assert.deepEqual(r.writing.names, ['Cusco']);
  const done = P.parseVariantLines(a + '\n' + a);
  assert.equal(done.variants.length, 2);
  assert.equal(done.writing, null);
});

test('parseAnswer accepts fenced lines and the older single-object shape', () => {
  const a = JSON.stringify({ title: 'A', stops: [{ name: 'Lima', country: 'PE', nights: 2 }] });
  assert.equal(P.parseAnswer('```json\n' + a + '\n```').length, 1);
  assert.equal(P.parseAnswer('Hier: {"variants":[' + a + ',' + a + ']}').length, 2);
  assert.equal(P.parseAnswer('{"variant":' + a + '}').length, 1);
  assert.deepEqual(P.parseAnswer('nope'), []);
});

test('refine prompt asks for one line, not three', () => {
  const p = P.buildRefinePrompt({ start: '2027-01-01', days: 10 }, { title: 'A', idea: '', stops: [{ name: 'Lima', country: 'PE', nights: 2 }] }, [], '', { lang: 'de' });
  assert.doesNotMatch(p, /drei Zeilen/);
  assert.match(p, /genau EINER Zeile/);
});

test('partial line: finished stops are readable before the variant is complete', () => {
  const raw = '{"title":"B","idea":"Mehr \\"Bolivien\\"","why":"x","stops":[{"name":"La Paz","country":"BO","lat":-16.5,"lon":-68.15,"nights":4},{"name":"Sucre","country":"BO","lat":-19.04,"lon":-65.26,"nights":6},{"name":"Uyu';
  const r = P.parseVariantLines(raw);
  assert.equal(r.writing.idea, 'Mehr "Bolivien"');
  assert.deepEqual(r.writing.stops.map(s => [s.name, s.nights]), [['La Paz', 4], ['Sucre', 6]]);
});

test('a variant with Claude transfers, costs and volunteering becomes a trip that uses them', () => {
  const v = P.cleanVariant({ title: 'V', stops: [
    { name: 'Lima', country: 'PE', lat: -12.04, lon: -77.03, nights: 3, cost: { bed: [14, 22], food: [10, 16], local: [5, 9], extras: [] } },
    { name: 'Cusco', country: 'PE', lat: -13.52, lon: -71.97, nights: 14, transfer: { mode: 'bus', how: 'Cruz del Sur', h: 22, eur: [35, 60] },
      cost: { bed: [12, 20], food: [9, 14], local: [5, 10], extras: [['Machu Picchu', 160]] }, volunteer: { kind: 'Hostel', h: 25, meals: true } }
  ] });
  const e = P.evaluate(v, { ...form, days: 18, volHours: 20 }, places, { countries, lang: 'de' });
  assert.equal(e.aiLegs, 1);
  assert.equal(e.budget.perStop[1].source, 'ai');
  assert.equal(e.budget.perStop[1].extras, 160);
  assert.equal(e.volunteerStops, 1);
  assert.ok(e.volunteerSavings[0] > 0);
  assert.ok(e.issues.some(i => /mehr als 20 Stunden/.test(i)));
});

test('prompt asks for volunteering only when wanted', () => {
  assert.match(P.buildPlanPrompt({ ...form, volunteer: 'fit', volHours: 25 }, { lang: 'de' }), /höchstens 25 Stunden|Höchstens 25 Stunden/);
  assert.match(P.buildPlanPrompt({ ...form, volunteer: 'no' }, { lang: 'de' }), /Kein Volunteering/);
});

test('cost check: prompt lists the route, answer is cleaned per stop', () => {
  const t = C.newTrip({ start: '2027-01-10' });
  t.stops = [{ id: 'a', place: { name: 'Lima', cc: 'PE', lat: -12, lon: -77 }, nights: 3 }, { id: 'b', place: { name: 'Cusco', cc: 'PE', lat: -13.5, lon: -72 }, nights: 4 }];
  const items = C.schedule(t, { countries }).items;
  assert.match(P.buildCostPrompt(t, items, { lang: 'de' }), /1\. Cusco \(PE\)/);
  const r = P.parseCostAnswer('{"stops":[{"i":0,"cost":{"bed":[10,20],"food":[8,12],"local":[4,8]},"transfer":null},{"i":1,"cost":{"bed":[1,"x"]},"transfer":{"mode":"bus","h":20,"eur":[30,50]}}]}');
  assert.deepEqual(r[0].cost.bed, [10, 20]);
  assert.equal(r[1].cost, null);
  assert.equal(r[1].transfer.hours, 20);
});

test('stop plan follows length and pace; long trips get fewer variants so the answer stays short', () => {
  const week = P.stopPlan({ days: 7, pace: 'balanced' });
  const year = P.stopPlan({ days: 365, pace: 'balanced' });
  const fast = P.stopPlan({ days: 365, pace: 'intense' });
  assert.ok(week.max <= 4 && week.variants === 3);
  assert.ok(year.min > 40 && year.variants === 1);
  assert.ok(fast.min <= fast.max && fast.max <= 80);
  assert.match(P.buildPlanPrompt({ days: 365, pace: 'balanced' }, { lang: 'de' }), /Schlage EINE durchdachte Route vor/);
});

test('reader copes with pretty-printed JSON, arrays, fences, prose and nested stop objects', () => {
  const v = { title: 'A', stops: [{ name: 'Lima', country: 'PE', nights: 2, transfer: null, cost: { bed: [1, 2], food: [1, 2], local: [1, 2], extras: [] } }] };
  const pretty = JSON.stringify(v, null, 2);
  assert.equal(P.parseAnswer(pretty).length, 1);
  assert.equal(P.parseAnswer('Hier [1] die Routen:\n```json\n[' + pretty + ',' + pretty + ']\n```').length, 2);
  assert.equal(P.parseAnswer(JSON.stringify({ variants: [v, v, v] }, null, 2)).length, 3);
  const part = P.parseVariantLines('{"variants": [\n' + pretty + ',\n{"title":"B","stops":[{"name":"Cusco","country":"PE","nights":3,"transfer":{"mode":"bus","h":20,"eur":[30,50]}},{"name":"Pu');
  assert.equal(part.variants.length, 1);
  assert.equal(part.writing.title, 'B');
  assert.equal(part.writing.stops[0].transfer.hours, 20);
});

test('volunteering advice appears only when the cheapest variant misses the budget', () => {
  const v = P.cleanVariant({ title: 'V', stops: [
    { name: 'Lima', country: 'PE', lat: -12.04, lon: -77.03, nights: 20, cost: { bed: [20, 30], food: [10, 16], local: [5, 9] } },
    { name: 'Cusco', country: 'PE', lat: -13.52, lon: -71.97, nights: 20, transfer: { mode: 'flight', h: 3.5, eur: [45, 110] }, cost: { bed: [18, 28], food: [9, 14], local: [5, 10] } }] });
  const f = { ...form, days: 41, target: 800, cap: 1200 };
  const e = P.evaluate(v, f, places, { countries, lang: 'de' });
  const a = P.volunteerAdvice([e], f);
  assert.ok(a && a.spots >= 1 && a.saving[0] > 0);
  assert.equal(a.against, 'target');
  assert.equal(P.volunteerAdvice([e], { ...f, target: 100000 }), null);
  assert.equal(P.volunteerAdvice([e], { ...f, volunteer: 'focus' }), null);
  assert.match(P.buildPlanPrompt({ ...f, volunteer: 'auto' }, { lang: 'de' }), /Nur wenn Budget, Dauer und Wünsche/);
});

test('volunteering advice never takes more than half the trip', () => {
  const v = P.cleanVariant({ title: 'V', stops: [
    { name: 'Lima', country: 'PE', lat: -12.04, lon: -77.03, nights: 27, cost: { bed: [40, 60], food: [10, 16], local: [5, 9] } },
    { name: 'Cusco', country: 'PE', lat: -13.52, lon: -71.97, nights: 27, transfer: { mode: 'flight', h: 3.5, eur: [45, 110] }, cost: { bed: [40, 60], food: [9, 14], local: [5, 10] } }] });
  const f = { ...form, days: 54, target: 300, cap: 400 };
  const a = P.volunteerAdvice([P.evaluate(v, f, places, { countries, lang: 'de' })], f);
  assert.ok(a.spots * a.stay <= 27);
  assert.equal(P.volunteerAdvice([P.evaluate(v, { ...f, days: 10 }, places, { countries, lang: 'de' })], { ...f, days: 10 }), null);
});

test('loose JSON: comments, trailing commas, NaN and smart quotes are repaired', () => {
  const raw = '{\n  // Variante A\n  "title": "A", /* kurz */\n  "stops": [ {"name":"Lima","country":"PE","nights":2,"lat":NaN,}, ],\n}';
  const r = P.parseAnswer(raw);
  assert.equal(r.length, 1);
  assert.equal(r[0].stops[0].lat, null);
  assert.equal(P.parseLoose('{\u201ctitle\u201d: "x"}').title, 'x');
  assert.equal(P.parseLoose('not json'), undefined);
  assert.match(P.buildRepairPrompt('Route: Lima, Cusco', { lang: 'de' }), /Route: Lima, Cusco/);
});

test('missing coordinates stay missing instead of becoming 0/0', () => {
  const v = P.cleanVariant({ title: 'x', stops: [{ name: 'Nowhere', country: 'BO', lat: null, lon: null, nights: 2 }] });
  assert.equal(v.stops[0].lat, null);
  assert.equal(P.resolveStop(v.stops[0], places), null);
});

const safety = { fetchedAt: '2026-11-29T14:07:00Z', countries: {
  CO: { level: 'partial', name: 'Kolumbien', updated: '2026-10-13', current: 'Vor Reisen in die Grenzgebiete zu Venezuela wird gewarnt.' },
  VE: { level: 'warning', name: 'Venezuela', updated: '2026-10-13' },
  PE: { level: 'none', name: 'Peru', updated: '2026-10-13' } } };

test('overview variants carry regions, weeks and Claude’s estimate without stops', () => {
  const r = P.parseAnswer('{"title":"A","idea":"x","estimate":[9000,12000],"safety":"ok","route":[{"region":"Patagonien","country":"ar","weeks":4,"highlights":["El Chaltén"]},{"region":""}]}');
  assert.equal(r.length, 1);
  assert.equal(r[0].stops.length, 0);
  assert.deepEqual(r[0].route.map(x => [x.region, x.country, x.weeks]), [['Patagonien', 'AR', 4]]);
  assert.deepEqual(r[0].estimate, [9000, 12000]);
});

test('prompt modes: overview asks for 3 lines without places, detail follows the idea, continue only new stops', () => {
  const f = { ...form, days: 300 };
  const o = P.buildPlanPrompt(f, { lang: 'de', mode: 'overview' });
  assert.match(o, /Schlage DREI unterschiedliche Routen vor/);
  assert.match(o, /Noch KEINE einzelnen Orte/);
  const d = P.buildPlanPrompt(f, { lang: 'de', mode: 'detail', idea: { title: 'A', route: [{ region: 'Patagonien' }] } });
  assert.match(d, /Arbeite die unten stehende Routenidee/);
  assert.match(d, /"region":"Patagonien"/);
  assert.match(d, /genau EINER Zeile/);
  const c = P.buildPlanPrompt(f, { lang: 'de', mode: 'continue', idea: {}, done: [{ name: 'Lima', country: 'PE', nights: 3 }], doneNights: 3, remainingDays: 290 });
  assert.match(c, /NUR den neuen Orten/);
  assert.match(c, /1\. Lima \(PE\), 3/);
});

test('safety: warnings go into the prompt and into the check of a route', () => {
  const sp = P.safetyPrompt(safety, 'de');
  assert.equal(sp.lines[0].startsWith('VE Venezuela: Reisewarnung'), true);
  assert.equal(sp.lines.length, 2);
  assert.match(P.buildPlanPrompt(form, { lang: 'de', safety: sp }), /Aktuelle Sicherheitslage \(Auswärtiges Amt, Stand 2026-11-29\)/);
  const v = P.cleanVariant({ title: 'V', stops: [
    { name: 'Lima', country: 'PE', lat: -12.04, lon: -77.03, nights: 3 },
    { name: 'Caracas', country: 'VE', lat: 10.5, lon: -66.9, nights: 3 } ] });
  const safe = P.evaluate(v, form, places, { countries, lang: 'de' });
  const e = P.evaluate(v, form, places, { countries, lang: 'de', safety });
  assert.match(e.issues[0], /Reisewarnung des Auswärtigen Amts für Venezuela/);
  assert.ok(e.score <= safe.score - 25);
  assert.deepEqual(e.safety.map(x => x.cc), ['VE']);
});

test('continuation answers: stops only, also when cut off', () => {
  assert.deepEqual(P.parseStopsAnswer('{"stops":[{"name":"Puno","country":"PE","nights":2}]}').map(s => s.name), ['Puno']);
  assert.deepEqual(P.parseStopsAnswer('{"stops":[{"name":"Puno","country":"PE","nights":2},{"name":"La P').map(s => s.name), ['Puno']);
});

test('safety check prompt lists the route and the advice; answer is cleaned', () => {
  const p = P.buildSafetyPrompt([{ name: 'Cúcuta', cc: 'CO', arrival: '2027-02-01', nights: 2 }], [{ cc: 'CO', name: 'Kolumbien', level: 'partial', updated: '2026-10-13', current: 'Norte de Santander meiden.' }], { lang: 'de' });
  assert.match(p, /1\. Cúcuta \(CO\)/);
  assert.match(p, /Teilreisewarnung \(2026-10-13\)/);
  const r = P.parseSafetyAnswer('{"summary":"Grenznah.","stops":[{"name":"Cúcuta","risk":"high","advice":"Meiden."},{"name":"","risk":"x"}],"change":"Bucaramanga statt Cúcuta."}');
  assert.equal(r.stops.length, 1);
  assert.equal(r.stops[0].risk, 'high');
  assert.match(r.change, /Bucaramanga/);
});

test('road trip planning: the prompt describes the vehicle and asks for campsites and fuel; the trip carries the vehicle', () => {
  const f = { ...form, travelMode: 'own', vehicleKind: 'motorhome', fuel: 'diesel', sleep: 'mixed', maxDriveHours: 4 };
  const p = P.buildPlanPrompt(f, { lang: 'de', mode: 'detail', idea: {} });
  assert.match(p, /ROADTRIP mit eigenem Wohnmobil \(Diesel, 11 l\/100 km\)/);
  assert.match(p, /Höchstens etwa 4 Stunden Fahren pro Tag/);
  assert.match(p, /"campName"/);
  const v = P.cleanVariant({ title: 'R', stops: [
    { name: 'Lima', country: 'PE', lat: -12.04, lon: -77.03, nights: 2, cost: { bed: [1, 2], food: [8, 12], local: [3, 6], camp: [15, 25], campName: 'Hitchhikers', fuel: 1.15 } },
    { name: 'Cusco', country: 'PE', lat: -13.52, lon: -71.97, nights: 3, transfer: { mode: 'drive', how: 'Ruta 3S', h: 20, km: 1100 }, cost: { bed: [1, 2], food: [8, 12], local: [3, 6], camp: [12, 20] } } ] });
  assert.equal(v.stops[0].cost.campName, 'Hitchhikers');
  assert.equal(v.stops[1].transfer.km, 1100);
  const e = P.evaluate(v, f, places, { countries, lang: 'de' });
  assert.equal(e.trip.vehicle.kind, 'motorhome');
  assert.equal(e.budget.schedule.items[1].leg.mode, 'drive');
  assert.ok(e.budget.road.km > 0);
  assert.equal(P.formVehicle({ travelMode: 'public' }), null);
});
