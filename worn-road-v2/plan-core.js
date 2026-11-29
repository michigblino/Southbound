/* The Worn Road v2 – route proposal core (stage 2).
 * Builds the request for Claude, cleans its answer, places every stop on real
 * coordinates, turns a proposal into a trip and checks it with WornCore.
 * Claude proposes; the numbers here decide. Pure functions, no DOM, no network.
 */
(function (g) {
  'use strict';
  const C = g.WornCore || (typeof require === 'function' ? require('./core.js') : null);

  const PACE = {
    relaxed: { minNights: 3, hoursPerWeek: 10 },
    balanced: { minNights: 2, hoursPerWeek: 16 },
    intense: { minNights: 1, hoursPerWeek: 24 }
  };
  const OFFBEAT_SHARE = { low: 0.1, medium: 0.3, high: 0.5 };
  const INTERESTS = ['nature', 'culture', 'beach', 'festivals', 'food', 'adventure'];
  const INTEREST_WORDS = {
    de: { nature: 'Natur und Wandern', culture: 'Städte und Kultur', beach: 'Strand', festivals: 'Feste und Nachtleben', food: 'Essen', adventure: 'Abenteuer' },
    en: { nature: 'nature and hiking', culture: 'cities and culture', beach: 'beaches', festivals: 'festivals and nightlife', food: 'food', adventure: 'adventure' }
  };
  const STYLE_WORDS = {
    de: { camping: 'Camping', hostel: 'Hostel (Schlafsaal)', budget: 'einfaches Hotel / Privatzimmer', midrange: 'Mittelklassehotel' },
    en: { camping: 'camping', hostel: 'hostel dorms', budget: 'simple hotels / private rooms', midrange: 'mid-range hotels' }
  };
  const PACE_WORDS = {
    de: { relaxed: 'entspannt (mindestens 3 Nächte pro Ort, viele Ruhetage)', balanced: 'ausgewogen (meist 2–4 Nächte pro Ort)', intense: 'intensiv (auch 1–2 Nächte pro Ort)' },
    en: { relaxed: 'relaxed (at least 3 nights per place, rest days)', balanced: 'balanced (mostly 2–4 nights per place)', intense: 'intense (1–2 nights per place is fine)' }
  };
  const OFFBEAT_WORDS = {
    de: { low: 'vor allem bekannte Highlights', medium: 'Highlights plus einige Orte abseits der Touristenpfade (etwa ein Drittel)', high: 'viele Orte abseits der Touristenpfade (etwa die Hälfte)' },
    en: { low: 'mostly well-known highlights', medium: 'highlights plus some places off the tourist trail (about a third)', high: 'many places off the tourist trail (about half)' }
  };

  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null; };
  const coord = (v, lim) => { if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null; const n = Number(v); return Number.isFinite(n) && Math.abs(n) <= lim ? n : null; };
  const money = v => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));

  /** The vehicle described in the planning form, or null for public transport. */
  function formVehicle(form) {
    if (!form || (form.travelMode !== 'own' && form.travelMode !== 'rental')) return null;
    return C.cleanVehicle({ kind: form.vehicleKind || 'van', fuel: form.fuel || 'diesel', consumption: form.consumption, sleep: form.sleep || 'campsite', maxDriveHours: form.maxDriveHours || 5, rental: form.travelMode === 'rental', rentalPerDay: form.rentalPerDay });
  }
  const VEHICLE_WORDS = {
    de: { car: 'Auto', van: 'Van / Campervan', motorhome: 'Wohnmobil', moto: 'Motorrad', petrol: 'Benzin', diesel: 'Diesel', electric: 'Strom', lpg: 'Autogas', campsite: 'auf Campingplätzen', mixed: 'halb Campingplatz, halb frei stehen (wo erlaubt)', wild: 'meist frei stehen (wo erlaubt), selten Campingplatz', lodging: 'in Unterkünften, das Fahrzeug nur zum Fahren' },
    en: { car: 'car', van: 'van / campervan', motorhome: 'motorhome', moto: 'motorcycle', petrol: 'petrol', diesel: 'diesel', electric: 'electric', lpg: 'LPG', campsite: 'on campsites', mixed: 'half campsites, half free parking where allowed', wild: 'mostly free parking where allowed, campsites now and then', lodging: 'in accommodation, the vehicle only for driving' }
  };

  /** Daily amount left for stays and transfers once fixed costs are set aside. */
  function dailyBudget(form) {
    const target = money(form.target), days = int(form.days, 1, 730);
    if (target === null || !days) return null;
    const fixed = (money(form.outbound) || 0) + (money(form.returnTrip) || 0) + (money(form.reserve) || 0);
    return Math.max(0, Math.round((target - fixed) / days / Math.max(1, form.travelers | 0)));
  }

  /** The prompt for three route proposals. `current` is an optional list of stops to build on. */
  function buildPlanPrompt(form, opts) {
    const o = opts || {};
    const lang = o.lang === 'en' ? 'en' : 'de';
    const L = s => (lang === 'de' ? s.de : s.en);
    const lines = [];
    const interests = (form.interests || []).filter(i => INTERESTS.includes(i)).map(i => INTEREST_WORDS[lang][i]);
    const perDay = dailyBudget(form);
    const sp = stopPlan(form);
    const mode = o.mode || 'full';
    const n = mode === 'overview' ? 3 : mode === 'full' ? sp.variants : 1;
    const nWord = L({ de: ['EINE', 'ZWEI', 'DREI'], en: ['ONE', 'TWO', 'THREE'] })[n - 1];
    if (mode === 'detail') lines.push(L({ de: 'Du planst Rundreisen für eine Reiseplaner-App. Arbeite die unten stehende Routenidee als konkrete Route mit Orten aus, passend zu diesen Wünschen. Eine feste Rechenlogik der App prüft danach Daten, Transfers und Kosten. Erfinde keine Orte und keine Verbindungen.', en: 'You plan multi-stop trips for a travel planning app. Work out the route idea below as a concrete route with places, fitting these wishes. The app’s own calculation then checks dates, transfers and costs. Do not invent places or connections.' }));
    else if (mode === 'continue') lines.push(L({ de: 'Du planst Rundreisen für eine Reiseplaner-App. Eine Route ist schon teilweise ausgearbeitet. Setze sie bis zum Ende fort, passend zu diesen Wünschen. Erfinde keine Orte und keine Verbindungen.', en: 'You plan multi-stop trips for a travel planning app. A route is already partly worked out. Continue it to the end, fitting these wishes. Do not invent places or connections.' }));
    else lines.push(L({
      de: 'Du planst Rundreisen für eine Reiseplaner-App. Schlage ' + nWord + ' ' + (n > 1 ? 'unterschiedliche Routen' : 'durchdachte Route') + ' vor, die genau zu diesen Wünschen passen' + (mode === 'overview' ? ', zunächst als kurzen Überblick ohne einzelne Orte' : '') + '. Eine feste Rechenlogik der App prüft danach Daten, Transfers und Kosten. Erfinde keine Orte und keine Verbindungen.',
      en: 'You plan multi-stop trips for a travel planning app. Propose ' + nWord + ' ' + (n > 1 ? 'different routes' : 'well-considered route') + ' that fit these wishes exactly' + (mode === 'overview' ? ', first as a short overview without individual places' : '') + '. The app’s own calculation then checks dates, transfers and costs. Do not invent places or connections.'
    }));
    lines.push('');
    lines.push(L({ de: 'Heute ist ', en: 'Today is ' }) + (o.today || '') + '.');
    lines.push(L({ de: '## Wünsche', en: '## Wishes' }));
    if (form.text) lines.push(L({ de: 'In eigenen Worten: ', en: 'In their own words: ' }) + str(form.text, 2000));
    if (form.where) lines.push(L({ de: 'Wohin: ', en: 'Where: ' }) + str(form.where, 300));
    if (form.start) lines.push(L({ de: 'Start: ', en: 'Start: ' }) + form.start);
    if (form.days) lines.push(L({ de: 'Dauer: ', en: 'Length: ' }) + int(form.days, 1, 730) + L({ de: ' Tage (Summe aller Nächte plus Reisetage soll das treffen)', en: ' days (all nights plus travel days should add up to this)' }));
    if (form.from) lines.push(L({ de: 'Erster Ort / Ankunft: ', en: 'First place / arrival: ' }) + str(form.from, 120));
    if (form.to) lines.push(L({ de: 'Letzter Ort / Abflug: ', en: 'Last place / departure: ' }) + str(form.to, 120) + L({ de: ' (als letzter Stopp mit 0 Nächten)', en: ' (as the last stop with 0 nights)' }));
    lines.push(L({ de: 'Reisende: ', en: 'Travelers: ' }) + (form.travelers || 1));
    lines.push(L({ de: 'Unterkunft: ', en: 'Accommodation: ' }) + (STYLE_WORDS[lang][form.style] || STYLE_WORDS[lang].hostel));
    lines.push(L({ de: 'Tempo: ', en: 'Pace: ' }) + PACE_WORDS[lang][form.pace || 'balanced']);
    if (interests.length) lines.push(L({ de: 'Interessen: ', en: 'Interests: ' }) + interests.join(', '));
    lines.push(L({ de: 'Abseits der Touristenpfade: ', en: 'Off the beaten track: ' }) + OFFBEAT_WORDS[lang][form.offbeat || 'medium']);
    lines.push(L({ de: 'Fortbewegung: ', en: 'Getting around: ' }) + [
      form.nightBus === false ? L({ de: 'keine Nachtbusse', en: 'no night buses' }) : L({ de: 'Nachtbusse in Ordnung', en: 'night buses are fine' }),
      form.flights === false ? L({ de: 'keine Inlandsflüge', en: 'no domestic flights' }) : L({ de: 'Flüge, wenn der Landweg sehr lang ist', en: 'flights when the overland route is very long' })
    ].join(', '));
    const veh = formVehicle(form);
    if (veh) {
      const VW = VEHICLE_WORDS[lang];
      lines.push(L({ de: 'ROADTRIP mit ', en: 'ROAD TRIP by ' }) + (veh.rental ? L({ de: 'gemietetem ', en: 'rented ' }) : L({ de: 'eigenem ', en: 'own ' })) + VW[veh.kind] + ` (${VW[veh.fuel]}, ${veh.consumption} ${veh.fuel === 'electric' ? 'kWh' : 'l'}/100 km). ` + L({ de: 'Übernachten: ', en: 'Sleeping: ' }) + VW[veh.sleep] + '. ' + L({ de: `Höchstens etwa ${veh.maxDriveHours} Stunden Fahren pro Tag; längere Strecken mit Zwischenstopps.`, en: `At most about ${veh.maxDriveHours} hours of driving per day; break longer distances with stops.` }));
      lines.push(L({ de: 'Für den Roadtrip: Strecken fürs Fahrzeug planen (keine Flüge), Fähren mit Fahrzeug nennen, auf Bergpässe und saisonale Sperren, Mautstraßen, Vignetten, Umweltzonen und Einschränkungen für ' + VW[veh.kind] + ' achten. Schöne Strecken und Panoramastraßen sind willkommen.', en: 'For the road trip: plan routes for the vehicle (no flights), name vehicle ferries, watch mountain passes and seasonal closures, toll roads, vignettes, low-emission zones and restrictions for a ' + VW[veh.kind] + '. Scenic roads are welcome.' }));
    }
    if (money(form.target) !== null) lines.push(L({ de: 'Zielbudget all-in: ', en: 'Target budget all-in: ' }) + money(form.target) + ' EUR' + (money(form.cap) !== null ? L({ de: ', harte Obergrenze ', en: ', hard cap ' }) + money(form.cap) + ' EUR' : ''));
    if (perDay !== null) lines.push(L({ de: `Nach Flügen und Reserve bleiben etwa ${perDay} EUR pro Person und Tag für Unterkunft, Essen, Vor-Ort-Kosten und Transfers. Wähle Länder und Orte, in denen das realistisch reicht.`, en: `After flights and reserve about ${perDay} EUR per person per day remain for accommodation, food, local costs and transfers. Choose countries and places where that realistically works.` }));
    const volH = int(form.volHours, 5, 60) || 30;
    if (form.volunteer === 'fit') lines.push(L({ de: `Volunteering: Wo es gut passt, eine Volunteering-Station einplanen (meist 2–4 Wochen), an Orten mit vielen Angeboten auf Worldpackers oder Workaway (Hostels, Farmen, Projekte). Höchstens ${volH} Stunden pro Woche.`, en: `Volunteering: where it fits well, include one volunteering stay (usually 2–4 weeks) in a place with many offers on Worldpackers or Workaway (hostels, farms, projects). At most ${volH} hours per week.` }));
    else if (form.volunteer === 'focus') lines.push(L({ de: `Volunteering: Gezielt mehrere Volunteering-Stationen (je meist 2–4 Wochen) einplanen, um Unterkunftskosten zu sparen, an Orten mit vielen Angeboten auf Worldpackers oder Workaway. Höchstens ${volH} Stunden pro Woche.`, en: `Volunteering: deliberately include several volunteering stays (usually 2–4 weeks each) to save on accommodation, in places with many offers on Worldpackers or Workaway. At most ${volH} hours per week.` }));
    else if (form.volunteer === 'no') lines.push(L({ de: 'Kein Volunteering.', en: 'No volunteering.' }));
    else lines.push(L({ de: `Volunteering: Nur wenn Budget, Dauer und Wünsche sonst nicht gut zusammenpassen (z. B. wenig Geld für eine lange Reise), plane an passenden Orten mit vielen Angeboten auf Worldpackers oder Workaway eine oder mehrere Volunteering-Stationen ein (meist 2–4 Wochen, höchstens ${volH} Stunden pro Woche) und begründe das kurz in "why". Sonst kein Volunteering.`, en: `Volunteering: only if budget, length and wishes do not otherwise fit together well (e.g. little money for a long trip), include one or more volunteering stays (usually 2–4 weeks, at most ${volH} hours per week) in suitable places with many offers on Worldpackers or Workaway, and say why briefly in "why". Otherwise no volunteering.` }));
    if (form.must) lines.push(L({ de: 'Muss rein: ', en: 'Must include: ' }) + str(form.must, 400));
    if (form.avoid) lines.push(L({ de: 'Lieber nicht: ', en: 'Avoid: ' }) + str(form.avoid, 400));
    if (form.fixed) lines.push(L({ de: 'Feste Termine: ', en: 'Fixed dates: ' }) + str(form.fixed, 400));
    if (Array.isArray(o.current) && o.current.length) {
      lines.push('');
      lines.push(L({ de: '## Bisherige Route (Grundlage)', en: '## Current route (starting point)' }));
      lines.push(L({ de: 'Behalte diese Orte, solange nichts dagegen spricht. Du darfst Reihenfolge und Nächte ändern, Orte ergänzen und begründet streichen. Feste Ankunftstage bleiben.', en: 'Keep these places unless there is a good reason not to. You may change order and nights, add places and drop places with a reason. Fixed arrival days stay.' }));
      for (const s of o.current.slice(0, 60)) lines.push(`- ${str(s.name, 120)} (${s.cc || '?'}), ${s.nights} ${L({ de: 'Nächte', en: 'nights' })}${s.fixedArrival ? L({ de: ', fest ab ', en: ', fixed from ' }) + s.fixedArrival : ''}`);
    }
    if (o.safety && o.safety.lines && o.safety.lines.length) {
      lines.push('');
      lines.push(L({ de: `## Aktuelle Sicherheitslage (Auswärtiges Amt, Stand ${o.safety.date})`, en: `## Current safety situation (German Federal Foreign Office, as of ${o.safety.date})` }));
      lines.push(L({ de: 'Plane keine Orte in Ländern mit Reisewarnung. Bei Teilreisewarnungen meide die genannten Gebiete und Grenzregionen. Nenne Relevantes kurz in "risks" bzw. "safety". Länder ohne Eintrag haben keine Warnung, trotzdem gelten übliche Vorsicht und deine Kenntnis lokaler Risiken.', en: 'Do not plan places in countries under a travel warning. For partial travel warnings, avoid the named areas and border regions. Mention what matters briefly in "risks" or "safety". Countries not listed have no warning; usual caution and your knowledge of local risks still apply.' }));
      for (const l of o.safety.lines) lines.push('- ' + l);
    }
    lines.push('');
    lines.push(L({ de: '## So soll die Route sein', en: '## What a good route looks like' }));
    const differ = n > 1
      ? L({ de: '- Die Varianten sollen sich deutlich unterscheiden, z. B. „Günstig“, „Ausgewogen“ und eine Variante, die die Interessen am stärksten bedient.', en: '- The variants must differ clearly, e.g. “Budget”, “Balanced” and one that leans hardest into the interests.' })
      : mode === 'full' ? L({ de: '- Eine einzige, durchdachte Route; sie soll günstig und ausgewogen sein und die Interessen gut bedienen.', en: '- One single, well-considered route that is affordable, balanced and serves the interests well.' }) : '';
    lines.push(L({
      de: '- Klima: Jeden Ort zu einer guten Zeit besuchen. Regenzeit, Monsun, Wirbelsturmsaison, große Hitze oder Kälte und Höhenlagen ohne Akklimatisierung meiden oder klar benennen.\n- Events: Feste und Saisonhighlights, die in die Reisezeit fallen, einplanen und mit Datum nennen.\n- Möglichst viel sehen, aber ohne Hetze: wenig Hin und Her, logische Reihenfolge, Transfers tagsüber wenn möglich.\n- Sicherheit: aktuelle Lage beachten (siehe oben, falls angegeben). Dein eigenes Wissen kann veraltet sein; nenne das bei unsicheren Gegenden.',
      en: '- Climate: visit each place at a good time. Avoid or clearly flag rainy season, monsoon, hurricane season, extreme heat or cold, and altitude without acclimatisation.\n- Events: include festivals and seasonal highlights that fall within the trip, with dates.\n- See as much as possible without rushing: little backtracking, logical order, daytime transfers where possible.\n- Safety: respect the current situation (see above, if given). Your own knowledge may be out of date; say so for uncertain areas.'
    }) + (differ ? '\n' + differ : ''));
    lines.push('');
    lines.push(L({ de: '## Antwortformat', en: '## Reply format' }));
    const stopExample = '{"name":"Cusco","country":"PE","lat":-13.53,"lon":-71.97,"nights":4,"offbeat":false,"climate":"' + L({ de: 'trocken, 5–19 °C', en: 'dry, 5–19 °C' }) + '","climateFit":4,"event":"","fixedDate":null,"transfer":{"mode":"bus","how":"' + L({ de: 'Nachtbus ab Lima', en: 'night bus from Lima' }) + '","h":22,"eur":[35,60]},"cost":{"bed":[12,20],"food":[10,16],"local":[5,10],"extras":[["Machu Picchu",160]]},"volunteer":null}';
    const stopRules = L({
      de: '"country" ist der ISO-3166-Ländercode mit zwei Buchstaben. "name" ist der gängige Ortsname (für Nationalparks oder Regionen der nächste Ort, in dem man übernachtet). "lat"/"lon" in Dezimalgrad mit zwei Nachkommastellen. "nights" ganze Zahl. "offbeat" true für Orte abseits der Touristenpfade. "climate" höchstens vier Wörter. "climateFit" 1 (schlecht) bis 5 (ideal) für die Reisezeit. "event" leer oder Name und Datum. "fixedDate" nur bei festen Terminen als JJJJ-MM-TT. "transfer": wie man vom vorherigen Ort hierher kommt (beim ersten Ort null): "mode" bus, train, flight, ferry, car oder none, "how" Anbieter oder Strecke in wenigen Wörtern, "h" Stunden Tür zu Tür, "eur" [von, bis] pro Person. "cost": realistische Preise pro Person in EUR für diesen Ort, den Unterkunftsstil und den Reisemonat (Hochsaison, Feiertage und Events einrechnen): "bed" Unterkunft pro Nacht (bei mehreren Reisenden der Anteil am Zimmer), "food" Essen pro Tag, "local" Nahverkehr und kleine Ausgaben pro Tag, "extras" größere einmalige Ausgaben dort (Eintritte, Touren, Permits) als [Name, EUR]. "volunteer" nur bei einer Volunteering-Station, sonst null: {"kind":"Hostel","h":20,"meals":false,"note":"kurz"}.',
      en: '"country" is the two-letter ISO 3166 code. "name" is the common place name (for national parks or regions, the nearest place you sleep in). "lat"/"lon" in decimal degrees with two decimals. "nights" a whole number. "offbeat" true for places off the tourist trail. "climate" at most four words. "climateFit" 1 (poor) to 5 (ideal) for the travel dates. "event" empty or name and date. "fixedDate" only for fixed dates, as YYYY-MM-DD. "transfer": how to get here from the previous place (null for the first): "mode" bus, train, flight, ferry, car or none, "how" operator or route in a few words, "h" door-to-door hours, "eur" [from, to] per person. "cost": realistic prices per person in EUR for this place, accommodation style and month (include high season, holidays and events): "bed" accommodation per night (for several travelers their share of the room), "food" food per day, "local" local transport and small spending per day, "extras" bigger one-off costs there (entry fees, tours, permits) as [name, EUR]. "volunteer" only for a volunteering stay, otherwise null: {"kind":"Hostel","h":20,"meals":false,"note":"short"}.'
    });
    const vehRules = veh ? ' ' + L({
      de: 'ROADTRIP: "transfer" mit "mode":"drive" (oder "ferry" für Fähren mit Fahrzeug), "how" mit Straßen oder Pässen, "km" Straßenkilometer. In "cost" zusätzlich "camp" [von, bis] EUR pro Nacht für Fahrzeug und alle Reisenden auf einem typischen Campingplatz oder Stellplatz dort, "campName" ein konkreter, bekannter Platz in der Nähe, "fuel" der übliche Preis pro ' + (veh.fuel === 'electric' ? 'kWh an Schnellladern' : 'Liter ' + VEHICLE_WORDS.de[veh.fuel]) + ' dort in EUR.',
      en: 'ROAD TRIP: "transfer" with "mode":"drive" (or "ferry" for vehicle ferries), "how" with roads or passes, "km" road kilometres. In "cost" also "camp" [from, to] EUR per night for the vehicle and all travelers at a typical campsite or motorhome stop there, "campName" a concrete, well-known site nearby, "fuel" the usual price per ' + (veh.fuel === 'electric' ? 'kWh at fast chargers' : 'litre of ' + VEHICLE_WORDS.en[veh.fuel]) + ' there in EUR.'
    }) : '';
    const range = L({ de: `Etwa ${sp.min}–${sp.max} Stopps (Richtwert aus Dauer und Tempo, im Schnitt rund ${sp.avgNights} Nächte pro Ort; weite Strecken eher weniger, dichtes Reisenetz eher mehr), in Reisereihenfolge.`, en: `About ${sp.min}–${sp.max} stops (a guide from length and pace, around ${sp.avgNights} nights per place on average; fewer for long distances, more for a dense network), in travel order.` });
    const head5 = '{"title":"…","idea":"' + L({ de: 'ein Satz', en: 'one sentence' }) + '","why":"' + L({ de: 'ein bis zwei Sätze', en: 'one or two sentences' }) + '","transport":"' + L({ de: 'ein Satz', en: 'one sentence' }) + '","risks":"' + L({ de: 'ein Satz, auch zur Sicherheit', en: 'one sentence, safety included' }) + '",';
    if (mode === 'overview') {
      lines.push(L({ de: 'Schreib jede Variante als EIN JSON-Objekt auf EINER eigenen Zeile (JSON Lines): 3 Zeilen, sonst nichts, kein Markdown. Noch KEINE einzelnen Orte, nur der grobe Verlauf. Texte sehr knapp (Deutsch). Beispielzeile:', en: 'Write each variant as ONE JSON object on ONE line of its own (JSON Lines): 3 lines, nothing else, no Markdown. NO individual places yet, only the rough course. Very short texts (English). Example line:' }));
      lines.push(head5 + '"climate":"' + L({ de: 'ein Satz', en: 'one sentence' }) + '","safety":"' + L({ de: 'ein Satz', en: 'one sentence' }) + '","volunteer":"' + L({ de: 'leer oder ein Satz', en: 'empty or one sentence' }) + '","estimate":[9000,12000],"route":[{"region":"Patagonien","country":"AR","weeks":4,"highlights":["El Chaltén","Perito Moreno"]}]}');
      lines.push(L({ de: '"route": die Regionen in Reisereihenfolge mit Wochen (Summe = Reisedauer) und 2–4 Highlights je Region; "country" ISO-Code mit zwei Buchstaben. "estimate": grobe Gesamtkosten in EUR für alle Reisenden vor Ort inklusive Transfers, ohne An- und Rückreise.', en: '"route": the regions in travel order with weeks (sum = trip length) and 2–4 highlights per region; "country" two-letter ISO code. "estimate": rough total cost in EUR for all travelers on the ground including transfers, excluding getting there and back.' }));
    } else if (mode === 'detail') {
      lines.push(L({ de: '## Routenidee', en: '## Route idea' }));
      lines.push(JSON.stringify(o.idea || {}));
      lines.push(L({ de: 'Folge Verlauf, Regionen und Wochen dieser Idee. Antworte mit genau EINER Zeile: einem JSON-Objekt, sonst nichts, kein Markdown. Texte sehr knapp (Deutsch). Form:', en: 'Follow the course, regions and weeks of this idea. Reply with exactly ONE line: one JSON object, nothing else, no Markdown. Very short texts (English). Shape:' }));
      lines.push(head5 + '"stops":[' + stopExample + ']}');
      lines.push(L({ de: 'Regeln: ', en: 'Rules: ' }) + range + ' ' + stopRules + vehRules);
    } else if (mode === 'continue') {
      const done = o.done || [];
      lines.push(L({ de: '## Routenidee', en: '## Route idea' }));
      lines.push(JSON.stringify(o.idea || {}));
      lines.push(L({ de: `## Schon fertig (${done.length} Orte, ${o.doneNights || 0} Nächte)`, en: `## Already done (${done.length} places, ${o.doneNights || 0} nights)` }));
      lines.push(done.map((d, i) => `${i + 1}. ${d.name} (${d.country || '?'}), ${d.nights}`).join('; '));
      lines.push(L({ de: `Setze die Route ab dem letzten Ort fort bis zum Ende der Reise (noch etwa ${o.remainingDays || '?'} Tage). Antworte mit genau EINER Zeile: {"stops":[…]} mit NUR den neuen Orten, sonst nichts. Form eines Orts:`, en: `Continue the route from the last place to the end of the trip (about ${o.remainingDays || '?'} days left). Reply with exactly ONE line: {"stops":[…]} with ONLY the new places, nothing else. Shape of one place:` }));
      lines.push(stopExample);
      lines.push(L({ de: 'Regeln: ', en: 'Rules: ' }) + stopRules + vehRules);
    } else {
      lines.push(L({
        de: 'Schreib jede Variante als EIN JSON-Objekt auf EINER eigenen Zeile (JSON Lines): ' + n + (n === 1 ? ' Zeile' : ' Zeilen') + ', sonst nichts, kein Array drumherum, kein Markdown. Halte die Texte sehr knapp (Deutsch). Beispielzeile:',
        en: 'Write each variant as ONE JSON object on ONE line of its own (JSON Lines): ' + n + (n === 1 ? ' line' : ' lines') + ', nothing else, no surrounding array, no Markdown. Keep texts very short (English). Example line:'
      }));
      lines.push(head5 + '"stops":[' + stopExample + ']}');
      lines.push(L({ de: 'Regeln: "title", "idea", "why", "transport", "risks" zuerst, dann "stops". ', en: 'Rules: "title", "idea", "why", "transport", "risks" first, then "stops". ' }) + range.replace(L({ de: 'Etwa', en: 'About' }), L({ de: 'Etwa', en: 'About' })).replace(/Stopps \(/, 'Stopps pro Variante (').replace(/stops \(/, 'stops per variant (') + ' ' + stopRules + vehRules);
    }
    return lines.join('\n');
  }

  /** The prompt to rework one variant, with the app's own numbers as feedback. */
  function buildRefinePrompt(form, variant, issues, feedback, opts) {
    const o = opts || {};
    const lang = o.lang === 'en' ? 'en' : 'de';
    const base = buildPlanPrompt(form, { ...o, current: null }).replace(/(Schreib jede Variante|Write each variant)[^\n]*\n/, '');
    const head = lang === 'de'
      ? '\n\n## Überarbeiten\nDu hattest diese Variante vorgeschlagen:\n'
      : '\n\n## Rework\nYou proposed this variant:\n';
    const plain = { title: variant.title, idea: variant.idea, stops: variant.stops.map(s => ({ name: s.name, country: s.country, nights: s.nights, offbeat: s.offbeat, fixedDate: s.fixedDate })) };
    const check = (lang === 'de' ? 'Die Rechenlogik der App sagt dazu:\n' : 'The app’s calculation says:\n') + (issues.length ? issues.map(i => '- ' + i).join('\n') : (lang === 'de' ? '- keine Probleme gefunden' : '- no problems found'));
    const wish = feedback ? (lang === 'de' ? '\nWunsch der reisenden Person: ' : '\nThe traveler asks: ') + str(feedback, 600) : '';
    const fmt = lang === 'de'
      ? '\nÜberarbeite NUR diese eine Variante, behebe die Punkte und erfülle den Wunsch. Antworte mit genau EINER Zeile: dem JSON-Objekt der Variante mit denselben Feldern wie oben.'
      : '\nRework ONLY this one variant, fix the points and meet the request. Reply with exactly ONE line: the variant’s JSON object with the same fields as above.';
    return base + head + JSON.stringify(plain) + '\n' + check + wish + fmt;
  }

  const pairOf = v => (Array.isArray(v) && v.length === 2 && v.every(x => Number.isFinite(Number(x)) && Number(x) >= 0) ? [Math.min(+v[0], +v[1]), Math.max(+v[0], +v[1])].map(x => Math.round(x)) : null);
  function cleanTransfer(t) {
    if (!t || typeof t !== 'object') return null;
    const mode = str(t.mode, 12).toLowerCase(), hours = Number(t.h ?? t.hours), eur = pairOf(t.eur) || (mode === 'drive' ? [0, 0] : null);
    if (!mode || !Number.isFinite(hours) || hours <= 0 || !eur) return null;
    const roadKm = Number(t.km);
    return { mode, how: str(t.how, 160), hours: Math.round(hours * 10) / 10, eur, km: Number.isFinite(roadKm) && roadKm > 0 ? Math.round(roadKm) : null };
  }
  function cleanCost(c) {
    if (!c || typeof c !== 'object') return null;
    const bed = pairOf(c.bed), food = pairOf(c.food), local = pairOf(c.local);
    if (!bed || !food || !local) return null;
    const extras = (Array.isArray(c.extras) ? c.extras : []).slice(0, 6)
      .map(x => (Array.isArray(x) ? [str(x[0], 60), Number(x[1])] : x && typeof x === 'object' ? [str(x.what || x.name, 60), Number(x.eur)] : null))
      .filter(x => x && x[0] && Number.isFinite(x[1]) && x[1] > 0).map(x => [x[0], Math.round(Math.min(5000, x[1]))]);
    const camp = pairOf(c.camp), fuel = Number(c.fuel);
    return { bed, food, local, extras, ...(camp ? { camp } : {}), ...(str(c.campName, 80) ? { campName: str(c.campName, 80) } : {}), ...(Number.isFinite(fuel) && fuel > 0 && fuel < 5 ? { fuel: Math.round(fuel * 100) / 100 } : {}) };
  }
  function cleanVolunteer(v) {
    if (!v || typeof v !== 'object') return null;
    const kind = str(v.kind, 60);
    if (!kind) return null;
    return { kind, hours: int(v.h ?? v.hours, 0, 60), note: str(v.note, 160), meals: v.meals === true };
  }
  function cleanStop(s) {
    if (!s || typeof s !== 'object') return null;
    const name = str(s.name, 120);
    if (!name) return null;
    const cc = typeof s.country === 'string' && /^[A-Za-z]{2}$/.test(s.country.trim()) ? s.country.trim().toUpperCase() : '';
    return {
      name, country: cc, lat: coord(s.lat, 90), lon: coord(s.lon, 180),
      nights: int(s.nights, 0, 180) ?? 2, why: str(s.why, 280), offbeat: s.offbeat === true,
      climate: str(s.climate, 100), climateFit: int(s.climateFit, 1, 5), event: str(s.event, 160),
      fixedDate: C.validDate(s.fixedDate) ? s.fixedDate : null,
      transfer: cleanTransfer(s.transfer), cost: cleanCost(s.cost), volunteer: cleanVolunteer(s.volunteer)
    };
  }
  /** Clean one variant from Claude's answer. Returns null when nothing usable is left. */
  function cleanVariant(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const stops = (Array.isArray(raw.stops) ? raw.stops : []).slice(0, 90).map(cleanStop).filter(Boolean);
    const route = (Array.isArray(raw.route) ? raw.route : []).slice(0, 30).map(r => {
      if (!r || typeof r !== 'object' || !str(r.region, 80)) return null;
      const cc = typeof r.country === 'string' && /^[A-Za-z]{2}$/.test(r.country.trim()) ? r.country.trim().toUpperCase() : '';
      return { region: str(r.region, 80), country: cc, weeks: Math.max(0, Math.round((Number(r.weeks) || 0) * 2) / 2), highlights: (Array.isArray(r.highlights) ? r.highlights : []).slice(0, 5).map(h => str(h, 60)).filter(Boolean) };
    }).filter(Boolean);
    if (!stops.length && !route.length) return null;
    return {
      title: str(raw.title, 80) || '–', idea: str(raw.idea, 240), why: str(raw.why, 700), transport: str(raw.transport, 500), risks: str(raw.risks, 500),
      climate: str(raw.climate, 300), safetyNote: str(raw.safety, 400), volunteerNote: typeof raw.volunteer === 'string' ? str(raw.volunteer, 300) : '',
      estimate: pairOf(raw.estimate), route, stops
    };
  }
  function cleanVariants(raw) {
    const list = raw && Array.isArray(raw.variants) ? raw.variants : Array.isArray(raw) ? raw : raw && raw.variant ? [raw.variant] : [];
    return list.slice(0, 3).map(cleanVariant).filter(Boolean);
  }

  /** Put a proposed stop on real coordinates from the place list; fall back to Claude's own. */
  function resolveStop(stop, places) {
    const names = [stop.name, stop.name.split(/\s*[\/(,]\s*/)[0]].map(C.fold).filter((v, i, a) => v && a.indexOf(v) === i);
    let hit = null;
    if (places) {
      for (const n of names) {
        hit = places.find(p => p[5] === n && (!stop.country || p[1] === stop.country));
        if (hit) break;
      }
    }
    const ai = stop.lat !== null && stop.lon !== null ? { lat: stop.lat, lon: stop.lon } : null;
    if (hit && (!ai || C.km({ lat: hit[2], lon: hit[3] }, ai) <= 150)) {
      return { name: stop.name, cc: hit[1], lat: hit[2], lon: hit[3], matched: true };
    }
    if (ai) return { name: stop.name, cc: stop.country || (hit ? hit[1] : ''), lat: ai.lat, lon: ai.lon, custom: true, aiCoords: true, matched: false };
    return null;
  }

  /** Turn a variant into a trip that WornCore can schedule and price. */
  function variantToTrip(variant, form, places, reuse) {
    const t = C.newTrip({ name: variant.title, start: form.start, target: money(form.target), cap: money(form.cap), reserve: money(form.reserve) });
    t.travelers = Math.max(1, Math.min(12, form.travelers | 0 || 1));
    t.style = C.STYLES.includes(form.style) ? form.style : 'hostel';
    const veh = formVehicle(form);
    if (veh) t.vehicle = veh;
    const unresolved = [];
    const map = [];
    variant.stops.forEach((s, i) => {
      const place = resolveStop(s, places);
      if (!place) { unresolved.push(s.name); return; }
      const keep = reuse ? reuse(place) : null;
      const stop = keep ? { ...keep } : { id: C.newId('stop'), fixedArrival: null, dailyOverride: null, lodgingFree: false, bookedLodging: null, note: '' };
      stop.place = keep ? keep.place : { name: place.name, cc: place.cc, lat: place.lat, lon: place.lon, ...(place.custom ? { custom: true } : {}), ...(place.aiCoords ? { aiCoords: true } : {}) };
      stop.nights = s.nights;
      if (s.fixedDate && i > 0) stop.fixedArrival = s.fixedDate;
      if (!keep && s.why) stop.note = s.why.slice(0, 300);
      if (s.cost) stop.ai = { ...s.cost, at: form.start || null };
      if (s.volunteer) stop.volunteer = s.volunteer; else if (!keep) delete stop.volunteer;
      if (s.transfer && t.stops.length) t.legs[C.legKey(t.stops[t.stops.length - 1], stop)] = { mode: 'auto', price: null, booked: false, ai: s.transfer };
      t.stops.push(stop);
      map.push(i);
    });
    const out = money(form.outbound), back = money(form.returnTrip);
    for (const f of t.fixed) {
      if (f.key === 'outbound') f.amount = out;
      if (f.key === 'return') f.amount = back;
    }
    return { trip: t, unresolved, map };
  }

  /** Check a variant: budget, length, pace, climate and off-beat share, plus a score and plain-language issues. */
  function evaluate(variant, form, places, opts) {
    const o = opts || {};
    const { trip, unresolved, map } = variantToTrip(variant, form, places);
    const b = C.budget(trip, { countries: o.countries });
    const sch = b.schedule;
    const legs = sch.items.filter(it => it.leg).map(it => it.leg);
    const transferHours = legs.reduce((n, l) => n + l.hours, 0);
    const days = sch.days;
    const weeks = Math.max(1, (days || 0) / 7);
    const hoursPerWeek = transferHours / weeks;
    const flights = legs.filter(l => l.mode === 'flight').length;
    const fits = variant.stops.map(s => s.climateFit).filter(Number.isFinite);
    const climate = fits.length ? fits.reduce((a, c) => a + c, 0) / fits.length : null;
    const offbeatShare = variant.stops.length ? variant.stops.filter(s => s.offbeat).length / variant.stops.length : 0;
    const requested = int(form.days, 1, 730);
    const target = money(form.target), cap = money(form.cap);
    const [low, high] = b.total;
    let fit;
    if (target === null && cap === null) fit = 'none';
    else if (target !== null && high <= target) fit = 'within';
    else if (cap !== null && low > cap) fit = 'over-cap';
    else if (cap !== null && high > cap) fit = 'risk-cap';
    else fit = 'over-target';
    const pace = PACE[form.pace] || PACE.balanced;
    const parts = {
      budget: { within: 40, 'over-target': 25, 'risk-cap': 12, 'over-cap': 0, none: 30 }[fit],
      climate: climate === null ? 15 : Math.round(climate / 5 * 25),
      experience: Math.round(15 * Math.max(0, 1 - Math.abs(offbeatShare - (OFFBEAT_SHARE[form.offbeat] ?? 0.3)) * 2)),
      pace: Math.round(20 * Math.max(0, Math.min(1, 1 - (hoursPerWeek - pace.hoursPerWeek) / pace.hoursPerWeek)))
    };
    let penalty = 0;
    if (requested && days !== null) penalty += Math.min(15, Math.round(Math.abs(days - requested) / requested * 50));
    const late = sch.notes.filter(n => n.type === 'late');
    penalty += Math.min(15, late.length * 8);
    penalty += Math.min(10, unresolved.length * 5);
    const scoreAt = () => Math.max(0, parts.budget + parts.climate + parts.experience + parts.pace - penalty);
    const lang = o.lang === 'en' ? 'en' : 'de';
    const eur = n => Math.round(n).toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB') + ' EUR';
    const issues = [];
    const D = lang === 'de';
    if (fit === 'over-cap') issues.push(D ? `Kosten ${eur(low)}–${eur(high)} liegen über der Obergrenze von ${eur(cap)}. Um mindestens ${eur(low - cap)} günstiger machen.` : `Cost ${eur(low)}–${eur(high)} is above the cap of ${eur(cap)}. Make it at least ${eur(low - cap)} cheaper.`);
    else if (fit === 'risk-cap') issues.push(D ? `Kosten ${eur(low)}–${eur(high)} können die Obergrenze von ${eur(cap)} reißen. Etwa ${eur(high - cap)} einsparen.` : `Cost ${eur(low)}–${eur(high)} may exceed the cap of ${eur(cap)}. Save about ${eur(high - cap)}.`);
    else if (fit === 'over-target') issues.push(D ? `Kosten ${eur(low)}–${eur(high)} liegen über dem Ziel von ${eur(target)}.` : `Cost ${eur(low)}–${eur(high)} is above the target of ${eur(target)}.`);
    if (requested && days !== null && Math.abs(days - requested) > Math.max(3, requested * 0.08)) issues.push(D ? `Die Route dauert ${days} statt ${requested} Tage.` : `The route takes ${days} instead of ${requested} days.`);
    if (hoursPerWeek > pace.hoursPerWeek * 1.15) issues.push(D ? `Rund ${Math.round(hoursPerWeek)} Stunden Transfer pro Woche, gewünscht sind höchstens etwa ${pace.hoursPerWeek}.` : `About ${Math.round(hoursPerWeek)} hours of transfers per week; the wish is about ${pace.hoursPerWeek} at most.`);
    for (const n of late) issues.push(D ? `Fester Termin am ${n.fixed} wird um ${n.days} Tage verpasst.` : `The fixed date ${n.fixed} is missed by ${n.days} days.`);
    if (unresolved.length) issues.push(D ? `Ohne Koordinaten, nicht eingeplant: ${unresolved.join(', ')}.` : `No coordinates, left out: ${unresolved.join(', ')}.`);
    const vol = variant.stops.filter(s => s.volunteer);
    const maxH = int(form.volHours, 5, 60) || 30;
    const tooLong = vol.filter(s => s.volunteer.hours && s.volunteer.hours > maxH).map(s => s.name);
    if (tooLong.length) issues.push(D ? `Volunteering mit mehr als ${maxH} Stunden pro Woche: ${tooLong.join(', ')}.` : `Volunteering above ${maxH} hours per week: ${tooLong.join(', ')}.`);
    const rejected = sch.items.filter(it => it.leg && it.leg.aiRejected).length + b.perStop.filter(p => p.aiRejected).length;
    if (rejected) issues.push(D ? `${rejected} Preis- oder Zeitangaben von Claude waren unplausibel; dort rechnet die App mit ihrem eigenen Modell.` : `${rejected} price or time figures from Claude were implausible; the app uses its own model there.`);
    const safetyHits = safetyFor(trip.stops.map(s => s.place.cc), o.safety);
    const SW = SAFETY_WORDS[lang];
    for (const h of safetyHits) {
      if (h.level === 'warning') { issues.unshift(D ? `${SW.warning} des Auswärtigen Amts für ${h.name} (Stand ${h.updated}). Diese Route führt in ein Land, vor dessen Bereisung gewarnt wird.` : `German Foreign Office ${SW.warning} for ${h.name} (as of ${h.updated}). This route enters a country with a travel warning.`); penalty += 30; }
      else if (h.level === 'partial') { issues.push(D ? `${SW.partial} für ${h.name} (Stand ${h.updated}): prüfen, ob Orte der Route in den betroffenen Gebieten liegen.` : `${SW.partial} for ${h.name} (as of ${h.updated}): check whether places on the route are in the affected areas.`); penalty += 4; }
      else { issues.push(D ? `${SW[h.level]} für ${h.name} (Stand ${h.updated}).` : `${SW[h.level]} for ${h.name} (as of ${h.updated}).`); penalty += 2; }
    }
    const lowClimate = variant.stops.filter(s => s.climateFit !== null && s.climateFit <= 2).map(s => s.name);
    if (lowClimate.length) issues.push(D ? `Schlechte Reisezeit laut Vorschlag: ${lowClimate.join(', ')}.` : `Poor time to visit according to the proposal: ${lowClimate.join(', ')}.`);
    const score = scoreAt();
    return { safety: safetyHits, map, volunteerStops: vol.length, volunteerSavings: b.volunteerSavings, aiLegs: sch.items.filter(it => it.leg && it.leg.source === 'ai').length, trip, budget: b, days, requested, transferHours: Math.round(transferHours), hoursPerWeek: Math.round(hoursPerWeek), flights, climate, offbeatShare, fit, score, parts, penalty, issues, unresolved };
  }

  /** JSON.parse that forgives what language models typically get wrong: comments, trailing commas, NaN, smart quotes around keys. */
  function parseLoose(raw) {
    try { return JSON.parse(raw); } catch (e) { /* try a repaired copy */ }
    let out = '', inStr = false, esc = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i], nx = raw[i + 1];
      if (inStr) {
        out += ch;
        if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; out += ch; continue; }
      if (ch === '/' && nx === '/') { while (i < raw.length && raw[i] !== '\n') i++; continue; }
      if (ch === '/' && nx === '*') { i += 2; while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++; i++; continue; }
      if (ch === '“' || ch === '”' || ch === '„') { out += '"'; continue; }
      out += ch;
    }
    out = out.replace(/,\s*([}\]])/g, '$1').replace(/:\s*(NaN|undefined|-?Infinity)\b/g, ': null');
    try { return JSON.parse(out); } catch (e) { return undefined; }
  }

  /** Find every complete top-level JSON value in a text, whatever the line breaks, plus the unfinished one at the end. */
  function scanJson(text) {
    const src = String(text || '');
    const values = [];
    let depth = 0, start = -1, inStr = false, esc = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { if (depth > 0) inStr = true; continue; }
      if (ch === '{' || ch === '[') { if (depth === 0) start = i; depth++; }
      else if ((ch === '}' || ch === ']') && depth > 0) {
        depth--;
        if (depth === 0) { const v = parseLoose(src.slice(start, i + 1)); if (v !== undefined) values.push(v); start = -1; }
      }
    }
    return { values, tail: depth > 0 && start >= 0 ? src.slice(start) : '' };
  }
  /** Variants inside any parsed value: one variant, a list, or {"variants": [...]}. */
  function collectVariants(values) {
    const out = [];
    for (const v of values) {
      if (Array.isArray(v)) out.push(...collectVariants(v));
      else if (v && typeof v === 'object') {
        if (Array.isArray(v.variants)) out.push(...collectVariants(v.variants));
        else if (v.variant) out.push(...collectVariants([v.variant]));
        else if (Array.isArray(v.stops) || Array.isArray(v.route)) { const c = cleanVariant(v); if (c) out.push(c); }
      }
    }
    return out;
  }

  /** What can already be read from a variant that is still being written: its texts and every finished stop. */
  function partialVariant(raw) {
    const text = key => { const m = raw.match(new RegExp('"' + key + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.){1,700})"')); if (!m) return ''; try { return JSON.parse('"' + m[1] + '"'); } catch (e) { return m[1]; } };
    const stops = [];
    const at = raw.search(/"stops"\s*:\s*\[/);
    if (at >= 0) {
      const inner = scanJson(raw.slice(raw.indexOf('[', at) + 1));
      for (const v of inner.values) { const st = cleanStop(v); if (st) stops.push(st); }
    }
    return { idea: text('idea'), stops };
  }

  /** Ask Claude to price an existing route: daily costs per place and the transfer into each place. */
  function buildCostPrompt(trip, items, opts) {
    const o = opts || {};
    const lang = o.lang === 'en' ? 'en' : 'de';
    const D = lang === 'de';
    const styleWord = STYLE_WORDS[lang][trip.style] || STYLE_WORDS[lang].hostel;
    const lines = [
      D ? 'Schätze für diese Reiseroute realistische Kosten. Die App rechnet damit ihr Budget und prüft jede Zahl auf Plausibilität.' : 'Estimate realistic costs for this route. The app builds its budget from them and checks every figure for plausibility.',
      (D ? 'Heute ist ' : 'Today is ') + (o.today || '') + '.',
      (D ? 'Reisende: ' : 'Travelers: ') + trip.travelers + ' · ' + (D ? 'Unterkunft: ' : 'Accommodation: ') + styleWord,
      ...(C.cleanVehicle(trip.vehicle) ? [(D ? 'ROADTRIP mit ' : 'ROAD TRIP by ') + VEHICLE_WORDS[lang][C.cleanVehicle(trip.vehicle).kind] + ' (' + VEHICLE_WORDS[lang][C.cleanVehicle(trip.vehicle).fuel] + '), ' + (D ? 'Übernachten ' : 'sleeping ') + VEHICLE_WORDS[lang][C.cleanVehicle(trip.vehicle).sleep] + '. ' + (D ? 'Gib pro Ort zusätzlich "camp" [von, bis] EUR pro Nacht für Fahrzeug und alle Reisenden, "campName" einen konkreten Platz und "fuel" den Kraftstoffpreis pro Liter (bei Strom pro kWh) an; "transfer" mit "mode":"drive", "km" Straßenkilometer, "how" Straßen oder Pässe.' : 'For each place also give "camp" [from, to] EUR per night for the vehicle and all travelers, "campName" a concrete site and "fuel" the fuel price per litre (per kWh for electric); "transfer" with "mode":"drive", "km" road kilometres, "how" roads or passes.')] : []),
      D ? '## Route' : '## Route'
    ];
    items.forEach((it, i) => {
      const s = it.stop;
      lines.push(`${i}. ${s.place.name} (${s.place.cc || '?'}), ${D ? 'Ankunft' : 'arrival'} ${it.arrival || '?'}, ${it.nights} ${D ? 'Nächte' : 'nights'}`);
    });
    lines.push(D ? '## Antwortformat' : '## Reply format');
    lines.push(D ? 'Antworte NUR mit einem JSON-Objekt, ohne weiteren Text:' : 'Reply with ONLY one JSON object, no other text:');
    lines.push('{"stops":[{"i":0,"cost":{"bed":[12,20],"food":[10,16],"local":[5,10],"extras":[["Machu Picchu",160]]},"transfer":null},{"i":1,"cost":{…},"transfer":{"mode":"bus","how":"…","h":7,"eur":[15,25]}}]}');
    lines.push(D
      ? 'Für jeden Ort i: "cost" pro Person in EUR für den Reisemonat (Saison, Feiertage, Events einrechnen): "bed" Unterkunft pro Nacht (bei mehreren Reisenden der Anteil am Zimmer), "food" Essen pro Tag, "local" Nahverkehr und kleine Ausgaben pro Tag, "extras" größere einmalige Ausgaben (Eintritte, Touren, Permits) als [Name, EUR]. "transfer" = die übliche Verbindung vom vorherigen Ort hierher (beim ersten Ort null): "mode" bus, train, flight, ferry, car oder none, "how" Anbieter oder Strecke, "h" Stunden Tür zu Tür, "eur" [von, bis] pro Person. Realistische Preise, keine Wunschwerte.'
      : 'For each place i: "cost" per person in EUR for the travel month (include season, holidays, events): "bed" accommodation per night (for several travelers their share of the room), "food" food per day, "local" local transport and small spending per day, "extras" bigger one-off costs (entry fees, tours, permits) as [name, EUR]. "transfer" = the usual connection from the previous place (null for the first): "mode" bus, train, flight, ferry, car or none, "how" operator or route, "h" door-to-door hours, "eur" [from, to] per person. Realistic prices, not wishful ones.');
    return lines.join('\n');
  }
  /** Read the cost answer: index -> {cost, transfer}. */
  function parseCostAnswer(text) {
    const s = String(text || '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return {};
    let obj;
    try { obj = JSON.parse(s.slice(a, b + 1)); } catch (e) { return {}; }
    const out = {};
    for (const x of Array.isArray(obj && obj.stops) ? obj.stops : []) {
      const i = int(x && x.i, 0, 999);
      if (i === null) continue;
      out[i] = { cost: cleanCost(x.cost), transfer: cleanTransfer(x.transfer) };
    }
    return out;
  }

  /** Read the answer as it streams: finished variants, plus what is readable of the one being written.
   * Works for JSON Lines, pretty-printed objects, a bare array or {"variants": [...]}, with or without Markdown fences. */
  function parseVariantLines(text) {
    const top = scanJson(text);
    const variants = collectVariants(top.values);
    let tail = top.tail;
    const wrapper = tail.match(/^\[\s*|^\{\s*"variants"\s*:\s*\[\s*/);
    if (wrapper) {
      const inner = scanJson(tail.slice(wrapper[0].length));
      variants.push(...collectVariants(inner.values));
      tail = inner.tail;
    }
    const names = [...tail.matchAll(/"name"\s*:\s*"([^"]{1,80})"/g)].map(m => m[1]);
    const title = (tail.match(/"title"\s*:\s*"([^"]{1,80})"/) || [])[1] || '';
    return { variants: variants.slice(0, 3), writing: tail ? { title, names, ...partialVariant(tail) } : null };
  }
  /** Whole answer, any of the shapes above. */
  function parseAnswer(text) { return parseVariantLines(text).variants; }

  /** When even the cheapest variant misses the budget, estimate what volunteering stays (accommodation provided) would save. */
  function volunteerAdvice(evals, form) {
    const list = (evals || []).filter(Boolean);
    if (!list.length || form.volunteer === 'focus') return null;
    const target = money(form.target), cap = money(form.cap);
    const limit = target !== null ? target : cap;
    if (limit === null) return null;
    const best = list.reduce((a, b) => (b.budget.total[0] < a.budget.total[0] ? b : a));
    const [low, high] = best.budget.total;
    if (high <= limit) return null;
    // Lodging per night across the route, as the share a host would cover.
    const nights = best.budget.schedule.items.reduce((n, it) => n + it.nights + it.waitNights, 0);
    if (!nights) return null;
    const lodging = best.budget.categories.lodging;
    const perNight = [lodging[0] / nights, lodging[1] / nights];
    // At most half of the trip as volunteering; stays of 10–21 nights. Trips under two weeks get no advice.
    const days = int(form.days, 1, 730) || best.days || nights;
    if (days < 14) return null;
    const stay = Math.round(Math.min(21, Math.max(10, days * 0.4)));
    const maxSpots = Math.max(1, Math.floor(days * 0.5 / stay));
    const perSpot = [perNight[0] * stay, perNight[1] * stay];
    const gap = [Math.max(0, low - limit), high - limit];
    const mid = (perSpot[0] + perSpot[1]) / 2;
    if (mid < 20) return null; // lodging is already almost free: volunteering would not change much
    const spots = Math.max(1, Math.min(maxSpots, 4, Math.ceil(gap[1] / mid)));
    const saving = [Math.round(perSpot[0] * spots), Math.round(perSpot[1] * spots)];
    return { index: list.indexOf(best), gap: gap.map(Math.round), perSpot: perSpot.map(Math.round), spots, saving, closes: saving[1] >= gap[0], stay, weeks: Math.round(spots * stay / 7), against: target !== null ? 'target' : 'cap', usedAlready: best.volunteerStops };
  }

  /** Ask a fast model to turn an answer that could not be read into the expected JSON Lines. */
  function buildRepairPrompt(raw, opts) {
    const D = !(opts && opts.lang === 'en');
    return [
      D ? 'Der folgende Text ist eine Antwort mit Reiserouten, aber nicht im verlangten Format. Wandle ihn um. Erfinde nichts dazu und lass nichts Wichtiges weg.' : 'The text below is an answer with travel routes, but not in the required format. Convert it. Do not invent anything and do not drop anything important.',
      D ? 'Schreib jede Route als EIN JSON-Objekt auf EINER Zeile (JSON Lines), sonst nichts, kein Markdown. Felder:' : 'Write each route as ONE JSON object on ONE line (JSON Lines), nothing else, no Markdown. Fields:',
      '{"title":"…","idea":"…","why":"…","transport":"…","risks":"…","stops":[{"name":"…","country":"PE","lat":-13.53,"lon":-71.97,"nights":4,"offbeat":false,"climate":"…","climateFit":4,"event":"","fixedDate":null,"transfer":{"mode":"bus","how":"…","h":7,"eur":[15,25]},"cost":{"bed":[12,20],"food":[10,16],"local":[5,10],"extras":[["…",0]]},"volunteer":null}]}',
      D ? 'Fehlt eine Angabe im Text, lass das Feld weg oder setz null.' : 'If a value is missing in the text, leave the field out or use null.',
      '',
      '---',
      String(raw || '').slice(0, 60000)
    ].join('\n');
  }

  // ---------- safety (German Federal Foreign Office open data) ----------
  const SAFETY_WORDS = {
    de: { warning: 'Reisewarnung', partial: 'Teilreisewarnung', situation: 'Sicherheitshinweis', situationPart: 'regionaler Sicherheitshinweis' },
    en: { warning: 'travel warning', partial: 'partial travel warning', situation: 'safety notice', situationPart: 'regional safety notice' }
  };
  const SAFETY_RANK = { warning: 3, partial: 2, situation: 1, situationPart: 1, none: 0 };
  /** Compact lines for the prompt: every country with a warning or notice, with the first words of the current advice. */
  function safetyPrompt(safety, lang) {
    if (!safety || !safety.countries) return null;
    const words = SAFETY_WORDS[lang === 'en' ? 'en' : 'de'];
    const lines = Object.entries(safety.countries)
      .filter(([, c]) => c && c.level && c.level !== 'none')
      .sort((a, b) => SAFETY_RANK[b[1].level] - SAFETY_RANK[a[1].level])
      .map(([cc, c]) => `${cc} ${c.name}: ${words[c.level]}${c.level === 'warning' ? '' : '. ' + str(c.current || c.security || '', 200)}`);
    return { date: String(safety.fetchedAt || '').slice(0, 10), lines };
  }
  /** Countries of a set of stops or regions that carry a warning or notice. */
  function safetyFor(ccs, safety) {
    const out = [];
    if (!safety || !safety.countries) return out;
    for (const cc of [...new Set(ccs.filter(Boolean))]) {
      const c = safety.countries[cc];
      if (c && c.level && c.level !== 'none') out.push({ cc, ...c });
    }
    return out.sort((a, b) => SAFETY_RANK[b.level] - SAFETY_RANK[a.level]);
  }
  /** Stops of a continuation answer: {"stops": [...]} or a bare list. */
  function parseStopsAnswer(text) {
    const top = scanJson(text);
    for (const v of top.values) {
      const list = Array.isArray(v) ? v : v && Array.isArray(v.stops) ? v.stops : null;
      if (list) return list.map(cleanStop).filter(Boolean);
    }
    const t = top.tail;
    if (t) return partialVariant(t).stops;
    return [];
  }

  /** Ask Claude how the current official advice affects the places of a trip, and what to change. */
  function buildSafetyPrompt(stops, hits, opts) {
    const D = !(opts && opts.lang === 'en');
    const W = SAFETY_WORDS[D ? 'de' : 'en'];
    return [
      D ? 'Prüfe eine Reiseroute gegen die aktuellen Reise- und Sicherheitshinweise des Auswärtigen Amts. Bewerte nur auf Grundlage dieser Hinweise und deines Wissens über die Lage der Orte. Übertreibe nicht und verharmlose nicht.' : 'Check a travel route against the current travel and safety advice of the German Federal Foreign Office. Judge only on the basis of this advice and your knowledge of where the places are. Neither exaggerate nor play down.',
      (D ? 'Heute ist ' : 'Today is ') + ((opts && opts.today) || '') + '.',
      D ? '## Route' : '## Route',
      ...stops.map((s, i) => `${i + 1}. ${s.name} (${s.cc || '?'})${s.arrival ? ', ' + s.arrival : ''}, ${s.nights} ${D ? 'Nächte' : 'nights'}`),
      D ? '## Hinweise des Auswärtigen Amts' : '## Advice of the German Federal Foreign Office',
      ...hits.map(h => `- ${h.cc} ${h.name}: ${W[h.level]} (${h.updated}). ${str(h.current || '', 700)} ${str(h.security || '', 900)}`),
      D ? '## Antwortformat' : '## Reply format',
      D ? 'Antworte NUR mit einem JSON-Objekt: {"summary":"zwei Sätze zur Lage für diese Route","stops":[{"name":"Ort wie oben","risk":"high|medium|low|none","advice":"ein Satz"}],"change":"konkreter Vorschlag, wie man die Route anpasst, oder leer"}. Nimm in "stops" nur Orte auf, die von den Hinweisen betroffen sein könnten. "high" = liegt in einem Gebiet mit Reisewarnung oder dringender Abratung, "medium" = in der Nähe oder auf dem Weg dorthin, "low" = nur allgemeine Vorsicht. Texte auf Deutsch, knapp.' : 'Reply with ONLY one JSON object: {"summary":"two sentences on the situation for this route","stops":[{"name":"place as above","risk":"high|medium|low|none","advice":"one sentence"}],"change":"a concrete suggestion how to adjust the route, or empty"}. In "stops" include only places the advice might affect. "high" = in an area with a travel warning or urgent advice against travel, "medium" = nearby or on the way there, "low" = general caution only. Texts in English, short.'
    ].join('\n');
  }
  function parseSafetyAnswer(text) {
    const v = scanJson(text).values.find(x => x && typeof x === 'object' && !Array.isArray(x)) || {};
    return {
      summary: str(v.summary, 600),
      stops: (Array.isArray(v.stops) ? v.stops : []).slice(0, 60).map(x => (x && typeof x === 'object' ? { name: str(x.name, 120), risk: ['high', 'medium', 'low', 'none'].includes(x.risk) ? x.risk : 'low', advice: str(x.advice, 300) } : null)).filter(x => x && x.name),
      change: str(v.change, 800)
    };
  }

  /** How many stops make sense: from length, pace and volunteering. Long trips mean slower travel, so more nights per place. */
  function stopPlan(form) {
    const days = int(form.days, 1, 730) || 30;
    const base = { relaxed: 4, balanced: 3, intense: 2 }[form.pace] || 3;
    const slow = days <= 14 ? 1 : days <= 45 ? 1.15 : days <= 120 ? 1.4 : 1.7;
    const avg = base * slow;
    const volDays = form.volunteer === 'focus' ? Math.round(days * 0.35) : form.volunteer === 'fit' ? Math.min(21, Math.round(days * 0.2)) : 0;
    const volStops = volDays ? Math.max(1, Math.round(volDays / 21)) : 0;
    const mid = Math.max(2, Math.round((days - volDays) / avg) + volStops);
    let min = Math.max(2, Math.round(mid * 0.8));
    const max = Math.min(80, Math.max(min + 1, Math.round(mid * 1.25)));
    if (min > max - 2) min = Math.max(2, max - 2);
    // Keep one answer short enough to arrive in time: about 75 stops across all variants.
    const variants = Math.max(1, Math.min(3, Math.floor(75 / max)));
    return { min, max, variants, avgNights: Math.round(avg * 10) / 10 };
  }

  const api = { formVehicle, VEHICLE_WORDS, buildSafetyPrompt, parseSafetyAnswer, safetyPrompt, safetyFor, parseStopsAnswer, SAFETY_WORDS, parseLoose, buildRepairPrompt, scanJson, collectVariants, stopPlan, volunteerAdvice, PACE, INTERESTS, dailyBudget, buildPlanPrompt, buildRefinePrompt, cleanVariant, cleanVariants, cleanStop, cleanCost, cleanTransfer, buildCostPrompt, parseCostAnswer, partialVariant, parseVariantLines, parseAnswer, resolveStop, variantToTrip, evaluate };
  g.WornPlan = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
