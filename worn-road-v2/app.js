/* The Worn Road v2 – interface. Rendering, editing, storage (Claude db or this browser), import/export. */
(function () {
  'use strict';
  const C = window.WornCore;
  const I = window.WornI18n;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } }
  };

  // ---------- state ----------
  let lang = ls.get('twr2-lang') || ((navigator.language || 'de').toLowerCase().startsWith('de') ? 'de' : 'en');
  let T = I[lang] || I.de;
  let countries = {};
  let places = null, placesLoading = null;
  let trips = {};
  let activeId = ls.get('twr2-active');
  const ui = { open: {}, query: '', results: [], custom: false, customErr: '', confirmDelete: false, loaded: false, dbSlow: false, view: 'trip' };
  const store = { mode: 'pending', db: null, uid: null, col: null };
  const dirty = new Set();
  const writing = {};
  let saveTimer = null, saveState = '';

  const active = () => (activeId && trips[activeId]) || null;
  const ctx = () => ({ countries });
  const countryName = cc => (countries[cc] ? countries[cc][lang === 'de' ? 0 : 1] : cc || '–');
  const clone = o => JSON.parse(JSON.stringify(o));

  // ---------- formatting ----------
  const nf = () => new Intl.NumberFormat(lang === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 0 });
  function money(a, b) {
    const f = nf();
    const body = b === undefined || Math.round(a) === Math.round(b) ? f.format(a) : f.format(a) + '–' + f.format(b);
    return lang === 'de' ? body + ' €' : '€' + body;
  }
  const range = r => money(r[0], r[1]);
  function shortDate(s) {
    if (!s) return '–';
    const d = new Date(s + 'T12:00:00Z');
    const wd = T.weekday[d.getUTCDay()];
    if (lang === 'de') return `${wd} ${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.`;
    return `${wd} ${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`;
  }
  function longDate(s) {
    if (!s) return '–';
    const d = new Date(s + 'T12:00:00Z');
    return d.toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: lang === 'de' ? '2-digit' : 'short', year: 'numeric', timeZone: 'UTC' });
  }
  const dots = lvl => '●'.repeat(lvl) + '○'.repeat(5 - lvl);
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  // ---------- render scheduling (keeps focus across re-renders) ----------
  let frame = 0;
  function render() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const focusId = document.activeElement && document.activeElement.id;
      const scrollY = window.scrollY;
      renderNow();
      if (window.WornGlobe) window.WornGlobe.mount();
      if (focusId) {
        const el = document.getElementById(focusId);
        if (el && el !== document.activeElement) {
          el.focus({ preventScroll: true });
          if (el.setSelectionRange && el.type === 'text') { const n = el.value.length; try { el.setSelectionRange(n, n); } catch (e) { /* not selectable */ } }
        }
      }
      window.scrollTo(0, scrollY);
    });
  }

  function renderNow() {
    document.documentElement.lang = lang;
    if (window.WornGlobe) window.WornGlobe.setTexts({ zoomIn: T.globeIn, zoomOut: T.globeOut, reset: T.globeReset, full: T.globeFull, close: T.close });
    renderChrome();
    const t = active();
    const app = $('app');
    if (!ui.loaded && store.mode === 'pending') { app.innerHTML = `<p class="muted" style="padding-block:48px">${esc(T.loading)}</p>`; return; }
    if (ui.view === 'plan') { app.innerHTML = planView(); return; }
    if (!t) { app.innerHTML = emptyView(); return; }
    const b = C.budget(t, ctx());
    app.innerHTML = summaryView(t, b) + `<div class="grid"><section id="route" aria-labelledby="route-h">${routeView(t, b)}</section><aside class="side"><section aria-label="Map">${mapView(t, b)}${window.WornGlobe && window.WornGlobe.available && t.stops.length ? `<p class="map-hint">${esc(T.globeHint)}</p>` : ''}</section><section id="safety" aria-labelledby="safety-h">${safetyPanel(t)}</section><section id="budget" aria-labelledby="budget-h">${budgetView(t, b)}</section></aside></div><section id="trip" aria-labelledby="trip-h" style="padding-bottom:32px">${tripView(t)}</section>`;
  }

  function renderChrome() {
    $('nav').innerHTML = (active() ? `<a href="#route" data-action="view-trip">${esc(T.navRoute)}</a><a href="#budget" data-action="view-trip">${esc(T.navBudget)}</a><a href="#trip" data-action="view-trip">${esc(T.navTrip)}</a>` : '') + `<a href="#plan" data-action="plan"${ui.view === 'plan' ? ' aria-current="page"' : ''}>${esc(T.navPlan)}</a>`;
    const sel = $('trip-select');
    const list = Object.values(trips).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    sel.hidden = list.length === 0;
    sel.innerHTML = list.map(t => `<option value="${esc(t.id)}"${t.id === activeId ? ' selected' : ''}>${esc(t.name || T.untitled)}</option>`).join('') + `<option value="__new">+ ${esc(T.newTrip)}</option>`;
    $('lang').innerHTML = ['de', 'en'].map(l => `<button type="button" data-action="lang" data-lang="${l}" aria-pressed="${l === lang}">${l.toUpperCase()}</button>`).join('');
    $('savestate').textContent = saveState;
    $('foot').innerHTML = `<span>${esc(T.sources)}</span><span>${esc(store.mode === 'local' ? T.offlineNote : '')}${ui.dbSlow ? ' ' + esc(T.dbSlow) : ''}</span>`;
  }

  // ---------- views ----------
  function emptyView() {
    return `<div class="empty"><div><h1>${esc(T.emptyTitle)}</h1><p>${esc(T.emptyText)}</p>
      <div class="actions"><button class="btn primary" type="button" data-action="plan">${esc(T.planCta)}</button><button class="btn" type="button" data-action="new-trip">${esc(T.newTrip)}</button>
      <button class="btn" type="button" data-action="import">${esc(T.importTrip)}</button>
      <button class="btn" type="button" data-action="example">${esc(T.example)}</button></div>
      <p class="small">${esc(T.emptyImportHint)}</p></div>
      <div aria-hidden="true">${roadArt()}</div></div>`;
  }
  function roadArt() {
    return `<svg viewBox="0 0 400 260"><path d="M0 200 L70 110 L120 160 L190 60 L260 150 L320 95 L400 190 L400 260 L0 260 Z" fill="var(--sunken)"/><path d="M200 260 C 210 220, 150 200, 175 170 S 250 140, 230 110" fill="none" stroke="var(--road)" stroke-width="10" stroke-linecap="round" stroke-dasharray="18 12"/><circle cx="230" cy="110" r="9" fill="var(--ink)"/><circle cx="175" cy="170" r="9" fill="var(--ink)"/><circle cx="203" cy="232" r="9" fill="var(--ink)"/></svg>`;
  }

  function summaryView(t, b) {
    const sch = b.schedule;
    const facts = [];
    facts.push(sch.start ? `<span><b>${esc(longDate(sch.start))}</b> – <b>${esc(longDate(sch.end))}</b></span>` : `<span class="muted">${esc(T.noStart)}</span>`);
    if (sch.days !== null) facts.push(`<span><b class="num">${sch.days}</b> ${esc(T.days)}</span>`);
    facts.push(`<span><b class="num">${t.stops.length}</b> ${esc(T.stops)}</span>`);
    facts.push(`<span><b class="num">${t.travelers}</b> ${esc(t.travelers === 1 ? T.traveler : T.travelers)}</span>`);
    const max = Math.max(b.total[1], b.cap || 0, b.target || 0, 1) * 1.08;
    const pct = v => (Math.max(0, Math.min(v, max)) / max * 100).toFixed(2) + '%';
    const unknown = b.unknown.length ? `<a href="#budget" class="small">${esc(T.unknownCount(b.unknown.length))}</a>` : '';
    return `<div class="summary"><div><div class="label">${esc(T.tripTitle)}</div><h1>${esc(t.name || T.untitled)}</h1><div class="facts">${facts.join('')}</div></div>
      <div><div class="gauge-head"><div><div class="label">${esc(T.total)}</div><div class="total money">${esc(range(b.total))}</div></div>
      <div style="text-align:right"><span class="pill ${b.status}">${esc(T.status[b.status])}</span><div>${unknown}</div></div></div>
      <div class="gauge" role="img" aria-label="${esc(T.total + ' ' + range(b.total))}"><div class="rail"></div>
      ${b.booked ? `<div class="bookedbar" style="width:${pct(b.booked)}"></div>` : ''}
      <div class="band" style="left:${pct(b.total[0])};width:calc(${pct(b.total[1])} - ${pct(b.total[0])} + 3px)"></div>
      ${b.target !== null ? `<div class="tick" style="left:${pct(b.target)}" title="${esc(T.target)}"></div>` : ''}
      ${b.cap !== null ? `<div class="tick cap" style="left:${pct(b.cap)}" title="${esc(T.cap)}"></div>` : ''}</div>
      <div class="gauge-legend"><span><i style="background:var(--accent)"></i>${esc(T.total)}</span>
      ${b.booked ? `<span><i style="background:var(--ink)"></i>${esc(T.booked)} ${esc(money(b.booked))}</span>` : ''}
      ${b.target !== null ? `<span><i style="background:var(--ink);width:3px"></i>${esc(T.target)} ${esc(money(b.target))}</span>` : ''}
      ${b.cap !== null ? `<span><i style="background:var(--bad);width:3px"></i>${esc(T.cap)} ${esc(money(b.cap))}</span>` : ''}</div>
      <div class="small muted" style="margin-top:4px">${esc(T.estimateNote)}</div></div></div>`;
  }

  function routeView(t, b) {
    const sch = b.schedule;
    const rows = [];
    sch.items.forEach((it, i) => {
      if (it.leg) rows.push(legView(t, it));
      rows.push(stopView(t, it, b.perStop[i], sch));
    });
    return `<header><h2 id="route-h">${esc(T.routeTitle)}</h2><span class="small muted">${esc(T.endHint)}</span><button class="btn" type="button" data-action="plan" data-current="1">${esc(T.planFromTrip)}</button></header>
      <ol class="road">${rows.join('')}</ol>${addView(t)}`;
  }

  function stopView(t, it, cost, sch) {
    const s = it.stop, id = s.id, open = !!ui.open[id];
    const last = it.index === t.stops.length - 1;
    const isEnd = last && it.nights === 0 && it.index > 0;
    const notes = sch.notes.filter(n => (n.type === 'wait' && n.stop === it.index) || (n.type === 'late' && n.stop === it.index)).map(n => n.type === 'wait'
      ? `<div class="note">${esc(T.waitNote(n.nights, s.place.name, shortDate(n.until)))}</div>`
      : `<div class="note bad">${esc(T.lateNote(n.days, shortDate(n.fixed)))}</div>`).join('');
    const tags = [];
    if (s.bookedLodging !== null && s.bookedLodging !== undefined && s.bookedLodging !== '') tags.push(`<span class="tag booked">${esc(T.isBooked)}</span>`);
    else if (s.dailyOverride !== null && s.dailyOverride !== undefined && s.dailyOverride !== '') tags.push(`<span class="tag exact">${esc(T.exact)}</span>`);
    else if (cost.source === 'ai') tags.push(`<span class="tag ai" title="${esc(T.srcAiTitle)}">${esc(T.srcAi)}</span>`);
    else if (cost.stay[1] > 0) tags.push(`<span class="tag">${esc(T.estimate)}</span>`);
    const dates = it.arrival ? `${esc(shortDate(it.arrival))} → ${esc(shortDate(C.addDays(it.arrival, it.nights + it.waitNights)))}` : '';
    const links = it.arrival && it.nights > 0 ? C.links('stay', s.place, null, { checkin: it.arrival, checkout: C.addDays(it.arrival, it.nights + it.waitNights), travelers: t.travelers, lang, countryName, volunteer: !!s.volunteer, camping: camping(t) }) : C.links('stay', s.place, null, { lang, countryName, volunteer: !!s.volunteer, camping: camping(t) });
    const camp = camping(t) && it.nights > 0 ? `<span class="tag camp" title="${esc(T.campTitle)}">${esc(s.ai && s.ai.campName ? '⛺ ' + s.ai.campName : '⛺ ' + T.sleeps[C.cleanVehicle(t.vehicle).sleep])}</span>` : '';
    const vol = s.volunteer ? `<span class="tag vol" title="${esc(s.volunteer.note || '')}">${esc(T.volBadge(s.volunteer.kind, s.volunteer.hours))}</span>` : '';
    const ai = s.ai && cost.source === 'ai' ? `<div class="full small">${esc(T.aiBreakdown(range(s.ai.bed), range(s.ai.food), range(s.ai.local)))}${(s.ai.extras || []).length ? `<br>${esc(T.aiExtras)}: ${s.ai.extras.map(x => esc(x[0]) + ' ' + esc(money(x[1]))).join(', ')}` : ''}</div>` : '';
    return `<li class="stop${isEnd ? ' end' : ''}" id="s-${esc(id)}"><div class="post num" aria-hidden="true">${it.index + 1}</div>
      <div class="card"><div class="stop-head"><h3>${esc(s.place.name)}</h3><span class="cc">${esc(countryName(s.place.cc))}</span>
      <span class="lvl" title="${esc(T.priceLevel)} ${it.level}/5">${dots(it.level)}</span>${s.place.aiCoords ? `<span class="tag" title="${esc(T.aiCoords)}">${esc(T.aiCoords)}</span>` : ''}${vol}${camp}${stopSafety(s.place.cc)}</div>
      <div class="stop-line"><span class="dates">${dates}</span>
      <span class="stepper"><button type="button" data-action="nights" data-id="${esc(id)}" data-d="-1" aria-label="−1 ${esc(T.night)}">−</button><input id="n-${esc(id)}" type="number" min="0" max="365" value="${it.nights}" data-field="nights" data-id="${esc(id)}" aria-label="${esc(T.nights)}"><button type="button" data-action="nights" data-id="${esc(id)}" data-d="1" aria-label="+1 ${esc(T.night)}">+</button><span>${esc(it.nights === 1 ? T.night : T.nights)}</span></span>
      <span class="cost"><span class="money">${esc(range(cost.stay))}</span> ${tags.join('')}</span>
      <button class="btn ghost" type="button" data-action="toggle" data-id="${esc(id)}" aria-expanded="${open}">${esc(open ? T.close : T.details)}</button></div>
      ${notes}
      ${open ? `<div class="details">
        ${it.index > 0 ? `<label class="field"><span>${esc(T.fixedDate)}</span><input id="fd-${esc(id)}" type="date" value="${esc(s.fixedArrival || '')}" data-field="fixedArrival" data-id="${esc(id)}"><small class="muted">${esc(T.fixedDateHint)}</small></label>` : ''}
        <label class="field"><span>${esc(T.ownDaily)}</span><input id="od-${esc(id)}" type="number" min="0" step="1" inputmode="decimal" value="${esc(s.dailyOverride ?? '')}" placeholder="${esc(T.ownDailyHint)}" data-field="dailyOverride" data-id="${esc(id)}"></label>
        <label class="field"><span>${esc(T.bookedLodging)}</span><input id="bl-${esc(id)}" type="number" min="0" step="1" inputmode="decimal" value="${esc(s.bookedLodging ?? '')}" data-field="bookedLodging" data-id="${esc(id)}"></label>
        ${s.volunteer ? `<p class="full note" style="margin:0">${esc(T.volNote)}${s.volunteer.note ? ' ' + esc(s.volunteer.note) : ''}</p>` : ''}
        <label class="check full"><input id="lf-${esc(id)}" type="checkbox" ${s.lodgingFree ? 'checked' : ''} data-field="lodgingFree" data-id="${esc(id)}">${esc(T.lodgingFree)}</label>
        <label class="check full"><input id="ff-${esc(id)}" type="checkbox" ${s.foodFree ? 'checked' : ''} data-field="foodFree" data-id="${esc(id)}">${esc(T.foodFree)}</label>
        ${ai}${cost.aiRejected ? `<p class="full small muted" style="margin:0">${esc(T.aiRejectedNote)}</p>` : ''}
        <label class="field full"><span>${esc(T.note)}</span><input id="no-${esc(id)}" type="text" maxlength="300" value="${esc(s.note || '')}" data-field="note" data-id="${esc(id)}"></label>
        <div class="full small muted">${esc(T.priceLevel)} ${it.level}/5 · ${esc(range(C.budget({ ...t, stops: [{ ...s, nights: 1, bookedLodging: null, fixedArrival: null }], fixed: [], budget: { reserve: 0 } }, ctx()).perStop[0].stay))} ${esc(T.perDay)}</div>
        <div class="full linkrow">${links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(T.links[l.id])}</a>`).join('')}</div>
        <div class="full actions"><button class="btn" type="button" data-action="move" data-id="${esc(id)}" data-d="-1" ${it.index === 0 ? 'disabled' : ''}>↑ ${esc(T.moveUp)}</button>
        <button class="btn" type="button" data-action="move" data-id="${esc(id)}" data-d="1" ${last ? 'disabled' : ''}>↓ ${esc(T.moveDown)}</button>
        <button class="btn danger" type="button" data-action="remove" data-id="${esc(id)}">${esc(T.remove)}</button></div>
      </div>` : (s.note ? `<div class="small muted" style="margin-top:6px">${esc(s.note)}</div>` : '')}
      </div></li>`;
  }

  function legView(t, it) {
    const l = it.leg, key = l.key, open = !!ui.open[key];
    const kid = 'l-' + key.replace(/[^a-zA-Z0-9-]/g, '_');
    const price = l.price !== null ? `<span class="money">${esc(money(l.price))}</span> <span class="tag ${l.booked ? 'booked' : 'exact'}">${esc(l.booked ? T.isBooked : T.exact)}</span>` : `<span class="money">${esc(range(l.range))}</span> ${l.source === 'ai' ? `<span class="tag ai" title="${esc(T.srcAiTitle)}">${esc(T.srcAi)}</span>` : `<span class="tag">${esc(T.estimate)}</span>`}`;
    const extra = it.transitDays > 0 ? ` · ${esc(it.transitDays === 1 && l.hours <= 24 ? T.overnight : T.transitDays(it.transitDays))}` : '';
    const links = C.links('leg', l.from.place, l.to.place, { date: it.arrival ? C.addDays(it.arrival, -it.transitDays) : null, countryName, drive: l.mode === 'drive' });
    return `<li class="leg"><span></span><div class="leg-body"><div class="leg-sum"><b>${esc(T.modeShort[l.mode] || T.mode[l.mode])}</b><span>${l.how ? esc(l.how) + ' · ' : ''}${esc(T.hours(l.hours))} · ${nf().format(l.mode === 'drive' ? l.roadKm : l.km)} km${l.mode === 'drive' && it.transitDays ? ' · ' + esc(T.driveDays(it.transitDays + 1)) : extra}</span>${price}${l.mode === 'drive' && l.price === null ? `<span class="small">${esc(T.driveParts(range(l.fuel), range(l.tolls)))}</span>` : ''}
      <button class="btn ghost small" type="button" data-action="toggle" data-id="${esc(key)}" aria-expanded="${open}">${esc(open ? T.close : T.details)}</button></div>
      ${open ? `<div class="details">
        <label class="field"><span>${esc(T.mode.auto)}</span><select id="${kid}-m" data-leg="${esc(key)}" data-field="mode">${C.MODES.map(m => `<option value="${m}"${l.chosenMode === m ? ' selected' : ''}>${esc(T.mode[m])}</option>`).join('')}</select></label>
        <label class="field"><span>${esc(T.legPrice)}</span><input id="${kid}-p" type="number" min="0" step="1" inputmode="decimal" value="${esc(l.price ?? '')}" placeholder="${esc(range(l.range))}" data-leg="${esc(key)}" data-field="price"></label>
        ${l.aiRejected ? `<p class="full small muted" style="margin:0">${esc(T.legAiRejected)}</p>` : ''}
        <label class="check"><input id="${kid}-b" type="checkbox" ${l.booked ? 'checked' : ''} ${l.price === null ? 'disabled' : ''} data-leg="${esc(key)}" data-field="booked">${esc(T.legBooked)}</label>
        <div class="full linkrow">${links.map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(T.links[x.id])}</a>`).join('')}</div>
      </div>` : ''}</div></li>`;
  }

  function addView(t) {
    const list = ui.results.length
      ? `<ul class="results" id="results">${ui.results.map((p, i) => `<li><button type="button" id="r-${i}" data-action="pick" data-i="${i}"><span><b>${esc(p[0])}</b> <span class="muted">${esc(countryName(p[1]))}</span></span><span class="muted small num">${p[4] >= 1000 ? nf().format(Math.round(p[4] / 100) / 10) + (lang === 'de' ? ' Mio.' : 'M') : nf().format(Math.round(p[4])) + 'k'}</span></button></li>`).join('')}</ul>`
      : (ui.query.trim().length >= 2 ? `<p class="small muted" id="results">${esc(places ? T.noResults : T.searching)}</p>` : '<div id="results"></div>');
    const cc = Object.keys(countries).sort((a, b) => countryName(a).localeCompare(countryName(b), lang));
    const custom = ui.custom ? `<div class="custom">
      <label class="field"><span>${esc(T.customName)}</span><input id="c-name" type="text" maxlength="120"></label>
      <label class="field"><span>${esc(T.customCountry)}</span><select id="c-cc"><option value=""></option>${cc.map(c => `<option value="${c}">${esc(countryName(c))}</option>`).join('')}</select></label>
      <label class="field"><span>${esc(T.customCoords)}</span><input id="c-coords" type="text" placeholder="-49.33, -72.89" inputmode="decimal"></label>
      <button class="btn primary" type="button" data-action="add-custom">${esc(T.addThis)}</button>
      <p class="small muted full" style="grid-column:1/-1;margin:0">${esc(T.customCoordsHint)}</p>
      ${ui.customErr ? `<p class="err" style="grid-column:1/-1;margin:0">${esc(ui.customErr)}</p>` : ''}</div>` : '';
    return `<div class="add"><div class="post" aria-hidden="true">+</div><div class="card"><label class="label" for="search">${esc(T.addPlace)}</label>
      <input id="search" type="text" autocomplete="off" placeholder="${esc(T.searchPlaceholder)}" value="${esc(ui.query)}" style="width:100%;margin-top:6px">
      ${list}
      <button class="btn ghost small" type="button" data-action="custom" aria-expanded="${ui.custom}" style="margin-top:6px">${esc(T.customPlace)}</button>${custom}</div></div>`;
  }

  // Map: equirectangular, land from Natural Earth, framed on the route.
  let landPath = '';
  function mapView(t, b, key) {
    const pts = t.stops.map(s => s.place);
    if (pts.length >= 1 && window.WornGlobe && window.WornGlobe.available) {
      const items = b.schedule.items;
      const entry = {
        label: T.routeTitle + ': ' + pts.map(p => p.name).join(' → '),
        points: items.map((it, i) => ({ name: it.stop.place.name, lat: it.stop.place.lat, lon: it.stop.place.lon, end: i === items.length - 1 && it.nights === 0 && i > 0,
          info: [plural(it.nights + it.waitNights, T.night, T.nights), it.arrival ? shortDate(it.arrival) : ''].filter(Boolean).join(' · ') })),
        legs: items.filter(it => it.leg).map(it => ({ a: [it.leg.from.place.lon, it.leg.from.place.lat], b: [it.leg.to.place.lon, it.leg.to.place.lat], fly: it.leg.mode === 'flight' }))
      };
      return window.WornGlobe.html(key || ('trip-' + t.id), entry);
    }
    if (pts.length < 2 || !landPath) return `<div class="map" style="display:grid;place-items:center;padding:16px"><span class="small muted" style="text-align:center">${esc(T.mapEmpty)}</span></div>`;
    let minX = Math.min(...pts.map(p => p.lon)), maxX = Math.max(...pts.map(p => p.lon));
    let minY = Math.min(...pts.map(p => -p.lat)), maxY = Math.max(...pts.map(p => -p.lat));
    let w = Math.max(maxX - minX, 6), h = Math.max(maxY - minY, 4);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const ratio = 16 / 11;
    if (w / h > ratio) h = w / ratio; else w = h * ratio;
    w *= 1.25; h *= 1.25;
    const vb = [cx - w / 2, cy - h / 2, w, h].map(v => v.toFixed(3)).join(' ');
    const r = w * 0.014;
    const segs = b.schedule.items.filter(it => it.leg).map(it => {
      const a = it.leg.from.place, c = it.leg.to.place;
      return `<line class="route${it.leg.mode === 'flight' ? ' fly' : ''}" x1="${a.lon}" y1="${-a.lat}" x2="${c.lon}" y2="${-c.lat}" vector-effect="non-scaling-stroke" stroke-width="2"/>`;
    }).join('');
    const last = pts.length - 1;
    const dotsSvg = pts.map((p, i) => `<g><circle class="dot${i === last && t.stops[last].nights === 0 ? ' end' : ''}" cx="${p.lon}" cy="${-p.lat}" r="${r}" vector-effect="non-scaling-stroke" stroke-width="1.5"><title>${esc((i + 1) + '. ' + p.name)}</title></circle><text x="${p.lon}" y="${-p.lat + r * 0.42}" font-size="${(r * 1.15).toFixed(3)}" text-anchor="middle">${i + 1}</text></g>`).join('');
    return `<svg class="map" viewBox="${vb}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${esc(T.routeTitle + ': ' + pts.map(p => p.name).join(' → '))}"><path class="land" d="${landPath}" vector-effect="non-scaling-stroke" stroke-width="1"/>${segs}${dotsSvg}</svg>`;
  }

  function budgetView(t, b) {
    const cats = b.road ? ['lodging', 'food', 'other', 'transfers', 'vehicle', 'fixed', 'reserve'] : ['lodging', 'food', 'other', 'transfers', 'fixed', 'reserve'];
    const catName = k => (b.road && k === 'transfers' ? T.categories.drives : b.road && k === 'lodging' && camping(t) ? T.categories.camping : T.categories[k]);
    const missing = b.unknown.map(u => `<li>${esc(u.type === 'fixed' ? T.missing.fixed(u.key) : T.missing[u.type])}</li>`).join('');
    const fixed = t.fixed.map(f => `<span>${esc(T.fixed[f.key])}</span><input id="fx-${f.key}" type="number" min="0" step="1" inputmode="decimal" value="${esc(f.amount ?? '')}" data-fixed="${f.key}" data-field="amount" aria-label="${esc(T.fixed[f.key])}"><label class="check small"><input id="fxb-${f.key}" type="checkbox" ${f.booked ? 'checked' : ''} ${f.amount === null || f.amount === '' ? 'disabled' : ''} data-fixed="${f.key}" data-field="booked">${esc(T.isBooked)}</label>`).join('');
    const perStop = b.schedule.items.map((it, i) => `<tr><td>${it.index + 1}. ${esc(it.stop.place.name)} <span class="muted small">${plural(it.nights + it.waitNights, T.night, T.nights)}</span></td><td class="r money">${esc(range(b.perStop[i].stay))}</td><td class="r money muted">${it.leg ? esc(range(b.perStop[i].leg)) : ''}</td></tr>`).join('');
    return `<header><h2 id="budget-h">${esc(T.budgetTitle)}</h2></header><div class="panel">
      <table><tbody>${cats.map(k => `<tr><td>${esc(catName(k))}</td><td class="r money">${esc(range(b.categories[k]))}</td></tr>`).join('')}
      <tr class="sum"><td>${esc(T.total)}</td><td class="r money">${esc(range(b.total))}</td></tr></tbody></table>
      ${b.road ? `<div class="road-sum small"><div class="label">${esc(T.roadTitle)}</div>${esc(T.roadLine(nf().format(b.road.km), range(b.road.fuel), range(b.road.tolls), b.road.driveDays))}${b.road.vignettes.length ? '<br>' + esc(T.vignettes) + ': ' + b.road.vignettes.map(v => esc(countryName(v[0])) + ' ' + esc(money(v[1]))).join(', ') : ''}${b.road.wear ? '<br>' + esc(T.wear(money(b.road.wear))) : ''}${b.road.rental ? '<br>' + esc(T.rental(money(b.road.rental))) : ''}</div>` : ''}
      ${b.volunteerSavings[1] > 0 ? `<p class="small" style="margin:10px 0 0">${esc(T.volSavings(range(b.volunteerSavings)))}</p>` : ''}
      ${missing ? `<div style="margin-top:12px"><div class="label">${esc(T.missingTitle)}</div><ul class="missing">${missing}</ul></div>` : ''}
      <div class="costcheck"><button class="btn" type="button" data-action="cost-check" ${plan.sample && !costCheck.running && t.stops.length ? '' : 'disabled'}>${esc(costCheck.running ? T.costChecking : T.costCheck)}</button>
      ${costCheck.running ? `<button class="btn ghost" type="button" data-action="cost-stop">${esc(T.stop)}</button>` : ''}
      <span class="small muted">${esc(costCheck.error || (plan.checked && !plan.sample ? T.planUnavailable : T.costHint))}</span></div></div>
      <div class="panel" style="margin-top:16px"><div class="label">${esc(T.fixedTitle)}</div><p class="small muted" style="margin:4px 0 10px">${esc(T.fixedHint)}</p><div class="fixed-grid">${fixed}</div></div>
      <details class="panel" style="margin-top:16px"><summary>${esc(T.perStopTitle)}</summary><div style="overflow-x:auto"><table><tbody>${perStop}</tbody></table></div></details>
      <details class="panel" style="margin-top:16px"><summary>${esc(T.howEstimated)}</summary><p class="small muted">${esc(T.howText)}</p></details>`;
  }

  function tripView(t) {
    const bd = t.budget || {};
    return `<header><h2 id="trip-h">${esc(T.tripTitle)}</h2></header><div class="panel"><div class="settings">
      <label class="field"><span>${esc(T.tripName)}</span><input id="t-name" type="text" maxlength="80" value="${esc(t.name)}" data-trip="name"></label>
      <label class="field"><span>${esc(T.start)}</span><input id="t-start" type="date" value="${esc(t.start || '')}" data-trip="start"></label>
      <label class="field"><span>${esc(T.travelersLabel)}</span><input id="t-trav" type="number" min="1" max="12" value="${t.travelers}" data-trip="travelers"></label>
      <label class="field"><span>${esc(T.style)}</span><select id="t-style" data-trip="style">${C.STYLES.map(s => `<option value="${s}"${t.style === s ? ' selected' : ''}>${esc(T.styles[s])}</option>`).join('')}</select></label>
      <label class="field"><span>${esc(T.targetBudget)}</span><input id="t-target" type="number" min="0" step="50" value="${esc(bd.target ?? '')}" data-trip="target"></label>
      <label class="field"><span>${esc(T.capBudget)}</span><input id="t-cap" type="number" min="0" step="50" value="${esc(bd.cap ?? '')}" data-trip="cap"></label>
      <label class="field"><span>${esc(T.reserveBudget)}</span><input id="t-reserve" type="number" min="0" step="50" value="${esc(bd.reserve ?? '')}" data-trip="reserve"></label>
      </div>
      ${vehicleFields(t.vehicle ? (t.vehicle.rental ? 'rental' : 'own') : 'public', C.cleanVehicle(t.vehicle), 'data-trip', 't-v')}<div class="danger-zone">
      <button class="btn" type="button" data-action="export">${esc(T.exportTrip)}</button>
      <button class="btn" type="button" data-action="import">${esc(T.importTrip)}</button>
      ${ui.confirmDelete ? `<span>${esc(T.deleteConfirm)}</span><button class="btn danger" type="button" data-action="delete-yes">${esc(T.yesDelete)}</button><button class="btn" type="button" data-action="delete-no">${esc(T.cancel)}</button>` : `<button class="btn danger" type="button" data-action="delete">${esc(T.deleteTrip)}</button>`}
      </div></div>`;
  }

  // ---------- safety in the trip ----------
  const camping = t => { const v = C.cleanVehicle(t && t.vehicle); return !!(v && v.sleep !== 'lodging'); };
  function stopSafety(cc) {
    const h = P.safetyFor([cc], safetyData)[0];
    return h ? `<a class="tag safety ${h.level}" href="#safety" title="${esc(T.safetySource(h.updated))}">${esc(T.safetyLevel[h.level])}</a>` : '';
  }
  function safetyPanel(t) {
    if (!safetyData) return '';
    const ccs = [...new Set(t.stops.map(s => s.place.cc).filter(Boolean))];
    if (!ccs.length) return '';
    const hits = P.safetyFor(ccs, safetyData);
    const calm = ccs.filter(cc => !hits.some(h => h.cc === cc) && safetyData.countries[cc]);
    const unknown = ccs.filter(cc => !safetyData.countries[cc]);
    const item = h => `<details class="safety-item ${h.level}"${h.level === 'warning' ? ' open' : ''}><summary><b>${esc(countryName(h.cc))}</b> <span class="tag safety ${h.level}">${esc(T.safetyLevel[h.level])}</span> <span class="small muted">${esc(T.safetySource(h.updated))}</span></summary>
      ${h.current ? `<p class="small"><b>${esc(T.safetyCurrent)}:</b> ${esc(h.current)}</p>` : ''}${h.security ? `<p class="small">${esc(h.security)}</p>` : ''}
      <a class="small" href="${esc(h.url)}" target="_blank" rel="noopener">${esc(T.safetyMore)}</a></details>`;
    return `<header><h2 id="safety-h">${esc(T.safetyTitle)}</h2><span class="small muted">${esc(T.safetySource(String(safetyData.fetchedAt || '').slice(0, 10)))}</span></header><div class="panel">
      ${hits.length ? hits.map(item).join('') : `<p class="small" style="margin:0;color:var(--good)">${esc(T.safetyNone)}</p>`}
      ${calm.length ? `<p class="small muted" style="margin:10px 0 0">${esc(T.safetyCalm)}: ${calm.map(cc => `<a href="${esc(safetyData.countries[cc].url)}" target="_blank" rel="noopener">${esc(countryName(cc))}</a>`).join(', ')}</p>` : ''}
      ${unknown.length ? `<p class="small muted" style="margin:6px 0 0">${esc(T.safetyUnknown)}: ${unknown.map(cc => esc(countryName(cc))).join(', ')}</p>` : ''}
      ${safetyCheckView(t, hits)}
      <p class="small muted" style="margin:10px 0 0">${esc(T.safetyDisclaimer)}</p></div>`;
  }
  function safetyCheckView(t, hits) {
    const r = t.safetyCheck;
    const busy = safetyCheck.running;
    const button = `<div class="actions" style="margin-top:12px"><button class="btn" type="button" data-action="safety-check" ${busy ? 'disabled' : ''}>${esc(busy ? T.safetyChecking : T.safetyCheckGo)}</button>${busy ? `<button class="btn ghost" type="button" data-action="safety-stop">${esc(T.stop)}</button>` : ''}</div>
      ${safetyCheck.error ? `<p class="small" style="color:var(--bad)">${esc(safetyCheck.error)}</p>` : ''}`;
    if (!r) return button;
    const flagged = (r.stops || []).filter(x => x.risk === 'high' || x.risk === 'medium');
    return `<div class="safety-check"><div class="label">${esc(T.safetyCheckTitle(r.at, r.dataDate))}</div>
      ${r.summary ? `<p class="small">${esc(r.summary)}</p>` : ''}
      ${flagged.length ? `<ul class="small">${flagged.map(x => `<li><b>${esc(x.name)}</b> <span class="tag safety ${x.risk === 'high' ? 'warning' : 'partial'}">${esc(T.riskWord[x.risk])}</span> ${esc(x.advice || '')}</li>`).join('')}</ul>` : (hits.length ? `<p class="small" style="color:var(--good)">${esc(T.safetyNoStopAffected)}</p>` : '')}
      ${r.change ? `<p class="small"><b>${esc(T.safetySuggestion)}:</b> ${esc(r.change)}</p>` : ''}
      ${flagged.length ? `<div class="actions"><button class="btn primary" type="button" data-action="safety-replan">${esc(T.safetyReplan)}</button></div>` : ''}
      </div>${button}`;
  }

  // ---------- vehicle settings (trip and planner share the same fields) ----------
  function vehicleFields(mode, v, attr, idp) {
    const sel = (k, opts, names, cur) => `<label class="field"><span>${esc(T.veh[k])}</span><select id="${idp}-${k}" ${attr}="${k}">${opts.map(o => `<option value="${o}"${cur === o ? ' selected' : ''}>${esc(names[o])}</option>`).join('')}</select></label>`;
    const numF = (k, val, ph, extra) => `<label class="field"><span>${esc(T.veh[k])}</span><input id="${idp}-${k}" type="number" ${extra || 'min="0" step="0.1"'} ${attr}="${k}" value="${esc(val ?? '')}" placeholder="${esc(ph ?? '')}"></label>`;
    const head = `<div class="settings vehicle-settings">${sel('travelMode', ['public', 'own', 'rental'], T.travelModes, mode)}`;
    if (mode === 'public' || !v) return head + '</div>';
    return head + sel('vehicleKind', C.VEHICLES, T.vehicleKinds, v.kind) + sel('fuel', C.FUELS, T.fuels, v.fuel)
      + numF('consumption', v.consumption, '', 'min="1" max="79" step="0.5"') + sel('sleep', C.SLEEPS, T.sleeps, v.sleep)
      + numF('maxDriveHours', v.maxDriveHours, '5', 'min="2" max="12" step="0.5"')
      + (mode === 'rental' ? numF('rentalPerDay', v.rentalPerDay, '', 'min="0" step="5"') : '')
      + (attr === 'data-trip' ? numF('fuelPrice', v.fuelPrice, T.veh.fuelPriceAuto, 'min="0" step="0.01"') : '')
      + `</div><p class="small muted" style="margin:6px 0 0">${esc(T.vehHint)}</p>`;
  }
  // Apply one vehicle field to a trip or a planning form ({vehicle} or flat form keys).
  function setVehicleOnTrip(t, k, val) {
    if (k === 'travelMode') {
      if (val === 'public') { delete t.vehicle; return; }
      t.vehicle = { ...(t.vehicle || { kind: 'van', fuel: 'diesel', sleep: 'campsite', maxDriveHours: 5 }), rental: val === 'rental' };
      return;
    }
    if (!t.vehicle) return;
    if (k === 'vehicleKind') { t.vehicle.kind = val; t.vehicle.consumption = null; }
    else if (k === 'fuel') { t.vehicle.fuel = val; t.vehicle.consumption = null; }
    else if (['consumption', 'maxDriveHours', 'rentalPerDay', 'fuelPrice'].includes(k)) t.vehicle[k] = numOrNull(val);
    else if (k === 'sleep') t.vehicle.sleep = val;
  }

  // ---------- editing ----------
  function edit(fn) {
    const t = active();
    if (!t) return;
    const next = clone(t);
    fn(next);
    next.updatedAt = new Date().toISOString();
    pruneLegs(next);
    trips[next.id] = next;
    queueSave(next.id);
    render();
  }
  function pruneLegs(t) {
    const keep = new Set();
    for (let i = 1; i < t.stops.length; i++) keep.add(C.legKey(t.stops[i - 1], t.stops[i]));
    for (const k of Object.keys(t.legs || {})) if (!keep.has(k)) delete t.legs[k];
  }
  const numOrNull = v => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Math.round(Number(v) * 100) / 100);
  const findStop = (t, id) => t.stops.find(s => s.id === id);

  function addPlace(place) {
    edit(t => {
      const first = t.stops.length === 0;
      t.stops.push({ id: C.newId('stop'), place, nights: first ? 2 : 3, fixedArrival: null, dailyOverride: null, lodgingFree: false, bookedLodging: null, note: '' });
    });
    ui.query = ''; ui.results = []; ui.custom = false; ui.customErr = '';
    toast(place.name + ' ✓');
  }

  function createTrip(trip) {
    trips[trip.id] = trip;
    activeId = trip.id;
    ls.set('twr2-active', activeId);
    queueSave(trip.id);
    ui.confirmDelete = false;
    ui.view = 'trip';
    render();
  }
  function blankTrip() {
    const d = new Date(); d.setUTCMonth(d.getUTCMonth() + 1, 1);
    const t = C.newTrip({ name: lang === 'de' ? 'Neue Reise' : 'New trip', start: d.toISOString().slice(0, 10) });
    t.updatedAt = new Date().toISOString();
    return t;
  }
  function exampleTrip() {
    const t = C.newTrip({ name: T.exampleName, start: '2027-04-12', target: 1800, cap: 2300, reserve: 300 });
    const P = (name, cc, lat, lon, nights) => ({ id: C.newId('stop'), place: { name, cc, lat, lon }, nights, fixedArrival: null, dailyOverride: null, lodgingFree: false, bookedLodging: null, note: '' });
    t.stops = [P('Zagreb', 'HR', 45.815, 15.982, 2), P('Sarajevo', 'BA', 43.856, 18.413, 3), P('Mostar', 'BA', 43.343, 17.808, 2), P('Kotor', 'ME', 42.424, 18.771, 3),
      P('Tirana', 'AL', 41.328, 19.819, 2), P('Berat', 'AL', 40.706, 19.952, 2), P('Ohrid', 'MK', 41.117, 20.802, 3), P('Skopje', 'MK', 41.997, 21.428, 0)];
    const amounts = { outbound: 120, return: 140, insurance: 45, visa: 0, gear: 0, other: 0 };
    t.fixed.forEach(f => { f.amount = amounts[f.key]; });
    t.updatedAt = new Date().toISOString();
    return t;
  }

  // ---------- events ----------
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action, id = el.dataset.id;
    if (a === 'lang') { lang = el.dataset.lang; T = I[lang]; ls.set('twr2-lang', lang); reevaluate(); render(); return; }
    if (planClick(a, el, e)) return;
    if (a === 'new-trip') { createTrip(blankTrip()); return; }
    if (a === 'example') { createTrip(exampleTrip()); return; }
    if (a === 'import') { $('file-import').value = ''; $('file-import').click(); return; }
    if (a === 'export') { exportTrip(); return; }
    if (a === 'toggle') { ui.open[id] = !ui.open[id]; render(); return; }
    if (a === 'nights') { edit(t => { const s = findStop(t, id); s.nights = Math.max(0, Math.min(365, (Number(s.nights) || 0) + Number(el.dataset.d))); }); return; }
    if (a === 'move') {
      edit(t => { const i = t.stops.findIndex(s => s.id === id), j = i + Number(el.dataset.d); if (j < 0 || j >= t.stops.length) return; [t.stops[i], t.stops[j]] = [t.stops[j], t.stops[i]]; });
      return;
    }
    if (a === 'remove') { edit(t => { t.stops = t.stops.filter(s => s.id !== id); }); return; }
    if (a === 'pick') { const p = ui.results[Number(el.dataset.i)]; if (p) addPlace({ name: p[0], cc: p[1], lat: p[2], lon: p[3] }); return; }
    if (a === 'custom') { ui.custom = !ui.custom; ui.customErr = ''; render(); return; }
    if (a === 'add-custom') { addCustom(); return; }
    if (a === 'delete') { ui.confirmDelete = true; render(); return; }
    if (a === 'delete-no') { ui.confirmDelete = false; render(); return; }
    if (a === 'delete-yes') { deleteTrip(); return; }
  });

  document.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'trip-select') {
      if (el.value === '__new') { createTrip(blankTrip()); return; }
      activeId = el.value; ls.set('twr2-active', activeId); ui.confirmDelete = false; ui.open = {}; render(); return;
    }
    if (el.id === 'file-import') { const f = el.files && el.files[0]; if (f) importFile(f); return; }
    const field = el.dataset.field;
    if (el.dataset.id && field) {
      edit(t => {
        const s = findStop(t, el.dataset.id); if (!s) return;
        if (field === 'nights') s.nights = Math.max(0, Math.min(365, Math.round(Number(el.value) || 0)));
        else if (field === 'fixedArrival') s.fixedArrival = C.validDate(el.value) ? el.value : null;
        else if (field === 'dailyOverride' || field === 'bookedLodging') s[field] = numOrNull(el.value);
        else if (field === 'lodgingFree') s.lodgingFree = el.checked;
        else if (field === 'foodFree') s.foodFree = el.checked;
        else if (field === 'note') s.note = el.value.slice(0, 300);
      });
      return;
    }
    if (el.dataset.leg && field) {
      edit(t => {
        const cur = t.legs[el.dataset.leg] || { mode: 'auto', price: null, booked: false };
        if (field === 'mode') cur.mode = C.MODES.includes(el.value) ? el.value : 'auto';
        else if (field === 'price') { cur.price = numOrNull(el.value); if (cur.price === null) cur.booked = false; }
        else if (field === 'booked') cur.booked = el.checked && cur.price !== null;
        t.legs[el.dataset.leg] = cur;
      });
      return;
    }
    if (el.dataset.fixed && field) {
      edit(t => {
        const f = t.fixed.find(x => x.key === el.dataset.fixed); if (!f) return;
        if (field === 'amount') { f.amount = numOrNull(el.value); if (f.amount === null) f.booked = false; }
        else f.booked = el.checked && f.amount !== null;
      });
      return;
    }
    if (el.dataset.trip) {
      const k = el.dataset.trip;
      edit(t => {
        if (['travelMode', 'vehicleKind', 'fuel', 'consumption', 'sleep', 'maxDriveHours', 'rentalPerDay', 'fuelPrice'].includes(k)) setVehicleOnTrip(t, k, el.value);
        else if (k === 'name') t.name = el.value.slice(0, 80);
        else if (k === 'start') t.start = C.validDate(el.value) ? el.value : null;
        else if (k === 'travelers') t.travelers = Math.max(1, Math.min(12, Math.round(Number(el.value) || 1)));
        else if (k === 'style') t.style = C.STYLES.includes(el.value) ? el.value : 'hostel';
        else t.budget[k] = numOrNull(el.value);
      });
    }
  });

  let searchTimer = 0;
  document.addEventListener('input', e => {
    if (e.target.dataset && e.target.dataset.pf) { planInput(e.target); return; }
    if (e.target.id !== 'search') return;
    ui.query = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 120);
  });
  document.addEventListener('keydown', e => {
    if (e.target.id === 'search' && e.key === 'Enter' && ui.results[0]) { e.preventDefault(); const p = ui.results[0]; addPlace({ name: p[0], cc: p[1], lat: p[2], lon: p[3] }); }
  });
  document.addEventListener('focusin', e => { if (e.target.id === 'search') loadPlaces(); });

  async function runSearch() {
    if (ui.query.trim().length < 2) { ui.results = []; updateResults(); return; }
    if (!places) { updateResults(); await loadPlaces(); }
    ui.results = places ? C.searchPlaces(places, ui.query, { limit: 10 }) : [];
    updateResults();
  }
  // Update only the result list so typing keeps its focus and caret.
  function updateResults() {
    const holder = document.getElementById('results');
    if (!holder) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = addView(active() || { stops: [] });
    const fresh = tmp.querySelector('#results');
    if (fresh) holder.replaceWith(fresh);
  }
  function loadPlaces() {
    if (places || placesLoading) return placesLoading;
    placesLoading = fetch('data/places.tsv').then(r => { if (!r.ok) throw new Error('places'); return r.text(); })
      .then(txt => { places = C.parsePlaces(txt); })
      .catch(() => { placesLoading = null; });
    return placesLoading;
  }

  function addCustom() {
    const name = ($('c-name').value || '').trim();
    const cc = $('c-cc').value;
    const m = String($('c-coords').value || '').replace(/[°NnEe]/g, '').match(/(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)/);
    if (!name) { ui.customErr = T.nameMissing; render(); return; }
    if (!cc) { ui.customErr = T.countryMissing; render(); return; }
    const lat = m ? Number(m[1].replace(',', '.')) : NaN, lon = m ? Number(m[2].replace(',', '.')) : NaN;
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) { ui.customErr = T.coordsInvalid; render(); return; }
    addPlace({ name: name.slice(0, 120), cc, lat, lon, custom: true });
  }

  // ---------- import / export ----------
  async function importFile(file) {
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('size');
      const doc = JSON.parse(await file.text());
      let trip, stats;
      if (doc && doc.app === 'worn-road-v2' && doc.trip && Array.isArray(doc.trip.stops)) {
        trip = sanitizeTrip(doc.trip);
        trip.id = C.newId('trip');
        stats = { stops: trip.stops.length, bookings: 0, unmatchedCountries: 0 };
      } else {
        ({ trip, stats } = C.importV1(doc, countries));
      }
      trip.updatedAt = new Date().toISOString();
      createTrip(trip);
      toast(T.importDone(stats));
    } catch (err) {
      toast(T.importFailed);
    }
  }
  // Keep only known fields with sane types from an exported file.
  function sanitizeTrip(raw) {
    const t = C.newTrip({ name: String(raw.name || '').slice(0, 80), start: raw.start, target: numOrNull(raw.budget && raw.budget.target), cap: numOrNull(raw.budget && raw.budget.cap), reserve: numOrNull(raw.budget && raw.budget.reserve) });
    t.travelers = Math.max(1, Math.min(12, Math.round(Number(raw.travelers) || 1)));
    t.style = C.STYLES.includes(raw.style) ? raw.style : 'hostel';
    const veh = C.cleanVehicle(raw.vehicle);
    if (veh) t.vehicle = veh;
    t.stops = (raw.stops || []).slice(0, 300).filter(s => s && s.place && Number.isFinite(+s.place.lat) && Number.isFinite(+s.place.lon)).map(s => ({
      id: String(s.id || C.newId('stop')).replace(/[^a-zA-Z0-9-]/g, '').slice(0, 60) || C.newId('stop'),
      place: { name: String(s.place.name || '?').slice(0, 120), cc: /^[A-Z]{2}$/.test(s.place.cc) ? s.place.cc : '', lat: +s.place.lat, lon: +s.place.lon, custom: !!s.place.custom },
      nights: Math.max(0, Math.min(365, Math.round(Number(s.nights) || 0))), fixedArrival: C.validDate(s.fixedArrival) ? s.fixedArrival : null,
      dailyOverride: numOrNull(s.dailyOverride), lodgingFree: !!s.lodgingFree, bookedLodging: numOrNull(s.bookedLodging), note: String(s.note || '').slice(0, 300)
    }));
    for (const [k, v] of Object.entries(raw.legs || {})) {
      if (typeof k === 'string' && k.length < 130 && v && typeof v === 'object') t.legs[k] = { mode: C.MODES.includes(v.mode) ? v.mode : 'auto', price: numOrNull(v.price), booked: !!v.booked && numOrNull(v.price) !== null };
    }
    for (const f of t.fixed) {
      const src = (raw.fixed || []).find(x => x && x.key === f.key);
      if (src) { f.amount = numOrNull(src.amount); f.booked = !!src.booked && f.amount !== null; }
    }
    pruneLegs(t);
    return t;
  }
  async function exportTrip() {
    const t = active(); if (!t) return;
    const data = JSON.stringify({ app: 'worn-road-v2', version: 1, exportedAt: new Date().toISOString(), trip: t }, null, 2);
    const name = (t.name || 'trip').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'trip';
    try {
      const dl = await window.claude?.use?.('downloads');
      if (!dl) { toast(T.exportUnavailable); return; }
      await dl.save({ filename: `worn-road-${name}.json`, data });
    } catch (err) {
      toast(err && err.code === 'declined' ? T.exportFailed : T.exportUnavailable);
    }
  }
  function deleteTrip() {
    const t = active(); if (!t) return;
    delete trips[t.id];
    dirty.delete(t.id);
    if (store.mode === 'db') store.col.doc(t.id).delete().catch(() => toast(T.saveFailed));
    else saveLocal();
    activeId = Object.keys(trips)[0] || null;
    ls.set('twr2-active', activeId || '');
    ui.confirmDelete = false;
    render();
  }

  // ---------- storage ----------
  function queueSave(id) {
    dirty.add(id);
    saveState = T.saving;
    $('savestate').textContent = saveState;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 700);
  }
  async function flush() {
    if (store.mode === 'pending') { saveTimer = setTimeout(flush, 1000); return; }
    if (store.mode === 'local') { dirty.clear(); saveLocal(); saveState = T.saved; render(); return; }
    const ids = [...dirty];
    dirty.clear();
    let failed = false, readOnly = false;
    await Promise.all(ids.map(async id => {
      const t = trips[id];
      if (!t) return;
      // One write at a time per document.
      const prev = writing[id] || Promise.resolve();
      writing[id] = prev.then(() => store.col.doc(id).set(clone(t))).catch(e => { if (e && e.code === 'invalid_argument') readOnly = true; else { failed = true; dirty.add(id); } });
      await writing[id];
    }));
    if (readOnly) { store.mode = 'local'; saveLocal(); toast(T.cloudReadOnly); }
    saveState = failed ? '' : T.saved;
    if (failed) toast(T.saveFailed);
    render();
  }
  function saveLocal() { ls.set('twr2-trips', JSON.stringify(trips)); }
  function loadLocal() {
    try { const raw = JSON.parse(ls.get('twr2-trips') || '{}'); if (raw && typeof raw === 'object') return raw; } catch (e) { /* ignore */ }
    return {};
  }

  async function connectStore() {
    let db = null, uid = null;
    try {
      const user = await window.claude?.use?.('user');
      uid = user ? await user.id() : null;
      db = uid ? await window.claude.use('db') : null;
    } catch (e) { db = null; }
    if (!db || !uid) {
      store.mode = 'local';
      trips = { ...loadLocal(), ...trips };
      ui.loaded = true;
      if (!trips[activeId]) activeId = Object.keys(trips)[0] || null;
      if (dirty.size) flush();
      render();
      return;
    }
    store.db = db; store.uid = uid; store.col = db.collection('data/users/' + uid);
    store.mode = 'db';
    const slow = setTimeout(() => { ui.dbSlow = true; ui.loaded = true; render(); }, 10000);
    store.col.onSnapshot(snap => {
      if (!snap.metadata.fromCache) { clearTimeout(slow); ui.dbSlow = false; }
      for (const d of snap.docs) {
        const data = d.data();
        if (!data || data.kind !== 'trip') continue;
        if (dirty.has(d.id)) continue; // a newer local edit is on its way
        const local = trips[d.id];
        if (!local || String(data.updatedAt || '') >= String(local.updatedAt || '')) trips[d.id] = clone(data);
      }
      for (const ch of snap.docChanges()) if (ch.type === 'removed' && !dirty.has(ch.doc.id)) delete trips[ch.doc.id];
      ui.loaded = true;
      if (!trips[activeId]) activeId = Object.keys(trips).sort((a, b) => String(trips[b].updatedAt || '').localeCompare(String(trips[a].updatedAt || '')))[0] || null;
      render();
    }, () => { clearTimeout(slow); ui.dbSlow = true; ui.loaded = true; render(); });
    if (dirty.size) flush();
  }

  // ---------- route proposals (stage 2) ----------
  const P = window.WornPlan;
  const plan = { jobs: {}, open: {}, detailing: -1, detailWriting: null, mode: 'full', sample: null, checked: false, form: null, live: null, running: false, ctl: null, phase: '', error: '', variants: [], evals: [], basedOn: null, refining: -1, feedback: {} };
  try {
    const saved = JSON.parse(ls.get('twr2-plan') || 'null');
    if (saved && saved.form && Array.isArray(saved.variants)) {
      plan.form = saved.form; plan.variants = saved.variants.map(x => { const c = P.cleanVariant(x); return c ? { ...c, incomplete: !!x.incomplete } : null; }).filter(Boolean); plan.basedOn = saved.basedOn || null; plan.mode = saved.mode || 'full';
      // The page was closed while Claude was still writing: keep what was finished and say so.
      if (saved.partial) { plan.interrupted = { done: plan.variants.length, expected: saved.expected || 3 }; ui.view = 'plan'; }
    }
    // A run that started but never finished, before any variant was written.
    if (!plan.interrupted && ls.get('twr2-plan-running')) { plan.interrupted = { done: 0, expected: Number(ls.get('twr2-plan-running')) || 3 }; ui.view = 'plan'; }
    ls.set('twr2-plan-running', '');
  } catch (e) { /* no saved proposals */ }

  function planDefaults() {
    const t = active();
    const f = { text: '', where: '', start: '', days: 30, from: '', to: '', travelers: 1, style: 'hostel', pace: 'balanced', offbeat: 'medium', interests: ['nature', 'culture'], volunteer: 'auto', volHours: 30,
      nightBus: true, flights: true, target: '', cap: '', outbound: '', returnTrip: '', reserve: '', must: '', avoid: '', fixed: '', useCurrent: false };
    const d = new Date(); d.setUTCMonth(d.getUTCMonth() + 2, 1); f.start = d.toISOString().slice(0, 10);
    if (t) {
      const sch = C.schedule(t, ctx());
      const tv = C.cleanVehicle(t.vehicle);
      if (tv) Object.assign(f, { travelMode: tv.rental ? 'rental' : 'own', vehicleKind: tv.kind, fuel: tv.fuel, consumption: tv.consumption, sleep: tv.sleep, maxDriveHours: tv.maxDriveHours, rentalPerDay: tv.rentalPerDay ?? '' });
      Object.assign(f, { start: t.start || f.start, travelers: t.travelers, style: t.style, target: t.budget.target ?? '', cap: t.budget.cap ?? '', reserve: t.budget.reserve ?? '', useCurrent: t.stops.length > 0 });
      if (sch.days) f.days = sch.days;
      const fx = k => { const x = t.fixed.find(y => y.key === k); return x && x.amount !== null ? x.amount : ''; };
      f.outbound = fx('outbound'); f.returnTrip = fx('return');
    }
    return f;
  }
  function savePlan(partial) { ls.set('twr2-plan', JSON.stringify({ mode: plan.mode, form: plan.form, variants: plan.variants, basedOn: plan.basedOn, partial: !!partial, expected: plan.expected || 3, at: new Date().toISOString() })); }

  // Keep the phone screen on while Claude works, so the device does not sleep and drop the request.
  let wakeLock = null, wantAwake = false;
  async function keepAwake(on) {
    wantAwake = on;
    try {
      if (on && !wakeLock && navigator.wakeLock && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { wakeLock = null; /* not allowed here: planning still works */ }
  }
  document.addEventListener('visibilitychange', () => { if (wantAwake && document.visibilityState === 'visible') keepAwake(true); });
  function reevaluate() {
    if (!plan.form || !plan.variants.length) { plan.evals = []; return; }
    plan.evals = plan.variants.map(v => (v.stops && v.stops.length ? P.evaluate(v, formForCalc(), places, { countries, lang, safety: safetyData }) : null));
  }
  // Official travel and safety advice (German Federal Foreign Office), shipped with the page as data/safety.json.
  let safetyData = null, safetyLoading = null;
  function loadSafety() {
    if (safetyData || safetyLoading) return safetyLoading || Promise.resolve(safetyData);
    safetyLoading = fetch('data/safety.json').then(r => (r.ok ? r.json() : null)).then(d => { safetyData = d; return d; }).catch(() => { safetyLoading = null; return null; });
    return safetyLoading;
  }
  const safetyLines = () => P.safetyPrompt(safetyData, lang);
  const formForCalc = () => ({ ...plan.form, days: Number(plan.form.days) || null, travelers: Number(plan.form.travelers) || 1 });

  function planView() {
    if (!plan.form) plan.form = planDefaults();
    const f = plan.form;
    const t = active();
    if (plan.variants.length && !plan.evals.length) {
      if (places) reevaluate(); else loadPlaces().then(() => { reevaluate(); render(); });
    }
    const field = (k, type, extra) => `<label class="field"><span>${esc(T.pf[k])}</span><input id="pf-${k}" type="${type}" data-pf="${k}" value="${esc(f[k] ?? '')}" ${extra || ''}></label>`;
    const seg = (k, opts, names) => `<div class="field"><span>${esc(T.pf[k])}</span><div class="seg" role="group" aria-label="${esc(T.pf[k])}">${opts.map(o => `<button type="button" data-action="pf-set" data-k="${k}" data-v="${o}" aria-pressed="${f[k] === o}">${esc(names[o])}</button>`).join('')}</div></div>`;
    const perDay = P.dailyBudget(formForCalc());
    const disabled = plan.running ? 'disabled' : '';
    const form = `<form class="panel plan-form" id="plan-form" onsubmit="return false">
      <label class="field full"><span>${esc(T.pf.text)}</span><textarea id="pf-text" data-pf="text" rows="3" maxlength="2000" placeholder="${esc(T.pf.textPh)}">${esc(f.text)}</textarea></label>
      <div class="plan-grid">
        <label class="field"><span>${esc(T.pf.where)}</span><input id="pf-where" type="text" data-pf="where" maxlength="300" value="${esc(f.where)}" placeholder="${esc(T.pf.wherePh)}"></label>
        ${field('start', 'date')}${field('days', 'number', 'min="1" max="730"')}
        <label class="field"><span>${esc(T.travelersLabel)}</span><input id="pf-travelers" type="number" min="1" max="12" data-pf="travelers" value="${esc(f.travelers)}"></label>
        ${field('from', 'text', 'maxlength="120"')}${field('to', 'text', 'maxlength="120"')}
        <label class="field"><span>${esc(T.style)}</span><select id="pf-style" data-pf="style">${C.STYLES.map(s => `<option value="${s}"${f.style === s ? ' selected' : ''}>${esc(T.styles[s])}</option>`).join('')}</select></label>
      </div>
      <div class="chips">${seg('pace', ['relaxed', 'balanced', 'intense'], T.paces)}${seg('offbeat', ['low', 'medium', 'high'], T.offbeats)}${seg('volunteer', ['auto', 'no', 'fit', 'focus'], T.volunteers)}
        ${f.volunteer && f.volunteer !== 'no' ? `<label class="field" style="max-width:150px"><span>${esc(T.pf.volHours)}</span><input id="pf-volHours" type="number" min="5" max="60" data-pf="volHours" value="${esc(f.volHours ?? 30)}"></label>` : ''}</div>
      ${vehicleFields(f.travelMode || 'public', P.formVehicle(f), 'data-pf', 'pf-v')}
      <div class="field"><span>${esc(T.pf.interests)}</span><div class="chips">${P.INTERESTS.map(i => `<button type="button" class="chip" data-action="pf-interest" data-v="${i}" aria-pressed="${f.interests.includes(i)}">${esc(T.interestNames[i])}</button>`).join('')}</div></div>
      <div class="chips"><label class="check"><input id="pf-nightBus" type="checkbox" data-pf="nightBus" ${f.nightBus ? 'checked' : ''}>${esc(T.pf.nightBus)}</label><label class="check"><input id="pf-flights" type="checkbox" data-pf="flights" ${f.flights ? 'checked' : ''}>${esc(T.pf.flights)}</label><label class="check"><input id="pf-thorough" type="checkbox" data-pf="thorough" ${f.thorough ? 'checked' : ''}>${esc(T.pf.thorough)}</label></div>
      <div class="plan-grid">${field('target', 'number', 'min="0" step="100"')}${field('cap', 'number', 'min="0" step="100"')}${field('outbound', 'number', 'min="0" step="10"')}${field('returnTrip', 'number', 'min="0" step="10"')}${field('reserve', 'number', 'min="0" step="50"')}
        <div class="field"><span>&nbsp;</span><span class="small muted" id="pf-perday">${esc(perDayText(perDay))}</span></div></div>
      <p class="small muted" id="pf-stops" style="margin:0">${esc(stopHint())}</p>
      <div class="plan-grid">${field('must', 'text', `maxlength="400" placeholder="${esc(T.pf.mustPh)}"`)}${field('avoid', 'text', `maxlength="400" placeholder="${esc(T.pf.avoidPh)}"`)}${field('fixed', 'text', `maxlength="400" placeholder="${esc(T.pf.fixedPh)}"`)}</div>
      ${t && t.stops.length ? `<label class="check"><input id="pf-useCurrent" type="checkbox" data-pf="useCurrent" ${f.useCurrent ? 'checked' : ''}>${esc(T.pf.useCurrent)} (${esc(t.name || T.untitled)})</label>` : ''}
      <div class="actions">${plan.running ? `<button class="btn" type="button" data-action="plan-stop">${esc(T.stop)}</button>` : `<button class="btn primary" type="button" data-action="plan-go" ${plan.sample ? '' : 'disabled'}>${esc(plan.variants.length ? T.planAgain : T.planGo)}</button>`}
      ${t ? `<button class="btn ghost" type="button" data-action="view-trip">${esc(T.backToTrip)}</button>` : ''}</div>
      ${plan.checked && !plan.sample ? `<p class="note">${esc(T.planUnavailable)}</p>` : ''}
      <p class="small" id="plan-status" aria-live="polite">${plan.running && plan.refining < 0 ? esc(plan.phase) : ''}</p>
      ${plan.error ? `<p class="note bad">${esc(plan.error)}</p>` : ''}${plan.notice && !plan.running ? `<p class="note">${esc(plan.notice)}</p>` : ''}${plan.interrupted && !plan.running ? `<p class="note">${esc(T.planInterrupted(plan.interrupted.done, plan.interrupted.expected))}</p>` : ''}
      ${plan.live ? (plan.running ? `<div class="live" id="plan-live" aria-live="off">${liveHtml()}</div>` : `<details class="live-log"><summary>${esc(T.liveLog)}</summary><div class="live">${liveHtml()}</div></details>`) : ''}
    </form>`;
    const waiting = plan.running && plan.refining < 0 && !Object.keys(plan.jobs).length ? Array.from({ length: Math.max(0, (plan.expected || 3) - plan.variants.length) }, (_, k) => `<article class="panel variant pending"><div class="v-head"><span class="v-letter">${'ABC'[plan.variants.length + k]}</span><h3 class="muted">…</h3></div></article>`).join('') : '';
    const adv = !plan.running && plan.evals.length === plan.variants.length && plan.variants.length ? P.volunteerAdvice(plan.evals, formForCalc()) : null;
    const advice = adv ? `<div class="panel advice"><div class="label">${esc(T.advTitle)}</div>
      <p>${esc(T.advText(range(adv.gap), adv.spots, adv.weeks, range(adv.saving), adv.closes, adv.against, adv.usedAlready))}</p>
      <div class="actions"><button class="btn primary" type="button" data-action="adv-replan" data-spots="${adv.spots}" ${plan.sample ? '' : 'disabled'}>${esc(T.advReplan)}</button>
      <button class="btn" type="button" data-action="adv-refine" data-i="${adv.index}" data-spots="${adv.spots}" data-stay="${adv.stay}" ${plan.sample ? '' : 'disabled'}>${esc(T.advRefine('ABC'[adv.index]))}</button></div>
      <p class="small muted" style="margin:8px 0 0">${esc(T.advNote)}</p></div>` : '';
    const results = plan.variants.length || waiting ? advice + `<p class="small muted">${esc(T.aiNote)}</p><div class="variants">${plan.variants.map((v, i) => variantView(v, plan.evals[i], i, disabled)).join('')}${waiting}</div>` : '';
    return `<div class="plan"><header class="plan-head"><div class="label">${esc(T.navPlan)}</div><h1>${esc(T.planTitle)}</h1><p class="muted">${esc(T.planIntro)}</p></header>${form}${results}</div>`;
  }

  function safetyTags(ccs) {
    return P.safetyFor(ccs, safetyData).map(h => `<span class="tag safety ${h.level}" title="${esc(T.safetySource(h.updated))}">${esc(countryName(h.cc))}: ${esc(T.safetyLevel[h.level])}</span>`).join(' ');
  }
  function variantView(v, ev, i, disabled) {
    const letter = 'ABC'[i] || String(i + 1);
    const open = !!plan.open[i];
    const detailed = v.stops && v.stops.length > 0;
    const ccs = detailed ? v.stops.map(s => s.country) : (v.route || []).map(r => r.country);
    const weeks = (v.route || []).reduce((n, r) => n + (r.weeks || 0), 0);
    const course = (v.route || []).length
      ? v.route.map(r => `${r.region}${r.weeks ? ' (' + T.weeksShort(r.weeks) + ')' : ''}`).join(' → ')
      : v.stops.slice(0, 8).map(s => s.name).join(' → ') + (v.stops.length > 8 ? ' → …' : '');
    const head = ev
      ? `<span class="pill ${ev.fit === 'none' ? 'no-target' : ev.fit}">${esc(T.fit[ev.fit])}</span> <span class="money"><b>${esc(range(ev.budget.total))}</b></span>${ev.days !== null ? ' · ' + esc(T.daysOf(ev.days, ev.requested)) : ''}`
      : (v.estimate ? `<span class="money"><b>≈ ${esc(range(v.estimate))}</b></span> <span class="small muted">${esc(T.claudeEstimate)}</span>` : '') + (weeks ? ` · ${esc(T.weeksN(weeks))}` : '');
    const summary = `<button class="v-toggle" type="button" data-action="toggle-variant" data-i="${i}" aria-expanded="${open}" aria-controls="variant-body-${i}">
      <span class="v-head"><span class="v-letter">${letter}</span><span class="v-title">${esc(v.title)}</span>${ev ? `<span class="score"><b class="num">${ev.score}</b> ${esc(T.score)}</span>` : ''}<span class="v-chev" aria-hidden="true">${open ? '▴' : '▾'}</span></span>
      ${v.idea ? `<span class="v-idea">${esc(v.idea)}</span>` : ''}
      <span class="v-stats">${head}</span>
      ${course ? `<span class="v-course small muted">${esc(course)}</span>` : ''}
    </button>
    ${safetyTags(ccs) ? `<div class="v-safety">${safetyTags(ccs)}</div>` : ''}
    ${jobRunning(i) ? `<div class="live v-progress" id="job-live-${i}">${jobLiveHtml(i)}</div>` : ev ? `<div class="v-map">${mapView(ev.trip, ev.budget, 'var-' + i + '-' + v.stops.length)}</div>` : ''}
    ${plan.jobs[i] && plan.jobs[i].phase === 'error' ? `<p class="note bad">${esc(plan.jobs[i].error || T.planFailed)} <button class="btn small" type="button" data-action="detail" data-i="${i}" ${plan.running ? 'disabled' : ''}>${esc(T.retry)}</button></p>` : ''}`;
    if (!open) return `<article class="panel variant" id="variant-${i}">${summary}</article>`;
    let body;
    if (!detailed) {
      body = jobRunning(i)
        ? `<p class="small muted">${esc(T.detailThinking)}</p>`
        : `${v.why ? `<p class="small">${esc(v.why)}</p>` : ''}${v.climate ? `<p class="small"><b>${esc(T.climateLabel)}:</b> ${esc(v.climate)}</p>` : ''}${v.safetyNote ? `<p class="small"><b>${esc(T.safetyTitle)}:</b> ${esc(v.safetyNote)} <span class="muted">(${esc(T.claudeView)})</span></p>` : ''}${v.volunteerNote ? `<p class="small"><b>Volunteering:</b> ${esc(v.volunteerNote)}</p>` : ''}${v.risks ? `<p class="small"><b>${esc(T.risks)}:</b> ${esc(v.risks)}</p>` : ''}
          ${(v.route || []).length ? `<ol class="v-route">${v.route.map(r => `<li><b>${esc(r.region)}</b> <span class="muted">${esc(countryName(r.country))}${r.weeks ? ' · ' + esc(T.weeksN(r.weeks)) : ''}</span>${r.highlights.length ? `<br><span class="small muted">${esc(r.highlights.join(', '))}</span>` : ''}</li>`).join('')}</ol>` : ''}
          <div class="actions"><button class="btn primary" type="button" data-action="detail" data-i="${i}" ${plan.running || !plan.sample ? 'disabled' : ''}>${esc(T.detailGo)}</button>${plan.running ? `<span class="small muted">${esc(T.waitRunning)}</span>` : ''}</div>`;
    } else {
      body = variantDetail(v, ev, i, disabled);
    }
    return `<article class="panel variant open" id="variant-${i}">${summary}<div class="v-body" id="variant-body-${i}">${body}</div></article>`;
  }

  function variantDetail(v, ev, i, disabled) {
    if (!ev) return `<p class="small muted">${esc(T.planChecking)}</p>`;
    const b = ev.budget;
    const unknownFixed = b.unknown.some(u => u.type === 'fixed');
    const stats = [
      esc(T.perWeek(ev.hoursPerWeek)), ev.flights ? esc(T.flightsN(ev.flights)) : '',
      ev.climate !== null ? esc(T.climateAvg(ev.climate)) : '', esc(T.offbeatPct(ev.offbeatShare)), esc(plural(v.stops.length, T.place, T.places)),
      ev.budget.road ? esc(T.roadShort(nf().format(ev.budget.road.km), range(ev.budget.road.fuel))) : ''
    ].filter(Boolean).join('<span aria-hidden="true"> · </span>');
    const stops = b.schedule.items.map((it, k) => {
      const s = v.stops[ev.map[k]] || {};
      const leg = it.leg ? `<li class="v-leg"><span></span><span>↓ <b>${esc(T.modeShort[it.leg.mode] || it.leg.mode)}</b>${it.leg.how ? ' · ' + esc(it.leg.how) : ''} · ${esc(T.hours(it.leg.hours))} · ${esc(range(b.perStop[k].leg))}${it.leg.source === 'ai' ? '' : ` <span class="tag">${esc(T.modelTag)}</span>`}</span></li>` : '';
      const extras = [s.climate, s.event].filter(Boolean).join(' · ');
      return leg + `<li><span class="v-n">${k + 1}</span><span><b>${esc(it.stop.place.name)}</b> <span class="muted">${esc(countryName(it.stop.place.cc))} · ${plural(it.nights, T.night, T.nights)} · ${esc(range(b.perStop[k].stay))}</span>${s.offbeat ? ' <span class="tag" title="' + esc(T.offbeats.high) + '">◆</span>' : ''}${it.stop.volunteer ? ` <span class="tag vol">${esc(T.volBadge(it.stop.volunteer.kind, it.stop.volunteer.hours))}</span>` : ''}${extras ? `<br><span class="small muted">${esc(extras)}</span>` : ''}</span></li>`;
    }).join('');
    const issues = ev.issues.length ? `<div class="label">${esc(T.issuesTitle)}</div><ul class="missing small">${ev.issues.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="small" style="color:var(--good)">${esc(T.noIssues)}</p>`;
    const refining = plan.refining === i;
    const fb = plan.feedback[i] || '';
    const last = v.stops[v.stops.length - 1];
    return `<div class="v-stats">${stats}</div>
      ${ev.volunteerStops ? `<p class="small" style="margin:2px 0 0">${esc(T.volSummary(ev.volunteerStops, range(ev.volunteerSavings)))}</p>` : ''}
      ${unknownFixed ? `<p class="small muted" style="margin:2px 0 0">${esc(T.withoutFixed)}</p>` : ''}
      ${v.incomplete && !jobRunning(i) ? `<div class="note">${esc(T.detailIncomplete(last ? last.name : ''))}<div class="actions" style="margin-top:6px"><button class="btn primary" type="button" data-action="continue" data-i="${i}" ${plan.running || !plan.sample ? 'disabled' : ''}>${esc(T.continueGo)}</button></div></div>` : ''}
      <ol class="v-stops">${stops}</ol>
      ${v.why ? `<p class="small">${esc(v.why)}</p>` : ''}
      ${v.transport ? `<p class="small"><b>${esc(T.transport)}:</b> ${esc(v.transport)}</p>` : ''}
      ${v.risks ? `<p class="small"><b>${esc(T.risks)}:</b> ${esc(v.risks)}</p>` : ''}
      ${issues}
      <div class="actions" style="margin-top:12px"><button class="btn primary" type="button" data-action="apply-new" data-i="${i}" ${disabled}>${esc(T.applyNew)}</button>
      ${plan.basedOn && trips[plan.basedOn] ? `<button class="btn" type="button" data-action="apply-current" data-i="${i}" ${disabled}>${esc(T.applyCurrent)}</button>` : ''}</div>
      <div class="refine"><label class="sr" for="fb-${i}">${esc(T.refine)}</label><input id="fb-${i}" type="text" maxlength="600" data-pf="feedback" data-i="${i}" value="${esc(fb)}" placeholder="${esc(T.refinePh)}">
      <button class="btn" type="button" data-action="refine" data-i="${i}" ${disabled || (plan.sample ? '' : 'disabled')}>${esc(T.refine)}</button></div>
      ${refining ? `<p class="small" id="refine-status" aria-live="polite">${esc(T.refining)}</p>${plan.running ? `<button class="btn" type="button" data-action="plan-stop">${esc(T.stop)}</button>` : ''}` : ''}`;
  }

  const jobRunning = i => !!(plan.running && plan.jobs[i] && (plan.jobs[i].phase === 'detail' || plan.jobs[i].phase === 'continue'));
  function jobLiveHtml(i) {
    const job = plan.jobs[i];
    if (!job) return '';
    const secs = Math.round((Date.now() - job.startedAt) / 1000);
    const head = job.phase === 'continue' ? T.jobContinue(job.rounds) : T.detailThinking;
    const w = job.writing;
    if (!w || !w.stops || !w.stops.length) return `<p class="small">${esc(head)} · ${secs} s</p>`;
    const st = liveStops(w.stops);
    return `<p class="small">${esc(head)} · ${secs} s</p><ol class="live-stops">${st.rows}</ol>`;
  }

  function perDayText(n) { return n === null ? '' : T.pf.perDay(n) + (n < 25 && plan.form && plan.form.volunteer === 'no' ? ' · ' + T.pf.tight : ''); }
  function stopHint() { const sp = P.stopPlan(formForCalc()); return T.pf.stopHint(sp.min, sp.max, 3, sp.avgNights); }
  function planInput(el) {
    const k = el.dataset.pf;
    if (k === 'feedback') { plan.feedback[Number(el.dataset.i)] = el.value; return; }
    if (!plan.form) plan.form = planDefaults();
    plan.form[k] = el.type === 'checkbox' ? el.checked : el.value;
    if (k === 'vehicleKind' || k === 'fuel') plan.form.consumption = '';
    if (['travelMode', 'vehicleKind', 'fuel'].includes(k)) { render(); return; }
    const sh = document.getElementById('pf-stops');
    if (sh) sh.textContent = stopHint();
    const pd = document.getElementById('pf-perday');
    if (pd) pd.textContent = perDayText(P.dailyBudget(formForCalc()));
  }

  function planClick(a, el, e) {
    if (a === 'plan') {
      ui.view = 'plan';
      if (!plan.form || el.dataset.current) { const keepText = plan.form ? plan.form.text : ''; plan.form = planDefaults(); plan.form.text = keepText; }
      render(); window.scrollTo(0, 0); return true;
    }
    if (a === 'view-trip') {
      e.preventDefault();
      ui.view = 'trip';
      renderNow();
      const target = el.getAttribute('href') && document.querySelector(el.getAttribute('href'));
      if (target) target.scrollIntoView(); else window.scrollTo(0, 0);
      return true;
    }
    if (a === 'pf-set') { plan.form[el.dataset.k] = el.dataset.v; render(); return true; }
    if (a === 'pf-interest') {
      const v = el.dataset.v, list = plan.form.interests;
      plan.form.interests = list.includes(v) ? list.filter(x => x !== v) : list.concat(v);
      render(); return true;
    }
    if (a === 'plan-go') { runPlan(); return true; }
    if (a === 'plan-stop') { if (plan.ctl) plan.ctl.abort(); return true; }
    if (a === 'apply-new') { applyVariant(Number(el.dataset.i), 'new'); return true; }
    if (a === 'apply-current') { applyVariant(Number(el.dataset.i), 'current'); return true; }
    if (a === 'refine') { runRefine(Number(el.dataset.i)); return true; }
    if (a === 'cost-check') { runCostCheck(); return true; }
    if (a === 'safety-check') { runSafetyCheck(); return true; }
    if (a === 'safety-stop') { if (safetyCheck.ctl) safetyCheck.ctl.abort(); return true; }
    if (a === 'safety-replan') { safetyReplan(); return true; }
    if (a === 'toggle-variant') {
      const i = Number(el.dataset.i), v = plan.variants[i];
      plan.open[i] = !plan.open[i];
      render();
      return true;
    }
    if (a === 'detail') { runDetail(Number(el.dataset.i)); return true; }
    if (a === 'continue') { runContinue(Number(el.dataset.i)); return true; }
    if (a === 'copy-raw') {
      const text = plan.lastRaw || '';
      const fallback = () => { const pre = document.getElementById('raw-answer'); if (pre) { const r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); } toast(T.copyFallback); };
      try { navigator.clipboard.writeText(text).then(() => toast(T.copied), fallback); } catch (e) { fallback(); }
      return true;
    }
    if (a === 'adv-replan') { plan.form.volunteer = Number(el.dataset.spots) > 1 ? 'focus' : 'fit'; runPlan(); return true; }
    if (a === 'adv-refine') {
      const i = Number(el.dataset.i), n = Number(el.dataset.spots);
      plan.feedback[i] = T.advRefineText(n, Number(plan.form.volHours) || 30, Number(el.dataset.stay) || 21);
      runRefine(i, { volunteer: n > 1 ? 'focus' : 'fit' });
      return true;
    }
    if (a === 'cost-stop') { if (costCheck.ctl) costCheck.ctl.abort(); return true; }
    return false;
  }

  function sampleMessage(e) {
    const c = e && e.code;
    if (c === 'cancelled') return '';
    if (['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'].includes(c)) return T.planNoAccess;
    if (c === 'rate_limited') return T.planRateLimited;
    if (c === 'truncated') return T.planTooLong;
    if (c === 'empty_completion') return T.planEmpty;
    if (c === 'invalid_json') return T.planBadAnswer;
    if (c === 'refused') return T.planRefused;
    if (c === 'session_expired') return T.planSession;
    return T.planFailed;
  }
  function setPhase(text) {
    plan.phase = text;
    const secs = plan.running && plan.startedAt ? Math.round((Date.now() - plan.startedAt) / 1000) : 0;
    const label = text + (secs ? ' · ' + secs + ' s' : '');
    for (const id of ['plan-status', 'refine-status']) { const el = document.getElementById(id); if (el) el.textContent = label; }
  }

  // ---------- live log: what is being sent, written and calculated right now ----------
  function liveBrief(f, current) {
    const n = Number(f.travelers) || 1;
    const out = [T.liveRequest(f.days, f.start ? longDate(f.start) : '', n === 1 ? T.traveler : T.travelersLabel, n, T.styles[f.style], T.paces[f.pace])];
    const perDay = P.dailyBudget(formForCalc());
    if (f.target !== '' && f.target !== null) out.push(T.liveBudget(money(Number(f.target)), f.cap !== '' && f.cap !== null ? money(Number(f.cap)) : '', perDay !== null ? money(perDay) : ''));
    if ((f.interests || []).length) out.push(T.pf.interests + ': ' + f.interests.map(i => T.interestNames[i]).join(', ') + ' · ' + T.pf.offbeat + ': ' + T.offbeats[f.offbeat]);
    const sp = P.stopPlan(formForCalc());
    out.push(T.pf.stopHint(sp.min, sp.max, sp.variants, sp.avgNights));
    if (current) out.push(T.liveCurrent(current.length));
    out.push(T.liveModel(!!f.thorough));
    return out;
  }
  function placeOf(s) {
    const r = places ? P.resolveStop(s, places) : (s.lat !== null && s.lon !== null ? { name: s.name, cc: s.country, lat: s.lat, lon: s.lon } : null);
    return r;
  }
  function liveStops(stops) {
    const f = formForCalc();
    const rows = [];
    let lo = 0, hi = 0, prev = null;
    stops.forEach((s, k) => {
      const pl = placeOf(s);
      if (k > 0) {
        if (prev && pl) {
          const region = cc => (countries[cc] ? countries[cc][2] : null);
          const opts = { travelers: f.travelers, style: f.style, levelFrom: C.priceLevel(prev.cc, countries), levelTo: C.priceLevel(pl.cc, countries), sameRegion: region(prev.cc) && region(pl.cc) ? region(prev.cc) === region(pl.cc) : undefined };
          const veh = P.formVehicle(plan.form);
          const est = veh ? C.driveLeg(prev, pl, veh, { levelFrom: opts.levelFrom, levelTo: opts.levelTo }) : C.estimateLeg(prev, pl, opts);
          const ok = !veh && s.transfer ? C.checkAiLeg(s.transfer, prev, pl, opts) : null;
          const n = Math.max(1, f.travelers | 0);
          const leg = ok ? { mode: ok.mode, hours: ok.hours, range: [ok.eur[0] * n, ok.eur[1] * n], how: s.transfer.how } : { ...est, how: '' };
          lo += leg.range[0]; hi += leg.range[1];
          rows.push(`<li class="leg-row">↓ ${esc(T.modeShort[leg.mode] || leg.mode)}${leg.how ? ' · ' + esc(leg.how) : (veh && s.transfer && s.transfer.how ? ' · ' + esc(s.transfer.how) : '')} · ${esc(T.hours(leg.hours))} · ${nf().format(est.roadKm || est.km)} km · ${esc(range(leg.range))}${ok || veh ? '' : ' (' + esc(T.modelTag) + ')'}</li>`);
        } else rows.push(`<li class="leg-row">↓ ${esc(T.liveNoCoords)}</li>`);
      }
      let cost = '';
      if (pl) {
        const level = C.priceLevel(pl.cc, countries), n = Math.max(1, f.travelers | 0);
        const okc = s.cost ? C.checkAiDaily(s.cost, level) : null;
        const d = okc ? { lodging: okc.bed.map(x => x * n), food: okc.food.map(x => x * n), other: okc.local.map(x => x * n) } : C.dailyCost(level, f.style, f.travelers, false);
        const x = okc ? (s.cost.extras || []).reduce((m, e) => m + e[1], 0) * n : 0;
        const a = (d.lodging[0] + d.food[0] + d.other[0]) * s.nights + x, b = (d.lodging[1] + d.food[1] + d.other[1]) * s.nights + x;
        lo += a; hi += b;
        cost = ` · ${esc(range([a, b]))}`;
      }
      rows.push(`<li><b>${esc(s.name)}</b> <span class="muted">${esc(countryName(s.country))} · ${plural(s.nights, T.night, T.nights)}${cost}</span>${s.offbeat ? ' ◆' : ''}${s.volunteer ? ' · ' + esc(T.volBadge(s.volunteer.kind, s.volunteer.hours)) : ''}</li>`);
      prev = pl;
    });
    return { rows: rows.join(''), lo, hi };
  }
  function liveHtml() {
    const L = plan.live;
    if (!L) return '';
    const secs = plan.running && plan.startedAt ? Math.round((Date.now() - plan.startedAt) / 1000) : null;
    const parts = [`<div class="live-step done"><div class="label">${esc(T.liveSentTitle)}</div><ul>${L.brief.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`];
    plan.variants.forEach((v, i) => {
      const ev = plan.evals[i];
      const job = plan.jobs[i];
      if (job && jobRunning(i)) { parts.push(`<div class="live-step now"><div class="label">✎ ${esc(T.variantLabel)} ${'ABC'[i]} · ${esc(v.title)}</div><p>${esc(job.phase === 'continue' ? T.jobContinue(job.rounds) : T.detailThinking)}${job.writing && job.writing.stops && job.writing.stops.length ? ' ' + esc(job.writing.stops.slice(-6).map(x => x.name).join(' → ')) + ' …' : ''}</p></div>`); return; }
      const sum = ev ? T.liveChecked(v.stops.length, ev.days !== null ? T.daysOf(ev.days, ev.requested) : '', range(ev.budget.total), T.fit[ev.fit], T.perWeek(ev.hoursPerWeek), ev.issues.length)
        : !(v.stops && v.stops.length) ? T.liveOverview((v.route || []).length, (v.route || []).reduce((n, r) => n + (r.weeks || 0), 0), v.estimate ? range(v.estimate) : '') : T.planChecking;
      parts.push(`<div class="live-step done"><div class="label">✓ ${esc(T.variantLabel)} ${'ABC'[i]} · ${esc(v.title)}</div><p>${esc(sum)}</p></div>`);
    });
    if (plan.running) {
      const w = L.writing;
      if (w && (w.title || w.stops.length)) {
        const st = liveStops(w.stops);
        parts.push(`<div class="live-step now"><div class="label">✎ ${esc(T.variantLabel)} ${'ABC'[Math.min(2, plan.variants.length)]}${w.title ? ' · ' + esc(w.title) : ''}</div>${w.idea ? `<p class="muted">${esc(w.idea)}</p>` : ''}<ol class="live-stops">${st.rows}</ol>${w.stops.length ? `<p class="small">${esc(T.liveSoFar(range([st.lo, st.hi])))}</p>` : ''}</div>`);
      } else if (plan.variants.length < (plan.expected || 3)) {
        parts.push(`<div class="live-step now"><div class="label">… ${esc(plan.variants.length ? T.liveNext : T.liveThinking)}</div></div>`);
      }
      if (secs !== null) parts.push(`<p class="small muted">${esc(T.liveElapsed(secs))}</p>`);
    }
    if (plan.lastRaw && !plan.running) parts.push(`<details><summary class="small">${esc(T.liveRaw)}</summary><button class="btn small" type="button" data-action="copy-raw" style="margin:6px 0">${esc(T.copyRaw)}</button><pre class="raw" id="raw-answer">${esc(plan.lastRaw)}</pre></details>`);
    return parts.join('');
  }
  let liveFrame = 0;
  function updateLive() {
    if (liveFrame) return;
    liveFrame = requestAnimationFrame(() => {
      liveFrame = 0;
      const el = document.getElementById('plan-live');
      if (el) el.innerHTML = liveHtml();
      for (const i of Object.keys(plan.jobs)) { const d = document.getElementById('job-live-' + i); if (d && jobRunning(Number(i))) d.innerHTML = jobLiveHtml(Number(i)); }
    });
  }

  // Fast by default: the everyday model with little thinking. "Thorough" uses the most capable model.
  // "Thorough" uses the most capable model only for the route idea (the short overview).
  // Places, prices and connections are always worked out by the fast model; the app checks those anyway.
  const fastOpts = () => ({ modelTier: 'default', effort: 'low' });
  const ideaOpts = () => (plan.form && plan.form.thorough ? { modelTier: 'complex', effort: 'medium' } : fastOpts());
  const sampleOpts = fastOpts;
  let tick = 0;
  function startClock() {
    keepAwake(true);
    plan.startedAt = Date.now();
    clearInterval(tick);
    tick = setInterval(() => { setPhase(plan.phase); updateLive(); }, 1000);
  }
  function stopClock() { clearInterval(tick); tick = 0; keepAwake(false); }

  // Read Claude's answer; if nothing is readable, let the fast model bring it into the expected format once.
  async function readOrRepair(text, truncated, signal) {
    let variants = P.parseAnswer(text);
    let repaired = false;
    if (!variants.length && text && text.trim().length > 40) {
      setPhase(T.planRepairing);
      try {
        const fixed = await plan.sample(P.buildRepairPrompt(text, { lang }), { modelTier: 'quick', signal, cache: false });
        variants = P.parseAnswer(fixed.text);
        repaired = variants.length > 0;
      } catch (e) { if (e && e.code === 'cancelled') throw e; }
    }
    if (!variants.length) throw { code: truncated ? 'truncated' : 'invalid_json', text };
    return { variants, repaired };
  }

  async function runPlan() {
    const f = plan.form;
    if (!plan.sample || plan.running) return;
    if (!String(f.text || '').trim() && !String(f.where || '').trim() && !(f.useCurrent && active())) { plan.error = T.planNeedInput; render(); return; }
    const t = active();
    const current = f.useCurrent && t ? t.stops.map(s => ({ name: s.place.name, cc: s.place.cc, nights: s.nights, fixedArrival: s.fixedArrival })) : null;
    await loadSafety();
    // Step 1: a short overview of three variants (small answer, never cut off).
    // Step 2: every variant is worked out into places in its own request, continued until complete.
    const prompt = P.buildPlanPrompt(formForCalc(), { lang, today: new Date().toISOString().slice(0, 10), current, mode: 'overview', safety: safetyLines() });
    const previous = { variants: plan.variants, evals: plan.evals, basedOn: plan.basedOn, mode: plan.mode, jobs: plan.jobs };
    Object.assign(plan, { mode: 'auto', open: {}, jobs: {}, running: true, error: '', notice: '', lastRaw: '', interrupted: null, phase: T.planThinking, ctl: new AbortController(), expected: 3, variants: [], evals: [], feedback: {} });
    ls.set('twr2-plan-running', '3');
    plan.basedOn = current ? t.id : null;
    plan.live = { brief: liveBrief(f, current), writing: null };
    loadPlaces();
    startClock();
    render();
    const signal = plan.ctl.signal;
    const onText = ({ text }) => {
      const r = P.parseVariantLines(text);
      if (r.variants.length > plan.variants.length) { plan.variants = r.variants; savePlan(true); render(); }
      plan.live.writing = r.writing;
      setPhase(T.planOverview(Math.min(3, plan.variants.length + 1)));
      updateLive();
    };
    try {
      const { text, truncated } = await plan.sample(prompt, { ...ideaOpts(), signal, cache: false, onText });
      const { variants } = await readOrRepair(text, truncated, signal);
      plan.variants = variants.slice(0, 3).map(v => ({ ...v, stops: [] }));
      plan.live.writing = null;
      savePlan(true);
      setPhase(T.planDetailing);
      render();
      await loadPlaces();
      // Two variants at a time: the platform runs a couple of requests per person at once.
      await pool(plan.variants.map((_, i) => () => completeVariant(i, signal)), 2);
      if (plan.variants.some((v, i) => plan.jobs[i] && plan.jobs[i].phase === 'error')) plan.notice = T.planSomeFailed;
      savePlan();
    } catch (e) {
      plan.error = sampleMessage(e);
      plan.lastRaw = e && e.text && e.code !== 'cancelled' ? String(e.text).slice(0, 4000) : '';
      if (plan.live) plan.live.writing = null;
      if (!plan.variants.length) Object.assign(plan, previous);
      else { reevaluate(); savePlan(); }
    } finally {
      ls.set('twr2-plan-running', '');
      stopClock();
      Object.assign(plan, { running: false, ctl: null, phase: '' });
      render();
    }
  }

  async function pool(tasks, n) {
    let next = 0;
    const worker = async () => { while (next < tasks.length) { const k = next++; await tasks[k](); } };
    await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker));
  }

  /** Work out one variant into places and continue it until it is complete and long enough. Never throws except on Stop. */
  async function completeVariant(i, signal) {
    const job = plan.jobs[i] = { phase: 'detail', writing: null, startedAt: Date.now(), rounds: 0 };
    let v = plan.variants[i];
    const requested = Number(plan.form.days) || 0;
    try {
      if (!v.stops.length) {
        const idea = { title: v.title, idea: v.idea, route: v.route, estimate: v.estimate, volunteer: v.volunteerNote };
        const prompt = P.buildPlanPrompt(formForCalc(), { lang, today: new Date().toISOString().slice(0, 10), mode: 'detail', idea, safety: safetyLines() });
        const { text, truncated } = await plan.sample(prompt, { ...sampleOpts(), signal, cache: false, onText: ({ text: tx }) => { const r = P.parseVariantLines(tx); job.writing = r.variants[0] || r.writing; updateLive(); } });
        let next = P.parseAnswer(text)[0];
        if (!next && truncated) { const w = P.parseVariantLines(text).writing; if (w && w.stops.length) next = { stops: w.stops }; }
        if (!next) next = (await readOrRepair(text, truncated, signal)).variants[0];
        if (!next || !next.stops.length) throw { code: 'invalid_json', text };
        v = { ...v, stops: next.stops, why: next.why || v.why, transport: next.transport || v.transport, risks: next.risks || v.risks, incomplete: !!truncated };
        plan.variants[i] = v;
        job.writing = null;
        reevaluate(); savePlan(true); render();
      }
      // Continue while the answer was cut off or the route falls clearly short of the trip length.
      while (job.rounds < 5) {
        const ev = P.evaluate(v, formForCalc(), places, { countries, lang, safety: safetyData });
        const days = ev.days !== null ? ev.days : v.stops.reduce((n, s) => n + (s.nights || 0), 0);
        const short = requested && requested - days >= Math.max(5, Math.round(requested * 0.12));
        if (!v.incomplete && !short) break;
        job.phase = 'continue'; job.rounds++; job.writing = null; updateLive();
        const prompt = P.buildPlanPrompt(formForCalc(), { lang, today: new Date().toISOString().slice(0, 10), mode: 'continue', idea: { title: v.title, idea: v.idea, route: v.route }, done: v.stops, doneNights: v.stops.reduce((n, s) => n + (s.nights || 0), 0), remainingDays: Math.max(1, requested - days), safety: safetyLines() });
        const { text, truncated } = await plan.sample(prompt, { ...sampleOpts(), signal, cache: false, onText: ({ text: tx }) => { job.writing = { stops: P.parseStopsAnswer(tx) }; updateLive(); } });
        // Drop places Claude repeats from the end of the route, and stop adding once the trip length is reached.
        const recent = new Set(v.stops.slice(-6).map(s => C.fold(s.name)));
        let nights = v.stops.reduce((n, s) => n + (s.nights || 0), 0);
        const fresh = [];
        for (const s of P.parseStopsAnswer(text)) {
          if (recent.has(C.fold(s.name))) continue;
          if (requested && nights >= requested) break;
          fresh.push(s); recent.add(C.fold(s.name)); nights += s.nights || 0;
        }
        if (!fresh.length) { v = { ...v, incomplete: false }; break; }
        v = { ...v, stops: v.stops.concat(fresh).slice(0, 120), incomplete: !!truncated };
        plan.variants[i] = v;
        reevaluate(); savePlan(true); render();
      }
      job.phase = 'done';
    } catch (e) {
      if (e && e.code === 'cancelled') throw e;
      job.phase = 'error'; job.error = sampleMessage(e);
    }
    job.writing = null;
    plan.variants[i] = v;
    reevaluate(); savePlan(true); render();
  }

  async function runRefine(i, override) {
    const v = plan.variants[i], ev = plan.evals[i];
    if (!v || !ev || !plan.sample || plan.running) return;
    if (override) Object.assign(plan.form, override);
    await loadSafety();
    const prompt = P.buildRefinePrompt(formForCalc(), v, ev.issues, plan.feedback[i] || '', { lang, today: new Date().toISOString().slice(0, 10), safety: safetyLines() });
    plan.running = true; plan.refining = i; plan.error = ''; plan.ctl = new AbortController();
    plan.phase = T.refining;
    startClock();
    render();
    try {
      const { text, truncated } = await plan.sample(prompt, { ...sampleOpts(), signal: plan.ctl.signal, cache: false });
      const next = (await readOrRepair(text, truncated, plan.ctl.signal)).variants[0];
      await loadPlaces();
      plan.variants[i] = { ...next, route: v.route, estimate: v.estimate, climate: next.climate || v.climate, safetyNote: next.safetyNote || v.safetyNote };
      plan.feedback[i] = '';
      reevaluate();
      savePlan();
    } catch (e) {
      plan.error = sampleMessage(e);
    } finally {
      stopClock();
      plan.running = false; plan.refining = -1; plan.ctl = null; plan.phase = '';
      render();
      const el = document.getElementById('variant-' + i);
      if (el) el.scrollIntoView({ block: 'start' });
    }
  }


  // Retry one variant by hand (after an error, or a variant from an older plan without places).
  async function runDetail(i) {
    if (!plan.variants[i] || plan.running || !plan.sample) return;
    await loadSafety();
    Object.assign(plan, { running: true, error: '', notice: '', ctl: new AbortController(), phase: T.planDetailing });
    plan.open[i] = true;
    await loadPlaces();
    startClock();
    render();
    try { await completeVariant(i, plan.ctl.signal); }
    catch (e) { plan.error = sampleMessage(e); }
    finally { stopClock(); Object.assign(plan, { running: false, ctl: null, phase: '' }); render(); }
  }
  const runContinue = runDetail;

  async function applyVariant(i, mode) {
    const v = plan.variants[i];
    if (!v) return;
    await loadPlaces();
    const f = formForCalc();
    if (mode === 'current' && plan.basedOn && trips[plan.basedOn]) {
      const base = trips[plan.basedOn];
      const used = new Set();
      const reuse = place => {
        const hit = base.stops.find(s => !used.has(s.id) && ((C.fold(s.place.name) === C.fold(place.name) && (!place.cc || s.place.cc === place.cc)) || C.km(s.place, place) < 5));
        if (hit) used.add(hit.id);
        return hit || null;
      };
      const { trip } = P.variantToTrip(v, f, places, reuse);
      activeId = base.id; ls.set('twr2-active', activeId);
      edit(t => {
        t.stops = trip.stops;
        if (trip.vehicle) t.vehicle = trip.vehicle;
        for (const [k, v] of Object.entries(trip.legs)) if (v.ai) t.legs[k] = { ...(t.legs[k] || { mode: 'auto', price: null, booked: false }), ai: v.ai };
      });
      ui.view = 'trip';
      toast(T.appliedCurrent);
    } else {
      const { trip } = P.variantToTrip(v, f, places);
      trip.updatedAt = new Date().toISOString();
      createTrip(trip);
      toast(T.appliedNew);
    }
    render();
    window.scrollTo(0, 0);
  }


  // ---------- cost check for an existing route ----------
  const costCheck = { running: false, error: '', ctl: null };
  async function runCostCheck() {
    const t = active();
    if (!t || !t.stops.length || !plan.sample || costCheck.running) return;
    const items = C.schedule(t, ctx()).items;
    const ids = items.map(it => it.stop.id);
    const prompt = P.buildCostPrompt(t, items, { lang, today: new Date().toISOString().slice(0, 10) });
    Object.assign(costCheck, { running: true, error: '', ctl: new AbortController() });
    render();
    try {
      const { text } = await plan.sample(prompt, { modelTier: 'default', effort: 'low', signal: costCheck.ctl.signal, cache: false });
      const r = P.parseCostAnswer(text);
      if (!Object.keys(r).length) throw { code: 'invalid_json' };
      let n = 0;
      activeId = t.id;
      edit(tt => {
        ids.forEach((id, i) => {
          const x = r[i], k = tt.stops.findIndex(s => s.id === id);
          if (!x || k < 0) return;
          const s = tt.stops[k];
          if (x.cost) { s.ai = { ...x.cost, at: items[i].arrival || null }; n++; }
          if (k > 0 && x.transfer && i > 0 && tt.stops[k - 1].id === ids[i - 1]) {
            const key = C.legKey(tt.stops[k - 1], s);
            tt.legs[key] = { ...(tt.legs[key] || { mode: 'auto', price: null, booked: false }), ai: x.transfer };
          }
        });
      });
      toast(T.costDone(n));
    } catch (e) {
      costCheck.error = sampleMessage(e);
    } finally {
      costCheck.running = false; costCheck.ctl = null;
      render();
    }
  }
  // ---------- safety check for the active trip ----------
  const safetyCheck = { running: false, error: '', ctl: null };
  async function runSafetyCheck() {
    const t = active();
    if (!t || safetyCheck.running) return;
    Object.assign(safetyCheck, { running: true, error: '', ctl: new AbortController() });
    render();
    try {
      // Reload the advice data; a newer published version replaces the one in memory.
      try { const r = await fetch('data/safety.json?t=' + Date.now(), { cache: 'no-store' }); if (r.ok) safetyData = await r.json(); } catch (e) { /* keep what we have */ }
      const items = C.schedule(t, ctx()).items;
      const hits = P.safetyFor(t.stops.map(s => s.place.cc), safetyData);
      const dataDate = String((safetyData && safetyData.fetchedAt) || '').slice(0, 10);
      let result = { at: new Date().toISOString().slice(0, 10), dataDate, summary: hits.length ? '' : T.safetyNone, stops: [], change: '' };
      if (hits.length && plan.sample) {
        const prompt = P.buildSafetyPrompt(items.map(it => ({ name: it.stop.place.name, cc: it.stop.place.cc, arrival: it.arrival, nights: it.nights })), hits, { lang, today: new Date().toISOString().slice(0, 10) });
        const { text } = await plan.sample(prompt, { modelTier: 'default', effort: 'low', signal: safetyCheck.ctl.signal, cache: false });
        result = { ...result, ...P.parseSafetyAnswer(text) };
      } else if (hits.length) {
        result.summary = T.safetyNoClaude;
      }
      activeId = t.id;
      edit(tt => { tt.safetyCheck = result; });
    } catch (e) {
      safetyCheck.error = sampleMessage(e);
    } finally {
      Object.assign(safetyCheck, { running: false, ctl: null });
      render();
    }
  }
  function safetyReplan() {
    const t = active();
    if (!t || !t.safetyCheck) return;
    const flagged = (t.safetyCheck.stops || []).filter(x => x.risk === 'high' || x.risk === 'medium').map(x => x.name);
    plan.form = planDefaults();
    plan.form.useCurrent = true;
    plan.form.avoid = flagged.join(', ');
    plan.form.text = T.safetyReplanText(flagged.join(', '));
    ui.view = 'plan';
    render();
    window.scrollTo(0, 0);
  }

  // ---------- misc ----------
  let toastTimer = 0;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
  }

  async function boot() {
    try {
      const [cRes, lRes] = await Promise.all([fetch('data/countries.json'), fetch('data/land.json')]);
      countries = await cRes.json();
      const rings = await lRes.json();
      if (window.WornGlobe) window.WornGlobe.setLand(rings);
      // Rings that cross the date line (Fiji, Chukotka) jump by ~360°: start a new subpath there instead of drawing across the map.
      landPath = rings.map(r => r.map(([x, y], i) => (i === 0 || Math.abs(x - r[i - 1][0]) > 180 ? 'M' : 'L') + x + ' ' + (-y)).join('') + 'Z').join('');
    } catch (e) { /* the page still works without names and map */ }
    render();
    connectStore();
    loadSafety().then(() => { reevaluate(); render(); });
    try { plan.sample = await window.claude?.use?.('sample'); } catch (e) { plan.sample = null; }
    plan.checked = true;
    render();
  }
  render();
  boot();
})();
