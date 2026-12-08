# Lawton Storm & Model Dashboard (HRRR)

A free, self-updating weather page for Lawton, OK: live NEXRAD radar loop, NOAA HRRR
simulated-radar (max reflectivity) frames every 15 minutes out 18 hours, NWS alerts,
current conditions and forecast, SPC outlooks, and HRRR hourly point charts.

- **Live page:** https://oliversenterprises-viral.github.io/lawton-wx/
- **Updates:** GitHub Actions (`.github/workflows/build.yml`) runs `build.py` every 30 minutes
  (`7,37 * * * *`) and on demand, then deploys straight to GitHub Pages. No commits are made per run.
- **Live in the browser:** alerts, conditions, forecast and radar also refresh every 5 minutes.
- **Location:** the Home point comes from the repo Actions variables `HOME_LAT` / `HOME_LON`
  (exact, not committed). Without them the build uses a rounded Lawton point.
- **Map views:** Home (zoom 11, centered on home) and Area (zoom 8, Lawton / SW Oklahoma).
- **Controls:** ← / → step frames, Space or Enter play/pause, works with a TV remote D-pad.

Data: NOAA HRRR via Iowa Environmental Mesonet, NWS api.weather.gov, NOAA SPC, Open-Meteo.
Not an official warning source.
