/* Builds the static data files for The Worn Road v2 from open datasets.
 * Run from worn-road-v2/ after `npm install` (see package.json):
 *   node scripts/build-data.cjs
 * Sources and licences:
 *   all-the-cities  – GeoNames cities, CC BY 4.0 (https://www.geonames.org/)
 *   world-countries – mledoze/countries, ODbL
 *   world-atlas     – Natural Earth 1:110m land, public domain
 */
'use strict';
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'data');
const MIN_POP = Number(process.env.MIN_POP || 3000);

// Places: name, country code, lat, lon, population (thousands, 1 decimal)
const cities = require('all-the-cities')
  .filter(c => c.population >= MIN_POP && c.country && c.name)
  .sort((a, b) => b.population - a.population);
const seen = new Set();
const rows = [];
for (const c of cities) {
  const [lon, lat] = c.loc.coordinates;
  const key = c.name + '|' + c.country + '|' + lat.toFixed(1) + '|' + lon.toFixed(1);
  if (seen.has(key)) continue;
  seen.add(key);
  const name = c.name.replace(/[\t\n]/g, ' ');
  rows.push([name, c.country, lat.toFixed(3), lon.toFixed(3), Math.round(c.population / 100) / 10].join('\t'));
}
fs.writeFileSync(path.join(out, 'places.tsv'), rows.join('\n') + '\n');

// Countries: code -> [German name, English name, region, subregion, currency]
const countries = {};
for (const c of require('world-countries')) {
  const cur = Object.keys(c.currencies || {})[0] || '';
  countries[c.cca2] = [c.translations?.deu?.common || c.name.common, c.name.common, c.region || '', c.subregion || '', cur];
}
fs.writeFileSync(path.join(out, 'countries.json'), JSON.stringify(countries));

// Land outlines as rings of [lon, lat] rounded to 0.1°
const topo = require('world-atlas/land-110m.json');
const { feature } = require('topojson-client');
const land = feature(topo, topo.objects.land);
const rings = [];
for (const f of land.features) {
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const poly of polys) {
    const ring = poly[0].map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    if (ring.length > 3) rings.push(ring);
  }
}
fs.writeFileSync(path.join(out, 'land.json'), JSON.stringify(rings));
console.log('places', rows.length, 'countries', Object.keys(countries).length, 'land rings', rings.length);
