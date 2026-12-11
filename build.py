#!/usr/bin/env python3
"""Build the Lawton Storm & Model Dashboard static site.

Fetches NOAA HRRR forecast reflectivity frames (15-minute steps, via the
Iowa Environmental Mesonet WMS), NWS alerts / forecast / latest observation,
SPC outlooks and an HRRR point forecast (Open-Meteo), then writes everything
into ./_site for GitHub Pages. Standard library only.

Location: the home point comes from the HOME_LAT / HOME_LON Actions variables
(exact, not rounded), so it is not stored in a committed file. Without them the
build falls back to a 2-decimal Lawton point.
"""
from __future__ import annotations

import json
import math
import os
import re
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "_site"
CT = ZoneInfo("America/Chicago")


def _coord(name: str, default: float) -> float:
    try:
        v = float(os.environ.get(name) or default)
    except ValueError:
        v = default
    return v  # exact; values come from the HOME_LAT / HOME_LON Actions variables


LAT = _coord("HOME_LAT", 34.60)
LON = _coord("HOME_LON", -98.40)
UA = os.environ.get(
    "WX_USER_AGENT",
    "LawtonWxDashboard/2.0 (personal weather page; https://github.com/oliversenterprises-viral/lawton-wx)",
)
# Map window around Lawton (lon/lat), covers the default map view.
BBOX = (-100.0, 33.4, -96.96, 35.8)
IMG_W, IMG_H = 2048, 1616
FRAME_MINUTES = list(range(0, 18 * 60 + 1, 15))  # 0..18 h every 15 min (73 frames)
WMS = "https://mesonet.agron.iastate.edu/cgi-bin/wms/hrrr/refd.cgi"
IEM_META = "https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr/refd_{m:04d}.json"
SEVERE = {"Tornado Warning", "Severe Thunderstorm Warning", "Flash Flood Warning"}
OM_VARS = (
    "temperature_2m,dew_point_2m,relative_humidity_2m,apparent_temperature,precipitation,"
    "cape,convective_inhibition,lifted_index,wind_speed_10m,wind_gusts_10m,wind_direction_10m,"
    "cloud_cover,pressure_msl,weather_code,wind_speed_500hPa,wind_direction_500hPa"
)


def log(msg: str) -> None:
    print(f"build: {msg}", flush=True)


def get(url: str, *, accept: str = "*/*", timeout: float = 20, retries: int = 3) -> bytes:
    last: Exception | None = None
    for i in range(retries):
        try:
            with urlopen(Request(url, headers={"User-Agent": UA, "Accept": accept}), timeout=timeout) as r:
                body = r.read()
                if not body:
                    raise URLError("empty response")
                return body
        except (HTTPError, URLError, TimeoutError, OSError) as e:
            last = e
            log(f"GET fail {i + 1}/{retries} {url[:120]} ({e})")
            if i < retries - 1:
                time.sleep((1.0, 3.0, 6.0)[i])
    raise last or URLError(url)


def get_json(url: str, **kw):
    kw.setdefault("accept", "application/geo+json, application/json")
    return json.loads(get(url, **kw))


def ct_str(dt: datetime) -> str:
    return dt.astimezone(CT).strftime("%a %b %-d, %-I:%M %p CT")


def merc(lon: float, lat: float) -> tuple[float, float]:
    x = lon * 20037508.34 / 180.0
    y = math.log(math.tan((90 + lat) * math.pi / 360.0)) / (math.pi / 180.0) * 20037508.34 / 180.0
    return x, y


# ---------------- HRRR reflectivity frames ----------------
def build_frames() -> dict:
    fdir = SITE / "frames"
    fdir.mkdir(parents=True, exist_ok=True)
    x0, y0 = merc(BBOX[0], BBOX[1])
    x1, y1 = merc(BBOX[2], BBOX[3])
    meta0 = get_json(IEM_META.format(m=0))
    init = meta0["model_init_utc"]
    init_dt = datetime.fromisoformat(init.replace("Z", "+00:00"))
    frames = []
    for m in FRAME_MINUTES:
        url = (
            f"{WMS}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=refd_{m:04d}&STYLES="
            f"&SRS=EPSG:3857&BBOX={x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f}"
            f"&WIDTH={IMG_W}&HEIGHT={IMG_H}&FORMAT=image/png&TRANSPARENT=true"
        )
        try:
            body = get(url, timeout=30, retries=2)
            if not body.startswith(b"\x89PNG"):
                raise URLError("not a PNG")
        except Exception as e:
            log(f"frame F{m:04d} skipped ({e})")
            continue
        name = f"hrrr_{m:04d}.png"
        (fdir / name).write_bytes(body)
        valid = init_dt.timestamp() + m * 60
        frames.append({"file": f"frames/{name}", "minute": m, "valid_utc": datetime.fromtimestamp(valid, timezone.utc).isoformat()})
        time.sleep(0.15)  # be polite to IEM
    # Confirm the run did not roll over mid-download.
    try:
        meta_end = get_json(IEM_META.format(m=0))
        if meta_end.get("model_init_utc") != init:
            log(f"HRRR run changed during download ({init} -> {meta_end.get('model_init_utc')}); times use first run")
    except Exception:
        pass
    log(f"HRRR frames: {len(frames)}/{len(FRAME_MINUTES)} from run {init}")
    return {"init_utc": init_dt.isoformat(), "init_ct": ct_str(init_dt), "bbox": BBOX, "frames": frames}


# ---------------- Observation helpers (KLAW sky / gust fallbacks) ----------------
SKY_RANK = {"SKC": 0, "CLR": 0, "NSC": 0, "FEW": 1, "SCT": 2, "BKN": 3, "OVC": 4, "VV": 4}
SKY_TEXT = {0: "Clear", 1: "Mostly Clear", 2: "Partly Cloudy", 3: "Mostly Cloudy", 4: "Overcast"}
WX_PHEN = {"DZ": "Drizzle", "RA": "Rain", "SN": "Snow", "SG": "Snow Grains", "IC": "Ice Crystals", "PL": "Ice Pellets",
           "GR": "Hail", "GS": "Small Hail", "UP": "Precipitation", "BR": "Mist", "FG": "Fog", "FU": "Smoke", "VA": "Volcanic Ash",
           "DU": "Dust", "SA": "Sand", "HZ": "Haze", "PY": "Spray", "SQ": "Squalls", "FC": "Funnel Cloud", "SS": "Sandstorm", "DS": "Duststorm"}
WX_RE = re.compile(r"^(\+|-|VC)?(MI|PR|BC|DR|BL|SH|TS|FZ)?((?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|SQ|FC|SS|DS)*)$")


def parse_metar(raw):
    """Pull a gust (km/h) and a readable sky/weather phrase out of a raw METAR/SPECI string."""
    out = {"gust_kmh": None, "text": None}
    if not raw:
        return out
    body = re.split(r"\bRMK\b", raw)[0]
    toks = body.split()
    for t in toks:
        m = re.match(r"^(?:\d{3}|VRB)\d{2,3}G(\d{2,3})KT$", t)
        if m:
            out["gust_kmh"] = round(int(m.group(1)) * 1.852, 3)
            break
    sky = None
    wx = []
    for t in toks[2:]:
        m = re.match(r"^(SKC|CLR|NSC|FEW|SCT|BKN|OVC)(?:\d{3})?(?:CB|TCU)?$", t) or re.match(r"^(VV)\d{3}$", t)
        if m:
            r = SKY_RANK[m.group(1)]
            sky = r if sky is None else max(sky, r)
            continue
        m = WX_RE.match(t)
        if m and t and m.group(1) != "VC" and (m.group(3) or m.group(2) == "TS"):
            inten, desc, ph = m.group(1) or "", m.group(2) or "", m.group(3) or ""
            names = [WX_PHEN[ph[i:i + 2]] for i in range(0, len(ph), 2)]
            pre = {"-": "Light ", "+": "Heavy "}.get(inten, "")
            if desc == "TS":
                phrase = "Thunderstorm" + (" with " + pre + " and ".join(names) if names else "")
            elif desc == "SH":
                phrase = pre + (" and ".join(n + " Showers" if n in ("Rain", "Snow") else n for n in names) or "Showers")
            elif desc == "FZ":
                phrase = pre + "Freezing " + " and ".join(names)
            else:
                phrase = pre + " and ".join(names)
            if phrase and phrase not in wx:
                wx.append(phrase)
    if wx:
        out["text"] = " and ".join(wx)
    elif sky is not None:
        out["text"] = SKY_TEXT[sky]
    return out


def _ts(p):
    try:
        return datetime.fromisoformat(str(p.get("timestamp")).replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def _val(q):
    return q.get("value") if isinstance(q, dict) else None


def pick_obs(features, max_age_s=90 * 60):
    """Newest observation with a temperature; repair a blank sky text / missing gust from its raw METAR,
    or (only for blanks the METAR cannot explain) from an observation within max_age_s before it."""
    props = [f.get("properties") or {} for f in features or []]
    props = [p for p in props if _ts(p) is not None]
    props.sort(key=lambda p: _ts(p), reverse=True)
    base = next((p for p in props if _val(p.get("temperature")) is not None), None)
    if base is None:
        return None
    out = dict(base)
    derived = []
    t0 = _ts(base)
    older = [p for p in props if _ts(p) < t0 and t0 - _ts(p) <= max_age_s]
    raw = parse_metar(base.get("rawMessage"))
    has_raw = bool(base.get("rawMessage"))
    if not (base.get("textDescription") or "").strip():
        text = raw["text"]
        if not text:
            text = next(((p.get("textDescription") or "").strip() for p in older if (p.get("textDescription") or "").strip()), None)
        if text:
            out["textDescription"] = text
            derived.append("textDescription")
    if _val(base.get("windGust")) is None:
        g = raw["gust_kmh"]
        if g is None and not has_raw:
            ws = _val(base.get("windSpeed"))
            if ws is not None and ws >= 16:  # gusts are only worth borrowing while the wind is up (about 10 mph or more)
                g = next((_val(p.get("windGust")) for p in older if _val(p.get("windGust")) is not None), None)
        if g is not None:
            out["windGust"] = {"unitCode": "wmoUnit:km_h-1", "value": g, "qualityControl": "derived"}
            derived.append("windGust")
    if derived:
        out["derived"] = derived
    return out


# ---------------- NWS ----------------
def build_nws() -> dict:
    out: dict = {}
    pt = get_json(f"https://api.weather.gov/points/{LAT},{LON}")["properties"]
    out["grid"] = {"office": pt["gridId"], "x": pt["gridX"], "y": pt["gridY"]}
    out["zones"] = {"forecast": pt.get("forecastZone", "").rsplit("/", 1)[-1], "county": pt.get("county", "").rsplit("/", 1)[-1]}
    try:
        fc = get_json(pt["forecast"])["properties"]
        out["forecast"] = {
            "updated": fc.get("updateTime") or fc.get("generatedAt"),
            "periods": [
                {k: p.get(k) for k in ("name", "isDaytime", "temperature", "temperatureUnit", "windSpeed", "windDirection", "shortForecast", "detailedForecast", "icon", "probabilityOfPrecipitation")}
                for p in (fc.get("periods") or [])[:8]
            ],
        }
    except Exception as e:
        log(f"NWS forecast failed ({e})")
    try:
        st = get_json(pt["observationStations"])["features"]
        for f in st[:3]:
            sid = f["properties"]["stationIdentifier"]
            try:
                try:
                    ob = pick_obs(get_json(f"https://api.weather.gov/stations/{sid}/observations?limit=6").get("features"))
                except Exception as e:
                    log(f"obs list {sid} failed ({e}); using latest")
                    ob = get_json(f"https://api.weather.gov/stations/{sid}/observations/latest")["properties"]
                if not ob or (ob.get("temperature") or {}).get("value") is None:
                    continue
                out["observation"] = {"station": sid, "name": f["properties"].get("name"), **{k: ob.get(k) for k in (
                    "timestamp", "textDescription", "icon", "temperature", "dewpoint", "windDirection", "windSpeed",
                    "windGust", "barometricPressure", "visibility", "relativeHumidity", "windChill", "heatIndex")}}
                break
            except Exception as e:
                log(f"obs {sid} failed ({e})")
    except Exception as e:
        log(f"stations failed ({e})")
    try:
        al = get_json(f"https://api.weather.gov/alerts/active?point={LAT},{LON}")
        out["alerts"] = [
            {k: (a.get("properties") or {}).get(k) for k in ("event", "headline", "severity", "urgency", "onset", "ends", "expires", "description", "instruction", "senderName", "areaDesc")}
            | {"geometry": a.get("geometry")}
            for a in al.get("features") or []
        ]
    except Exception as e:
        log(f"alerts failed ({e})")
    return out


# ---------------- SPC ----------------
def _in_ring(x, y, ring):
    c = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i][0], ring[i][1]
        x2, y2 = ring[(i + 1) % n][0], ring[(i + 1) % n][1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1 + 0.0) + x1:
            c = not c
    return c


def _hit(geom, x, y):
    if not geom:
        return False
    polys = geom["coordinates"] if geom.get("type") == "MultiPolygon" else [geom.get("coordinates") or []]
    return any(p and _in_ring(x, y, p[0]) and not any(_in_ring(x, y, h) for h in p[1:]) for p in polys)


SPC_RANK = {"TSTM": 1, "MRGL": 2, "SLGT": 3, "ENH": 4, "MDT": 5, "HIGH": 6}
SPC_WORDS = (("GENERAL", 1), ("MARGINAL", 2), ("SLIGHT", 3), ("ENHANCED", 4), ("MODERATE", 5), ("HIGH", 6))


def spc_rank(props) -> int:
    """Rank an SPC categorical polygon: TSTM < MRGL < SLGT < ENH < MDT < HIGH (0 = unknown)."""
    lab = str(props.get("LABEL") or "").strip().upper()
    if lab in SPC_RANK:
        return SPC_RANK[lab]
    l2 = str(props.get("LABEL2") or "").upper()
    for word, r in SPC_WORDS:
        if word in l2:
            return r
    return 0


def spc_pick(features, lon, lat):
    """Highest-risk category among all polygons containing the point; None if no polygon contains it."""
    best, best_rank = None, -1
    for ft in features or []:
        if _hit(ft.get("geometry") or {}, lon, lat):
            p = ft.get("properties") or {}
            r = spc_rank(p)
            if r > best_rank:
                best, best_rank = p.get("LABEL2") or p.get("LABEL"), r
    return best


def build_spc() -> dict:
    out = {}
    for day in (1, 2, 3):
        label, summary = "No thunderstorm risk", ""
        try:
            geo = get_json(f"https://www.spc.noaa.gov/products/outlook/day{day}otlk_cat.lyr.geojson")
            label = spc_pick(geo.get("features"), LON, LAT) or label
        except Exception as e:
            log(f"SPC day{day} geojson failed ({e})")
            label = None
        try:
            html = get(f"https://www.spc.noaa.gov/products/outlook/day{day}otlk.html").decode("utf-8", "ignore")
            m = re.search(r"\.\.\.SUMMARY\.\.\.(.{40,800}?)(?:\.\.\.|\n\n\s*\.\.)", html, re.S)
            if m:
                summary = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", m.group(1))).strip(" .")[:500]
        except Exception as e:
            log(f"SPC day{day} text failed ({e})")
        out[f"day{day}"] = {"label": label, "summary": summary,
                            "image": f"https://www.spc.noaa.gov/products/outlook/day{day}otlk.gif" if day < 3 else "https://www.spc.noaa.gov/products/outlook/day3otlk.gif"}
    return out


# ---------------- HRRR point forecast ----------------
def build_point() -> dict:
    for model in ("ncep_hrrr_conus", "gfs_hrrr", "best_match"):
        try:
            d = get_json(
                "https://api.open-meteo.com/v1/forecast"
                f"?latitude={LAT}&longitude={LON}&models={model}&timezone=America/Chicago&forecast_hours=48"
                f"&hourly={OM_VARS}&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch"
            )
            h = d.get("hourly") or {}
            if sum(1 for v in h.get("temperature_2m") or [] if v is not None) < 6:
                raise URLError("no temps")
            run = {}
            if model == "ncep_hrrr_conus":
                try:
                    meta = get_json("https://api.open-meteo.com/data/ncep_hrrr_conus/static/meta.json")
                    t = meta.get("last_run_initialisation_time")
                    if t:
                        rd = datetime.fromtimestamp(int(t), timezone.utc)
                        run = {"run_utc": rd.isoformat(), "run_ct": ct_str(rd)}
                except Exception as e:
                    log(f"Open-Meteo run time unavailable ({e})")
            return {"model": model, "hourly": h, **run}
        except Exception as e:
            log(f"Open-Meteo {model} failed ({e})")
    return {}


def main() -> int:
    if SITE.exists():
        shutil.rmtree(SITE)
    (SITE / "data").mkdir(parents=True)
    for f in ("index.html", "app.js", "style.css"):
        shutil.copy2(ROOT / f, SITE / f)
    (SITE / ".nojekyll").write_text("")
    built = datetime.now(timezone.utc)
    data = {"built_utc": built.isoformat(), "built_ct": ct_str(built), "lat": LAT, "lon": LON, "errors": []}
    for key, fn in (("hrrr", build_frames), ("nws", build_nws), ("spc", build_spc), ("point", build_point)):
        try:
            data[key] = fn()
        except Exception as e:
            log(f"{key} failed: {e}")
            data["errors"].append(f"{key}: {e}")
            data[key] = {}
    alerts = (data.get("nws") or {}).get("alerts") or []
    data["severe"] = [a["event"] for a in alerts if a.get("event") in SEVERE]
    (SITE / "data" / "dashboard.json").write_text(json.dumps(data, separators=(",", ":")))
    n = len((data.get("hrrr") or {}).get("frames") or [])
    log(f"done {data['built_ct']}: {n} HRRR frames, {len(alerts)} alerts, errors={data['errors']}")
    # Fail only if nothing useful could be built (the previous deploy stays up).
    if n == 0 and not data.get("nws"):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
