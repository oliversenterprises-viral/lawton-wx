/* Lawton Storm & Model Dashboard - static client. Plain ES5-style JS for old TV browsers. */
(function () {
  "use strict";
  var TZ = "America/Chicago";
  var WU = "https://weather.us/model-charts/rapid-us/b2931f95a674d8f013cc94ce5ffd1926/";
  var IEM_TILE = "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/";
  var D = null, LAT = 34.60, LON = -98.40;
  var AREA_CENTER = [34.60, -98.40], AREA_ZOOM = 8;   // rounded Lawton-area view
  var HOME_ZOOM = 11, MAX_ZOOM = 13;
  var view = location.hash.indexOf("area") >= 0 ? "area" : "home";
  var homeMarker = null;
  var $ = function (id) { return document.getElementById(id); };

  function fmtCT(d, opt) {
    try {
      return new Intl.DateTimeFormat("en-US", Object.assign({ timeZone: TZ }, opt || { weekday: "short", hour: "numeric", minute: "2-digit" })).format(d) + " CT";
    } catch (e) { return d.toLocaleString(); }
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function getJSON(url) {
    return fetch(url, { headers: { Accept: "application/geo+json, application/json" }, cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(r.status + " " + url); return r.json();
    });
  }
  function c2f(c) { return c == null ? null : c * 9 / 5 + 32; }
  function kmh2mph(v) { return v == null ? null : v * 0.621371; }
  function compass(deg) { if (deg == null) return ""; return ["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"][Math.round(deg / 22.5) % 16]; }
  function val(q) { return q && q.value != null ? q.value : null; }

  /* ---------------- Map & player ---------------- */
  var map, mode = (location.hash.indexOf("hrrr") >= 0 ? "hrrr" : "radar"), idx = 0, timer = null, speeds = [1, 2, 0.5], sp = 0;
  var radarLayers = [], radarTimes = [], hrrrLayers = [], hrrrTimes = [], alertLayer = null;
  var RADAR_STEPS = [50, 45, 40, 35, 30, 25, 20, 15, 10, 5, 0];

  function initMap() {
    map = L.map("map", { zoomControl: true, attributionControl: true, keyboard: false, scrollWheelZoom: true, maxZoom: MAX_ZOOM }).setView([LAT, LON], HOME_ZOOM);
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: MAX_ZOOM, attribution: "Basemap © Esri, HERE, Garmin, © OpenStreetMap contributors"
    }).addTo(map);
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    map.createPane("labels"); map.getPane("labels").style.zIndex = 650; map.getPane("labels").style.pointerEvents = "none";
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: MAX_ZOOM, pane: "labels" }).addTo(map);
    var icon = L.divIcon({ className: "", html: '<div class="home-dot"></div>', iconSize: [16, 16], iconAnchor: [8, 8] });
    homeMarker = L.marker([LAT, LON], { icon: icon, keyboard: false, zIndexOffset: 1000 }).addTo(map).bindTooltip("Home", { permanent: true, direction: "bottom", offset: [0, 10], className: "home" });
  }

  function applyView(v) {
    view = v;
    if (homeMarker) homeMarker.setLatLng([LAT, LON]);
    if (v === "area") map.setView(AREA_CENTER, AREA_ZOOM);
    else map.setView([LAT, LON], HOME_ZOOM);
    $("viewHome").classList.toggle("active", v === "home"); $("viewHome").setAttribute("aria-pressed", v === "home");
    $("viewArea").classList.toggle("active", v === "area"); $("viewArea").setAttribute("aria-pressed", v === "area");
  }

  function buildRadar() {
    radarLayers.forEach(function (l) { map.removeLayer(l); });
    radarLayers = []; radarTimes = [];
    return getJSON("https://mesonet.agron.iastate.edu/data/gis/images/4326/USCOMP/n0q_0.json").then(function (m) {
      return new Date(m.meta.valid);
    }).catch(function () { var d = new Date(); d.setUTCMinutes(Math.floor(d.getUTCMinutes() / 5) * 5, 0, 0); return d; }).then(function (base) {
      RADAR_STEPS.forEach(function (mins) {
        var name = mins === 0 ? "nexrad-n0q-900913" : "nexrad-n0q-900913-m" + (mins < 10 ? "0" : "") + mins + "m";
        var l = L.tileLayer(IEM_TILE + name + "/{z}/{x}/{y}.png?_=" + base.getTime(), { opacity: 0, maxZoom: MAX_ZOOM, maxNativeZoom: 12, attribution: "NEXRAD via IEM" });
        l.addTo(map); radarLayers.push(l); radarTimes.push(new Date(base.getTime() - mins * 60000));
      });
    });
  }

  function buildHrrr() {
    var h = D && D.hrrr; if (!h || !h.frames || !h.frames.length) return;
    var b = h.bbox, bounds = [[b[1], b[0]], [b[3], b[2]]];
    var now = Date.now(), start = 0;
    h.frames.forEach(function (f, i) {
      var t = new Date(f.valid_utc);
      var l = L.imageOverlay(f.file + "?v=" + encodeURIComponent(D.built_utc), bounds, { opacity: 0, interactive: false });
      l.addTo(map); hrrrLayers.push(l); hrrrTimes.push(t);
      if (t.getTime() <= now) start = i;
    });
    hrrrStart = start;
  }
  var hrrrStart = 0;

  function layers() { return mode === "radar" ? radarLayers : hrrrLayers; }
  function times() { return mode === "radar" ? radarTimes : hrrrTimes; }
  function show(i) {
    var ls = layers(), ts = times(); if (!ls.length) { $("frameTime").textContent = mode === "hrrr" ? "no frames in this build" : "—"; return; }
    idx = (i + ls.length) % ls.length;
    radarLayers.concat(hrrrLayers).forEach(function (l) { l.setOpacity(0); });
    ls[idx].setOpacity(mode === "radar" ? 0.85 : 0.8);
    $("slider").max = ls.length - 1; $("slider").value = idx;
    var t = ts[idx];
    var label = fmtCT(t);
    if (mode === "hrrr" && D && D.hrrr && D.hrrr.frames[idx]) {
      var m = D.hrrr.frames[idx].minute; label += "  ·  +" + Math.floor(m / 60) + "h" + (m % 60 ? (m % 60) + "m" : "");
    } else if (mode === "radar") { label += idx === ls.length - 1 ? "  ·  latest" : "  ·  " + RADAR_STEPS[idx] + " min ago"; }
    $("frameTime").textContent = label;
  }
  function setMode(m) {
    stop(); mode = m;
    $("modeRadar").classList.toggle("active", m === "radar"); $("modeRadar").setAttribute("aria-selected", m === "radar");
    $("modeHrrr").classList.toggle("active", m === "hrrr"); $("modeHrrr").setAttribute("aria-selected", m === "hrrr");
    $("frameKind").textContent = m === "radar" ? "Radar" : "HRRR max reflectivity";
    $("modeNote").textContent = m === "radar"
      ? "Live NEXRAD composite, last hour in 5-minute steps. ← → step · Space/Enter play"
      : "NOAA HRRR simulated radar (max reflectivity), 15-minute frames out 18 hours" + (D && D.hrrr && D.hrrr.init_ct ? " · run " + D.hrrr.init_ct : "") + ". ← → step · Space/Enter play";
    show(m === "radar" ? radarLayers.length - 1 : hrrrStart);
  }
  function tick() {
    var ls = layers(); if (!ls.length) return;
    var last = idx >= ls.length - 1;
    show(idx + 1);
    clearTimeout(timer); timer = setTimeout(tick, (last ? 1400 : (mode === "radar" ? 550 : 380)) / speeds[sp]);
  }
  function play() { if (timer) return; $("play").textContent = "⏸"; $("play").setAttribute("aria-label", "Pause"); timer = setTimeout(tick, 200); }
  function stop() { clearTimeout(timer); timer = null; $("play").textContent = "▶"; $("play").setAttribute("aria-label", "Play"); }
  function toggle() { if (timer) stop(); else play(); }

  function wireControls() {
    $("prev").onclick = function () { stop(); show(idx - 1); };
    $("next").onclick = function () { stop(); show(idx + 1); };
    $("play").onclick = toggle;
    $("speed").onclick = function () { sp = (sp + 1) % speeds.length; this.textContent = speeds[sp] + "×"; };
    $("slider").oninput = function () { stop(); show(parseInt(this.value, 10)); };
    $("modeRadar").onclick = function () { setMode("radar"); };
    $("modeHrrr").onclick = function () { setMode("hrrr"); };
    $("viewHome").onclick = function () { applyView("home"); };
    $("viewArea").onclick = function () { applyView("area"); };
    document.addEventListener("keydown", function (e) {
      var t = e.target || document.body, tag = t.tagName || "", k = e.key || "";
      var isPlay = t.id === "play", free = t === document.body || t.id === "map" || isPlay || tag === "HTML";
      if (k === "MediaPlayPause" || k === "MediaPlay" || k === "MediaPause") { e.preventDefault(); toggle(); return; }
      if (k === "MediaTrackPrevious" || k === "MediaRewind") { e.preventDefault(); stop(); show(idx - 1); return; }
      if (k === "MediaTrackNext" || k === "MediaFastForward") { e.preventDefault(); stop(); show(idx + 1); return; }
      if (tag === "INPUT") { if (k === " " || k === "Enter") { e.preventDefault(); toggle(); } return; } // slider: arrows move it natively
      if (!free) return; // other buttons/links keep normal D-pad focus moves and Enter
      if (k === "ArrowLeft" || k === "Left") { e.preventDefault(); stop(); show(idx - 1); }
      else if (k === "ArrowRight" || k === "Right") { e.preventDefault(); stop(); show(idx + 1); }
      else if (k === " " || k === "Spacebar" || k === "Enter") { e.preventDefault(); toggle(); }
    });
  }

  /* ---------------- Alerts ---------------- */
  function alertClass(ev) {
    ev = ev || "";
    if (/Tornado/i.test(ev)) return ["tor", "🌪"];
    if (/Severe Thunderstorm/i.test(ev)) return ["svr", "⛈"];
    if (/Flood/i.test(ev)) return ["ffw", "🌊"];
    return ["", "⚠"];
  }
  function renderAlerts(list, liveOk) {
    var box = $("alerts");
    if (alertLayer) { map.removeLayer(alertLayer); alertLayer = null; }
    if (!list || !list.length) {
      box.innerHTML = '<div class="alert none"><span class="ico">✓</span><div><b>No active NWS alerts for Lawton</b><p>' + (liveOk ? "Checked live just now." : "As of the last build.") + "</p></div></div>";
      return;
    }
    var order = { tor: 0, svr: 1, ffw: 2, "": 3 };
    list = list.slice().sort(function (a, b) { return order[alertClass(a.event)[0]] - order[alertClass(b.event)[0]]; });
    box.innerHTML = list.map(function (a) {
      var c = alertClass(a.event), until = a.ends || a.expires;
      return '<div class="alert ' + c[0] + '" role="alert"><span class="ico">' + c[1] + "</span><div><b>" + esc(a.event) + (until ? " · until " + esc(fmtCT(new Date(until))) : "") + "</b><p>" + esc(a.headline || "") +
        '</p><details><summary tabindex="0">Details</summary><pre>' + esc(a.description || "") + (a.instruction ? "\n\n" + esc(a.instruction) : "") + "</pre></details></div></div>";
    }).join("");
    var feats = list.filter(function (a) { return a.geometry; }).map(function (a) { return { type: "Feature", geometry: a.geometry, properties: { event: a.event } }; });
    if (feats.length) {
      alertLayer = L.geoJSON({ type: "FeatureCollection", features: feats }, {
        style: function (f) { var c = alertClass(f.properties.event)[0]; return { color: c === "tor" ? "#ff3b5c" : c === "svr" ? "#ffa94d" : c === "ffw" ? "#4ade80" : "#cbd5e1", weight: 3, fillOpacity: 0.08 }; }
      }).addTo(map);
    }
  }
  function liveAlerts() {
    return getJSON("https://api.weather.gov/alerts/active?point=" + LAT + "," + LON).then(function (j) {
      renderAlerts((j.features || []).map(function (f) { var p = f.properties || {}; return { event: p.event, headline: p.headline, ends: p.ends, expires: p.expires, description: p.description, instruction: p.instruction, geometry: f.geometry }; }), true);
      return true;
    });
  }

  /* ==== obs-logic:start (pure helpers, unit-tested in test-feels/) ==== */
  var SKY_RANK = { SKC: 0, CLR: 0, NSC: 0, FEW: 1, SCT: 2, BKN: 3, OVC: 4, VV: 4 };
  var SKY_TEXT = ["Clear", "Mostly Clear", "Partly Cloudy", "Mostly Cloudy", "Overcast"];
  var WX_PHEN = { DZ: "Drizzle", RA: "Rain", SN: "Snow", SG: "Snow Grains", IC: "Ice Crystals", PL: "Ice Pellets", GR: "Hail", GS: "Small Hail", UP: "Precipitation", BR: "Mist", FG: "Fog", FU: "Smoke", VA: "Volcanic Ash", DU: "Dust", SA: "Sand", HZ: "Haze", PY: "Spray", SQ: "Squalls", FC: "Funnel Cloud", SS: "Sandstorm", DS: "Duststorm" };
  var WX_RE = /^(\+|-|VC)?(MI|PR|BC|DR|BL|SH|TS|FZ)?((?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|SQ|FC|SS|DS)*)$/;
  function parseMetar(raw) {
    var out = { gustKmh: null, text: null };
    if (!raw) return out;
    var toks = String(raw).split(/\bRMK\b/)[0].split(/\s+/).filter(Boolean), sky = null, wx = [], i, m;
    for (i = 0; i < toks.length; i++) { m = /^(?:\d{3}|VRB)\d{2,3}G(\d{2,3})KT$/.exec(toks[i]); if (m) { out.gustKmh = Math.round(parseInt(m[1], 10) * 1.852 * 1000) / 1000; break; } }
    for (i = 2; i < toks.length; i++) {
      var t = toks[i];
      m = /^(SKC|CLR|NSC|FEW|SCT|BKN|OVC)(?:\d{3})?(?:CB|TCU)?$/.exec(t) || /^(VV)\d{3}$/.exec(t);
      if (m) { var r = SKY_RANK[m[1]]; sky = sky == null ? r : Math.max(sky, r); continue; }
      m = WX_RE.exec(t);
      if (m && (m[3] || m[2] === "TS") && m[1] !== "VC") {
        var pre = m[1] === "-" ? "Light " : m[1] === "+" ? "Heavy " : "", ph = m[3] || "", names = [], k;
        for (k = 0; k < ph.length; k += 2) names.push(WX_PHEN[ph.substr(k, 2)]);
        var phrase;
        if (m[2] === "TS") phrase = "Thunderstorm" + (names.length ? " with " + pre + names.join(" and ") : "");
        else if (m[2] === "SH") phrase = pre + (names.map(function (n) { return n === "Rain" || n === "Snow" ? n + " Showers" : n; }).join(" and ") || "Showers");
        else if (m[2] === "FZ") phrase = pre + "Freezing " + names.join(" and ");
        else phrase = pre + names.join(" and ");
        if (phrase && wx.indexOf(phrase) < 0) wx.push(phrase);
      }
    }
    if (wx.length) out.text = wx.join(" and "); else if (sky != null) out.text = SKY_TEXT[sky];
    return out;
  }
  function obsMs(p) { var t = Date.parse(p && p.timestamp); return isFinite(t) ? t : null; }
  function pickObs(features, maxAgeMs) {
    maxAgeMs = maxAgeMs || 90 * 60 * 1000;
    var props = (features || []).map(function (f) { return f && f.properties ? f.properties : f; }).filter(function (p) { return p && obsMs(p) != null; });
    props.sort(function (a, b) { return obsMs(b) - obsMs(a); });
    var base = null, i;
    for (i = 0; i < props.length; i++) { if (val(props[i].temperature) != null) { base = props[i]; break; } }
    if (!base) return null;
    var out = {}, k; for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
    var t0 = obsMs(base), older = props.filter(function (p) { return obsMs(p) < t0 && t0 - obsMs(p) <= maxAgeMs; });
    var raw = parseMetar(base.rawMessage), hasRaw = !!base.rawMessage, derived = [];
    if (!String(base.textDescription || "").trim()) {
      var text = raw.text;
      if (!text) { for (i = 0; i < older.length; i++) { var td = String(older[i].textDescription || "").trim(); if (td) { text = td; break; } } }
      if (text) { out.textDescription = text; derived.push("textDescription"); }
    }
    if (val(base.windGust) == null) {
      var g = raw.gustKmh;
      if (g == null && !hasRaw) {
        var wsp = val(base.windSpeed);
        if (wsp != null && wsp >= 16) { for (i = 0; i < older.length; i++) { if (val(older[i].windGust) != null) { g = val(older[i].windGust); break; } } }
      }
      if (g != null) { out.windGust = { unitCode: "wmoUnit:km_h-1", value: g, qualityControl: "derived" }; derived.push("windGust"); }
    }
    if (derived.length) out.derived = derived;
    return out;
  }
  /* ==== obs-logic:end ==== */

  /* ---------------- Current conditions ---------------- */
  /* Feels-like, standard U.S. NWS/NOAA: NWS wind chill (at or below 50F, wind above 3 mph), NWS heat index (80F and up, humidity 40% or more); otherwise the air temperature. Inputs from the observation shown in the card. */
  function rhFromDew(tC, dC) {
    if (tC == null || dC == null) return null;
    var es = function (x) { return Math.exp(17.625 * x / (243.04 + x)); };
    return Math.max(0, Math.min(100, 100 * es(dC) / es(tC)));
  }
  function feelsLike(tF, rh, wMph) {
    if (tF == null || !isFinite(tF)) return null;
    var w = wMph != null && isFinite(wMph) ? Math.max(0, wMph) : null, h = rh != null && isFinite(rh) ? Math.max(0, Math.min(100, rh)) : null;
    if (tF <= 50 && w != null && w > 3) { var q = Math.pow(w, 0.16); return 35.74 + 0.6215 * tF - 35.75 * q + 0.4275 * tF * q; }
    if (tF >= 80 && h != null && h >= 40) {
      var hi = 0.5 * (tF + 61 + (tF - 68) * 1.2 + h * 0.094);
      if ((hi + tF) / 2 >= 80) {
        hi = -42.379 + 2.04901523 * tF + 10.14333127 * h - 0.22475541 * tF * h - 0.00683783 * tF * tF - 0.05481717 * h * h + 0.00122874 * tF * tF * h + 0.00085282 * tF * h * h - 0.00000199 * tF * tF * h * h;
        if (h > 85 && tF >= 80 && tF <= 87) hi += ((h - 85) / 10) * ((87 - tF) / 5);
      }
      return hi;
    }
    return tF;
  }
  function renderObs(o) {
    if (!o) return;
    var t = c2f(val(o.temperature)), dp = c2f(val(o.dewpoint)), wc = c2f(val(o.windChill)), hi = c2f(val(o.heatIndex));
    $("nowTemp").textContent = t == null ? "—" : Math.round(t) + "°";
    $("nowCond").textContent = o.textDescription || "—";
    var wsK = val(o.windSpeed), rhV = val(o.relativeHumidity);
    var feels = feelsLike(t, rhV != null ? rhV : rhFromDew(val(o.temperature), val(o.dewpoint)), wsK == null ? null : kmh2mph(wsK));
    if (feels == null) feels = wc != null ? wc : hi;
    $("nowFeels").textContent = feels != null && isFinite(feels) ? "Feels like " + Math.round(feels) + "°" : "";
    var ws = kmh2mph(val(o.windSpeed)), wg = kmh2mph(val(o.windGust)), p = val(o.barometricPressure), vis = val(o.visibility), rh = val(o.relativeHumidity);
    var rows = [
      ["Wind", ws == null ? "—" : (ws < 1 ? "Calm" : compass(val(o.windDirection)) + " " + Math.round(ws) + " mph")],
      ["Gusts", wg == null ? (ws == null ? "—" : "None") : Math.round(wg) + " mph"],
      ["Dew point", dp == null ? "—" : Math.round(dp) + "°F"],
      ["Humidity", rh == null ? "—" : Math.round(rh) + "%"],
      ["Pressure", p == null ? "—" : (p / 3386.39).toFixed(2) + " inHg"],
      ["Visibility", vis == null ? "—" : Math.round(vis / 1609.34) + " mi"]
    ];
    $("nowStats").innerHTML = rows.map(function (r) { return "<div><dt>" + r[0] + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("");
    $("nowSrc").textContent = (o.station || "") + (o.timestamp ? " · observed " + fmtCT(new Date(o.timestamp)) : "");
  }
  function liveObs(station) {
    var base = "https://api.weather.gov/stations/" + station + "/observations";
    return getJSON(base + "?limit=6").then(function (j) { var p = pickObs(j.features); if (!p) throw new Error("no observation"); return p; })
      .catch(function () { return getJSON(base + "/latest").then(function (j) { return j.properties || {}; }); })
      .then(function (p) { if (val(p.temperature) == null) return; p.station = station; renderObs(p); });
  }

  /* ---------------- Forecast ---------------- */
  function renderForecast(fc) {
    if (!fc || !fc.periods) return;
    $("fcUpd").textContent = fc.updated ? "NWS Norman · updated " + fmtCT(new Date(fc.updated)) : "";
    $("periods").innerHTML = fc.periods.slice(0, 8).map(function (p) {
      var pop = p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value;
      return '<div class="period" title="' + esc(p.detailedForecast) + '"><div class="nm">' + esc(p.name) + "</div>" +
        (p.icon ? '<img alt="" loading="lazy" src="' + esc(p.icon) + '">' : "") +
        '<div class="t">' + esc(p.temperature) + "°" + "</div>" + '<div class="s">' + esc(p.shortForecast) + "</div>" +
        '<div class="s">' + esc((p.windDirection || "") + " " + (p.windSpeed || "")) + "</div>" + (pop ? '<div class="pop">💧 ' + pop + "%</div>" : "") + "</div>";
    }).join("");
  }
  function liveForecast(g) {
    return getJSON("https://api.weather.gov/gridpoints/" + g.office + "/" + g.x + "," + g.y + "/forecast").then(function (j) {
      var p = j.properties || {}; if (!p.periods || !p.periods.length) return;
      renderForecast({ updated: p.updateTime || p.generatedAt, periods: p.periods });
    });
  }

  /* ---------------- SPC ---------------- */
  function renderSPC(s) {
    if (!s) return;
    var abbr = { "General Thunderstorms Risk": "TSTM", "Marginal Risk": "MRGL", "Slight Risk": "SLGT", "Enhanced Risk": "ENH", "Moderate Risk": "MDT", "High Risk": "HIGH" };
    $("spc").innerHTML = ["day1", "day2", "day3"].filter(function (k) { return s[k]; }).map(function (k, i) {
      var d = s[k], lab = d.label || "Unavailable", a = abbr[lab] || "";
      return '<li><span class="pill ' + a + '">Day ' + (i + 1) + "</span><div><b>" + esc(lab) + (d.label ? " at Lawton" : "") + "</b>" +
        (d.summary ? '<p class="muted"><span class="nat">National outlook:</span> ' + esc(d.summary) + "</p>" : "") + "</div></li>";
    }).join("");
  }

  /* ==== hrrr-logic:start (pure helpers, unit-tested in test-feels/) ==== */
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function hr12(h) { return (h % 12 || 12) + (h < 12 ? " AM" : " PM"); }
  function ptHour(t) { return parseInt(t.slice(11, 13), 10); }
  function ptDay(t) { return DAYS[new Date(t.slice(0, 10) + "T12:00:00Z").getUTCDay()]; }
  function ptLabel(t) { return ptDay(t) + " " + hr12(ptHour(t)); }
  function hrrrLast(h) { var v = h && h.temperature_2m, i, last = -1; if (!v) return -1; for (i = 0; i < v.length; i++) if (v[i] != null) last = i; return last; }
  function ptStartIdx(times, last, nowKey) {
    var s = 0, i; if (!nowKey) return 0;
    for (i = 0; i <= last; i++) { if (times[i].slice(0, 13) <= nowKey) s = i; }
    return s;
  }
  function stormLevel(cape) { return cape == null || cape < 500 ? "Low" : cape <= 1500 ? "Moderate" : "High"; }
  function maxIdx(arr, s, e) { var best = -1, i; for (i = s; i <= e; i++) { if (arr[i] != null && (best < 0 || arr[i] > arr[best])) best = i; } return best; }
  function minIdx(arr, s, e) { var best = -1, i; for (i = s; i <= e; i++) { if (arr[i] != null && (best < 0 || arr[i] < arr[best])) best = i; } return best; }
  function hrrrSummary(h, s, e) {
    var rain = 0, i, wet = maxIdx(h.precipitation || [], s, e);
    for (i = s; i <= e; i++) if (h.precipitation && h.precipitation[i] != null) rain += h.precipitation[i];
    var gi = maxIdx(h.wind_gusts_10m || [], s, e), ci = maxIdx(h.cape || [], s, e), capeMax = ci >= 0 ? h.cape[ci] : null;
    var out = { hours: e - s + 1, warm: maxIdx(h.temperature_2m, s, e), cold: minIdx(h.temperature_2m, s, e), gust: gi, rain: Math.round(rain * 100) / 100, wet: wet, wetAmt: wet >= 0 ? h.precipitation[wet] : 0, dry: rain < 0.005, capeIdx: ci, capeMax: capeMax, storm: stormLevel(capeMax), noFuel: !(capeMax > 0) };
    out.warmV = out.warm >= 0 ? h.temperature_2m[out.warm] : null; out.coldV = out.cold >= 0 ? h.temperature_2m[out.cold] : null; out.gustV = gi >= 0 ? h.wind_gusts_10m[gi] : null;
    return out;
  }
  /* ==== hrrr-logic:end ==== */

  /* ---------------- HRRR hourly section ---------------- */
  var ptState = null, ptWired = false;
  function nowKeyCT() {
    try {
      var parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date()), o = {};
      parts.forEach(function (p) { o[p.type] = p.value; });
      return o.year + "-" + o.month + "-" + o.day + "T" + (o.hour === "24" ? "00" : o.hour);
    } catch (e) { return null; }
  }
  function niceTicks(lo, hi, cnt) {
    var span = hi - lo || 1, raw = span / cnt, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), step = mag, c = [1, 2, 2.5, 5, 10], i;
    for (i = 0; i < c.length; i++) { step = c[i] * mag; if (step >= raw - 1e-9) break; }
    var a = Math.floor(lo / step + 1e-9) * step, b = Math.ceil(hi / step - 1e-9) * step, t = [], v;
    for (v = a; v <= b + step / 2; v += step) t.push(Math.round(v / step * 1e6) / 1e6 * step);
    return { ticks: t, step: step };
  }
  function fmtTick(v, step) { var d = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log(step) / Math.LN10 - 1e-9)); return d ? v.toFixed(d) : String(Math.round(v)); }

  function drawChart(svg, o) {
    var box = svg.parentNode, W = Math.max(260, Math.round(svg.getBoundingClientRect().width || box.clientWidth || 600)), H = 190;
    var L0 = o.bandLabels ? 8 : 40, R0 = 12, T0 = 18, B0 = 26, n = o.times.length, pw = W - L0 - R0, ph = H - T0 - B0, i;
    svg.setAttribute("viewBox", "0 0 " + W + " " + H); svg.setAttribute("width", W); svg.setAttribute("height", H);
    var all = []; o.series.forEach(function (s) { s.v.forEach(function (x) { if (x != null) all.push(x); }); });
    var lo = o.zero ? 0 : Math.min.apply(null, all), hi = Math.max.apply(null, all);
    if (o.zero) hi = Math.max(hi * 1.1, o.minMax || 1); else hi = hi + 2;
    if (o.bands) hi = Math.max(hi, o.bands[2]);
    var tk = niceTicks(lo, hi, 4), yLo = tk.ticks[0], yHi = tk.ticks[tk.ticks.length - 1];
    var X = function (k) { return L0 + (n < 2 ? pw / 2 : pw * k / (n - 1)); }, Y = function (v) { return T0 + ph * (1 - (v - yLo) / (yHi - yLo)); };
    var out = "";
    if (o.bands) {
      var bl = [[0, o.bands[0], "#4ade80", "Low"], [o.bands[0], o.bands[1], "#facc15", "Moderate"], [o.bands[1], yHi, "#fb7185", "High"]];
      bl.forEach(function (b) { out += '<rect x="' + L0 + '" y="' + Y(b[1]) + '" width="' + pw + '" height="' + Math.max(0, Y(b[0]) - Y(b[1])) + '" fill="' + b[2] + '" opacity=".10"/><text x="' + (L0 + 4) + '" y="' + (Y(b[1]) + 12) + '" style="fill:' + b[2] + ';font-weight:700">' + b[3] + "</text>"; });
    } else {
      tk.ticks.forEach(function (v) { out += '<line x1="' + L0 + '" x2="' + (W - R0) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="#22314f"/><text x="' + (L0 - 5) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + fmtTick(v, tk.step) + "</text>"; });
    }
    var pxh = n > 1 ? pw / (n - 1) : pw, step = 24, cand = [1, 2, 3, 6, 12, 24];
    for (i = 0; i < cand.length; i++) { if (cand[i] * pxh >= 62) { step = cand[i]; break; } }
    for (i = 0; i < n; i++) {
      var hh = ptHour(o.times[i]);
      if (hh === 0 && i > 0) out += '<line x1="' + X(i) + '" x2="' + X(i) + '" y1="' + T0 + '" y2="' + (H - B0) + '" stroke="#5a6f9c" stroke-dasharray="3 4" opacity=".7"/>';
    }
    var lastLabelX = -999;
    for (i = 0; i < n; i++) {
      var h2 = ptHour(o.times[i]);
      if (h2 % step !== 0) continue;
      var lx = Math.min(W - 24, Math.max(L0 + 14, X(i))), txt = (h2 === 0 || lastLabelX < -900) ? ptLabel(o.times[i]) : hr12(h2);
      if (lx - lastLabelX < 56) continue;
      out += '<text x="' + lx + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(txt) + "</text>"; lastLabelX = lx;
    }
    o.series.forEach(function (s) {
      if (s.bar) {
        var bw = Math.max(2, pw / Math.max(n, 1) * 0.72);
        s.v.forEach(function (v, k) { if (v) out += '<rect x="' + (X(k) - bw / 2) + '" y="' + Y(v) + '" width="' + bw + '" height="' + Math.max(1, Y(yLo) - Y(v)) + '" fill="' + (s.colorFn ? s.colorFn(v) : s.c) + '" rx="2"/>'; });
      } else {
        var d = "", pen = false;
        s.v.forEach(function (v, k) { if (v == null) { pen = false; return; } d += (pen ? "L" : "M") + X(k).toFixed(1) + " " + Y(v).toFixed(1); pen = true; });
        out += '<path d="' + d + '" fill="none" stroke="' + s.c + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
      }
    });
    out += '<line x1="' + L0 + '" x2="' + L0 + '" y1="' + T0 + '" y2="' + (H - B0) + '" stroke="#ffd24d" stroke-width="2"/><text x="' + (L0 + 5) + '" y="' + (T0 - 5) + '" style="fill:#ffd24d;font-weight:700">Now</text>';
    if (o.emptyMsg) out += '<text x="' + (L0 + pw / 2) + '" y="' + (T0 + ph / 2) + '" text-anchor="middle" style="fill:#cfe0ff;font-size:13px;font-weight:600">' + esc(o.emptyMsg) + "</text>";
    out += '<g class="hov" style="display:none"><line y1="' + T0 + '" y2="' + (H - B0) + '" stroke="#fff" stroke-opacity=".7"/>';
    o.series.forEach(function (s) { if (!s.bar) out += '<circle r="4" fill="' + s.c + '" stroke="#fff" stroke-width="1.5"/>'; });
    out += "</g>";
    svg.innerHTML = out;
    svg._o = { o: o, X: X, Y: Y, L0: L0, pw: pw, n: n, W: W };
    if (!svg._wired) {
      svg._wired = true;
      var tip = box.querySelector(".tip");
      var move = function (e) {
        var st = svg._o, pt = e.touches && e.touches[0] ? e.touches[0] : e, rect = svg.getBoundingClientRect();
        var px = pt.clientX - rect.left, k = st.n < 2 ? 0 : Math.round((px - st.L0) / st.pw * (st.n - 1));
        k = Math.max(0, Math.min(st.n - 1, k));
        var g = svg.querySelector(".hov"), ln = g.querySelector("line"), cs = g.querySelectorAll("circle"), ci = 0, x = st.X(k);
        ln.setAttribute("x1", x); ln.setAttribute("x2", x);
        st.o.series.forEach(function (s) { if (!s.bar) { var c = cs[ci++], v = s.v[k]; if (c) { if (v == null) c.style.display = "none"; else { c.style.display = ""; c.setAttribute("cx", x); c.setAttribute("cy", st.Y(v)); } } } });
        g.style.display = "";
        tip.innerHTML = st.o.tip(k); tip.style.display = "block";
        var tw = tip.offsetWidth, left = x + 14; if (left + tw > st.W - 4) left = x - tw - 14; tip.style.left = Math.max(2, left) + "px"; tip.style.top = "4px";
        if (e.cancelable && e.touches) e.preventDefault();
      };
      var hide = function () { svg.querySelector(".hov").style.display = "none"; tip.style.display = "none"; };
      if (window.PointerEvent) {
        svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move);
        svg.addEventListener("pointerleave", function (e) { if (e.pointerType !== "touch") hide(); });
      } else {
        svg.addEventListener("mousemove", move); svg.addEventListener("mouseleave", hide);
        svg.addEventListener("touchstart", move); svg.addEventListener("touchmove", move);
      }
      document.addEventListener("pointerdown", function (e) { if (!box.contains(e.target)) hide(); });
    }
  }

  function dot(c) { return '<i class="dot" style="background:' + c + '"></i>'; }
  function renderPoint(p) {
    if (!p || !p.hourly || !p.hourly.time) return;
    var h = p.hourly, last = hrrrLast(h);
    if (last < 0) return;
    var start = ptStartIdx(h.time, last, nowKeyCT()), end = last;
    function cut(a) { return (a || []).slice(start, end + 1); }
    var times = h.time.slice(start, end + 1), T = cut(h.temperature_2m), DP = cut(h.dew_point_2m), G = cut(h.wind_gusts_10m), WS = cut(h.wind_speed_10m), PR = cut(h.precipitation), CP = cut(h.cape), WD = cut(h.wind_direction_10m);
    var S = hrrrSummary(h, start, end), lbl = function (i) { return i >= 0 ? ptLabel(h.time[i]) : ""; };
    var runTxt = p.run_utc ? "Based on the " + fmtCT(new Date(p.run_utc), { weekday: "short", hour: "numeric" }) + " model run" : "Based on the latest HRRR model run";
    $("ptModel").textContent = runTxt + " · covers now through " + ptLabel(h.time[end]) + " CT (" + S.hours + " hours) · data via Open-Meteo";

    var storm = S.noFuel ? "Low" : S.storm;
    var cards = [
      ["Warmest", Math.round(S.warmV) + "°F", lbl(S.warm), "#ff8a5c"],
      ["Coldest", Math.round(S.coldV) + "°F", lbl(S.cold), "#4fb3ff"],
      ["Peak gusts", Math.round(S.gustV) + " mph", lbl(S.gust), "#a78bfa"],
      ["Rain", S.dry ? "None" : S.rain.toFixed(2) + '"', S.dry ? "Dry — no rain expected" : "Wettest hour: " + lbl(S.wet) + " (" + S.wetAmt.toFixed(2) + '")', "#38bdf8"],
      ["Storm potential", storm, S.noFuel ? "No storm fuel expected" : "Peak " + lbl(S.capeIdx) + " (" + Math.round(S.capeMax) + " J/kg)", storm === "High" ? "#fb7185" : storm === "Moderate" ? "#facc15" : "#4ade80"]
    ];
    $("ptSummary").innerHTML = cards.map(function (c) { return '<div class="sum" style="--c:' + c[3] + '"><span class="k2">' + c[0] + '</span><b>' + esc(c[1]) + '</b><small>' + esc(c[2]) + "</small></div>"; }).join("");
    $("ptLine").textContent = "Next " + S.hours + " hours: warmest " + Math.round(S.warmV) + "° (" + lbl(S.warm) + "), coldest " + Math.round(S.coldV) + "° (" + lbl(S.cold) + "), gusts up to " + Math.round(S.gustV) + " mph (" + lbl(S.gust) + "), " +
      (S.dry ? "no rain expected" : S.rain.toFixed(2) + ' in of rain') + ", and " + storm.toLowerCase() + " thunderstorm potential" + (S.noFuel ? " (no storm fuel)" : "") + ".";

    $("ptStrip").innerHTML = times.map(function (t, i) {
      var hh = ptHour(t), day = (i === 0 || hh === 0) ? '<span class="dtag">' + ptDay(t) + "</span>" : "", r = PR[i] || 0, wd = WD[i] != null ? compass(WD[i]) + " " : "";
      return '<div class="hr' + (i === 0 ? " now" : "") + (hh === 0 ? " dayst" : "") + '" role="listitem">' + day + '<span class="tm">' + (i === 0 ? "Now" : hr12(hh)) + '</span><span class="tp">' + (T[i] == null ? "—" : Math.round(T[i]) + "°") + '</span><span class="wn">' + (WS[i] == null ? "—" : wd + Math.round(WS[i])) + '</span><span class="gs">' + (G[i] == null ? "" : "g " + Math.round(G[i])) + '</span><span class="rn' + (r >= 0.005 ? " wet" : "") + '">' + (r >= 0.005 ? r.toFixed(2) : "0") + '"</span></div>';
    }).join("");

    var tipHead = function (k) { return '<div class="th">' + (k === 0 ? "Now · " : "") + esc(ptLabel(times[k])) + " CT</div>"; };
    var row = function (c, name, v) { return '<div>' + dot(c) + esc(name) + ": <b>" + v + "</b></div>"; };
    ptState = { charts: [
      ["chTemp", { times: times, series: [{ v: T, c: "#ff8a5c" }, { v: DP, c: "#4fb3ff" }], tip: function (k) { return tipHead(k) + row("#ff8a5c", "Temperature", T[k] == null ? "—" : Math.round(T[k]) + "°F") + row("#4fb3ff", "Dew point", DP[k] == null ? "—" : Math.round(DP[k]) + "°F"); } }],
      ["chWind", { times: times, zero: true, minMax: 10, series: [{ v: G, c: "#a78bfa" }, { v: WS, c: "#5eead4" }], tip: function (k) { return tipHead(k) + row("#a78bfa", "Gusts", G[k] == null ? "—" : Math.round(G[k]) + " mph") + row("#5eead4", "Steady wind", (WD[k] != null ? compass(WD[k]) + " " : "") + (WS[k] == null ? "—" : Math.round(WS[k]) + " mph")); } }],
      ["chRain", { times: times, zero: true, minMax: 0.1, emptyMsg: S.dry ? "No rain expected" : "", series: [{ v: PR, c: "#38bdf8", bar: true }], tip: function (k) { return tipHead(k) + row("#38bdf8", "Rain this hour", (PR[k] || 0).toFixed(2) + '"'); } }],
      ["chCape", { times: times, zero: true, minMax: 2000, bands: [500, 1500, 2000], bandLabels: true, emptyMsg: "", series: [{ v: CP, c: "#facc15", bar: true, colorFn: function (v) { return v < 500 ? "#4ade80" : v <= 1500 ? "#facc15" : "#fb7185"; } }], tip: function (k) { var v = CP[k] || 0; return tipHead(k) + row("#facc15", "Thunderstorm potential", stormLevel(v) + " (" + Math.round(v) + " J/kg)"); } }]
    ] };
    var banner = $("stormBanner");
    if (S.noFuel) { banner.className = "banner low"; banner.textContent = "Low — no storm fuel expected through " + ptLabel(h.time[end]) + ". The model shows no thunderstorm energy (CAPE 0 J/kg) for Lawton."; $("chCape").parentNode.style.display = "none"; }
    else { banner.className = "banner " + S.storm.toLowerCase(); banner.textContent = S.storm + " — peak storm energy " + Math.round(S.capeMax) + " J/kg around " + ptLabel(h.time[S.capeIdx]) + "."; $("chCape").parentNode.style.display = ""; }
    drawPointCharts();
    if (!ptWired) { ptWired = true; var rt; window.addEventListener("resize", function () { clearTimeout(rt); rt = setTimeout(drawPointCharts, 150); }); }
  }
  function drawPointCharts() { if (ptState) ptState.charts.forEach(function (c) { var el = $(c[0]); if (el && el.parentNode.style.display !== "none") drawChart(el, c[1]); }); }

  function renderLinks() {
    var now = new Date(), utc = now.getUTCFullYear() + ("0" + (now.getUTCMonth() + 1)).slice(-2) + ("0" + now.getUTCDate()).slice(-2) + "-" + ("0" + now.getUTCHours()).slice(-2) + "00";
    var L2 = [["Simulated radar", "Where the model thinks rain and storms will be", "radar-reflectivity"], ["Rotation in storms", "Storm-relative helicity", "storm-relative-helicity"], ["Strong updrafts", "Updraft helicity", "updraft-helicity"], ["Supercell chance", "Supercell composite", "supercell-composite"], ["Storm energy", "Surface-based CAPE", "cape-surface"], ["Lightning", "Lightning flash rate", "lightning-flash-rate"]];
    $("links").innerHTML = L2.map(function (x) { return '<a target="_blank" rel="noopener" href="' + WU + x[2] + "/" + utc + 'z.html">' + esc(x[0]) + "<small>" + esc(x[1]) + " · opens weather.us ↗</small></a>"; }).join("") +
      '<a target="_blank" rel="noopener" href="https://radar.weather.gov/station/KFDR/standard">Frederick radar (KFDR)<small>Live NWS radar · opens weather.gov ↗</small></a>' +
      '<a target="_blank" rel="noopener" href="https://www.spc.noaa.gov/products/outlook/">Storm Prediction Center outlooks<small>Official severe weather outlooks · opens spc.noaa.gov ↗</small></a>' +
      '<a target="_blank" rel="noopener" href="https://www.weather.gov/oun/">NWS Norman<small>Local forecast office · opens weather.gov ↗</small></a>';
  }

  /* ---------------- Live refresh ---------------- */
  function refreshLive() {
    var jobs = [liveAlerts().catch(function () { return false; })];
    var st = D && D.nws && D.nws.observation && D.nws.observation.station;
    if (st) jobs.push(liveObs(st).catch(function () {}));
    if (D && D.nws && D.nws.grid) jobs.push(liveForecast(D.nws.grid).catch(function () {}));
    Promise.all(jobs).then(function (r) { $("live").textContent = (r[0] ? "refreshed " : "build data · ") + fmtCT(new Date()); });
  }

  function start() {
    initMap(); wireControls(); renderLinks();
    getJSON("data/dashboard.json?_=" + Date.now()).then(function (d) {
      D = d; if (d.lat) { LAT = d.lat; LON = d.lon; }
      applyView(view);
      $("built").textContent = d.built_ct || "—";
      var n = d.nws || {};
      renderAlerts(n.alerts || [], false); renderObs(n.observation); renderForecast(n.forecast); renderSPC(d.spc); renderPoint(d.point);
      buildHrrr();
    }).catch(function (e) { $("built").textContent = "build data unavailable"; console.error(e); })
      .then(function () { return buildRadar(); })
      .then(function () { setMode(mode); refreshLive(); });
    setInterval(refreshLive, 5 * 60 * 1000);
    setInterval(function () { var keep = mode; buildRadar().then(function () { if (keep === "radar" && mode === "radar" && !timer) show(radarLayers.length - 1); }); }, 5 * 60 * 1000);
    setInterval(function () { getJSON("data/dashboard.json?_=" + Date.now()).then(function (d) { if (D && d.built_utc !== D.built_utc) location.reload(); }).catch(function () {}); }, 10 * 60 * 1000);
    setTimeout(function () { $("play").focus({ preventScroll: true }); }, 300);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
