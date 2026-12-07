const API_DATA_URL = "/api/data";
const ADMIN_SESSION_URL = "/api/admin/session";
const ADMIN_LOGIN_URL = "/api/admin/login";
const FILTER_KEY = "escape-erezee-suivi-teams";
const TILE_SIZE = 256;
const DEFAULT_CENTER = { lat: 50.29225, lng: 5.55995 };
const MAP_MIN_ZOOM = 3;
const MAP_MAX_ZOOM = 19;
const MAP_PADDING = 68;

const els = {
  loginScreen: document.querySelector("#login-screen"),
  loginForm: document.querySelector("#login-form"),
  loginMessage: document.querySelector("#login-message"),
  password: document.querySelector("#admin-password"),
  trackingScreen: document.querySelector("#tracking-screen"),
  map: document.querySelector("#map"),
  tiles: document.querySelector(".map-tiles"),
  layer: document.querySelector(".map-layer"),
  summary: document.querySelector("#summary"),
  teamList: document.querySelector("#team-list"),
  selectAll: document.querySelector("#select-all"),
  clearAll: document.querySelector("#clear-all"),
  refreshNow: document.querySelector("#refresh-now"),
  zoomIn: document.querySelector("#zoom-in"),
  zoomOut: document.querySelector("#zoom-out"),
  fullscreen: document.querySelector("#fullscreen"),
};

let data = { routes: [], teams: [], codes: [] };
let selectedFilter = loadFilter();
let mapZoomOverride = null;
let currentMapZoom = 16;
let lastRenderOptions = null;
let refreshTimer = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function loadFilter() {
  try {
    const parsed = JSON.parse(localStorage.getItem(FILTER_KEY) || "null");
    return Array.isArray(parsed) ? parsed.filter(Boolean) : null;
  } catch {
    return null;
  }
}

function saveFilter(ids) {
  selectedFilter = Array.isArray(ids) ? ids.filter(Boolean) : null;
  if (selectedFilter) {
    localStorage.setItem(FILTER_KEY, JSON.stringify(selectedFilter));
  } else {
    localStorage.removeItem(FILTER_KEY);
  }
}

async function checkSession() {
  try {
    const response = await fetch(ADMIN_SESSION_URL, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "same-origin",
    });
    const payload = response.ok ? await response.json() : { authenticated: false };
    return Boolean(payload.authenticated);
  } catch {
    return false;
  }
}

async function login(event) {
  event.preventDefault();
  els.loginMessage.textContent = "";
  try {
    const response = await fetch(ADMIN_LOGIN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ password: els.password.value }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.message || "Connexion impossible.");
    }
    els.password.value = "";
    showTracking();
    await refreshData();
    startAutoRefresh();
  } catch (error) {
    els.loginMessage.textContent = error.message || "Connexion impossible.";
  }
}

function showTracking() {
  els.loginScreen.classList.add("is-hidden");
  els.trackingScreen.classList.remove("is-hidden");
}

async function refreshData() {
  try {
    const response = await fetch(API_DATA_URL, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!response.ok) throw new Error("Données indisponibles.");
    data = await response.json();
    render();
  } catch (error) {
    els.summary.textContent = error.message || "Impossible de charger les données.";
  }
}

function startAutoRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(refreshData, 5000);
}

function getRoute(routeId) {
  return data.routes.find((route) => route.id === routeId) || null;
}

function isPosition(position) {
  return Boolean(position && Number.isFinite(Number(position.lat)) && Number.isFinite(Number(position.lng)));
}

function getPuzzleLat(puzzle) {
  return Number.isFinite(Number(puzzle?.lat)) ? Number(puzzle.lat) : DEFAULT_CENTER.lat;
}

function getPuzzleLng(puzzle) {
  return Number.isFinite(Number(puzzle?.lng)) ? Number(puzzle.lng) : DEFAULT_CENTER.lng;
}

function getPuzzleRadius(puzzle) {
  const radius = Number(puzzle?.radius);
  return Number.isFinite(radius) && radius > 0 ? Math.min(1000, Math.max(20, radius)) : 120;
}

function getProgress(team, route) {
  const answers = team.answers || {};
  const solved = route.puzzles.filter((puzzle) => answers[puzzle.id]).length;
  const total = Math.max(route.puzzles.length, 1);
  return { solved, total, percent: Math.round((solved / total) * 100) };
}

function getCurrentPuzzle(team, route) {
  const answers = team.answers || {};
  return route.puzzles.find((puzzle) => !answers[puzzle.id]) || route.puzzles[route.puzzles.length - 1] || null;
}

function getTarget(team, route) {
  const puzzle = getCurrentPuzzle(team, route);
  if (!puzzle) return null;
  return {
    puzzle,
    lat: getPuzzleLat(puzzle),
    lng: getPuzzleLng(puzzle),
    radius: getPuzzleRadius(puzzle),
  };
}

function relativeTime(timestamp) {
  if (!timestamp) return "jamais";
  const ageSeconds = Math.max(0, Math.floor((Date.now() - Number(timestamp)) / 1000));
  if (ageSeconds < 10) return "à l'instant";
  if (ageSeconds < 60) return "il y a " + ageSeconds + " s";
  const ageMinutes = Math.floor(ageSeconds / 60);
  if (ageMinutes < 60) return "il y a " + ageMinutes + " min";
  const ageHours = Math.floor(ageMinutes / 60);
  return "il y a " + ageHours + " h";
}

function getEntries() {
  return data.teams
    .map((team) => {
      const route = getRoute(team.routeId);
      if (!route) return null;
      const position = isPosition(team.lastPosition) ? team.lastPosition : null;
      const target = getTarget(team, route);
      return { team, route, position, target, progress: getProgress(team, route) };
    })
    .filter(Boolean);
}

/* suivi-filter-v102 */
function selectedIdsFor(entries) {
  const ids = entries.map((entry) => entry.team.id);
  if (!Array.isArray(selectedFilter)) return new Set(ids);

  const filteredIds = selectedFilter.filter((id) => ids.includes(id));
  if (ids.length && selectedFilter.length && !filteredIds.length) {
    saveFilter(null);
    return new Set(ids);
  }

  if (filteredIds.length !== selectedFilter.length) {
    saveFilter(filteredIds.length === ids.length ? null : filteredIds);
  }

  return new Set(filteredIds);
}

function render() {
  const entries = getEntries();
  const selectedIds = selectedIdsFor(entries);
  const selectedEntries = entries.filter((entry) => selectedIds.has(entry.team.id));
  const positionedEntries = selectedEntries.filter((entry) => entry.team.status === "playing" && entry.position);
  const teamPlural = selectedIds.size === 1 ? "" : "s";
  const positionPlural = positionedEntries.length === 1 ? "" : "s";
  els.summary.textContent = selectedIds.size + " équipe" + teamPlural + " affichée" + teamPlural + " sur " + entries.length + ". " + positionedEntries.length + " position" + positionPlural + " reçue" + positionPlural + ".";
  renderTeamList(entries, selectedIds);
  renderMap(positionedEntries, selectedEntries.length ? "Aucune position reçue pour les équipes sélectionnées." : "Aucune équipe sélectionnée.");
}

function renderTeamList(entries, selectedIds) {
  if (!entries.length) {
    els.teamList.innerHTML = '<p class="empty-list">Aucune équipe connectée.</p>';
    return;
  }

  els.teamList.innerHTML = entries
    .map((entry) => {
      const checked = selectedIds.has(entry.team.id);
      const statusText = entry.team.status === "won"
        ? "Terminé"
        : entry.team.status === "lost"
          ? "Perdu"
          : entry.team.status === "playing"
            ? "En cours"
            : "Briefing";
      const positionText = entry.position
        ? (Date.now() - Number(entry.position.at || 0) > 10 * 60 * 1000 ? "Ancienne position" : "Position reçue") + " · " + relativeTime(entry.position.at)
        : "Pas de position";
      return [
        '<label class="team-card ' + (checked ? "is-selected" : "") + '">',
          '<input type="checkbox" data-team-id="' + escapeHtml(entry.team.id) + '" ' + (checked ? "checked" : "") + ' />',
          '<span class="team-copy">',
            '<strong>' + escapeHtml(entry.team.name || "Équipe") + '</strong>',
            '<small>' + escapeHtml(entry.route.title || "Parcours") + ' · ' + statusText + '</small>',
            '<small>' + escapeHtml(positionText) + '</small>',
          '</span>',
          '<span class="progress-pill">' + entry.progress.solved + '/' + entry.progress.total + '</span>',
        '</label>',
      ].join("");
    })
    .join("");

  document.querySelectorAll("[data-team-id]").forEach((input) => {
    input.addEventListener("change", updateSelection);
  });
}

function updateSelection() {
  const inputs = Array.from(document.querySelectorAll("[data-team-id]"));
  const ids = inputs.filter((input) => input.checked).map((input) => input.dataset.teamId);
  saveFilter(ids.length === inputs.length ? null : ids);
  render();
}

function clampZoom(value) {
  return Math.min(MAP_MAX_ZOOM, Math.max(MAP_MIN_ZOOM, Math.round(Number(value) || 16)));
}

function latLngToWorld(lat, lng, zoom) {
  const sin = Math.sin((lat * Math.PI) / 180);
  const scale = TILE_SIZE * 2 ** zoom;
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

function worldToLatLng(x, y, zoom) {
  const scale = TILE_SIZE * 2 ** zoom;
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

function metersToPixels(meters, lat, zoom) {
  const metersPerPixel = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
  return Math.max(12, meters / metersPerPixel);
}

function getFitView(entries, width, height) {
  const points = [];
  entries.forEach((entry) => {
    if (entry.position) points.push({ lat: Number(entry.position.lat), lng: Number(entry.position.lng) });
    if (entry.target) points.push({ lat: Number(entry.target.lat), lng: Number(entry.target.lng) });
  });
  if (!points.length) return { center: DEFAULT_CENTER, zoom: 15 };

  for (let zoom = MAP_MAX_ZOOM; zoom >= MAP_MIN_ZOOM; zoom -= 1) {
    const worlds = points.map((point) => latLngToWorld(point.lat, point.lng, zoom));
    const minX = Math.min(...worlds.map((point) => point.x));
    const maxX = Math.max(...worlds.map((point) => point.x));
    const minY = Math.min(...worlds.map((point) => point.y));
    const maxY = Math.max(...worlds.map((point) => point.y));
    if (maxX - minX <= width - MAP_PADDING * 2 && maxY - minY <= height - MAP_PADDING * 2) {
      return { center: worldToLatLng((minX + maxX) / 2, (minY + maxY) / 2, zoom), zoom };
    }
  }
  const first = points[0];
  return { center: first, zoom: MAP_MIN_ZOOM };
}

function renderMap(entries, emptyMessage) {
  const rect = els.map.getBoundingClientRect();
  const width = Math.max(Math.round(rect.width), 320);
  const height = Math.max(Math.round(rect.height), 240);
  const fit = getFitView(entries, width, height);
  const zoom = clampZoom(mapZoomOverride ?? fit.zoom);
  currentMapZoom = zoom;
  const center = fit.center;
  lastRenderOptions = { entries, emptyMessage };

  const centerWorld = latLngToWorld(center.lat, center.lng, zoom);
  const topLeft = { x: centerWorld.x - width / 2, y: centerWorld.y - height / 2 };
  const startX = Math.floor(topLeft.x / TILE_SIZE);
  const startY = Math.floor(topLeft.y / TILE_SIZE);
  const endX = Math.floor((topLeft.x + width) / TILE_SIZE);
  const endY = Math.floor((topLeft.y + height) / TILE_SIZE);
  const maxTile = 2 ** zoom;
  const tiles = [];

  for (let x = startX; x <= endX; x += 1) {
    for (let y = startY; y <= endY; y += 1) {
      if (y < 0 || y >= maxTile) continue;
      const wrappedX = ((x % maxTile) + maxTile) % maxTile;
      tiles.push('<img class="map-tile" alt="" src="https://tile.openstreetmap.org/' + zoom + '/' + wrappedX + '/' + y + '.png" style="left:' + Math.round(x * TILE_SIZE - topLeft.x) + 'px;top:' + Math.round(y * TILE_SIZE - topLeft.y) + 'px" decoding="async" loading="eager" fetchpriority="high" />');
    }
  }

  const pointFor = (point) => {
    const world = latLngToWorld(point.lat, point.lng, zoom);
    return { x: world.x - topLeft.x, y: world.y - topLeft.y };
  };
  const overlay = [];

  entries.forEach((entry, index) => {
    if (entry.target) {
      const targetPoint = pointFor(entry.target);
      const radiusPixels = metersToPixels(entry.target.radius || 120, Number(entry.target.lat), zoom);
      overlay.push('<span class="map-zone" style="left:' + targetPoint.x + 'px;top:' + targetPoint.y + 'px;width:' + radiusPixels * 2 + 'px;height:' + radiusPixels * 2 + 'px"></span>');
      overlay.push('<span class="map-marker marker-target" style="left:' + targetPoint.x + 'px;top:' + targetPoint.y + 'px"><span class="marker-label">Obj. ' + (index + 1) + '</span></span>');
    }

    if (entry.position) {
      const playerPoint = pointFor(entry.position);
      overlay.push('<span class="map-marker marker-player marker-index-' + (index % 6) + '" style="left:' + playerPoint.x + 'px;top:' + playerPoint.y + 'px"><span class="marker-label">' + escapeHtml((index + 1) + '. ' + (entry.team.name || 'Équipe')) + '</span></span>');
      if (entry.target) {
        const targetPoint = pointFor(entry.target);
        const dx = targetPoint.x - playerPoint.x;
        const dy = targetPoint.y - playerPoint.y;
        const lineLength = Math.sqrt(dx ** 2 + dy ** 2);
        const lineAngle = (Math.atan2(dy, dx) * 180) / Math.PI;
        overlay.push('<span class="map-route-line" style="left:' + playerPoint.x + 'px;top:' + playerPoint.y + 'px;width:' + lineLength + 'px;transform:rotate(' + lineAngle + 'deg)"></span>');
      }
    }
  });

  if (!entries.length) {
    overlay.push('<span class="map-empty-note">' + escapeHtml(emptyMessage || 'Aucune position reçue pour le moment.') + '</span>');
  }

  els.tiles.innerHTML = tiles.join("");
  els.layer.innerHTML = overlay.join("");
}

function rerenderMap() {
  if (lastRenderOptions) renderMap(lastRenderOptions.entries, lastRenderOptions.emptyMessage);
}

els.loginForm.addEventListener("submit", login);
els.selectAll.addEventListener("click", () => { saveFilter(null); render(); });
els.clearAll.addEventListener("click", () => { saveFilter([]); render(); });
els.refreshNow.addEventListener("click", refreshData);
els.zoomIn.addEventListener("click", () => { mapZoomOverride = clampZoom(currentMapZoom + 1); rerenderMap(); });
els.zoomOut.addEventListener("click", () => { mapZoomOverride = clampZoom(currentMapZoom - 1); rerenderMap(); });
els.fullscreen.addEventListener("click", () => {
  const fullscreenElement = document.fullscreenElement || document.webkitFullscreenElement;
  const requestFullscreen = els.map.requestFullscreen || els.map.webkitRequestFullscreen;
  const exitFullscreen = document.exitFullscreen || document.webkitExitFullscreen;
  if (!requestFullscreen || !exitFullscreen) return;
  const action = fullscreenElement === els.map ? exitFullscreen.call(document) : requestFullscreen.call(els.map);
  Promise.resolve(action).then(() => setTimeout(rerenderMap, 120)).catch(() => {});
});
["fullscreenchange", "webkitfullscreenchange", "resize"].forEach((eventName) => {
  window.addEventListener(eventName, () => setTimeout(rerenderMap, 120));
});

checkSession().then(async (authenticated) => {
  if (!authenticated) return;
  showTracking();
  await refreshData();
  startAutoRefresh();
});
