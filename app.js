{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmt = n => Number(n).toLocaleString('de-DE');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isDark = () => document.documentElement.dataset.theme === 'dark' ||
  (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
const EMPTY = {type: 'FeatureCollection', features: []};
const T0 = '#0b6e69', T1 = '#5cc6b6', ACC = '#ff4a1c', RAD = '#3b6cf6', KID = '#ffb000';
const SCHOOL_HOURS = new Set([7, 8, 12, 13, 14, 15, 16]);

let schools = [], byId = {}, meta = {}, accidents = [], kids = [], map;
let cur = null;          // {s, d}: selected school and its catchment file
let minutes = 10;
const cache = new Map();

/* ---------- helpers ---------- */
async function getJSON(url, onBytes) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ': ' + r.status);
  if (!onBytes || !r.body) return r.json();
  const reader = r.body.getReader(), chunks = [];
  let n = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length; onBytes(value.length);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(all));
}

function countUp(el, to) {
  const from = Number(el.dataset.v || 0);
  el.dataset.v = to;
  if (reduced || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 700;
  const step = now => {
    const k = Math.min(1, (now - t0) / dur), e = 1 - (1 - k) ** 3;
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function miniRing(score) {
  const c = 2 * Math.PI * 19, off = c * (1 - score / 100);
  return `<svg viewBox="0 0 46 46" aria-hidden="true"><circle cx="23" cy="23" r="19" fill="none" stroke="currentColor" stroke-opacity=".12" stroke-width="4"/>` +
    `<circle cx="23" cy="23" r="19" fill="none" stroke="${score >= 80 ? ACC : score >= 50 ? '#ff9a7d' : '#c9c2bc'}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 23 23)"/></svg>`;
}

/* ---------- list view ---------- */
function filtered() {
  const q = $('q').value.trim().toLowerCase(), bez = $('bez').value, art = $('art').value;
  return schools.filter(s => (!bez || s.bezirk === bez) && (!art || s.art === art) &&
    (!q || (s.name + ' ' + s.strasse + ' ' + s.ortsteil + ' ' + s.bezirk).toLowerCase().includes(q)))
    .sort((a, b) => a.rang - b.rang);
}

function renderList() {
  const rows = filtered();
  $('count').textContent = `${rows.length} Schulen`;
  $('list').innerHTML = rows.slice(0, 80).map((s, i) => `
    <li class="s" tabindex="0" data-id="${esc(s.id)}" style="animation-delay:${Math.min(i, 12) * 25}ms">
      <span class="r">${s.rang}</span>
      <span class="n">${esc(s.name)}<span class="m">${esc(s.art)} · ${esc(s.ortsteil)}</span></span>
      <span class="sc">${miniRing(s.score)}<b>${s.score}</b></span>
    </li>`).join('');
  if (map?.getLayer('schools')) {
    map.setFilter('schools', ['in', ['get', 'id'], ['literal', rows.map(s => s.id)]]);
  }
}

/* ---------- detail view ---------- */
function statsFor(d, m) {
  const acc = d.acc.filter(([, t]) => t <= m).map(([i]) => accidents[i]);
  return {
    acc,
    sz: acc.filter(a => a.sz && (a.fuss || a.rad)).length,
    schwer: acc.filter(a => a.k <= 2).length,
    kids: d.kids.filter(([, t]) => t <= m).length,
    park: d.park.filter(p => p[6] <= meta.park_min).reduce((n, p) => n + p[2], 0)
  };
}

function renderKpis() {
  const {d} = cur, st = statsFor(d, minutes);
  const defs = [
    ['sz', st.sz, ACC, `Fuß- und Radunfälle mit Verletzten zu Schulwegzeiten (${meta.unfall_jahre[0]}–${meta.unfall_jahre.at(-1)})`],
    ['schwer', st.schwer, '#14110f', 'Unfälle mit Schwerverletzten oder Toten'],
    ['kids', st.kids, KID, `Unfälle mit Kindern an Kreuzungen (Polizei ${meta.polizei_jahr})`],
    ['park', st.park, T0, `Parkplätze im Straßenraum, ${meta.park_min} Gehminuten (Elterntaxi-Zone)`]
  ];
  if (!$('kpis').children.length) {
    $('kpis').innerHTML = defs.map(([k, , c, t]) => `<div class="kpi" style="--c:${c}"><b class="num" id="k_${k}">0</b><span>${esc(t)}</span></div>`).join('');
  }
  defs.forEach(([k, v]) => countUp($('k_' + k), v));

  const hours = Array(24).fill(0);
  st.acc.forEach(a => hours[a.h]++);
  const hmax = Math.max(1, ...hours);
  $('hours').innerHTML = hours.map((n, h) => `<i class="${SCHOOL_HOURS.has(h) ? 'sz' : ''}" style="height:${(100 * n / hmax).toFixed(1)}%" title="${h} Uhr: ${n}"></i>`).join('');

  const bins = Array(15).fill(0);
  d.acc.forEach(([i, t]) => { const a = accidents[i]; if (a.fuss || a.rad) bins[Math.min(14, Math.floor(t))]++; });
  const bmax = Math.max(1, ...bins);
  $('ring').innerHTML = bins.map((n, m) => {
    const col = `color-mix(in srgb, ${T0} ${100 - m * 6.5}%, ${T1})`;
    return `<i class="${m >= minutes ? 'off' : ''}" style="height:${(100 * n / bmax).toFixed(1)}%;background:${col}" title="${m}–${m + 1} Min.: ${n} Fuß-/Radunfälle"></i>`;
  }).join('');

  const reachM = Math.round(minutes * 4000 / 60);
  $('reach').textContent = `≈ ${fmt(reachM)} m Fußweg auf dem Fußgängernetz (Kindertempo 4 km/h) – ${fmt(st.acc.length)} Unfälle mit Verletzten im Einzugsgebiet.`;
  $('minsOut').textContent = minutes + ' Min.';
}

function pct(key, v) {
  let lo = 0, eq = 0;
  for (const s of schools) { if (s[key] < v) lo++; else if (s[key] === v) eq++; }
  return Math.round(100 * (lo + eq / 2) / schools.length);
}

async function showSchool(id, fly = true) {
  const s = byId[id];
  if (!s) return;
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  $('listView').hidden = true;
  $('detailView').hidden = false;
  $('panel').classList.add('detail');
  $('panel').scrollTo({top: 0, behavior: reduced ? 'auto' : 'smooth'});
  $('dName').textContent = s.name;
  $('dMeta').textContent = `${s.art} · ${s.traeger === 'privat' ? 'freier Träger' : 'öffentlich'} · ${s.strasse} ${s.hausnr}, ${s.plz} ${s.ortsteil}` + (s.esb ? ` · Einschulbereich ${s.esb}` : '');
  countUp($('dScore'), s.score);
  $('dRank').textContent = `Rang ${s.rang}/${schools.length}`;
  $('gaugeArc').style.strokeDashoffset = 314.16;
  requestAnimationFrame(() => requestAnimationFrame(() => { $('gaugeArc').style.strokeDashoffset = 314.16 * (1 - s.score / 100); }));

  const parts = [['unf_schulzeit_fuss_rad', 'Fuß-/Radunfälle zu Schulwegzeiten'], ['unf_schwer', 'Schwere Unfälle'],
    ['kinder_unf', 'Unfälle mit Kindern'], ['parkplaetze', 'Parkdruck vor dem Schultor']];
  $('bars').innerHTML = parts.map(([k, t]) => `<div class="bar"><span>${esc(t)} <small>· Gewicht ${Math.round(meta.gewichte[k] * 100)} %</small></span><span>${pct(k, s[k])}</span><div class="tr"><em data-w="${pct(k, s[k])}"></em></div></div>`).join('');
  requestAnimationFrame(() => requestAnimationFrame(() => document.querySelectorAll('#bars em').forEach(e => e.style.width = e.dataset.w + '%')));

  map.setFilter('schools-sel', ['==', ['get', 'id'], id]);
  map.setFilter('esb-hl', ['==', ['get', 'esb'], s.esb || '__none__']);
  if (fly) map.flyTo({center: [s.lon, s.lat], zoom: 14.6, pitch: 40, bearing: -12, speed: 0.9, curve: 1.5, essential: true});

  let d = cache.get(id);
  if (!d) { d = await getJSON(`data/schulen/${encodeURIComponent(id)}.json`); cache.set(id, d); }
  if (location.hash.slice(1) !== id) return;
  cur = {s, d};
  $('kpis').innerHTML = '';
  renderKpis();
  const ks = d.kids_street.length;
  $('kidsNote').textContent = `Unfälle mit Kindern: Die Polizei-Liste nennt nur Straßen. ${meta.kinder_unf_verortet} von ${meta.kinder_unf_verortet + meta.kinder_unf_nur_strasse} Fällen (${meta.polizei_jahr}) konnten über Kreuzungen auf dem Fußgängernetz verortet werden.` +
    (ks ? ` Zusätzlich ${ks} Fall/Fälle in erreichbaren Straßen derselben PLZ (ohne genauen Ort, im Index enthalten).` : '');
  drawCatchment(true);
}

function drawCatchment(animate) {
  const {d} = cur;
  map.getSource('iso').setData({type: 'FeatureCollection', features: d.lines.map(([t, c]) => ({type: 'Feature', properties: {t}, geometry: {type: 'LineString', coordinates: c}}))});
  map.getSource('kidsIn').setData({type: 'FeatureCollection', features: d.kids.map(([i, t]) => ({...kids[i], properties: {...kids[i].properties, t}}))});
  map.getSource('accIn').setData({type: 'FeatureCollection', features: d.acc.map(([i, t]) => ({type: 'Feature', geometry: {type: 'Point', coordinates: [accidents[i].lon, accidents[i].lat]}, properties: {...accidents[i], t}}))});
  map.getSource('parkIn').setData({type: 'FeatureCollection', features: d.park.filter(p => p[6] <= meta.park_min).map(p => ({type: 'Feature', geometry: {type: 'Point', coordinates: [p[0], p[1]]}, properties: {n: p[2], str: p[3], geb: p[4], cs: p[5]}}))});
  map.setLayoutProperty('heat', 'visibility', 'none');
  map.setPaintProperty('acc-all', 'circle-opacity', 0.18);
  if (!animate || reduced) return setMinutesFilter(minutes);
  const t0 = performance.now(), dur = 1300;
  const step = now => {
    const k = Math.min(1, (now - t0) / dur);
    setMinutesFilter(minutes * (1 - (1 - k) ** 2));
    if (k < 1 && cur?.d === d) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function setMinutesFilter(m) {
  map.setFilter('iso', ['<=', ['get', 't'], m]);
  map.setFilter('acc-in', ['<=', ['get', 't'], m]);
  map.setFilter('kids-in', ['<=', ['get', 't'], m]);
}

function backToList() {
  cur = null;
  history.replaceState(null, '', location.pathname + location.search);
  $('detailView').hidden = true;
  $('listView').hidden = false;
  $('panel').classList.remove('detail');
  for (const src of ['iso', 'kidsIn', 'accIn', 'parkIn']) map.getSource(src).setData(EMPTY);
  map.setFilter('schools-sel', ['==', ['get', 'id'], '__none__']);
  map.setFilter('esb-hl', ['==', ['get', 'esb'], '__none__']);
  map.setLayoutProperty('heat', 'visibility', 'visible');
  map.setPaintProperty('acc-all', 'circle-opacity', 0.55);
  map.easeTo({pitch: 0, bearing: 0, zoom: Math.min(map.getZoom(), 12), duration: 1200});
  renderList();
}

/* ---------- map ---------- */
async function baseStyle() {
  const url = `https://basemaps.cartocdn.com/gl/${isDark() ? 'dark-matter' : 'positron'}-gl-style/style.json`;
  try {
    return await getJSON(url);
  } catch {
    return {version: 8, sources: {}, layers: [{id: 'bg', type: 'background', paint: {'background-color': isDark() ? '#1b1715' : '#eceae6'}}]};
  }
}

function addLayers(esb, accFc, kidsFc, schoolsFc) {
  const ink = isDark() ? '#f4efea' : '#14110f';
  const firstLabel = map.getStyle().layers.find(l => l.type === 'symbol')?.id;
  map.addSource('esb', {type: 'geojson', data: esb});
  map.addSource('acc', {type: 'geojson', data: accFc});
  map.addSource('schools', {type: 'geojson', data: schoolsFc});
  for (const id of ['iso', 'kidsIn', 'accIn', 'parkIn']) map.addSource(id, {type: 'geojson', data: EMPTY});

  map.addLayer({id: 'esb-line', type: 'line', source: 'esb', paint: {'line-color': ink, 'line-opacity': 0.18, 'line-width': 0.8}}, firstLabel);
  map.addLayer({id: 'esb-hl', type: 'fill', source: 'esb', filter: ['==', ['get', 'esb'], '__none__'],
    paint: {'fill-color': T0, 'fill-opacity': 0.07}}, firstLabel);
  map.addLayer({id: 'heat', type: 'heatmap', source: 'acc', maxzoom: 15,
    filter: ['all', ['==', ['get', 'sz'], 1], ['any', ['==', ['get', 'fuss'], 1], ['==', ['get', 'rad'], 1]]],
    paint: {
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 9, 3, 12, 8, 14, 16],
      'heatmap-weight': 0.5,
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 9, 0.25, 14, 1],
      'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(255,74,28,0)', 0.25, 'rgba(255,154,125,.45)', 0.6, 'rgba(255,74,28,.7)', 1, 'rgba(160,30,0,.85)'],
      'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.75, 15, 0]}}, firstLabel);
  map.addLayer({id: 'iso', type: 'line', source: 'iso', layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': ['interpolate', ['linear'], ['get', 't'], 0, T0, 15, T1],
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, 5], 'line-opacity': 0.9}}, firstLabel);
  map.addLayer({id: 'acc-all', type: 'circle', source: 'acc', minzoom: 13,
    paint: {'circle-radius': 3, 'circle-color': ink, 'circle-opacity': 0.55}});
  map.addLayer({id: 'park-in', type: 'circle', source: 'parkIn',
    paint: {'circle-radius': ['interpolate', ['linear'], ['get', 'n'], 1, 2.5, 20, 7], 'circle-color': T0, 'circle-opacity': 0.35, 'circle-stroke-color': T0, 'circle-stroke-width': 1}});
  map.addLayer({id: 'acc-in', type: 'circle', source: 'accIn',
    paint: {
      'circle-color': ['case', ['==', ['get', 'fuss'], 1], ACC, ['==', ['get', 'rad'], 1], RAD, isDark() ? '#7d746e' : '#9a948f'],
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, ['match', ['get', 'k'], 1, 6, 2, 4.5, 3], 16, ['match', ['get', 'k'], 1, 12, 2, 9, 6]],
      'circle-stroke-width': ['case', ['==', ['get', 'sz'], 1], 1.5, 0.5], 'circle-stroke-color': isDark() ? '#141110' : '#fff', 'circle-opacity': 0.92}});
  map.addLayer({id: 'kids-in', type: 'circle', source: 'kidsIn',
    paint: {'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 6, 16, 12], 'circle-color': KID, 'circle-stroke-color': ink, 'circle-stroke-width': 2}});
  map.addLayer({id: 'schools', type: 'circle', source: 'schools',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['+', 2, ['/', ['get', 'score'], 40]], 15, ['+', 6, ['/', ['get', 'score'], 15]]],
      'circle-color': ['interpolate', ['linear'], ['get', 'score'], 0, isDark() ? '#3a302b' : '#ffffff', 50, '#ffb39f', 100, ACC],
      'circle-stroke-color': ink, 'circle-stroke-width': 1.2}});
  map.addLayer({id: 'schools-sel', type: 'circle', source: 'schools', filter: ['==', ['get', 'id'], '__none__'],
    paint: {'circle-radius': 16, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': ACC, 'circle-stroke-width': 3}});

  if (!reduced) {
    const pulse = now => {
      const k = (now % 1800) / 1800;
      map.setPaintProperty('schools-sel', 'circle-radius', 12 + 18 * k);
      map.setPaintProperty('schools-sel', 'circle-stroke-opacity', 1 - k);
      requestAnimationFrame(pulse);
    };
    requestAnimationFrame(pulse);
  }

  const wd = ['', 'So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const kat = {1: 'tödlich', 2: 'schwer verletzt', 3: 'leicht verletzt', 4: 'Sachschaden', 5: 'Sachschaden', 6: 'Sachschaden'};
  const pop = (e, html) => new maplibregl.Popup({closeButton: false, offset: 10}).setLngLat(e.lngLat).setHTML(html).addTo(map);
  map.on('click', 'acc-in', e => {
    const p = e.features[0].properties;
    const who = [p.fuss ? 'Fußverkehr' : '', p.rad ? 'Radverkehr' : ''].filter(Boolean).join(' und ') || 'ohne Fuß-/Radbeteiligung';
    pop(e, `<b>Unfall, ${esc(kat[p.k])}</b><br>${esc(wd[p.wd])}, ${esc(String(p.m).padStart(2, '0'))}/${esc(p.j)}, ${esc(p.h)} Uhr<br>${esc(who)}${p.sz ? '<br>zur Schulwegzeit' : ''}<br>${esc(p.t)} Gehminuten von der Schule`);
  });
  map.on('click', 'kids-in', e => {
    const p = e.features[0].properties;
    pop(e, `<b>Unfall mit Kind, ${esc(kat[p.k] || '')}</b><br>${esc(p.datum)}, ${esc(p.uhr)} Uhr<br>${esc(p.ort)}<br>${esc(p.t)} Gehminuten von der Schule`);
  });
  map.on('click', 'park-in', e => {
    const p = e.features[0].properties;
    pop(e, `<b>${esc(p.n)} Parkplätze</b><br>${esc(p.str)}${p.geb ? '<br>Gebühr: ' + esc(p.geb) : ''}${p.cs ? '<br>Carsharing-Stellplatz' : ''}`);
  });
  let hover;
  map.on('mousemove', 'schools', e => {
    const p = e.features[0].properties;
    hover?.remove();
    hover = new maplibregl.Popup({closeButton: false, offset: 12}).setLngLat(e.features[0].geometry.coordinates)
      .setHTML(`<b>${esc(p.name)}</b><br>Index ${esc(p.score)} · Rang ${esc(p.rang)}`).addTo(map);
  });
  map.on('mouseleave', 'schools', () => { hover?.remove(); hover = null; });
  map.on('click', 'schools', e => { hover?.remove(); showSchool(e.features[0].properties.id); });
  for (const l of ['schools', 'acc-in', 'kids-in', 'park-in']) {
    map.on('mouseenter', l, () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', l, () => map.getCanvas().style.cursor = '');
  }
}

/* ---------- start ---------- */
async function start() {
  const files = ['meta.json', 'schools.geojson', 'esb.geojson', 'accidents.geojson', 'kids.geojson'];
  let got = 0;
  const approx = 7.3e6;
  const onBytes = n => { got += n; $('loadBar').style.width = Math.min(100, 100 * got / approx) + '%'; $('loadText').textContent = `Lade Daten … ${(got / 1e6).toFixed(1)} MB`; };
  const stylePromise = baseStyle();
  const [m, schoolsFc, esb, accFc, kidsFc] = await Promise.all(files.map(f => getJSON('data/' + f, onBytes)));
  meta = m;
  schools = schoolsFc.features.map(f => ({...f.properties, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1]}));
  schools.forEach(s => byId[s.id] = s);
  accidents = accFc.features.map(f => ({...f.properties, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1]}));
  kids = kidsFc.features;
  minutes = meta.standard_min;
  $('mins').value = minutes;

  const many = schools.filter(s => s.unf_schulzeit_fuss_rad >= 20).length;
  $('finding').innerHTML = `An <b>${many} von ${schools.length}</b> Berliner Schulen gab es ${meta.unfall_jahre[0]}–${meta.unfall_jahre.at(-1)} mindestens 20 Fuß- oder Radunfälle mit Verletzten zu Schulwegzeiten – innerhalb von ${meta.standard_min} Gehminuten auf dem echten Fußwegenetz.`;
  $('mText').innerHTML = `<p>Einzugsgebiet = alle Wege, die ein Kind (4 km/h) in der gewählten Zeit auf dem amtlichen Fußgängernetz erreicht – keine Luftlinie. Unfälle und Parkplätze werden dem nächsten Netzknoten zugeordnet.</p>
    <p>Index (0–100) = gewichtete Perzentile im Berlin-Vergleich bei ${meta.standard_min} Gehminuten: Fuß-/Radunfälle werktags 7–9 und 12–17 Uhr (40 %), schwere/tödliche Unfälle (20 %), Unfälle mit Kindern laut Polizei (20 %), Parkplätze in ${meta.park_min} Gehminuten als Hinweis auf Elterntaxi-Verkehr und Platz für eine Schulstraße (20 %). Schulferien sind nicht herausgerechnet.</p>`;
  const bez = [...new Set(schools.map(s => s.bezirk))].sort(), art = [...new Set(schools.map(s => s.art))].sort();
  $('bez').insertAdjacentHTML('beforeend', bez.map(b => `<option>${esc(b)}</option>`).join(''));
  $('art').insertAdjacentHTML('beforeend', art.map(a => `<option>${esc(a)}</option>`).join(''));
  renderList();

  map = new maplibregl.Map({container: 'map', style: await stylePromise, center: [13.39, 52.51], zoom: 9.4,
    attributionControl: {compact: true, customAttribution: 'Daten: Geoportal Berlin, Polizei Berlin, Unfallatlas'}});
  map.addControl(new maplibregl.NavigationControl({visualizePitch: true}), 'top-right');
  await new Promise(r => map.once('load', r));
  addLayers(esb, accFc, kidsFc, schoolsFc);
  renderList();
  $('loading').classList.add('done');
  setTimeout(() => $('loading').remove(), 600);
  const id = decodeURIComponent(location.hash.slice(1));
  if (byId[id]) showSchool(id);
  else map.easeTo({zoom: innerWidth < 820 ? 9.8 : 10.6, center: [13.32, 52.51], duration: reduced ? 0 : 2200});
}

/* ---------- events ---------- */
$('q').addEventListener('input', () => { if (cur) backToList(); renderList(); });
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') { const r = filtered()[0]; if (r) showSchool(r.id); } });
$('bez').addEventListener('change', renderList);
$('art').addEventListener('change', renderList);
$('back').addEventListener('click', backToList);
$('mins').addEventListener('input', e => {
  minutes = Number(e.target.value);
  if (!cur) return;
  setMinutesFilter(minutes);
  renderKpis();
});
$('list').addEventListener('click', e => { const li = e.target.closest('li[data-id]'); if (li) showSchool(li.dataset.id); });
$('list').addEventListener('keydown', e => { const li = e.target.closest('li[data-id]'); if (li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); showSchool(li.dataset.id); } });
$('list').addEventListener('mouseover', e => {
  const li = e.target.closest('li[data-id]');
  if (li && map?.getLayer('schools-sel') && !cur) map.setFilter('schools-sel', ['==', ['get', 'id'], li.dataset.id]);
});
addEventListener('hashchange', () => { const id = decodeURIComponent(location.hash.slice(1)); if (byId[id] && id !== cur?.s.id) showSchool(id); });
addEventListener('claude:export', e => e.detail.setRows('#list', schools.slice().sort((a, b) => a.rang - b.rang).map(s => ({
  Rang: s.rang, Schule: s.name, Schulart: s.art, Bezirk: s.bezirk, Index: s.score,
  'Fuß/Rad-Unfälle Schulwegzeit (10 Min.)': s.unf_schulzeit_fuss_rad, 'Schwere Unfälle': s.unf_schwer,
  'Unfälle mit Kindern': s.kinder_unf, 'Parkplätze (3 Min.)': s.parkplaetze}))));

start().catch(err => { $('loadText').textContent = 'Daten konnten nicht geladen werden: ' + err.message; });
}
