// Helper Overpass avec timeout strict (4s) et bascule automatique sur miroir
async function fetchOverpass(options) {
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
  ];
  for (const url of endpoints) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const r = await fetch(url, { ...options, signal: ctrl.signal });
      clearTimeout(timer);
      if (r.ok) return r;
    } catch (_) {
      clearTimeout(timer);
    }
  }
  throw new Error('Serveurs Overpass temporairement indisponibles.');
}
require('dotenv').config();
const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '2mb' }));

// Cache Edge Vercel (CDN) sur les routes lentes
app.use('/api/geocode', (req, res, next) => {
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  next();
});
app.use('/api/isochrone', (req, res, next) => {
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  next();
});
app.use('/api/config', (req, res, next) => {
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

const CATEGORY_CONFIG = {
  pharmacie: { label: 'Pharmacie', osm: '["amenity"="pharmacy"]', color: '#16A34A' },
  banque: { label: 'Banque / Guichet', osm: '["amenity"="bank"]', color: '#2563EB' },
  supermarche: { label: 'Supermarché / Épicerie', osm: '["shop"~"supermarket|convenience"]', color: '#D97706' },
  boulangerie: { label: 'Boulangerie / Pâtisserie', osm: '["shop"~"bakery|pastry"]', color: '#EA580C' },
  pressing: { label: 'Pressing / Laverie', osm: '["shop"~"dry_cleaning|laundry"]', color: '#0891B2' },
  quincaillerie: { label: 'Quincaillerie / Bricolage', osm: '["shop"~"hardware|doityourself"]', color: '#475569' },
  station: { label: 'Station-service', osm: '["amenity"="fuel"]', color: '#DC2626' },
  cafe: { label: 'Café', osm: '["amenity"="cafe"]', color: '#9333EA' },
  restaurant: { label: 'Restaurant / Snack', osm: '["amenity"~"restaurant|fast_food"]', color: '#E11D48' },
  garage: { label: 'Garage / Mécanique', osm: '["shop"="car_repair"]', color: '#334155' },
  services: { label: 'Services / Commerces', osm: '["shop"~"hardware|dry_cleaning|laundry|car_repair|books"]', color: '#475569' }
};

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function queryOverpass(lat, lng, osmFilter, radius = 4000) {
  const query = `[out:json][timeout:15];(node${osmFilter}(around:${radius},${lat},${lng});way${osmFilter}(around:${radius},${lat},${lng}););out center 20;`;
  const res = await fetchOverpass( { method: 'POST', body: query });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.elements || [])
    .map(el => ({
      id: el.id,
      name: el.tags?.name || el.tags?.brand || null,
      lat: el.lat || el.center?.lat,
      lng: el.lon || el.center?.lon,
      street: el.tags?.['addr:street'] || '',
      website: el.tags?.website || el.tags?.['contact:website'] || ''
    }))
    .filter(p => p.lat && p.lng && p.name);
}

async function evaluateRoute(startLat, startLng, stops) {
  // TomTom Trafic Live si cle configuree
  if (process.env.TOMTOM_API_KEY) {
    try {
      const locations = [[startLat, startLng], ...stops.map(s => [s.lat, s.lng])]
        .map(c => `${c[0]},${c[1]}`).join(':');
      const ttUrl = `https://api.tomtom.com/routing/1/calculateRoute/${locations}/json?traffic=true&travelMode=car&key=${process.env.TOMTOM_API_KEY}`;
      const ttRes = await fetch(ttUrl);
      const ttData = await ttRes.json();
      const route = ttData.routes?.[0];
      if (route) {
        return {
          stops,
          durationSec: route.summary.travelTimeInSeconds,
          durationMin: Math.max(1, Math.round(route.summary.travelTimeInSeconds / 60)),
          trafficDelayMin: Math.round((route.summary.trafficDelayInSeconds || 0) / 60),
          distanceKm: (route.summary.lengthInMeters / 1000).toFixed(1),
          geometry: { type: 'LineString', coordinates: route.legs.flatMap(l => l.points.map(p => [p.longitude, p.latitude])) },
          trafficSource: 'TomTom Trafic Live'
        };
      }
    } catch (_) {}
  }

  // Repli OSRM
  const coords = [[startLng, startLat], ...stops.map(s => [s.lng, s.lat])]
    .map(c => `${c[0]},${c[1]}`).join(';');
  const osrmRes = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`);
  const osrmData = await osrmRes.json();
  const route = osrmData.routes?.[0];
  return {
    stops,
    durationSec: route ? route.duration : 9999,
    durationMin: route ? Math.max(1, Math.round(route.duration / 60)) : 15,
    trafficDelayMin: 0,
    distanceKm: route ? (route.distance / 1000).toFixed(1) : '3.5',
    geometry: route?.geometry || null,
    trafficSource: 'OSRM (sans trafic live)'
  };
}

app.get('/api/status', (req, res) => {
  res.json({
    trafficLive: Boolean(process.env.TOMTOM_API_KEY),
    geminiLive: Boolean(process.env.GEMINI_API_KEY),
    placesLive: Boolean(process.env.GOOGLE_PLACES_API_KEY),
    webcamsLive: Boolean(process.env.WINDY_API_KEY)
  });
});

app.get('/api/geocode', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json([]);
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=ma&q=${encodeURIComponent(q + ', Casablanca')}`;
    const r = await fetch(url, { headers: { 'User-Agent': 'CASAMAP/1.0' } });
    const data = await r.json();
    res.json(data.map(item => ({
      label: item.display_name.split(',').slice(0, 2).join(','),
      lat: parseFloat(item.lat),
      lng: parseFloat(item.lon)
    })));
  } catch (_) {
    res.json([]);
  }
});

app.get('/api/traffic-tile/:z/:x/:y.png', async (req, res) => {
  if (!process.env.TOMTOM_API_KEY) return res.status(204).end();
  const { z, x, y } = req.params;
  try {
    const url = `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/${z}/${x}/${y}.png?key=${process.env.TOMTOM_API_KEY}`;
    const r = await fetch(url);
    if (!r.ok) return res.status(204).end();
    const buf = Buffer.from(await r.arrayBuffer());
    res.set('Content-Type', 'image/png');
    res.send(buf);
  } catch (_) {
    res.status(204).end();
  }
});

app.post('/api/optimize', async (req, res) => {
  try {
    const { startLat, startLng, targets, categories } = req.body;

    // Compatibilite : accepte targets (nouveau champ unique 1 a 4 arrets) ou categories
    let items = Array.isArray(targets) && targets.length > 0
      ? targets.slice(0, 4)
      : (Array.isArray(categories) && categories.length > 0
          ? categories.slice(0, 4).map(k => ({ type: 'category', key: k }))
          : [{ type: 'category', key: 'pharmacie' }]);

    const pools = await Promise.all(
      items.map(async (item) => {
        if (item.type === 'place' && item.lat && item.lng) {
          return {
            catKey: 'place',
            cfg: { label: 'Destination précise', color: '#0284C7' },
            places: [{
              id: 'place-' + item.lat,
              name: item.name || 'Destination',
              lat: Number(item.lat),
              lng: Number(item.lng),
              street: item.street || '',
              website: ''
            }]
          };
        }
        const cfg = CATEGORY_CONFIG[item.key] || CATEGORY_CONFIG.services;
        const places = await queryOverpass(startLat, startLng, cfg.osm);
        places.sort((a, b) => haversineKm(startLat, startLng, a.lat, a.lng) - haversineKm(startLat, startLng, b.lat, b.lng));
        return { catKey: item.key, cfg, places: places.slice(0, 5) };
      })
    );

    const validPools = pools.filter(p => p.places.length > 0);
    if (validPools.length === 0) {
      return res.status(404).json({ error: 'Aucun commerce trouvé dans ce rayon. Essayez un autre quartier.' });
    }

    // Construire 3 combinaisons candidates (plus proche + 2 alternatives pour eviter les bouchons)
    const buildCandidate = (offsetIndex) => {
      const stops = [];
      let curLat = startLat;
      let curLng = startLng;
      validPools.forEach((pool, i) => {
        const sorted = [...pool.places].sort((a, b) => haversineKm(curLat, curLng, a.lat, a.lng) - haversineKm(curLat, curLng, b.lat, b.lng));
        const pick = (i === 0 && sorted[offsetIndex]) ? sorted[offsetIndex] : sorted[0];
        stops.push({ ...pick, categoryKey: pool.catKey, categoryLabel: pool.cfg.label, color: pool.cfg.color });
        curLat = pick.lat;
        curLng = pick.lng;
      });
      return stops;
    };

    const candidates = [buildCandidate(0), buildCandidate(1), buildCandidate(2)];
    const evaluated = await Promise.all(candidates.map(c => evaluateRoute(startLat, startLng, c)));

    // Choisir la boucle la plus rapide en temps reel
    const baseline = evaluated[0];
    evaluated.sort((a, b) => a.durationSec - b.durationSec);
    const best = evaluated[0];
    const savedMin = Math.max(0, Math.round((baseline.durationSec - best.durationSec) / 60));

    let aiSummary = `Boucle retenue (${best.distanceKm} km, ~${best.durationMin} min${best.trafficDelayMin > 0 ? ` dont +${best.trafficDelayMin} min de trafic` : ''})${savedMin > 0 ? ` — ${savedMin} min économisées par rapport aux commerces les plus proches.` : '.'}`;

    if (process.env.GEMINI_API_KEY) {
      try {
        const prompt = `Assistant logistique pro à Casablanca. Résume en 2 phrases sobres pourquoi cette boucle (${best.stops.map(s => s.name).join(' -> ')}) de ${best.distanceKm} km en ${best.durationMin} min (${best.trafficDelayMin} min de retard trafic, ${savedMin} min économisées vs option la plus proche) est optimale. Ton strictement pro.`;
        const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
        });
        const gData = await gRes.json();
        const text = gData.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) aiSummary = text.trim();
      } catch (_) {}
    }

    res.json({
      stops: best.stops,
      geometry: best.geometry,
      baselineGeometry: baseline.geometry,
      baselineDurationMin: baseline.durationMin,
      durationMin: best.durationMin,
      trafficDelayMin: best.trafficDelayMin,
      savedMin,
      distanceKm: best.distanceKm,
      trafficSource: best.trafficSource,
      aiSummary
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur lors du calcul de la tournée.' });
  }
});

app.get('/api/place-photo', async (req, res) => {
  const { name, lat, lng, website } = req.query;

  if (process.env.GOOGLE_PLACES_API_KEY && name) {
    try {
      const searchRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': process.env.GOOGLE_PLACES_API_KEY,
          'X-Goog-FieldMask': 'places.photos'
        },
        body: JSON.stringify({
          textQuery: `${name} Casablanca`,
          locationBias: { circle: { center: { latitude: Number(lat), longitude: Number(lng) }, radius: 500 } }
        })
      });
      const searchData = await searchRes.json();
      const photoName = searchData.places?.[0]?.photos?.[0]?.name;
      if (photoName) {
        const photoUrl = `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=500&key=${process.env.GOOGLE_PLACES_API_KEY}`;
        return res.json({ photoUrl, source: 'Google Maps' });
      }
    } catch (_) {}
  }

  if (website && website.startsWith('http')) {
    try {
      const siteRes = await fetch(website, { signal: AbortSignal.timeout(4000) });
      const html = await siteRes.text();
      const match = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
      if (match && match[1].startsWith('http')) {
        return res.json({ photoUrl: match[1], source: 'Site officiel' });
      }
    } catch (_) {}
  }

  res.json({ photoUrl: null, source: null });
});


// Webcams publiques autour de Casablanca (Windy API v3 - rayon 150 km)
app.get('/api/webcams', async (req, res) => {
  const key = (process.env.WINDY_API_KEY || '').trim();
  if (!key) return res.status(400).json({ error: 'Clé WINDY_API_KEY manquante dans .env' });
  try {
    const url = 'https://api.windy.com/webcams/api/v3/webcams?nearby=33.5731,-7.5898,150&limit=20&include=images,location,player';
    const r = await fetch(url, { headers: { 'x-windy-api-key': key } });
    if (!r.ok) {
      const txt = await r.text();
      return res.status(r.status).json({ error: `Erreur Windy (${r.status}) : ${txt.slice(0, 120)}` });
    }
    const data = await r.json();
    const cams = (data.webcams || []).map(w => ({
      id: w.webcamId,
      title: w.title,
      lat: w.location?.latitude,
      lng: w.location?.longitude,
      preview: w.images?.current?.preview || w.images?.daylight?.preview || null,
      player: w.player?.day || w.player?.live || null
    })).filter(w => w.lat && w.lng);
    res.json({ webcams: cams });
  } catch (err) {
    res.status(500).json({ error: 'Impossible de contacter Windy.' });
  }
});
// Zone accessible en X minutes avec trafic temps reel (TomTom Reachable Range)
app.get('/api/isochrone', async (req, res) => {
  const key = (process.env.TOMTOM_API_KEY || '').trim();
  if (!key) return res.status(400).json({ error: 'Clé TOMTOM_API_KEY requise pour la zone 10 min.' });
  const { lat, lng, minutes = 10 } = req.query;
  try {
    const budgetSec = Math.max(180, Math.min(1800, Number(minutes) * 60));
    const url = `https://api.tomtom.com/routing/1/calculateReachableRange/${lat},${lng}/json?timeBudgetInSec=${budgetSec}&traffic=true&travelMode=car&key=${key}`;
    const r = await fetch(url);
    if (!r.ok) return res.status(r.status).json({ error: 'Erreur TomTom Isochrone.' });
    const data = await r.json();
    const boundary = data.reachableRange?.boundary || [];
    if (!boundary.length) return res.status(404).json({ error: 'Zone introuvable.' });

    const ring = boundary.map(p => [p.longitude, p.latitude]);
    ring.push(ring[0]); // Fermer le polygone GeoJSON
    res.json({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] }
    });
  } catch (_) {
    res.status(500).json({ error: 'Impossible de calculer la zone accessible.' });
  }
});
// Reseau Tramway Casablanca (T1-T4) via Overpass avec Cache Edge 24h
app.get('/api/tramway', async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
  const query = `[out:json][timeout:12];(way["railway"="tram"](33.48,-7.72,33.66,-7.45););out geom;`;
  try {
    const fetcher = typeof fetchOverpass === 'function'
      ? (opts) => fetchOverpass(opts)
      : (opts) => fetch('https://overpass-api.de/api/interpreter', opts);

    const r = await fetcher({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'data=' + encodeURIComponent(query)
    });
    const data = await r.json();
    const features = (data.elements || [])
      .filter(el => el.type === 'way' && Array.isArray(el.geometry))
      .map(el => ({
        type: 'Feature',
        properties: { name: el.tags?.name || 'Tramway Casablanca' },
        geometry: {
          type: 'LineString',
          coordinates: el.geometry.map(pt => [pt.lon, pt.lat])
        }
      }));
    res.json({ type: 'FeatureCollection', features });
  } catch (_) {
    res.status(500).json({ error: 'Impossible de charger le réseau Tramway.' });
  }
});
// --- SERVICE TEMPS REEL : ALERTES ROUTE & CHAT ADHERENTS CASABLANCA ---
const liveState = {
  alerts: [
    { id: 'a1', type: 'jam', icon: '🚗', label: 'Bouchon dense', note: 'Ralentissement Bd Zerktouni vers Twin Center', lat: 33.5888, lng: -7.6324, user: 'Karim_Casa', time: Date.now() - 420000 },
    { id: 'a2', type: 'police', icon: '👮', label: 'Contrôle Police', note: 'Barrage fluide rond-point Corniche', lat: 33.5975, lng: -7.6695, user: 'Youssef_06', time: Date.now() - 240000 },
    { id: 'a3', type: 'works', icon: '🚧', label: 'Travaux voirie', note: 'Voie rétrécie entrée Sidi Maârouf', lat: 33.5332, lng: -7.6402, user: 'Nadia_M', time: Date.now() - 120000 }
  ],
  messages: [
    { id: 'm1', user: 'Système CASAMAP', text: 'Bienvenue sur le Chat Live des conducteurs de Casablanca. Signalez les bouchons et contrôles en 1 clic.', time: Date.now() - 600000 },
    { id: 'm2', user: 'Karim_Casa', text: 'Attention Bd Zerktouni bien chargé en ce moment, passez par Gauthier.', time: Date.now() - 360000 }
  ]
};

app.get('/api/live', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const cutoff = Date.now() - 3 * 60 * 60 * 1000; // Garder 3h d'historique
  liveState.alerts = liveState.alerts.filter(a => a.time > cutoff).slice(-40);
  liveState.messages = liveState.messages.slice(-50);
  res.json(liveState);
});

app.post('/api/live/alert', (req, res) => {
  const { type, icon, label, note, lat, lng, user } = req.body || {};
  if (!lat || !lng || !type) return res.status(400).json({ error: 'Données alerte invalides.' });

  const author = String(user || 'Conducteur Casa').slice(0, 24);
  const alert = {
    id: 'al-' + Date.now(),
    type: String(type),
    icon: String(icon || '⚠️'),
    label: String(label || 'Alerte route'),
    note: String(note || '').slice(0, 120),
    lat: Number(lat),
    lng: Number(lng),
    user: author,
    time: Date.now()
  };
  liveState.alerts.push(alert);

  // Publier automatiquement l'alerte dans le chat des adherents
  liveState.messages.push({
    id: 'msg-' + Date.now(),
    user: author,
    text: `${alert.icon} Signalement : ${alert.label}${alert.note ? ' — ' + alert.note : ''}`,
    time: Date.now()
  });

  res.json({ ok: true, alert });
});

app.post('/api/live/chat', (req, res) => {
  const { user, text, audio, duration } = req.body || {};
  const cleanText = String(text || '').trim().slice(0, 220);
  const validAudio = typeof audio === 'string' && audio.startsWith('data:audio/') && audio.length < 1200000 ? audio : null;
  if (!cleanText && !validAudio) return res.status(400).json({ error: 'Message vide.' });

  const msg = {
    id: 'msg-' + Date.now(),
    user: String(user || 'Conducteur Casa').slice(0, 24),
    text: cleanText || '🎙️ Message vocal',
    audio: validAudio,
    duration: Number(duration) || 0,
    time: Date.now()
  };
  liveState.messages.push(msg);
  if (liveState.messages.length > 35) liveState.messages = liveState.messages.slice(-35);
  res.json({ ok: true, msg });
});
// Rapport Online 100% Gratuit : Meteo Live Casa (Open-Meteo) + Avions Live (OpenSky) + Alertes
app.get('/api/online-report', async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
  const report = {
    weather: { temp: null, wind: null, code: 0 },
    flights: [],
    alertsCount: (typeof liveState !== 'undefined' && liveState.alerts) ? liveState.alerts.length : 0,
    updatedAt: Date.now()
  };

  async function safeJson(url, ms) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      clearTimeout(t);
      return r.ok ? await r.json() : null;
    } catch (_) {
      clearTimeout(t);
      return null;
    }
  }

  const [meteo, sky] = await Promise.all([
    safeJson('https://api.open-meteo.com/v1/forecast?latitude=33.5731&longitude=-7.5898&current=temperature_2m,wind_speed_10m,weather_code', 3200),
    safeJson('https://opensky-network.org/api/states/all?lamin=33.25&lomin=-7.95&lamax=33.75&lomax=-7.25', 3200)
  ]);

  if (meteo && meteo.current) {
    report.weather = {
      temp: Math.round(meteo.current.temperature_2m),
      wind: Math.round(meteo.current.wind_speed_10m),
      code: meteo.current.weather_code
    };
  }

  if (sky && Array.isArray(sky.states)) {
    report.flights = sky.states
      .filter(s => s[5] && s[6])
      .slice(0, 15)
      .map(s => ({
        callsign: (s[1] || 'VOL').trim(),
        lng: s[5],
        lat: s[6],
        alt: Math.round(s[7] || 0),
        heading: Math.round(s[10] || 0)
      }));
  }

  res.json(report);
});
if (require.main === module) {
  app.listen(PORT, () => console.log(`CASAMAP actif sur http://localhost:${PORT}`));
}

module.exports = app;







