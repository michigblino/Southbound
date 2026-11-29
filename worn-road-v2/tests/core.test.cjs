'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../core.js');
const countries = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'countries.json'), 'utf8'));

const place = (name, cc, lat, lon) => ({ name, cc, lat, lon });
const stop = (id, p, nights, extra) => ({ id, place: p, nights, fixedArrival: null, dailyOverride: null, lodgingFree: false, bookedLodging: null, ...extra });
const LIMA = place('Lima', 'PE', -12.05, -77.04);
const CUSCO = place('Cusco', 'PE', -13.53, -71.97);
const LAPAZ = place('La Paz', 'BO', -16.5, -68.15);

function trip(stops, extra) {
  const t = C.newTrip({ start: '2027-01-10', target: 3000, cap: 4000, reserve: 500 });
  t.stops = stops;
  t.fixed.forEach(f => { f.amount = 0; });
  return Object.assign(t, extra || {});
}

test('dates', () => {
  assert.equal(C.addDays('2026-12-28', 5), '2027-01-02');
  assert.equal(C.diffDays('2026-12-28', '2027-01-02'), 5);
  assert.equal(C.validDate('2027-02-30'), false);
});

test('price level: country override, subregion fallback, unknown default', () => {
  assert.equal(C.priceLevel('BO', countries), 1);
  assert.equal(C.priceLevel('CH', countries), 5);
  assert.equal(C.priceLevel('AR', countries), 3);
  assert.equal(C.priceLevel('XX', countries), 3);
});

test('shared rooms are cheaper per person for hotel styles, not for hostel beds', () => {
  const one = C.dailyCost(3, 'budget', 1, false).lodging[0];
  const two = C.dailyCost(3, 'budget', 2, false).lodging[0];
  assert.ok(two < 2 * one && two > one);
  assert.equal(C.dailyCost(3, 'hostel', 2, false).lodging[0], 2 * C.dailyCost(3, 'hostel', 1, false).lodging[0]);
  assert.deepEqual(C.dailyCost(3, 'hostel', 1, true).lodging, [0, 0]);
});

test('leg estimate picks ground for short and flight for very long distances', () => {
  const short = C.estimateLeg(LIMA, CUSCO, { travelers: 1, levelFrom: 2, levelTo: 2, style: 'hostel' });
  assert.equal(C.estimateLeg(LIMA, CUSCO, { style: 'midrange' }).mode, 'flight');
  assert.equal(short.mode, 'ground');
  const far = C.estimateLeg(LIMA, place('Buenos Aires', 'AR', -34.6, -58.38), { travelers: 1, levelFrom: 2, levelTo: 3 });
  assert.equal(far.mode, 'flight');
  const other = C.estimateLeg(LIMA, place('Madrid', 'ES', 40.4, -3.7), { sameRegion: false });
  assert.equal(other.mode, 'flight');
  assert.ok(far.range[0] < far.range[1]);
  assert.deepEqual(C.estimateLeg(LIMA, CUSCO, { mode: 'none' }).range, [0, 0]);
});

test('schedule: overnight transfers move the calendar', () => {
  const t = trip([stop('a', LIMA, 3), stop('b', CUSCO, 4)]);
  const s = C.schedule(t, { countries });
  assert.equal(s.items[0].arrival, '2027-01-10');
  assert.equal(s.items[0].departure, '2027-01-13');
  // Lima–Cusco by bus is ~20 h: arrive the next day.
  assert.equal(s.items[1].transitDays, 1);
  assert.equal(s.items[1].arrival, '2027-01-14');
  assert.equal(s.end, '2027-01-18');
  assert.equal(s.days, 8);
});

test('schedule: a fixed date later than arrival adds waiting nights to the previous stop', () => {
  const t = trip([stop('a', LIMA, 3), stop('b', CUSCO, 4, { fixedArrival: '2027-01-17' })]);
  const s = C.schedule(t, { countries });
  assert.equal(s.items[0].waitNights, 3);
  assert.equal(s.items[1].arrival, '2027-01-17');
  assert.deepEqual(s.notes[0], { type: 'wait', stop: 0, nights: 3, until: '2027-01-17', forStop: 1 });
});

test('schedule: a fixed date earlier than arrival is reported as late', () => {
  const t = trip([stop('a', LIMA, 3), stop('b', CUSCO, 4, { fixedArrival: '2027-01-12' })]);
  const s = C.schedule(t, { countries });
  assert.equal(s.notes[0].type, 'late');
  assert.equal(s.notes[0].days, 2);
});

test('budget: waiting nights are priced', () => {
  const plain = C.budget(trip([stop('a', LIMA, 3), stop('b', CUSCO, 4)]), { countries });
  const waiting = C.budget(trip([stop('a', LIMA, 3), stop('b', CUSCO, 4, { fixedArrival: '2027-01-17' })]), { countries });
  assert.ok(waiting.total[0] > plain.total[0]);
});

test('budget: unknown fixed costs keep the status incomplete, zero is a real zero', () => {
  const t = trip([stop('a', LIMA, 3)]);
  t.fixed[0].amount = null;
  const b = C.budget(t, { countries });
  assert.equal(b.status, 'incomplete');
  assert.deepEqual(b.unknown, [{ type: 'fixed', key: 'outbound' }]);
  t.fixed[0].amount = 0;
  assert.notEqual(C.budget(t, { countries }).status, 'incomplete');
});

test('budget: booked prices replace estimates and count as booked', () => {
  const t = trip([stop('a', LIMA, 3, { bookedLodging: 99 }), stop('b', CUSCO, 4)]);
  t.legs[C.legKey(t.stops[0], t.stops[1])] = { mode: 'ground', price: 40, booked: true };
  const b = C.budget(t, { countries });
  assert.deepEqual(b.perStop[0].lodging, [99, 99]);
  assert.deepEqual(b.perStop[1].leg, [40, 40]);
  assert.equal(b.booked, 139);
});

test('budget: a leg price survives only for the same pair of stops', () => {
  const t = trip([stop('a', LIMA, 3), stop('b', CUSCO, 4), stop('c', LAPAZ, 3)]);
  t.legs[C.legKey(t.stops[0], t.stops[1])] = { mode: 'ground', price: 40, booked: true };
  t.stops = [t.stops[0], t.stops[2], t.stops[1]];
  const b = C.budget(t, { countries });
  assert.equal(b.booked, 0);
});

test('budget status against target and cap', () => {
  const t = trip([stop('a', LAPAZ, 10)]);
  assert.equal(C.budget(t, { countries }).status, 'within');
  t.budget.target = 100; t.budget.cap = 100000;
  assert.equal(C.budget(t, { countries }).status, 'over-target');
  t.budget.cap = 10;
  assert.equal(C.budget(t, { countries }).status, 'over-cap');
});

test('import v1 backup: order, exclusions, nights, unconfirmed volunteering, bookings', () => {
  const backup = {
    version: 4,
    state: {
      tripStart: '2026-12-28', goal: 8000, cap: 12000, reserve: 2200,
      routeOrder: [0, 2, 1, 3], excluded: { 1: true }, days: { 0: 2 },
      vol: { 3: true }, volunteerDetails: { 3: { confirmed: false } },
      fixedCosts: { insurance: 400, return: null },
      bookingLedger: [
        { id: 'x', type: 'lodging', stageId: 0, status: 'confirmed', totalEUR: 120 },
        { id: 'y', type: 'transport', stageId: 2, status: 'confirmed', totalEUR: 30 },
        { id: 'z', type: 'lodging', stageId: 2, status: 'planned', totalEUR: 999 }
      ]
    }
  };
  const { trip: t, stats } = C.importV1(backup, countries);
  assert.deepEqual(t.stops.map(s => s.place.name), ['São Paulo', 'Rio de Janeiro', 'Salvador']);
  assert.equal(t.stops[0].nights, 2);
  assert.equal(t.stops[0].place.cc, 'BR');
  assert.equal(t.stops[2].lodgingFree, false);
  assert.equal(t.stops[0].bookedLodging, 120);
  assert.equal(t.legs[C.legKey(t.stops[0], t.stops[1])].price, 30);
  assert.equal(t.fixed.find(f => f.key === 'insurance').amount, 400);
  assert.equal(t.fixed.find(f => f.key === 'return').amount, null);
  assert.equal(t.budget.target, 8000);
  assert.equal(stats.bookings, 2);
});

test('import rejects unrelated JSON', () => {
  assert.throws(() => C.importV1({ hello: 1 }, countries), /not-v1/);
});

test('place search: accent-insensitive prefix first, then by population', () => {
  const places = C.parsePlaces('Cusco\tPE\t-13.5\t-71.9\t312\nCuscatancingo\tSV\t13.7\t-89.2\t75\nSão Paulo\tBR\t-23.5\t-46.6\t10021\n');
  assert.equal(C.searchPlaces(places, 'sao')[0][0], 'São Paulo');
  assert.equal(C.searchPlaces(places, 'cus')[0][0], 'Cusco');
  assert.equal(C.searchPlaces(places, 'c').length, 0);
});

test('links: booking search carries place and dates', () => {
  const l = C.links('stay', CUSCO, null, { checkin: '2027-01-14', checkout: '2027-01-18', travelers: 2, countryName: () => 'Peru' });
  const b = new URL(l.find(x => x.id === 'booking').url);
  assert.equal(b.searchParams.get('ss'), 'Cusco, Peru');
  assert.equal(b.searchParams.get('checkout'), '2027-01-18');
  assert.equal(b.searchParams.get('group_adults'), '2');
  const r = C.links('leg', LIMA, CUSCO, {});
  assert.equal(r[0].url, 'https://www.rome2rio.com/map/Lima/Cusco');
});

test('Claude transfer is used when plausible and rejected when impossible', () => {
  const t = trip([stop('a', LIMA, 3), stop('b', CUSCO, 4)]);
  const key = C.legKey(t.stops[0], t.stops[1]);
  t.legs[key] = { mode: 'auto', ai: { mode: 'bus', how: 'Cruz del Sur', hours: 22, eur: [35, 60] } };
  let leg = C.schedule(t, { countries }).items[1].leg;
  assert.equal(leg.source, 'ai');
  assert.deepEqual(leg.range, [35, 60]);
  assert.equal(leg.hours, 22);
  t.legs[key].ai.hours = 0.1; // faster than a plane
  leg = C.schedule(t, { countries }).items[1].leg;
  assert.equal(leg.source, 'model');
  assert.equal(leg.aiRejected, true);
  t.legs[key] = { mode: 'flight', ai: { mode: 'bus', hours: 22, eur: [35, 60] } }; // the person chose another mode
  assert.equal(C.schedule(t, { countries }).items[1].leg.source, 'model');
});

test('Claude daily costs and extras replace the country model; absurd values are ignored', () => {
  const t = trip([stop('a', CUSCO, 4, { ai: { bed: [15, 25], food: [12, 18], local: [8, 15], extras: [['Machu Picchu', 150]] } })]);
  const b = C.budget(t, { countries });
  assert.equal(b.perStop[0].source, 'ai');
  assert.deepEqual(b.perStop[0].lodging, [60, 100]);
  assert.equal(b.perStop[0].extras, 150);
  t.stops[0].ai = { bed: [900, 1200], food: [400, 500], local: [300, 400] };
  const bad = C.budget(t, { countries });
  assert.equal(bad.perStop[0].source, 'model');
  assert.equal(bad.perStop[0].aiRejected, true);
});

test('volunteering: savings are shown but not counted until a host confirms', () => {
  const t = trip([stop('a', CUSCO, 14, { volunteer: { kind: 'Hostel', hours: 25, meals: true } })]);
  const before = C.budget(t, { countries });
  assert.ok(before.volunteerSavings[0] > 0);
  t.stops[0].lodgingFree = true; t.stops[0].foodFree = true;
  const after = C.budget(t, { countries });
  assert.ok(after.total[1] < before.total[1]);
  assert.deepEqual(after.volunteerSavings, [0, 0]);
  const l = C.links('stay', CUSCO, null, { volunteer: true });
  assert.ok(l.some(x => x.id === 'worldpackers'));
});

test('Claude transfer: speed limits depend on the mode', () => {
  const A = place('Copacabana', 'BO', -16.17, -69.09), B = place('La Paz', 'BO', -16.5, -68.15);
  assert.equal(C.checkAiLeg({ mode: 'bus', hours: 0.2, eur: [4, 6] }, A, B, {}), null);
  assert.ok(C.checkAiLeg({ mode: 'bus', hours: 3.5, eur: [4, 6] }, A, B, {}));
  assert.equal(C.checkAiLeg({ mode: 'flight', hours: 0.5, eur: [60, 120] }, LIMA, CUSCO, {}), null);
  assert.ok(C.checkAiLeg({ mode: 'flight', hours: 3.5, eur: [45, 110] }, LIMA, CUSCO, {}));
});

const MUNICH = place('München', 'DE', 48.14, 11.58), VERONA = place('Verona', 'IT', 45.44, 10.99), SPLIT = place('Split', 'HR', 43.51, 16.44);

test('road trip: driving legs cost fuel and tolls, wear for own vehicles, long drives add nights on the road', () => {
  const t = trip([stop('a', MUNICH, 2), stop('b', VERONA, 3), stop('c', SPLIT, 3)]);
  t.vehicle = { kind: 'van', fuel: 'diesel', consumption: 9, sleep: 'campsite', maxDriveHours: 4 };
  const b = C.budget(t, { countries });
  const leg = b.schedule.items[1].leg;
  assert.equal(leg.mode, 'drive');
  assert.ok(leg.roadKm > leg.km);
  assert.ok(leg.fuel[0] > 20 && leg.fuel[1] < 120);
  assert.ok(leg.tolls[1] > 0); // Italy has tolls
  assert.ok(leg.wear > 0);
  // Verona → Split is far: more than one day at 4 h per day
  assert.ok(b.schedule.items[2].transitDays >= 1);
  assert.ok(b.road.driveDays >= 1);
  assert.deepEqual(b.road.vignettes.map(v => v[0]), []);
  assert.ok(b.categories.vehicle[0] > 0);
});

test('road trip: campsites replace beds, rentals count per day, vignettes once per country', () => {
  const t = trip([stop('a', MUNICH, 2), stop('b', place('Salzburg', 'AT', 47.8, 13.04), 2), stop('c', place('Ljubljana', 'SI', 46.05, 14.5), 2)]);
  const hostel = C.budget(t, { countries }).perStop[0].lodging;
  t.vehicle = { kind: 'motorhome', fuel: 'diesel', rental: true, rentalPerDay: 120, sleep: 'campsite' };
  const b = C.budget(t, { countries });
  assert.notDeepEqual(b.perStop[0].lodging, hostel);
  assert.ok(b.road.rental >= 120 * 6);
  assert.deepEqual(b.road.vignettes.map(v => v[0]).sort(), ['AT', 'SI']);
  assert.equal(b.schedule.items[1].leg.wear, 0); // rental: no wear
  t.vehicle.rentalPerDay = null;
  assert.ok(C.budget(t, { countries }).unknown.some(u => u.type === 'rental'));
  t.vehicle = { kind: 'van', sleep: 'wild' };
  assert.ok(C.budget(t, { countries }).perStop[0].lodging[1] < 15);
});

test('road trip: fuel price from Claude only when plausible; ferry carries the vehicle', () => {
  const v = C.cleanVehicle({ kind: 'car', fuel: 'petrol' });
  assert.deepEqual(C.fuelPrice('DE', v, 4, 1.79).map(x => Math.round(x * 100)), [175, 179]);
  assert.equal(Math.round(C.fuelPrice('DE', v, 4, 9)[1] * 100), Math.round(1.75 * 1.08 * 100));
  const t = trip([stop('a', SPLIT, 2), stop('b', place('Ancona', 'IT', 43.62, 13.52), 2)]);
  t.vehicle = { kind: 'van' };
  t.legs[C.legKey(t.stops[0], t.stops[1])] = { mode: 'ferry' };
  const leg = C.schedule(t, { countries }).items[1].leg;
  assert.equal(leg.mode, 'ferry');
  assert.ok(leg.range[0] > 60);
  assert.ok(C.links('leg', MUNICH, VERONA, { drive: true })[0].url.includes('travelmode=driving'));
});
