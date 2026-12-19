{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dark = () => document.documentElement.dataset.theme === 'dark' ||
  (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);

let schools = [], meta = {}, byId = {}, map, selected = null;

async function load(name) {
  const r = await fetch('data/' + name);
  if (!r.ok) throw new Error(name + ': ' + r.status);
  return r.json();
}

function circle(lon, lat, r, n = 64) {
  const pts = [];
  const dLat = r / 111320, dLon = r / (111320 * Math.cos(lat * Math.PI / 180));
  for (let i = 0; i <= n; i++) {
    const a = 2 * Math.PI * i / n;
    pts.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return {type: 'Feature', geometry: {type: 'Polygon', coordinates: [pts]}, properties: {}};
}

function baseStyle() {
  const flavor = dark() ? 'dark_all' : 'light_all';
  return {
    version: 8,
    sources: {
      base: {type: 'raster', tileSize: 256,
        tiles: ['a', 'b', 'c'].map(s => `https://${s}.basemaps.cartocdn.com/${flavor}/{z}/{x}/{y}.png`),
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende © <a href="https://carto.com/attributions">CARTO</a>'}
    },
    layers: [
      {id: 'bg', type: 'background', paint: {'background-color': dark() ? '#1d1714' : '#f2efe9'}},
      {id: 'base', type: 'raster', source: 'base'}
    ]
  };
}

function fillFilters() {
  const bez = [...new Set(schools.map(s => s.bezirk))].sort();
  const art = [...new Set(schools.map(s => s.art))].sort();
  $('bez').insertAdjacentHTML('beforeend', bez.map(b => `<option>${esc(b)}</option>`).join(''));
  $('art').insertAdjacentHTML('beforeend', art.map(a => `<option>${esc(a)}</option>`).join(''));
}

function renderList() {
  const q = $('q').value.trim().toLowerCase();
  const bez = $('bez').value, art = $('art').value;
  const rows = schools
    .filter(s => (!bez || s.bezirk === bez) && (!art || s.art === art) &&
      (!q || (s.name + ' ' + s.strasse + ' ' + s.ortsteil).toLowerCase().includes(q)))
    .sort((a, b) => a.rang - b.rang);
  $('count').textContent = `${rows.length} von ${schools.length} Schulen` + (rows.length > 100 ? ' – die ersten 100 werden angezeigt' : '');
  $('list').innerHTML = rows.slice(0, 100).map(s => `
    <li class="s" role="option" tabindex="0" data-id="${esc(s.id)}" aria-selected="${s.id === selected}">
      <span class="r">${s.rang}.</span>
      <span class="n">${esc(s.name)}<span class="m">${esc(s.art)} · ${esc(s.ortsteil)}</span></span>
      <span class="sc ${s.score >= 80 ? 'hot' : ''}">${s.score}</span>
    </li>`).join('');
  if (map && map.getSource('schools')) {
    const ids = new Set(rows.map(s => s.id));
    map.setFilter('schools', ['in', ['get', 'id'], ['literal', [...ids]]]);
  }
}

function pct(key, v) {
  const vals = schools.map(s => s[key]);
  const lo = vals.filter(x => x < v).length, eq = vals.filter(x => x === v).length;
  return Math.round(100 * (lo + eq / 2) / vals.length);
}

function showSchool(id, fly = true) {
  const s = byId[id];
  if (!s) return;
  selected = id;
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  $('listView').style.display = 'none';
  $('detailView').classList.add('on');
  $('dName').textContent = s.name;
  $('dMeta').textContent = `${s.art} · ${s.traeger === 'privat' ? 'freier Träger' : 'öffentlich'} · ${s.strasse} ${s.hausnr}, ${s.plz} ${s.ortsteil}` +
    (s.esb ? ` · Einschulbereich ${s.esb}` : '');
  $('dScore').textContent = s.score;
  $('dRank').textContent = `Rang ${s.rang} von ${schools.length}`;
  const yrs = meta.unfall_jahre.length > 1 ? `${meta.unfall_jahre[0]}–${meta.unfall_jahre.at(-1)}` : meta.unfall_jahre[0];
  const kpis = [
    [s.unf_schulzeit_fuss_rad, `Fuß-/Radunfälle mit Verletzten zu Schulzeiten, ${meta.radius_unfall_m} m, ${yrs}`],
    [s.unf_schwer, `Unfälle mit Schwerverletzten oder Toten (alle Zeiten), ${meta.radius_unfall_m} m`],
    [s.pol_kind, `Unfälle mit Kindern in der ${s.strasse} (PLZ ${s.plz}), ${meta.polizei_jahr}`],
    [s.parkplaetze.toLocaleString('de-DE'), `Parkplätze im Straßenraum, ${meta.radius_parken_m} m`]
  ];
  $('dKpis').innerHTML = kpis.map(([v, t]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(t)}</span></div>`).join('');
  const parts = [
    ['unf_schulzeit_fuss_rad', 'Fuß-/Radunfälle zu Schulzeiten'],
    ['unf_schwer', 'Schwere Unfälle'],
    ['pol_kind', 'Unfälle mit Kindern (Straße)'],
    ['parkplaetze', 'Parkdruck / Elterntaxi-Potenzial']
  ];
  $('dBars').innerHTML = parts.map(([k, t]) => {
    const p = pct(k, s[k]);
    return `<div class="bar"><span>${esc(t)} <small>(${Math.round(meta.gewichte[k] * 100)} %)</small></span><span>${p}</span><i><em style="width:${p}%"></em></i></div>`;
  }).join('');
  $('dPol').textContent = `Insgesamt ${s.unf_gesamt} Unfälle mit Verletzten im ${meta.radius_unfall_m}-m-Umkreis (${yrs}), davon ${s.unf_fuss_rad} mit Fuß- oder Radbeteiligung. ` +
    `${s.parkplaetze_gebuehr.toLocaleString('de-DE')} der Parkplätze sind gebührenpflichtig. Balken: Perzentil im Berlin-Vergleich.`;

  const src = map.getSource('focus');
  src.setData({type: 'FeatureCollection', features: [circle(s.lon, s.lat, meta.radius_unfall_m), circle(s.lon, s.lat, meta.radius_parken_m)]});
  map.setFilter('esb-hl', ['==', ['get', 'esb'], s.esb || '__none__']);
  map.setFilter('schools-sel', ['==', ['get', 'id'], id]);
  if (fly) map.flyTo({center: [s.lon, s.lat], zoom: 15.6, essential: true});
}

function backToList() {
  selected = null;
  history.replaceState(null, '', location.pathname + location.search);
  $('detailView').classList.remove('on');
  $('listView').style.display = '';
  map.getSource('focus').setData({type: 'FeatureCollection', features: []});
  map.setFilter('esb-hl', ['==', ['get', 'esb'], '__none__']);
  map.setFilter('schools-sel', ['==', ['get', 'id'], '__none__']);
  renderList();
}

function addLayers(data) {
  map.addSource('esb', {type: 'geojson', data: data.esb});
  map.addSource('parking', {type: 'geojson', data: data.parking});
  map.addSource('acc', {type: 'geojson', data: data.acc});
  map.addSource('schools', {type: 'geojson', data: data.schoolsFc});
  map.addSource('focus', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
  const ink = dark() ? '#f3eeea' : '#111';
  map.addLayer({id: 'esb-line', type: 'line', source: 'esb', paint: {'line-color': ink, 'line-opacity': 0.25, 'line-width': 0.7}});
  map.addLayer({id: 'esb-hl', type: 'fill', source: 'esb', filter: ['==', ['get', 'esb'], '__none__'],
    paint: {'fill-color': '#ff4a1c', 'fill-opacity': 0.08, 'fill-outline-color': '#ff4a1c'}});
  map.addLayer({id: 'focus', type: 'line', source: 'focus', paint: {'line-color': ink, 'line-width': 1.2, 'line-dasharray': [2, 2]}});
  map.addLayer({id: 'parking', type: 'circle', source: 'parking', minzoom: 14,
    paint: {'circle-color': ink, 'circle-opacity': 0.3, 'circle-radius': ['interpolate', ['linear'], ['get', 'n'], 1, 2, 20, 6]}});
  map.addLayer({id: 'acc', type: 'circle', source: 'acc', minzoom: 12,
    paint: {
      'circle-color': ['case', ['==', ['get', 'fuss'], 1], '#ff4a1c', ['==', ['get', 'rad'], 1], '#1f6feb', dark() ? '#8f8580' : '#8a8a8a'],
      'circle-radius': ['match', ['get', 'k'], 1, 9, 2, 6.5, 4],
      'circle-stroke-width': ['case', ['==', ['get', 'sz'], 1], 1.5, 0],
      'circle-stroke-color': ink, 'circle-opacity': 0.85}});
  map.addLayer({id: 'schools', type: 'circle', source: 'schools',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 9],
      'circle-color': ['interpolate', ['linear'], ['get', 'score'], 0, dark() ? '#3a302b' : '#ffffff', 50, '#ffb39f', 100, '#ff4a1c'],
      'circle-stroke-color': ink, 'circle-stroke-width': 1.2}});
  map.addLayer({id: 'schools-sel', type: 'circle', source: 'schools', filter: ['==', ['get', 'id'], '__none__'],
    paint: {'circle-radius': 14, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#ff4a1c', 'circle-stroke-width': 4}});

  const wd = ['', 'So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const kat = {1: 'tödlich', 2: 'schwer verletzt', 3: 'leicht verletzt'};
  map.on('click', 'acc', e => {
    const p = e.features[0].properties;
    const who = [p.fuss ? 'Fußverkehr' : '', p.rad ? 'Radverkehr' : ''].filter(Boolean).join(', ') || 'ohne Fuß-/Radbeteiligung';
    new maplibregl.Popup().setLngLat(e.lngLat).setHTML(
      `<b>Unfall, ${esc(kat[p.k])}</b><br>${esc(wd[p.wd])}, ${esc(String(p.m).padStart(2, '0'))}/${esc(p.j)}, ${esc(p.h)} Uhr<br>${esc(who)}${p.sz ? '<br>zu Schulzeiten' : ''}`).addTo(map);
  });
  map.on('click', 'parking', e => {
    const p = e.features[0].properties;
    new maplibregl.Popup().setLngLat(e.lngLat).setHTML(
      `<b>${esc(p.n)} Parkplätze</b><br>${esc(p.str)}${p.geb ? '<br>Gebühr: ' + esc(p.geb) : ''}${p.cs ? '<br>Carsharing-Stellplatz' : ''}`).addTo(map);
  });
  map.on('click', 'schools', e => showSchool(e.features[0].properties.id));
  for (const l of ['schools', 'acc', 'parking']) {
    map.on('mouseenter', l, () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', l, () => map.getCanvas().style.cursor = '');
  }
}

async function start() {
  map = new maplibregl.Map({container: 'map', style: baseStyle(), center: [13.405, 52.515], zoom: 10.3, attributionControl: {compact: true}});
  map.addControl(new maplibregl.NavigationControl({showCompass: false}), 'top-right');
  const mapReady = new Promise(r => map.once('load', r));
  const names = ['schools.geojson', 'meta.json', 'esb.geojson', 'accidents.geojson', 'parking.geojson'];
  let done = 0;
  const [schoolsFc, m, esb, acc, parking] = await Promise.all(names.map(n => load(n).then(d => {
    $('loading').textContent = `Lade Daten … ${++done} von ${names.length}`;
    return d;
  })));
  meta = m;
  schools = schoolsFc.features.map(f => ({...f.properties, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1]}));
  schools.forEach(s => byId[s.id] = s);
  const hot = schools.filter(s => s.unf_schulzeit_fuss_rad >= 10).length;
  const yrs = `${meta.unfall_jahre[0]}–${meta.unfall_jahre.at(-1)}`;
  $('finding').textContent = `An ${hot} von ${schools.length} Berliner Schulen gab es ${yrs} zehn oder mehr Fuß- und Radunfälle mit Verletzten zu Schulzeiten im ${meta.radius_unfall_m}-m-Umkreis.`;
  $('mText').textContent = `Index = gewichtete Perzentile: Fuß-/Radunfälle mit Verletzten werktags ${meta.schulzeit_stunden[0]}–9 und 12–17 Uhr im ${meta.radius_unfall_m}-m-Umkreis (40 %), schwere/tödliche Unfälle im Umkreis (20 %), Unfälle mit Kindern in der Schulstraße laut Polizei (20 %), Parkplätze im ${meta.radius_parken_m}-m-Umkreis als Hinweis auf Elterntaxi-Verkehr und Platz für eine Schulstraße (20 %). ${schools.length} allgemeinbildende Schulen, ohne berufliche Schulen und Volkshochschulen.`;
  fillFilters();
  renderList();
  const ready = () => {
    addLayers({esb, acc, parking, schoolsFc});
    $('loading').remove();
    const id = decodeURIComponent(location.hash.slice(1));
    if (byId[id]) showSchool(id);
  };
  await mapReady;
  ready();
}

$('q').addEventListener('input', renderList);
$('bez').addEventListener('change', renderList);
$('art').addEventListener('change', renderList);
$('back').addEventListener('click', backToList);
$('list').addEventListener('click', e => { const li = e.target.closest('li[data-id]'); if (li) showSchool(li.dataset.id); });
$('list').addEventListener('keydown', e => { const li = e.target.closest('li[data-id]'); if (li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); showSchool(li.dataset.id); } });
addEventListener('hashchange', () => { const id = decodeURIComponent(location.hash.slice(1)); if (byId[id] && id !== selected) showSchool(id); });
addEventListener('claude:export', e => e.detail.setRows('#list', schools.slice().sort((a, b) => a.rang - b.rang).map(s => ({
  Rang: s.rang, Schule: s.name, Schulart: s.art, Bezirk: s.bezirk, Index: s.score,
  'Fuß/Rad-Unfälle Schulzeit': s.unf_schulzeit_fuss_rad, 'Schwere Unfälle': s.unf_schwer,
  'Unfälle mit Kindern (Straße)': s.pol_kind, Parkplätze: s.parkplaetze}))));

start().catch(err => { $('loading').textContent = 'Daten konnten nicht geladen werden: ' + err.message; });
}
