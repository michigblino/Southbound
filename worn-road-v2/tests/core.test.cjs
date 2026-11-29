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
