// Correctif texte arabe (RTL + lettres liees) pour MapLibre GL
try {
  if (typeof maplibregl !== 'undefined' && maplibregl.setRTLTextPlugin) {
    maplibregl.setRTLTextPlugin(
      'https://unpkg.com/@mapbox/mapbox-gl-rtl-text@0.2.3/mapbox-gl-rtl-text.min.js'
    );
  }
} catch (_) {}
let voiceEnabled = true;

function speakText(text) {
  if (!voiceEnabled || !('speechSynthesis' in window) || !text) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'fr-FR';
  utter.rate = 1.02;
  const voices = window.speechSynthesis.getVoices();
  const frVoice = voices.find(v => v.lang && v.lang.toLowerCase().startsWith('fr'));
  if (frVoice) utter.voice = frVoice;
  window.speechSynthesis.speak(utter);
}
let startPoint = { lat: 33.5731, lng: -7.5898 };
let activeMarkers = [];
let startMarker = null;
let trafficVisible = false;
let is3D = false;

const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [startPoint.lng, startPoint.lat],
  zoom: 12.5,
  pitch: 0,
  antialias: true
});

map.addControl(new maplibregl.NavigationControl(), 'top-right');

function setStartMarker(lat, lng, label) {
  startPoint = { lat, lng };
  if (startMarker) startMarker.remove();
  startMarker = new maplibregl.Marker({ color: '#0f172a' })
    .setLngLat([lng, lat])
    .addTo(map);
  document.getElementById('start-coords').textContent = label || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

map.on('load', async () => {
  setStartMarker(startPoint.lat, startPoint.lng, 'Casablanca Centre');

  // Ajouter les vrais batiments 3D OpenStreetMap (fluide, visible au zoom quartier)
  const layers = map.getStyle().layers;
  const labelLayerId = layers.find(l => l.type === 'symbol' && l.layout && l.layout['text-field'])?.id;

  if (map.getSource('openmaptiles')) {
    map.addLayer({
      id: '3d-buildings',
      source: 'openmaptiles',
      'source-layer': 'building',
      type: 'fill-extrusion',
      minzoom: 14,
      paint: {
        'fill-extrusion-color': '#cbd5e1',
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 12],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.72
      }
    }, labelLayerId);
  }

  try {
    const st = await (await fetch('/api/status')).json();
    if (st.trafficLive) {
      document.getElementById('btn-traffic').classList.remove('hidden');
      map.addSource('traffic-tiles', {
        type: 'raster',
        tiles: ['/api/traffic-tile/{z}/{x}/{y}.png'],
        tileSize: 256
      });
      map.addLayer({
        id: 'traffic-layer',
        type: 'raster',
        source: 'traffic-tiles',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.75 }
      }, labelLayerId);
    }
  } catch (_) {}
});

map.on('click', (e) => setStartMarker(e.lngLat.lat, e.lngLat.lng));

// Bouton Vue 2D / 3D
document.getElementById('btn-3d').addEventListener('click', (e) => {
  is3D = !is3D;
  e.target.classList.toggle('active', is3D);
  map.easeTo({
    pitch: is3D ? 55 : 0,
    bearing: is3D ? -15 : 0,
    zoom: is3D ? Math.max(map.getZoom(), 15.2) : map.getZoom(),
    duration: 700
  });
});

document.getElementById('btn-traffic').addEventListener('click', (e) => {
  trafficVisible = !trafficVisible;
  e.target.classList.toggle('active', trafficVisible);
  if (map.getLayer('traffic-layer')) {
    map.setLayoutProperty('traffic-layer', 'visibility', trafficVisible ? 'visible' : 'none');
  }
});

async function runSearch() {
  const q = document.getElementById('search-input').value.trim();
  if (!q) return;
  const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
  const items = await res.json();
  if (items.length === 0) return alert('Quartier ou rue introuvable à Casablanca.');
  const first = items[0];
  setStartMarker(first.lat, first.lng, first.label);
  map.flyTo({ center: [first.lng, first.lat], zoom: 15 });
}

document.getElementById('btn-search').addEventListener('click', runSearch);
document.getElementById('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runSearch();
});

document.getElementById('btn-gps').addEventListener('click', () => {
  if (!navigator.geolocation) return alert('GPS non supporté.');
  navigator.geolocation.getCurrentPosition(pos => {
    setStartMarker(pos.coords.latitude, pos.coords.longitude, 'Ma position GPS');
    map.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 15 });
  }, () => alert('Impossible de récupérer votre position.'));
});

async function openPlacePopup(stop, index) {
  speakText('Direction étape ' + (index + 1) + ' : ' + stop.name + (stop.street ? ', ' + stop.street : '') + '.');
  const popup = new maplibregl.Popup({ offset: 18 })
    .setLngLat([stop.lng, stop.lat])
    .setHTML(`<div class="popup-card"><h3>${index + 1}. ${stop.name}</h3><p>${stop.categoryLabel}${stop.street ? ' • ' + stop.street : ''}</p><p>Vérification photo...</p></div>`)
    .addTo(map);

  try {
    const params = new URLSearchParams({ name: stop.name, lat: stop.lat, lng: stop.lng, website: stop.website || '' });
    const res = await fetch(`/api/place-photo?${params}`);
    const data = await res.json();
    const imgHtml = data.photoUrl ? `<img src="${data.photoUrl}" alt="${stop.name}" />` : '';
    const gmapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lng}`;

    popup.setHTML(`
      <div class="popup-card">
        ${imgHtml}
        <h3>${index + 1}. ${stop.name}</h3>
        <p>${stop.categoryLabel}${stop.street ? ' • ' + stop.street : ''}</p>
        <a href="${gmapsUrl}" target="_blank">Ouvrir l'itinéraire GPS</a>
      </div>
    `);
  } catch (_) {}
}

document.getElementById('btn-optimize').addEventListener('click', async () => {
  const btn = document.getElementById('btn-optimize');
  btn.disabled = true;
  btn.textContent = 'Calcul en cours...';

  if (!window.selectedTargets || window.selectedTargets.length === 0) { btn.disabled = false; btn.textContent = 'Calculer la boucle optimale'; return alert('Ajoutez au moins un commerce ou un point d\'arrivée.'); }

  try {
    const res = await fetch('/api/optimize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startLat: startPoint.lat, startLng: startPoint.lng, targets: window.selectedTargets })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erreur serveur');

    activeMarkers.forEach(m => m.remove());
    activeMarkers = [];
    if (map.getSource('route')) {
      map.removeLayer('route-line');
      map.removeSource('route');
    }

    if (data.geometry) {
      map.addSource('route', { type: 'geojson', data: { type: 'Feature', geometry: data.geometry } });
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#0284C7', 'line-width': 4.5, 'line-opacity': 0.9 }
      });
    }

    const listEl = document.getElementById('stops-list');
    listEl.innerHTML = '';
    const bounds = new maplibregl.LngLatBounds();
    bounds.extend([startPoint.lng, startPoint.lat]);

    data.stops.forEach((stop, idx) => {
      const el = document.createElement('div');
      el.className = 'marker-dot';
      el.style.backgroundColor = stop.color;
      el.textContent = idx + 1;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openPlacePopup(stop, idx);
      });

      const marker = new maplibregl.Marker({ element: el }).setLngLat([stop.lng, stop.lat]).addTo(map);
      activeMarkers.push(marker);
      bounds.extend([stop.lng, stop.lat]);

      const li = document.createElement('li');
      li.className = 'stop-item';
      li.innerHTML = `
        <div class="badge" style="background:${stop.color}">${idx + 1}</div>
        <div class="stop-info">
          <strong>${stop.name}</strong>
          <span>${stop.categoryLabel}</span>
        </div>
      `;
      li.addEventListener('click', () => {
        map.flyTo({ center: [stop.lng, stop.lat], zoom: 16, pitch: is3D ? 55 : 0 });
        openPlacePopup(stop, idx);
      });
      listEl.appendChild(li);
    });

    map.fitBounds(bounds, { padding: 60 });

    document.getElementById('res-time').textContent = `${data.durationMin} min`;
    document.getElementById('res-delay').textContent = data.trafficDelayMin > 0
      ? `Dont +${data.trafficDelayMin} min bouchons`
      : data.trafficSource;
    document.getElementById('res-dist').textContent = `${data.distanceKm} km`;
    document.getElementById('res-summary').textContent = data.aiSummary;
    document.getElementById('results').classList.remove('hidden');

    const gainText = data.savedMin > 0
      ? 'Vous économisez ' + data.savedMin + ' minutes par rapport aux commerces les plus proches. '
      : '';
    const stopsSpeech = data.stops.map((s, i) => 'Étape ' + (i + 1) + ', ' + s.name).join('. ');
    speakText('Boucle optimale calculée. ' + data.durationMin + ' minutes pour ' + data.distanceKm + ' kilomètres. ' + gainText + stopsSpeech + '.');
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Calculer la boucle optimale';
  }
});

// Bouton Webcams publiques (Windy)
document.getElementById('btn-webcams').addEventListener('click', async (e) => {
  webcamsVisible = !webcamsVisible;
  e.target.classList.toggle('active', webcamsVisible);

  webcamMarkers.forEach(m => m.remove());
  webcamMarkers = [];
  if (!webcamsVisible) return;

  try {
    const cams = await (await fetch('/api/webcams')).json();
    if (cams.length === 0) {
      alert('Aucune webcam publique active détectée autour de Casablanca pour le moment.');
      return;
    }
    cams.forEach(cam => {
      const el = document.createElement('div');
      el.className = 'cam-dot';
      el.textContent = 'CAM';
      el.title = cam.title;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const imgHtml = cam.preview ? `<img src="${cam.preview}" alt="${cam.title}" />` : '';
        const linkHtml = cam.player ? `<a href="${cam.player}" target="_blank">Voir le flux Windy</a>` : '';
        new maplibregl.Popup({ offset: 16 })
          .setLngLat([cam.lng, cam.lat])
          .setHTML(`<div class="popup-card">${imgHtml}<h3>${cam.title}</h3><p>Webcam publique • Windy</p>${linkHtml}</div>`)
          .addTo(map);
      });
      const marker = new maplibregl.Marker({ element: el }).setLngLat([cam.lng, cam.lat]).addTo(map);
      webcamMarkers.push(marker);
    });
  } catch (_) {
    alert('Impossible de charger les webcams.');
  }
});

// Autocompletion Point de depart (des 2 caracteres)
const searchInput = document.getElementById('search-input');
const suggestionsEl = document.getElementById('search-suggestions');
let suggestTimer = null;

searchInput.addEventListener('input', () => {
  clearTimeout(suggestTimer);
  const q = searchInput.value.trim();
  if (q.length < 2) {
    suggestionsEl.classList.add('hidden');
    suggestionsEl.innerHTML = '';
    return;
  }

  suggestTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
      const items = await res.json();
      if (!items.length) {
        suggestionsEl.classList.add('hidden');
        return;
      }
      suggestionsEl.innerHTML = '';
      items.forEach(item => {
        const li = document.createElement('li');
        li.textContent = item.label;
        li.addEventListener('click', () => {
          searchInput.value = item.label;
          suggestionsEl.classList.add('hidden');
          setStartMarker(item.lat, item.lng, item.label);
          map.flyTo({ center: [item.lng, item.lat], zoom: 15 });
        });
        suggestionsEl.appendChild(li);
      });
      suggestionsEl.classList.remove('hidden');
    } catch (_) {}
  }, 250);
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-wrapper')) {
    suggestionsEl.classList.add('hidden');
  }
});

// Bouton Webcams publiques (Windy)
(function initWebcamsButton() {
  const btn = document.getElementById('btn-webcams');
  if (!btn) return;
  let camMarkers = [];
  let visible = false;

  btn.addEventListener('click', async () => {
    visible = !visible;
    btn.classList.toggle('active', visible);
    camMarkers.forEach(m => m.remove());
    camMarkers = [];
    if (!visible) return;

    const oldText = btn.textContent;
    btn.textContent = 'Chargement...';
    try {
      const res = await fetch('/api/webcams');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erreur Webcams');

      const cams = data.webcams || [];
      if (cams.length === 0) {
        alert('Aucune webcam publique active trouvée dans un rayon de 150 km autour de Casablanca.');
        visible = false;
        btn.classList.remove('active');
        return;
      }

      const bounds = new maplibregl.LngLatBounds();
      cams.forEach(cam => {
        const el = document.createElement('div');
        el.className = 'cam-dot';
        el.textContent = 'CAM';
        el.title = cam.title;
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const imgHtml = cam.preview ? `<img src="${cam.preview}" alt="${cam.title}" />` : '';
          const linkHtml = cam.player ? `<a href="${cam.player}" target="_blank">Voir le flux Windy</a>` : '';
          new maplibregl.Popup({ offset: 16 })
            .setLngLat([cam.lng, cam.lat])
            .setHTML(`<div class="popup-card">${imgHtml}<h3>${cam.title}</h3><p>Webcam publique • Windy</p>${linkHtml}</div>`)
            .addTo(map);
        });
        const marker = new maplibregl.Marker({ element: el }).setLngLat([cam.lng, cam.lat]).addTo(map);
        camMarkers.push(marker);
        bounds.extend([cam.lng, cam.lat]);
      });

      map.fitBounds(bounds, { padding: 60, maxZoom: 12 });
    } catch (err) {
      alert(err.message);
      visible = false;
      btn.classList.remove('active');
    } finally {
      btn.textContent = oldText;
    }
  });
})();

// Bouton Zone 10 min (Isochrone Trafic Live)
(function initIsochroneButton() {
  const btn = document.getElementById('btn-iso');
  if (!btn) return;
  let active = false;

  btn.addEventListener('click', async () => {
    active = !active;
    btn.classList.toggle('active', active);

    if (map.getLayer('iso-fill')) map.removeLayer('iso-fill');
    if (map.getLayer('iso-outline')) map.removeLayer('iso-outline');
    if (map.getSource('iso-zone')) map.removeSource('iso-zone');
    if (!active) return;

    const oldText = btn.textContent;
    btn.textContent = 'Calcul...';
    try {
      const res = await fetch(`/api/isochrone?lat=${startPoint.lat}&lng=${startPoint.lng}&minutes=10`);
      const geojson = await res.json();
      if (!res.ok) throw new Error(geojson.error || 'Erreur Isochrone');

      map.addSource('iso-zone', { type: 'geojson', data: geojson });
      map.addLayer({
        id: 'iso-fill',
        type: 'fill',
        source: 'iso-zone',
        paint: { 'fill-color': '#0284c7', 'fill-opacity': 0.14 }
      });
      map.addLayer({
        id: 'iso-outline',
        type: 'line',
        source: 'iso-zone',
        paint: { 'line-color': '#0284c7', 'line-width': 2, 'line-opacity': 0.7 }
      });

      const coords = geojson.geometry.coordinates[0];
      const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
      map.fitBounds(bounds, { padding: 40 });
    } catch (err) {
      alert(err.message);
      active = false;
      btn.classList.remove('active');
    } finally {
      btn.textContent = oldText;
    }
  });
})();

// Bouton Voix OFF / ON (avec icone coloree dynamique)
(function initVoiceButton() {
  const btn = document.getElementById('btn-voice');
  if (!btn) return;
  const iconOn = '<svg class="btn-icon-lg" viewBox="0 0 24 24"><polygon points="11,5 6,9 2,9 2,15 6,15 11,19" fill="#38BDF8"/><path d="M15.5 8.5a5 5 0 0 1 0 7" stroke="#22C55E" stroke-width="2.2" stroke-linecap="round" fill="none"/><path d="M19 5a10 10 0 0 1 0 14" stroke="#22C55E" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>';
  const iconOff = '<svg class="btn-icon-lg" viewBox="0 0 24 24"><polygon points="11,5 6,9 2,9 2,15 6,15 11,19" fill="#94A3B8"/><line x1="16" y1="9" x2="22" y2="15" stroke="#EF4444" stroke-width="2.4" stroke-linecap="round"/><line x1="22" y1="9" x2="16" y2="15" stroke="#EF4444" stroke-width="2.4" stroke-linecap="round"/></svg>';

  btn.addEventListener('click', () => {
    voiceEnabled = !voiceEnabled;
    btn.classList.toggle('active', voiceEnabled);
    btn.innerHTML = voiceEnabled ? iconOn + '<span>Voix: ON</span>' : iconOff + '<span>Voix: OFF</span>';
    if (!voiceEnabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    } else if (voiceEnabled) {
      speakText('Guidage vocal activé.');
    }
  });
})();

// Boutons Installer l'app (PWA) & Partager
(function initInstallAndShare() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
  });

  const btnInstall = document.getElementById('btn-install');
  if (btnInstall) {
    btnInstall.addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        await deferredPrompt.userChoice;
        deferredPrompt = null;
      } else {
        alert("Pour installer CASAMAP : utilisez le menu de votre navigateur (⋮ ou Partager) puis 'Ajouter à l'écran d'accueil' ou 'Installer l'application'.");
      }
    });
  }

  const btnShare = document.getElementById('btn-share');
  if (btnShare) {
    btnShare.addEventListener('click', async () => {
      const shareData = {
        title: 'CASAMAP — Tournée Anti-Bouchons',
        text: 'Optimisez vos 4 courses à Casablanca en évitant les bouchons en temps réel.',
        url: window.location.href
      };
      if (navigator.share) {
        try { await navigator.share(shareData); } catch (_) {}
      } else {
        try {
          await navigator.clipboard.writeText(window.location.href);
          const old = btnShare.textContent;
          btnShare.textContent = 'Lien copié !';
          setTimeout(() => { btnShare.textContent = old; }, 2000);
        } catch (_) {
          alert('Lien de partage : ' + window.location.href);
        }
      }
    });
  }
})();


// Barre predictive unique : Point d'arrivee & Commerces (1 a 4 arrets)
(function initDestinationPredictive() {
  const input = document.getElementById('dest-input');
  const sugEl = document.getElementById('dest-suggestions');
  const chipsEl = document.getElementById('selected-stops');
  if (!input || !sugEl || !chipsEl) return;

  window.selectedTargets = [];

  const LOCAL_CATEGORIES = [
    { key: 'pharmacie', label: 'Pharmacie', icon: '➕', keywords: 'pharmacie sante medicament' },
    { key: 'banque', label: 'Banque / Guichet', icon: '🏦', keywords: 'banque guichet gab attijari cih bmce bcp' },
    { key: 'supermarche', label: 'Supermarché / Épicerie', icon: '🛒', keywords: 'supermarche marjane carrefour bim acima epicerie courses' },
    { key: 'boulangerie', label: 'Boulangerie / Pâtisserie', icon: '🥖', keywords: 'boulangerie patisserie pain' },
    { key: 'pressing', label: 'Pressing / Laverie', icon: '👔', keywords: 'pressing laverie nettoyage' },
    { key: 'quincaillerie', label: 'Quincaillerie / Bricolage', icon: '🔧', keywords: 'quincaillerie bricolage droguerie' },
    { key: 'station', label: 'Station-service', icon: '⛽', keywords: 'station essence carburant afriquia shell total' },
    { key: 'cafe', label: 'Café', icon: '☕', keywords: 'cafe coffee' },
    { key: 'restaurant', label: 'Restaurant / Snack', icon: '🍽️', keywords: 'restaurant snack manger fast food' },
    { key: 'garage', label: 'Garage / Mécanique', icon: '🚗', keywords: 'garage mecanicien pneu vidange' }
  ];

  function renderChips() {
    chipsEl.innerHTML = '';
    window.selectedTargets.forEach((t, idx) => {
      const chip = document.createElement('span');
      chip.className = 'stop-chip';
      chip.innerHTML = `${t.icon || '📍'} ${t.label} <button type="button" aria-label="Retirer">&times;</button>`;
      chip.querySelector('button').addEventListener('click', () => {
        window.selectedTargets.splice(idx, 1);
        renderChips();
      });
      chipsEl.appendChild(chip);
    });
  }

  function addTarget(target) {
    if (window.selectedTargets.length >= 4) {
      alert('Maximum 4 arrêts par tournée.');
      return;
    }
    window.selectedTargets.push(target);
    renderChips();
    input.value = '';
    sugEl.classList.add('hidden');
  }

  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) {
      sugEl.classList.add('hidden');
      return;
    }

    timer = setTimeout(async () => {
      const catMatches = LOCAL_CATEGORIES.filter(c =>
        c.label.toLowerCase().includes(q) || c.keywords.includes(q)
      );

      let placeMatches = [];
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
        placeMatches = await res.json();
      } catch (_) {}

      sugEl.innerHTML = '';
      if (!catMatches.length && !placeMatches.length) {
        sugEl.classList.add('hidden');
        return;
      }

      catMatches.forEach(c => {
        const li = document.createElement('li');
        li.innerHTML = `${c.icon} ${c.label} <span class="sug-tag">Commerce</span>`;
        li.addEventListener('click', () => addTarget({ type: 'category', key: c.key, label: c.label, icon: c.icon }));
        sugEl.appendChild(li);
      });

      placeMatches.slice(0, 4).forEach(p => {
        const li = document.createElement('li');
        li.innerHTML = `📍 ${p.label} <span class="sug-tag">Adresse</span>`;
        li.addEventListener('click', () => addTarget({ type: 'place', name: p.label, label: p.label, lat: p.lat, lng: p.lng, icon: '📍' }));
        sugEl.appendChild(li);
      });

      sugEl.classList.remove('hidden');
    }, 220);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-wrapper')) sugEl.classList.add('hidden');
  });
})();


// Vue 3D Futuriste Amelioree + Reseau Tramway + Axes critiques Casablanca
(function initEnhanced3DAndExtras() {
  // 1. Remplacer le comportement du bouton Vue 3D par la version Haute Definition
  const oldBtn3D = document.getElementById('btn-3d');
  if (oldBtn3D) {
    const btn3D = oldBtn3D.cloneNode(true);
    oldBtn3D.parentNode.replaceChild(btn3D, oldBtn3D);

    let is3D = false;

    function getVectorSourceId() {
      const style = map.getStyle();
      if (!style || !style.sources) return null;
      for (const [id, src] of Object.entries(style.sources)) {
        if (src.type === 'vector') return id;
      }
      return null;
    }

    function ensure3DBuildings() {
      const sourceId = getVectorSourceId();
      if (!sourceId) return;

      if (map.getLayer('casamap-3d-buildings')) return;

      // Trouver la premiere couche de labels pour placer les batiments 3D juste dessous
      const layers = map.getStyle().layers || [];
      const labelLayerId = layers.find(l => l.type === 'symbol' && l.layout && l.layout['text-field'])?.id;

      map.addLayer({
        id: 'casamap-3d-buildings',
        source: sourceId,
        'source-layer': 'building',
        type: 'fill-extrusion',
        minzoom: 13.5,
        paint: {
          'fill-extrusion-color': [
            'interpolate', ['linear'],
            ['coalesce', ['get', 'render_height'], ['get', 'height'], 12],
            0, '#38bdf8', 12, '#f59e0b', 25, '#0ea5e9', 50, '#10b981', 90, '#a855f7'
          ],
          'fill-extrusion-height': [
            'interpolate', ['linear'], ['zoom'],
            13.5, 0,
            14.5, ['coalesce', ['get', 'render_height'], ['get', 'height'], 14]
          ],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
          'fill-extrusion-opacity': 0.88,
          'fill-extrusion-vertical-gradient': true
        }
      }, labelLayerId);
    }

    btn3D.addEventListener('click', () => {
      is3D = !is3D;
      btn3D.classList.toggle('active', is3D);

      if (is3D) {
        ensure3DBuildings();
        if (map.getLayer('casamap-3d-buildings')) {
          map.setLayoutProperty('casamap-3d-buildings', 'visibility', 'visible');
        }
        try {
          map.setLight({ anchor: 'viewport', color: '#e0f2fe', intensity: 0.7, position: [1.5, 210, 35] });
        } catch (_) {}
        map.easeTo({
          pitch: 62,
          bearing: -24,
          zoom: Math.max(map.getZoom(), 15.8),
          duration: 1300
        });
      } else {
        if (map.getLayer('casamap-3d-buildings')) {
          map.setLayoutProperty('casamap-3d-buildings', 'visibility', 'none');
        }
        map.easeTo({ pitch: 0, bearing: 0, duration: 900 });
      }
    });
  }

  // 2. Bouton Tramway Casablanca (T1-T4)
  const btnTram = document.getElementById('btn-tram');
  if (btnTram) {
    let tramActive = false;
    let tramCache = null;

    btnTram.addEventListener('click', async () => {
      tramActive = !tramActive;
      btnTram.classList.toggle('active', tramActive);

      if (!tramActive) {
        if (map.getLayer('tram-glow')) map.setLayoutProperty('tram-glow', 'visibility', 'none');
        if (map.getLayer('tram-line')) map.setLayoutProperty('tram-line', 'visibility', 'none');
        return;
      }

      try {
        if (!tramCache) {
          const r = await fetch('/api/tramway');
          tramCache = await r.json();
        }
        if (!map.getSource('tram-source')) {
          map.addSource('tram-source', { type: 'geojson', data: tramCache });
          map.addLayer({
            id: 'tram-glow',
            type: 'line',
            source: 'tram-source',
            paint: { 'line-color': '#f59e0b', 'line-width': 8, 'line-opacity': 0.28, 'line-blur': 4 }
          });
          map.addLayer({
            id: 'tram-line',
            type: 'line',
            source: 'tram-source',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': '#fbbf24', 'line-width': 3.2, 'line-opacity': 0.95 }
          });
        } else {
          map.setLayoutProperty('tram-glow', 'visibility', 'visible');
          map.setLayoutProperty('tram-line', 'visibility', 'visible');
        }
      } catch (_) {
        tramActive = false;
        btnTram.classList.remove('active');
        alert('Réseau Tramway temporairement indisponible.');
      }
    });
  }

  // 3. Clic sur les 5 axes critiques de Casablanca (vol camera fluide)
  document.querySelectorAll('.axe-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const lat = Number(pill.dataset.lat);
      const lng = Number(pill.dataset.lng);
      map.flyTo({
        center: [lng, lat],
        zoom: 15.6,
        pitch: 55,
        bearing: -15,
        duration: 1400
      });
    });
  });
})();
// Base de donnees instantanee (1ere lettre) + Depart GPS + Auto-resolution au clic Calculer
(function initCasaInstantSearch() {
  if (typeof window.searchCasaDB !== 'function') return;

  // --- A. POINT DE DEPART (avec option "Ma localisation actuelle (GPS)") ---
  const startInput = document.getElementById('start-input');
  const startSug = document.getElementById('start-suggestions');

  if (startInput && startSug) {
    function renderStartSuggestions(query) {
      const matches = window.searchCasaDB(query, false);
      startSug.innerHTML = '';

      // Toujours proposer Ma localisation GPS en premier
      const gpsLi = document.createElement('li');
      gpsLi.innerHTML = '🎯 <strong>Ma localisation actuelle (GPS)</strong> <span class="sug-tag">GPS</span>';
      gpsLi.addEventListener('mousedown', (e) => {
        e.preventDefault();
        startSug.classList.add('hidden');
        const gpsBtn = document.getElementById('btn-gps');
        if (gpsBtn) gpsBtn.click();
        startInput.value = 'Ma position actuelle (GPS)';
      });
      startSug.appendChild(gpsLi);

      matches.forEach(p => {
        const li = document.createElement('li');
        li.innerHTML = `📍 ${p.name} <span class="sug-tag">Casablanca</span>`;
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          startInput.value = p.name;
          startSug.classList.add('hidden');
          if (typeof setStartPoint === 'function') {
            setStartPoint(p.lat, p.lng, p.name);
          } else if (typeof startPoint !== 'undefined') {
            startPoint.lat = p.lat;
            startPoint.lng = p.lng;
            if (typeof map !== 'undefined') map.flyTo({ center: [p.lng, p.lat], zoom: 14 });
          }
        });
        startSug.appendChild(li);
      });
      startSug.classList.remove('hidden');
    }

    startInput.addEventListener('focus', () => renderStartSuggestions(startInput.value));
    startInput.addEventListener('input', () => renderStartSuggestions(startInput.value));
  }

  // --- B. POINT D'ARRIVEE / COMMERCES (instantanement des la 1ere lettre) ---
  const oldDest = document.getElementById('dest-input');
  const destSug = document.getElementById('dest-suggestions');
  const chipsEl = document.getElementById('selected-stops');

  if (oldDest && destSug && chipsEl) {
    // Cloner pour remplacer l'ancien ecouteur lent
    const destInput = oldDest.cloneNode(true);
    oldDest.parentNode.replaceChild(destInput, oldDest);
    window.selectedTargets = window.selectedTargets || [];

    function renderChipsNow() {
      chipsEl.innerHTML = '';
      window.selectedTargets.forEach((t, idx) => {
        const chip = document.createElement('span');
        chip.className = 'stop-chip';
        chip.innerHTML = `${t.icon || '📍'} ${t.label} <button type="button" aria-label="Retirer">&times;</button>`;
        chip.querySelector('button').addEventListener('click', () => {
          window.selectedTargets.splice(idx, 1);
          renderChipsNow();
        });
        chipsEl.appendChild(chip);
      });
    }

    function addTargetNow(target) {
      if (window.selectedTargets.length >= 4) {
        alert('Maximum 4 arrêts par tournée.');
        return;
      }
      window.selectedTargets.push(target);
      renderChipsNow();
      destInput.value = '';
      destSug.classList.add('hidden');
    }

    function renderDestSuggestions(query) {
      const matches = window.searchCasaDB(query, true);
      destSug.innerHTML = '';
      matches.forEach(item => {
        const li = document.createElement('li');
        const tag = item.type === 'category' ? 'Commerce' : 'Casablanca';
        li.innerHTML = `${item.icon} ${item.label} <span class="sug-tag">${tag}</span>`;
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          addTargetNow(item);
        });
        destSug.appendChild(li);
      });
      if (matches.length) destSug.classList.remove('hidden');
      else destSug.classList.add('hidden');
    }

    destInput.addEventListener('focus', () => renderDestSuggestions(destInput.value));
    destInput.addEventListener('input', () => renderDestSuggestions(destInput.value));
    destInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && destInput.value.trim()) {
        e.preventDefault();
        const best = window.searchCasaDB(destInput.value, true)[0];
        if (best) addTargetNow(best);
      }
    });

    // --- C. AUTO-RESOLUTION : si l'utilisateur tape "Morocco Mall" et clique direct sur Calculer ---
    const btnOpt = document.getElementById('btn-optimize');
    if (btnOpt) {
      btnOpt.addEventListener('click', () => {
        const typed = destInput.value.trim();
        if (typed && (!window.selectedTargets || window.selectedTargets.length === 0)) {
          const best = window.searchCasaDB(typed, true)[0];
          if (best) {
            addTargetNow(best);
          }
        }
      }, true); // capture = true pour s'executer AVANT la verification de la liste vide
    }
  }
})();
// Mode Helicoptere : Survol 3D cinematique de Casablanca + Trafic Live
(function initHelicopterMode() {
  const btn = document.getElementById('btn-heli');
  const hud = document.getElementById('heli-hud');
  const statusEl = document.getElementById('heli-status');
  const stopBtn = document.getElementById('btn-heli-stop');
  if (!btn || !hud || !statusEl) return;

  const WAYPOINTS = [
    { name: 'Mosquée Hassan II & Corniche', center: [-7.6327, 33.6085], bearing: -35, zoom: 15.6 },
    { name: 'Boulevard d\'Anfa', center: [-7.6480, 33.5915], bearing: 15, zoom: 15.5 },
    { name: 'Twin Center & Bd Zerktouni', center: [-7.6322, 33.5868], bearing: 65, zoom: 15.8 },
    { name: 'Casa Finance City (CFC)', center: [-7.6625, 33.5628], bearing: 120, zoom: 15.6 },
    { name: 'Sidi Maârouf & Technopark', center: [-7.6410, 33.5310], bearing: 185, zoom: 15.4 },
    { name: 'Rocade & Roches Noires', center: [-7.5900, 33.5620], bearing: 250, zoom: 15.2 },
    { name: 'Centre-Ville & Place Mohammed V', center: [-7.6188, 33.5898], bearing: 320, zoom: 15.7 }
  ];

  let flying = false;
  let stepIndex = 0;
  let flightTimer = null;

  function stopFlight() {
    if (!flying) return;
    flying = false;
    clearTimeout(flightTimer);
    btn.classList.remove('active');
    hud.classList.add('hidden');
    if (typeof map !== 'undefined') map.stop();
  }

  function flyNextStep() {
    if (!flying || typeof map === 'undefined') return;
    const wp = WAYPOINTS[stepIndex % WAYPOINTS.length];
    statusEl.textContent = '🚁 Survol Live : ' + wp.name;

    map.flyTo({
      center: wp.center,
      zoom: wp.zoom,
      pitch: 65,
      bearing: wp.bearing,
      speed: 0.45,
      curve: 1.25,
      essential: true
    });

    stepIndex++;
    flightTimer = setTimeout(flyNextStep, 7500);
  }

  function startFlight() {
    flying = true;
    stepIndex = 0;
    btn.classList.add('active');
    hud.classList.remove('hidden');

    // Activer automatiquement la Vue 3D et le Trafic Live si disponibles
    const btn3d = document.getElementById('btn-3d');
    if (btn3d && !btn3d.classList.contains('active')) btn3d.click();

    const btnTraffic = document.getElementById('btn-traffic');
    if (btnTraffic && !btnTraffic.classList.contains('hidden') && !btnTraffic.classList.contains('active')) {
      btnTraffic.click();
    }

    if (typeof speakText === 'function') {
      speakText('Mode hélicoptère activé. Survol en temps réel de Casablanca.');
    }

    setTimeout(flyNextStep, 400);
  }

  btn.addEventListener('click', () => {
    if (flying) stopFlight();
    else startFlight();
  });

  if (stopBtn) stopBtn.addEventListener('click', stopFlight);

  // Si l'utilisateur touche/deplace la carte manuellement, on arrete le pilote automatique
  if (typeof map !== 'undefined') {
    map.on('dragstart', stopFlight);
    map.on('touchstart', (e) => {
      if (e.points && e.points.length > 0) stopFlight();
    });
  }
})();
// Assets 3D colores de Casablanca + Service Temps Reel (Alertes Route + Chat Adherents)
(function initCasaAssetsAndLive() {
  if (typeof map === 'undefined') return;

  // 1. Assets visuels majeurs de Casablanca (Supermarches, Stations-service, Monuments)
  const CASA_ASSETS = [
    { name: 'Mosquée Hassan II', icon: '🕌', cat: 'landmark', lat: 33.6085, lng: -7.6327 },
    { name: 'Twin Center', icon: '🏙️', cat: 'landmark', lat: 33.5868, lng: -7.6322 },
    { name: 'CFC Tower', icon: '🏢', cat: 'landmark', lat: 33.5628, lng: -7.6625 },
    { name: 'Morocco Mall', icon: '🛍️', cat: 'mall', lat: 33.5759, lng: -7.7064 },
    { name: 'AnfaPlace Mall', icon: '🛍️', cat: 'mall', lat: 33.5983, lng: -7.6657 },
    { name: 'Marjane Californie', icon: '🛒', cat: 'mall', lat: 33.5415, lng: -7.6238 },
    { name: 'Marjane Hay Hassani', icon: '🛒', cat: 'mall', lat: 33.5588, lng: -7.6745 },
    { name: 'Marjane Aïn Sebaâ', icon: '🛒', cat: 'mall', lat: 33.6035, lng: -7.5350 },
    { name: 'Carrefour Sidi Maârouf', icon: '🛒', cat: 'mall', lat: 33.5335, lng: -7.6395 },
    { name: 'Station Afriquia Corniche', icon: '⛽', cat: 'fuel', lat: 33.5938, lng: -7.6710 },
    { name: 'Station Shell Zerktouni', icon: '⛽', cat: 'fuel', lat: 33.5895, lng: -7.6380 },
    { name: 'Station Total Sidi Maârouf', icon: '⛽', cat: 'fuel', lat: 33.5360, lng: -7.6375 },
    { name: 'Station Afriquia Rocade', icon: '⛽', cat: 'fuel', lat: 33.5615, lng: -7.5955 }
  ];

  map.on('load', () => {
    CASA_ASSETS.forEach(a => {
      const el = document.createElement('div');
      el.className = 'casa-asset-pin ' + a.cat;
      el.innerHTML = `${a.icon} <span>${a.name}</span>`;
      el.addEventListener('click', () => {
        map.flyTo({ center: [a.lng, a.lat], zoom: 16.2, pitch: 62, duration: 1100 });
      });
      new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([a.lng, a.lat])
        .addTo(map);
    });
  });

  // 2. Panneau Live / Chat & Alertes Temps Reel
  const btnLive = document.getElementById('btn-live');
  const panel = document.getElementById('live-panel');
  const btnClose = document.getElementById('btn-close-live');
  const pseudoInput = document.getElementById('chat-pseudo');
  const messagesEl = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');

  if (pseudoInput) {
    pseudoInput.value = localStorage.getItem('casamap_pseudo') || ('Casa_' + Math.floor(100 + Math.random() * 899));
    pseudoInput.addEventListener('change', () => {
      localStorage.setItem('casamap_pseudo', pseudoInput.value.trim() || 'Conducteur');
    });
  }

  if (btnLive && panel) {
    btnLive.addEventListener('click', () => {
      const opening = panel.classList.contains('hidden');
      panel.classList.toggle('hidden');
      btnLive.classList.toggle('active', opening);
      if (opening) refreshLiveFeed();
    });
  }
  if (btnClose && panel && btnLive) {
    btnClose.addEventListener('click', () => {
      panel.classList.add('hidden');
      btnLive.classList.remove('active');
    });
  }

  let alertMarkers = [];

  function formatTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  function renderLiveState(data) {
    if (!data) return;

    // Marqueurs d'alertes sur la carte
    alertMarkers.forEach(m => m.remove());
    alertMarkers = [];
    (data.alerts || []).forEach(al => {
      const el = document.createElement('div');
      el.className = 'live-alert-pin';
      el.textContent = al.icon || '⚠️';
      const popup = new maplibregl.Popup({ offset: 18 }).setHTML(
        `<div class="popup-card"><h3>${al.icon} ${al.label}</h3><p>${al.note || 'Signalé en temps réel'}</p><small>Par <b>${al.user}</b> à ${formatTime(al.time)}</small></div>`
      );
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([al.lng, al.lat])
        .setPopup(popup)
        .addTo(map);
      alertMarkers.push(marker);
    });

    // Fil du chat des adherents
    if (messagesEl) {
      messagesEl.innerHTML = '';
      (data.messages || []).forEach(m => {
        const div = document.createElement('div');
        div.className = 'chat-bubble';
        div.innerHTML = `<small>${formatTime(m.time)}</small><strong>${m.user}</strong><br/>${m.text}`;
        messagesEl.appendChild(div);
      });
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  }

  async function refreshLiveFeed() {
    try {
      const r = await fetch('/api/live');
      if (r.ok) renderLiveState(await r.json());
    } catch (_) {}
  }

  // Envoi d'une alerte route en 1 clic (positionnee au centre actuel de la carte)
  document.querySelectorAll('.alert-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const center = map.getCenter();
      const user = (pseudoInput && pseudoInput.value.trim()) || 'Conducteur Casa';
      const note = prompt(`Précision rapide pour "${btn.dataset.label}" (optionnel) :`) || '';
      try {
        await fetch('/api/live/alert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: btn.dataset.type,
            icon: btn.dataset.icon,
            label: btn.dataset.label,
            note,
            lat: center.lat,
            lng: center.lng,
            user
          })
        });
        if (typeof speakText === 'function') speakText('Alerte ' + btn.dataset.label + ' publiée.');
        refreshLiveFeed();
      } catch (_) {}
    });
  });

  // Envoi d'un message dans le chat
  if (chatForm && chatInput) {
    chatForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = chatInput.value.trim();
      if (!text) return;
      const user = (pseudoInput && pseudoInput.value.trim()) || 'Conducteur Casa';
      chatInput.value = '';
      try {
        await fetch('/api/live/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user, text })
        });
        refreshLiveFeed();
      } catch (_) {}
    });
  }

  // Synchronisation automatique toutes les 6 secondes
  refreshLiveFeed();
  setInterval(refreshLiveFeed, 6000);
})();
// Correctif V4 : Liste deroulante garantie sur Point d'arrivee + Auto-validation
(function initCasaDestFixV4() {
  function attach() {
    const destInput = document.getElementById('dest-input');
    const destSug = document.getElementById('dest-suggestions');
    const chipsEl = document.getElementById('selected-stops');
    if (!destInput || !destSug || !chipsEl || typeof window.searchCasaDB !== 'function') return;

    window.selectedTargets = window.selectedTargets || [];

    function renderChipsV4() {
      chipsEl.innerHTML = '';
      window.selectedTargets.forEach((t, idx) => {
        const chip = document.createElement('span');
        chip.className = 'stop-chip';
        chip.innerHTML = `${t.icon || '📍'} ${t.label} <button type="button">&times;</button>`;
        chip.querySelector('button').addEventListener('click', () => {
          window.selectedTargets.splice(idx, 1);
          renderChipsV4();
        });
        chipsEl.appendChild(chip);
      });
    }

    function addTargetV4(item) {
      if (window.selectedTargets.length >= 4) return;
      window.selectedTargets.push(item);
      renderChipsV4();
      destInput.value = '';
      destSug.classList.add('hidden');
    }

    function showList() {
      const matches = window.searchCasaDB(destInput.value, true);
      destSug.innerHTML = '';
      matches.forEach(item => {
        const li = document.createElement('li');
        const tag = item.type === 'category' ? 'Commerce' : 'Quartier / Lieu';
        li.innerHTML = `${item.icon} ${item.label} <span class="sug-tag">${tag}</span>`;
        li.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          addTargetV4(item);
        });
        destSug.appendChild(li);
      });
      destSug.classList.toggle('hidden', matches.length === 0);
    }

    destInput.addEventListener('focus', showList);
    destInput.addEventListener('click', showList);
    destInput.addEventListener('input', showList);

    const btnOpt = document.getElementById('btn-optimize');
    if (btnOpt) {
      btnOpt.addEventListener('click', () => {
        const val = destInput.value.trim();
        if (val && window.selectedTargets.length === 0) {
          const best = window.searchCasaDB(val, true)[0];
          if (best) addTargetV4(best);
        }
      }, true);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
  else attach();
})();
// Correctif V5 : Affichage garanti des boutiques, supermarches, stations et monuments sur la carte
(function renderCasaAssetsNowV5() {
  const CASA_POIS_V5 = [
    { name: 'Mosquée Hassan II', icon: '🕌', cat: 'landmark', lat: 33.6085, lng: -7.6327 },
    { name: 'Twin Center', icon: '🏙️', cat: 'landmark', lat: 33.5868, lng: -7.6322 },
    { name: 'CFC Tower', icon: '🏢', cat: 'landmark', lat: 33.5628, lng: -7.6625 },
    { name: 'Morocco Mall', icon: '🛍️', cat: 'mall', lat: 33.5759, lng: -7.7064 },
    { name: 'AnfaPlace Mall', icon: '🛍️', cat: 'mall', lat: 33.5983, lng: -7.6657 },
    { name: 'Marina Shopping', icon: '🛍️', cat: 'mall', lat: 33.6064, lng: -7.6169 },
    { name: 'Marjane Californie', icon: '🛒', cat: 'mall', lat: 33.5415, lng: -7.6238 },
    { name: 'Marjane Hay Hassani', icon: '🛒', cat: 'mall', lat: 33.5588, lng: -7.6745 },
    { name: 'Marjane Aïn Sebaâ', icon: '🛒', cat: 'mall', lat: 33.6035, lng: -7.5350 },
    { name: 'Carrefour Sidi Maârouf', icon: '🛒', cat: 'mall', lat: 33.5335, lng: -7.6395 },
    { name: 'Afriquia Corniche', icon: '⛽', cat: 'fuel', lat: 33.5938, lng: -7.6710 },
    { name: 'Shell Zerktouni', icon: '⛽', cat: 'fuel', lat: 33.5895, lng: -7.6380 },
    { name: 'Total Sidi Maârouf', icon: '⛽', cat: 'fuel', lat: 33.5360, lng: -7.6375 },
    { name: 'Afriquia Rocade', icon: '⛽', cat: 'fuel', lat: 33.5615, lng: -7.5955 }
  ];

  function injectPins() {
    if (typeof map === 'undefined' || typeof maplibregl === 'undefined') return;
    if (window.__casaAssetsInjectedV5) return;
    window.__casaAssetsInjectedV5 = true;

    CASA_POIS_V5.forEach(a => {
      const el = document.createElement('div');
      el.className = 'casa-asset-pin ' + a.cat;
      el.innerHTML = `${a.icon} <span>${a.name}</span>`;
      el.addEventListener('click', () => {
        map.flyTo({ center: [a.lng, a.lat], zoom: 16.2, pitch: 60, duration: 1000 });
      });
      new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([a.lng, a.lat])
        .addTo(map);
    });
  }

  if (typeof map !== 'undefined') {
    if (map.loaded()) injectPins();
    else map.on('load', injectPins);
  }
  setTimeout(injectPins, 1200);
})();
// UPGRADE PRO V6 : Carte Speciale Cyber 3D / Satellite HD, Rapport Online Temps Reel & Chat Vocal
(function initCasaProV6() {
  if (typeof map === 'undefined') return;

  // --- A. CARTE SPECIALE : CYBER 3D (NEON) / SATELLITE HD / JOUR ---
  const SATELLITE_STYLE = {
    version: 8,
    sources: {
      'esri-sat': {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        attribution: 'Esri World Imagery'
      }
    },
    layers: [{ id: 'esri-sat-layer', type: 'raster', source: 'esri-sat' }]
  };

  function enhanceCyber3D() {
    const style = map.getStyle();
    if (!style || !style.sources) return;
    let vectorSource = null;
    for (const [id, src] of Object.entries(style.sources)) {
      if (src.type === 'vector') { vectorSource = id; break; }
    }
    if (!vectorSource) return;

    if (!map.getLayer('casamap-cyber-3d')) {
      const layers = style.layers || [];
      const labelLayerId = layers.find(l => l.type === 'symbol' && l.layout && l.layout['text-field'])?.id;
      try {
        map.addLayer({
          id: 'casamap-cyber-3d',
          source: vectorSource,
          'source-layer': 'building',
          type: 'fill-extrusion',
          minzoom: 12.5,
          paint: {
            'fill-extrusion-color': [
              'interpolate', ['linear'],
              ['coalesce', ['get', 'render_height'], ['get', 'height'], 12],
              0, '#0f2942',
              15, '#0284c7',
              35, '#10b981',
              70, '#38bdf8',
              110, '#f59e0b'
            ],
            'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 15],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
            'fill-extrusion-opacity': 0.88,
            'fill-extrusion-vertical-gradient': true
          }
        }, labelLayerId);
      } catch (_) {}
    }

    try {
      map.setLight({ anchor: 'viewport', color: '#38bdf8', intensity: 0.75, position: [1.5, 210, 35] });
    } catch (_) {}
  }

  function switchMapStyle(mode) {
    document.querySelectorAll('.style-btn').forEach(b => b.classList.toggle('active', b.dataset.style === mode));
    if (mode === 'cyber') {
      map.setStyle('https://tiles.openfreemap.org/styles/dark');
      map.once('style.load', () => {
        enhanceCyber3D();
        map.easeTo({ pitch: 55, bearing: -18, duration: 900 });
      });
    } else if (mode === 'satellite') {
      map.setStyle(SATELLITE_STYLE);
      map.once('style.load', () => {
        map.easeTo({ pitch: 45, duration: 800 });
      });
    } else {
      map.setStyle('https://tiles.openfreemap.org/styles/liberty');
      map.once('style.load', () => {
        enhanceCyber3D();
        map.easeTo({ pitch: 35, bearing: 0, duration: 800 });
      });
    }
  }

  document.querySelectorAll('.style-btn').forEach(btn => {
    btn.addEventListener('click', () => switchMapStyle(btn.dataset.style));
  });

  // Activer la Carte Speciale Cyber 3D des le demarrage pour l'effet waouh
  setTimeout(() => switchMapStyle('cyber'), 300);

  // --- B. RAPPORT ONLINE TEMPS REEL (METEO CASA + AVIONS LIVE + ALERTES) ---
  let flightMarkers = [];

  async function updateOnlineReport() {
    try {
      const r = await fetch('/api/online-report');
      if (!r.ok) return;
      const data = await r.json();

      const wEl = document.getElementById('hud-weather');
      const fEl = document.getElementById('hud-flights');
      const aEl = document.getElementById('hud-alerts');

      if (wEl && data.weather && data.weather.temp !== null) {
        wEl.textContent = `🌤️ Casa ${data.weather.temp}°C · ${data.weather.wind} km/h`;
      }
      if (fEl) fEl.textContent = `✈️ ${(data.flights || []).length} vols live`;
      if (aEl) aEl.textContent = `🚨 ${data.alertsCount || 0} alertes`;

      // Afficher les avions reels sur la carte de Casablanca
      flightMarkers.forEach(m => m.remove());
      flightMarkers = [];
      (data.flights || []).forEach(fl => {
        const el = document.createElement('div');
        el.className = 'flight-pin';
        el.textContent = '✈️';
        el.style.transform = `rotate(${(fl.heading || 0) - 45}deg)`;
        const pop = new maplibregl.Popup({ offset: 14 }).setHTML(
          `<div class="popup-card"><h3>✈️ Vol ${fl.callsign}</h3><p>Altitude : ${fl.alt} m · Cap : ${fl.heading}°</p><small>Radar temps réel Casablanca</small></div>`
        );
        const mk = new maplibregl.Marker({ element: el }).setLngLat([fl.lng, fl.lat]).setPopup(pop).addTo(map);
        flightMarkers.push(mk);
      });
    } catch (_) {}
  }

  updateOnlineReport();
  setInterval(updateOnlineReport, 25000);

  // --- C. MESSAGES VOCAUX (WHATSAPP) DANS LE CHAT ADHERENTS ---
  const btnMic = document.getElementById('btn-voice-rec');
  const recStatus = document.getElementById('rec-status');
  const recTimer = document.getElementById('rec-timer');
  const pseudoInput = document.getElementById('chat-pseudo');
  const messagesEl = document.getElementById('chat-messages');

  // Enrichir le rendu du chat pour afficher le lecteur audio sur les notes vocales
  async function syncVoiceChatUI() {
    if (!messagesEl) return;
    try {
      const r = await fetch('/api/live');
      if (!r.ok) return;
      const data = await r.json();
      messagesEl.innerHTML = '';
      (data.messages || []).forEach(m => {
        const d = new Date(m.time);
        const t = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const div = document.createElement('div');
        div.className = 'chat-bubble';
        const audioHtml = m.audio ? `<audio class="chat-audio" controls src="${m.audio}"></audio>` : '';
        div.innerHTML = `<small>${t}</small><strong>${m.user}</strong><br/>${m.text}${audioHtml}`;
        messagesEl.appendChild(div);
      });
      messagesEl.scrollTop = messagesEl.scrollHeight;
    } catch (_) {}
  }

  if (btnMic && navigator.mediaDevices && window.MediaRecorder) {
    let mediaRecorder = null;
    let chunks = [];
    let recSec = 0;
    let recInterval = null;

    btnMic.addEventListener('click', async () => {
      // Si enregistrement en cours -> arreter et envoyer
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        chunks = [];
        recSec = 0;
        mediaRecorder = new MediaRecorder(stream);

        mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        mediaRecorder.onstop = async () => {
          clearInterval(recInterval);
          btnMic.classList.remove('recording');
          if (recStatus) recStatus.classList.add('hidden');
          stream.getTracks().forEach(t => t.stop());

          const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' });
          const reader = new FileReader();
          reader.onloadend = async () => {
            const user = (pseudoInput && pseudoInput.value.trim()) || 'Conducteur Casa';
            await fetch('/api/live/chat', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                user,
                text: `🎙️ Note vocale (${recSec}s)`,
                audio: reader.result,
                duration: recSec
              })
            });
            syncVoiceChatUI();
          };
          reader.readAsDataURL(blob);
        };

        mediaRecorder.start();
        btnMic.classList.add('recording');
        if (recStatus) recStatus.classList.remove('hidden');
        if (recTimer) recTimer.textContent = '0:00';

        recInterval = setInterval(() => {
          recSec++;
          if (recTimer) recTimer.textContent = `0:${String(recSec).padStart(2, '0')}`;
          if (recSec >= 15 && mediaRecorder.state === 'recording') mediaRecorder.stop();
        }, 1000);
      } catch (_) {
        alert('Autorisez le micro dans votre navigateur pour envoyer un message vocal.');
      }
    });
  }

  // Mettre a jour le chat avec support audio a l'ouverture
  const btnLive = document.getElementById('btn-live');
  if (btnLive) btnLive.addEventListener('click', () => setTimeout(syncVoiceChatUI, 250));
})();
// Menu Clic Droit sur la carte : Point de depart & Point d'arrivee automatiques
(function initMapContextMenuV7() {
  if (typeof map === 'undefined') return;

  const menu = document.createElement('div');
  menu.id = 'map-ctx-menu';
  menu.className = 'map-ctx-menu hidden';
  menu.innerHTML = `
    <div id="map-ctx-coords" class="map-ctx-title">Position sur la carte</div>
    <button type="button" id="ctx-set-start" class="map-ctx-btn start">📍 Définir comme point de départ</button>
    <button type="button" id="ctx-set-dest" class="map-ctx-btn dest">🏁 Définir comme point d'arrivée</button>
  `;
  document.body.appendChild(menu);

  let clickedLngLat = null;
  let customStartMarker = null;
  let customDestMarkers = [];

  function hideMenu() { menu.classList.add('hidden'); }

  function openMenu(e) {
    if (e.originalEvent) e.originalEvent.preventDefault();
    clickedLngLat = e.lngLat;

    const coordsEl = document.getElementById('map-ctx-coords');
    if (coordsEl) {
      coordsEl.textContent = `📌 ${clickedLngLat.lat.toFixed(4)}, ${clickedLngLat.lng.toFixed(4)}`;
    }

    const x = e.originalEvent ? e.originalEvent.clientX : (e.point.x + 365);
    const y = e.originalEvent ? e.originalEvent.clientY : e.point.y;
    menu.style.left = Math.min(x, window.innerWidth - 235) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - 125) + 'px';
    menu.classList.remove('hidden');
  }

  // Clic droit sur PC (et appui long sur mobile)
  map.on('contextmenu', openMenu);
  map.on('click', hideMenu);
  map.on('movestart', hideMenu);
  document.addEventListener('click', (ev) => {
    if (!menu.contains(ev.target)) hideMenu();
  });

  // Action 1 : Point de depart automatique
  document.getElementById('ctx-set-start').addEventListener('click', () => {
    if (!clickedLngLat) return;
    const { lat, lng } = clickedLngLat;
    const label = `Départ carte (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

    const startInput = document.getElementById('start-input');
    if (startInput) startInput.value = label;

    if (typeof setStartPoint === 'function') {
      setStartPoint(lat, lng, label);
    } else {
      if (typeof startPoint !== 'undefined') {
        startPoint.lat = lat;
        startPoint.lng = lng;
      }
      if (customStartMarker) customStartMarker.remove();
      customStartMarker = new maplibregl.Marker({ color: '#10b981' })
        .setLngLat([lng, lat])
        .addTo(map);
    }
    hideMenu();
  });

  // Action 2 : Point d'arrivee automatique
  document.getElementById('ctx-set-dest').addEventListener('click', () => {
    if (!clickedLngLat) return;
    const { lat, lng } = clickedLngLat;
    const label = `Arrivée carte (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

    window.selectedTargets = window.selectedTargets || [];
    if (window.selectedTargets.length >= 4) {
      alert('Maximum 4 arrêts par tournée.');
      hideMenu();
      return;
    }

    window.selectedTargets.push({
      type: 'place',
      name: label,
      label: label,
      lat: lat,
      lng: lng,
      icon: '🏁'
    });

    // Mettre a jour les pastilles (chips) d'arrivee dans le panneau gauche
    const chipsEl = document.getElementById('selected-stops');
    if (chipsEl) {
      chipsEl.innerHTML = '';
      window.selectedTargets.forEach((t, idx) => {
        const chip = document.createElement('span');
        chip.className = 'stop-chip';
        chip.innerHTML = `${t.icon || '📍'} ${t.label} <button type="button">&times;</button>`;
        chip.querySelector('button').addEventListener('click', () => {
          window.selectedTargets.splice(idx, 1);
          chip.remove();
        });
        chipsEl.appendChild(chip);
      });
    }

    const mk = new maplibregl.Marker({ color: '#f59e0b' })
      .setLngLat([lng, lat])
      .addTo(map);
    customDestMarkers.push(mk);

    hideMenu();
  });
})();