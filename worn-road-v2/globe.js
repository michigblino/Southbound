/* The Worn Road v2 – route globe.
 * An orthographic globe (d3-geo) with land, the route as great-circle legs and numbered stops.
 * Drag to turn, pinch / mouse wheel / buttons to zoom, tap a stop for its name. A full-screen view
 * gives room to explore on a phone. State (rotation, zoom) survives the app's re-renders per key.
 * Needs the global d3 (v7); without it WornGlobe.available is false and the app keeps its flat map.
 */
(function (g) {
  'use strict';
  const d3 = g.d3;
  const data = new Map();   // key -> { points, legs, label }
  const views = new Map();  // key -> { rotate: [λ, φ, γ], k }
  let land = null;          // GeoJSON MultiPolygon
  let texts = { zoomIn: '+', zoomOut: '−', reset: 'Reset', full: 'Full screen', close: 'Close', nights: n => n + ' nights' };

  function setLand(rings) {
    if (!d3 || !Array.isArray(rings)) return;
    // d3 wants exterior rings clockwise on the sphere; a ring that would cover more than half the globe is reversed.
    const polys = rings.map(r => {
      const ring = r.slice();
      if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) ring.push(ring[0]);
      if (d3.geoArea({ type: 'Polygon', coordinates: [ring] }) > 2 * Math.PI) ring.reverse();
      return [ring];
    });
    land = { type: 'MultiPolygon', coordinates: polys };
  }
  function setTexts(t) { texts = { ...texts, ...t }; }

  /** Register what a globe shows and return its markup; mount() draws it after the page is rendered. */
  function html(key, entry, opts) {
    data.set(key, entry);
    const o = opts || {};
    return `<div class="globe${o.full ? ' full' : ''}" data-globe="${key}" role="img" aria-label="${escapeAttr(entry.label || '')}">
      <svg aria-hidden="true"></svg>
      <div class="globe-ctrl">
        <button type="button" data-globe-act="in" aria-label="${escapeAttr(texts.zoomIn)}">+</button>
        <button type="button" data-globe-act="out" aria-label="${escapeAttr(texts.zoomOut)}">−</button>
        <button type="button" data-globe-act="reset" aria-label="${escapeAttr(texts.reset)}">⟲</button>
        ${o.full ? `<button type="button" data-globe-act="close" aria-label="${escapeAttr(texts.close)}">✕</button>` : `<button type="button" data-globe-act="full" aria-label="${escapeAttr(texts.full)}">⤢</button>`}
      </div>
      <div class="globe-tip" hidden></div>
    </div>`;
  }
  const escapeAttr = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Initial view: centred on the route, zoomed so the whole route fits. */
  function fitView(entry, w, h) {
    const pts = entry.points.map(p => [p.lon, p.lat]);
    if (!pts.length) return { rotate: [-10, -20, 0], k: 1 };
    const c = d3.geoCentroid({ type: 'MultiPoint', coordinates: pts });
    let reach = 0;
    for (const p of pts) reach = Math.max(reach, d3.geoDistance(c, p));
    const r0 = Math.min(w, h) / 2 * 0.92;
    const k = reach >= Math.PI / 2 ? 1 : Math.max(1, Math.min(30, (Math.min(w, h) * 0.4) / (r0 * Math.sin(Math.max(reach, 0.02)))));
    return { rotate: [-c[0], -c[1], 0], k };
  }

  function mount(root) {
    if (!d3) return;
    (root || document).querySelectorAll('.globe[data-globe]').forEach(el => draw(el));
  }

  function draw(el) {
    const key = el.dataset.globe;
    const entry = data.get(key);
    if (!entry) return;
    const svgEl = el.querySelector('svg');
    const w = el.clientWidth || 320, h = el.clientHeight || 220;
    const viewKey = key.replace(/:full$/, '');
    let view = views.get(viewKey);
    if (!view) { view = fitView(entry, w, h); views.set(viewKey, view); }
    const r0 = Math.min(w, h) / 2 * 0.92;
    const proj = d3.geoOrthographic().clipAngle(90).precision(0.4).translate([w / 2, h / 2]);
    const path = d3.geoPath(proj);
    const svg = d3.select(svgEl).attr('viewBox', `0 0 ${w} ${h}`);
    const visible = (lon, lat) => d3.geoDistance([lon, lat], [-view.rotate[0], -view.rotate[1]]) < Math.PI / 2 - 0.01;
    const graticule = d3.geoGraticule10();

    function render() {
      proj.rotate(view.rotate).scale(r0 * view.k);
      const k = view.k;
      svg.selectAll('*').remove();
      svg.append('path').attr('class', 'g-sea').attr('d', path({ type: 'Sphere' }));
      svg.append('path').attr('class', 'g-grid').attr('d', path(graticule));
      if (land) svg.append('path').attr('class', 'g-land').attr('d', path(land));
      svg.append('path').attr('class', 'g-rim').attr('d', path({ type: 'Sphere' }));
      for (const leg of entry.legs) {
        svg.append('path').attr('class', 'g-leg' + (leg.fly ? ' fly' : '')).attr('d', path({ type: 'LineString', coordinates: [leg.a, leg.b] }));
      }
      const r = Math.max(7, Math.min(11, 6 + k * 0.4));
      const placed = [];
      entry.points.forEach((p, i) => {
        if (!visible(p.lon, p.lat)) return;
        const [x, y] = proj([p.lon, p.lat]);
        const gEl = svg.append('g').attr('class', 'g-stop' + (p.end ? ' end' : '')).attr('data-i', i).attr('transform', `translate(${x},${y})`);
        gEl.append('circle').attr('r', r);
        gEl.append('text').attr('class', 'g-num').attr('dy', '0.35em').text(i + 1);
        // Names once zoomed in, skipping any that would sit on top of another.
        if (k >= 2.5 && !placed.some(q => Math.abs(q[0] - x) < 70 && Math.abs(q[1] - y) < 14)) {
          gEl.append('text').attr('class', 'g-name').attr('x', r + 4).attr('dy', '0.35em').text(p.name);
          placed.push([x, y]);
        }
      });
    }
    render();

    // Pointer handling: one pointer turns the globe, two pointers pinch-zoom.
    const pointers = new Map();
    let pinch = null, moved = false;
    const clampK = k => Math.max(1, Math.min(60, k));
    svgEl.onpointerdown = e => {
      svgEl.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      moved = false;
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: view.k }; }
    };
    svgEl.onpointermove = e => {
      if (!pointers.has(e.pointerId)) return;
      const prev = pointers.get(e.pointerId);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()];
        view.k = clampK(pinch.k * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d);
        moved = true; render(); return;
      }
      const dx = e.clientX - prev[0], dy = e.clientY - prev[1];
      if (Math.abs(dx) + Math.abs(dy) < 1) return;
      moved = true;
      const s = 0.35 / view.k;
      view.rotate = [view.rotate[0] + dx * s, Math.max(-89, Math.min(89, view.rotate[1] - dy * s)), 0];
      render();
    };
    const up = e => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!moved && e.type === 'pointerup') showTip(e);
    };
    svgEl.onpointerup = up; svgEl.onpointercancel = up;
    svgEl.onwheel = e => { e.preventDefault(); view.k = clampK(view.k * Math.exp(-e.deltaY * 0.0015)); render(); };

    // A tap shows the nearest visible stop within reach of the finger.
    function showTip(e) {
      const tip = el.querySelector('.globe-tip');
      const box = svgEl.getBoundingClientRect();
      const x = (e.clientX - box.left) * (w / box.width), y = (e.clientY - box.top) * (h / box.height);
      let best = -1, bestD = 22;
      entry.points.forEach((p, i) => {
        if (!visible(p.lon, p.lat)) return;
        const q = proj([p.lon, p.lat]);
        const d = Math.hypot(q[0] - x, q[1] - y);
        if (d < bestD) { bestD = d; best = i; }
      });
      if (best < 0) { tip.hidden = true; return; }
      const p = entry.points[best];
      tip.textContent = `${best + 1}. ${p.name}${p.info ? ' · ' + p.info : ''}`;
      tip.hidden = false;
    }

    el.querySelector('.globe-ctrl').onclick = e => {
      const b = e.target.closest('[data-globe-act]');
      if (!b) return;
      const act = b.getAttribute('data-globe-act');
      if (act === 'in') { view.k = clampK(view.k * 1.6); render(); }
      else if (act === 'out') { view.k = clampK(view.k / 1.6); render(); }
      else if (act === 'reset') { Object.assign(view, fitView(entry, w, h)); render(); }
      else if (act === 'full') openFull(viewKey);
      else if (act === 'close') closeFull();
    };
  }

  function openFull(key) {
    closeFull();
    const entry = data.get(key);
    if (!entry) return;
    const box = document.createElement('div');
    box.className = 'globe-overlay';
    box.innerHTML = html(key + ':full', entry, { full: true });
    document.body.appendChild(box);
    document.body.classList.add('globe-open');
    draw(box.querySelector('.globe'));
    box.querySelector('[data-globe-act="close"]').focus();
    box.addEventListener('keydown', e => { if (e.key === 'Escape') closeFull(); });
  }
  function closeFull() {
    const box = document.querySelector('.globe-overlay');
    if (box) box.remove();
    document.body.classList.remove('globe-open');
  }

  g.WornGlobe = { available: !!d3, setLand, setTexts, html, mount, closeFull };
})(typeof globalThis !== 'undefined' ? globalThis : this);
