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

  /* ---------------- Current conditions ---------------- */
  /* Feels-like: NWS wind chill (<=50F, wind >3 mph) or NWS heat index (>=80F); otherwise the Australian BoM apparent temperature. All inputs from the observation shown in the card. */
  function rhFromDew(tC, dC) {
    if (tC == null || dC == null) return null;
    var es = function (x) { return Math.exp(17.625 * x / (243.04 + x)); };
    return Math.max(0, Math.min(100, 100 * es(dC) / es(tC)));
  }
  function feelsLike(tF, rh, wMph) {
    if (tF == null || !isFinite(tF)) return null;
    var w = wMph != null && isFinite(wMph) ? Math.max(0, wMph) : null, h = rh != null && isFinite(rh) ? Math.max(0, Math.min(100, rh)) : null;
    if (tF <= 50 && w != null && w > 3) { var q = Math.pow(w, 0.16); return 35.74 + 0.6215 * tF - 35.75 * q + 0.4275 * tF * q; }
    if (tF >= 80 && h != null) {
      var hi = 0.5 * (tF + 61 + (tF - 68) * 1.2 + h * 0.094);
      if ((hi + tF) / 2 >= 80) {
        hi = -42.379 + 2.04901523 * tF + 10.14333127 * h - 0.22475541 * tF * h - 0.00683783 * tF * tF - 0.05481717 * h * h + 0.00122874 * tF * tF * h + 0.00085282 * tF * h * h - 0.00000199 * tF * tF * h * h;
        if (h < 13 && tF >= 80 && tF <= 112) hi -= ((13 - h) / 4) * Math.sqrt((17 - Math.abs(tF - 95)) / 17);
        else if (h > 85 && tF >= 80 && tF <= 87) hi += ((h - 85) / 10) * ((87 - tF) / 5);
      }
      return hi;
    }
    if (h == null) return null;
    var tC = (tF - 32) * 5 / 9, e = h / 100 * 6.105 * Math.exp(17.27 * tC / (237.7 + tC)), ms = (w == null ? 0 : w) * 0.44704;
    return (tC + 0.33 * e - 0.70 * ms - 4.00) * 9 / 5 + 32;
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
      ["Gusts", wg == null ? "—" : Math.round(wg) + " mph"],
      ["Dew point", dp == null ? "—" : Math.round(dp) + "°F"],
      ["Humidity", rh == null ? "—" : Math.round(rh) + "%"],
      ["Pressure", p == null ? "—" : (p / 3386.39).toFixed(2) + " inHg"],
      ["Visibility", vis == null ? "—" : Math.round(vis / 1609.34) + " mi"]
    ];
    $("nowStats").innerHTML = rows.map(function (r) { return "<div><dt>" + r[0] + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("");
    $("nowSrc").textContent = (o.station || "") + (o.timestamp ? " · observed " + fmtCT(new Date(o.timestamp)) : "");
  }
  function liveObs(station) {
    return getJSON("https://api.weather.gov/stations/" + station + "/observations/latest").then(function (j) {
      var p = j.properties || {}; if (val(p.temperature) == null) return; p.station = station; renderObs(p);
    });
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
      return '<li><span class="pill ' + a + '">Day ' + (i + 1) + "</span><div><b>" + esc(lab) + '</b><p class="muted">' + esc(d.summary || "") + "</p></div></li>";
    }).join("");
  }

  /* ---------------- Charts (SVG) ---------------- */
  function chart(svg, labels, series, opt) {
    opt = opt || {};
    var W = 600, H = 180, L0 = 34, R0 = 8, T0 = 10, B0 = 22, n = labels.length;
    var all = []; series.forEach(function (s) { s.v.forEach(function (x) { if (x != null) all.push(x); }); });
    if (!all.length || n < 2) { svg.innerHTML = '<text x="300" y="90" text-anchor="middle">No data</text>'; return; }
    var lo = opt.zero ? 0 : Math.floor(Math.min.apply(null, all) - 2), hi = Math.max.apply(null, all);
    hi = Math.max(hi * (opt.zero ? 1.15 : 1) + (opt.zero ? 0 : 2), opt.minMax || lo + 1);
    var X = function (i) { return L0 + (W - L0 - R0) * i / (n - 1); }, Y = function (v) { return T0 + (H - T0 - B0) * (1 - (v - lo) / (hi - lo)); };
    var out = "";
    for (var g = 0; g <= 3; g++) { var gv = lo + (hi - lo) * g / 3; out += '<line x1="' + L0 + '" x2="' + (W - R0) + '" y1="' + Y(gv) + '" y2="' + Y(gv) + '" stroke="#22314f"/><text x="' + (L0 - 4) + '" y="' + (Y(gv) + 4) + '" text-anchor="end">' + (opt.dec ? gv.toFixed(opt.dec) : Math.round(gv)) + "</text>"; }
    for (var i = 0; i < n; i += 6) out += '<text x="' + X(i) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(labels[i]) + "</text>";
    series.forEach(function (s) {
      if (s.bar) {
        var bw = (W - L0 - R0) / n * 0.8;
        s.v.forEach(function (v, i) { if (v) out += '<rect x="' + (X(i) - bw / 2) + '" y="' + Y(v) + '" width="' + bw + '" height="' + (Y(lo) - Y(v)) + '" fill="' + s.c + '" rx="2"/>'; });
      } else {
        var d = "", pen = false;
        s.v.forEach(function (v, i) { if (v == null) { pen = false; return; } d += (pen ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1); pen = true; });
        out += '<path d="' + d + '" fill="none" stroke="' + s.c + '" stroke-width="2.5" stroke-linejoin="round"/>';
      }
    });
    svg.innerHTML = out;
  }
  function renderPoint(p) {
    if (!p || !p.hourly || !p.hourly.time) return;
    var h = p.hourly, lab = h.time.map(function (t) {
      var hr = parseInt(t.slice(11, 13), 10);
      return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(t.slice(0, 10) + "T12:00:00Z").getUTCDay()] + " " + (hr % 12 || 12) + (hr < 12 ? "a" : "p");
    });
    $("ptModel").textContent = "Model: " + p.model + " via Open-Meteo";
    chart($("chTemp"), lab, [{ v: h.temperature_2m, c: "#ff8a5c" }, { v: h.dew_point_2m, c: "#4fb3ff" }]);
    chart($("chWind"), lab, [{ v: h.wind_gusts_10m, c: "#7c5cff" }, { v: h.wind_speed_10m, c: "#5eead4" }], { zero: true, minMax: 10 });
    chart($("chRain"), lab, [{ v: h.precipitation, c: "#38bdf8", bar: true }], { zero: true, minMax: 0.1, dec: 2 });
    chart($("chCape"), lab, [{ v: h.cape, c: "#facc15" }], { zero: true, minMax: 100 });
  }

  function renderLinks() {
    var now = new Date(), utc = now.getUTCFullYear() + ("0" + (now.getUTCMonth() + 1)).slice(-2) + ("0" + now.getUTCDate()).slice(-2) + "-" + ("0" + now.getUTCHours()).slice(-2) + "00";
    var L2 = [["Max. reflectivity (simulated radar)", "radar-reflectivity"], ["Storm relative helicity", "storm-relative-helicity"], ["Updraft helicity", "updraft-helicity"], ["Supercell Composite", "supercell-composite"], ["Surface-based CAPE", "cape-surface"], ["Lightning rate", "lightning-flash-rate"]];
    $("links").innerHTML = L2.map(function (x) { return '<a target="_blank" rel="noopener" href="' + WU + x[1] + "/" + utc + 'z.html">' + esc(x[0]) + "<small>weather.us HRRR</small></a>"; }).join("") +
      '<a target="_blank" rel="noopener" href="https://radar.weather.gov/station/KFDR/standard">KFDR Frederick radar<small>NWS</small></a>' +
      '<a target="_blank" rel="noopener" href="https://www.spc.noaa.gov/products/outlook/">SPC convective outlooks<small>NOAA SPC</small></a>' +
      '<a target="_blank" rel="noopener" href="https://www.weather.gov/oun/">NWS Norman<small>weather.gov</small></a>';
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
