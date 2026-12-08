# Solar Condition — Omarchy bar plugin for HF DXers

English | [日本語](README.ja.md)

Shows the indices a DXer checks before getting on the air, plus space weather
events in progress, in the Omarchy bar.

<img src="docs/screenshot-en.png" alt="Solar Condition popup" width="406">

The bar widget (`☼ 125 K2`) and its popup on a quiet day.

**Bar:** `☼ 125 K3` (SFI and Kp). While an event is in progress the icon changes,
NOAA scale codes are appended (`R2 S1 G3`), and the label is drawn in the urgent
color for anything at R/S/G 1 or worse.

**Popup** (left click):

- **Events in progress**
  - Radio blackout R1–R5 = Dellinger effect / SWF (from the GOES X-ray level, M1 and up)
  - Flare in progress (below M1)
  - Proton event S1–S5 = polar cap absorption (≥10 MeV ≥10 pfu)
  - Geomagnetic storm G1–G5 (Kp ≥5) / geomagnetic activity (Kp 4)
  - IMF Bz southward (≤ −10 nT), high-speed solar wind (≥600 km/s)
- NOAA R/S/G scales with the next-24h probabilities
- SFI, SSN, A-index, Kp, X-ray (current level and last flare), protons ≥10 MeV, solar wind, Bt/Bz
- Kp bar chart: past 24 h and the 24 h forecast
- HF band forecast for day and night (N0NBH / hamqsl.com)
- SWPC alerts, watches and warnings issued in the last 24 h

Middle-click refreshes.

## Notifications

Checked after every refresh round:

- **Start** — an event begins.
- **Worse** — it gets stronger than anything already announced (R1 → R2, or a
  C flare growing into an R1 blackout: flare/blackout and Kp 4/storm are each
  one event).
- **Ongoing** — only if `renotifyMinutes` is set: a reminder every N minutes
  while it lasts. Otherwise an event that continues is not announced again.
- **End** — the event has been absent for two rounds and `endGraceMinutes`,
  so a value wobbling around a threshold doesn't flap. Shows the peak and how
  long it lasted.

By default only significant events notify (R/S/G 1 and up, Bz ≤ −20 nT).
`notifyMinor` adds flares below M1, Kp 4, Bz ≤ −10 nT and fast solar wind.
Events already in progress when the shell starts are adopted without a
notification; their end is still announced.

## Install

```bash
omarchy plugin add https://github.com/shignax/omarchy-solar-condition.git --enable
```

`--enable` turns the plugin on and asks where to put it on the bar. To place it
yourself instead:

```bash
omarchy bar put hamradio.solar-condition --section right
```

Update with `omarchy plugin update hamradio.solar-condition`.

### Remove

```bash
omarchy plugin remove hamradio.solar-condition
```

This disables the plugin and deletes its folder. Its settings stay in
`~/.config/omarchy/shell.json` until you remove the widget's entry there.

### From a local checkout (development)

```bash
dest=~/.config/omarchy/plugins/hamradio.solar-condition
mkdir -p "$dest/i18n"
cp manifest.json BarWidget.qml Model.js "$dest/"
cp i18n/*.json "$dest/i18n/"
omarchy bar put hamradio.solar-condition --section right
```

Copy the files rather than symlinking the folder: Omarchy rejects symlinked
plugin folders. Repeat the `cp` lines after each change. If the bar keeps showing old code, run
`omarchy restart shell`. To remove a copy installed this way, run
`omarchy plugin remove hamradio.solar-condition`; it is moved to a backup
folder instead of being deleted.

## Settings

Set these on the widget's entry, e.g. `omarchy bar set hamradio.solar-condition refreshMinutes 15`.

| key | default | |
|---|---|---|
| `backgroundRefresh` | `true` | Fetch in the background. When `false`, nothing is fetched until the popup is opened. |
| `refreshMinutes` | `10` | 5–120 |
| `hamqsl` | `true` | Fetch the N0NBH band forecast (at most every 30 minutes) |
| `notifications` | `true` | Desktop notifications |
| `notifyMinor` | `false` | Also notify minor events (flares below M1, Kp 4, Bz ≤ −10 nT, fast solar wind) |
| `renotifyMinutes` | `0` | Remind every N minutes while an event lasts (e.g. `60`); `0` never |
| `endGraceMinutes` | `15` | How long an event must be gone before its end is announced (0–180) |

### Example: notify everything, remind hourly

```bash
omarchy bar set hamradio.solar-condition notifyMinor true --json
omarchy bar set hamradio.solar-condition renotifyMinutes 60 --json
```

Pass `--json` so `true` and numbers are stored as JSON values rather than
strings (`notifyMinor` only turns on for a real `true`). Check a value with
`omarchy bar get hamradio.solar-condition notifyMinor`.

## Data sources

This plugin computes nothing itself except the event detection; every number
comes from the sources below. The widget shows "Data: NOAA SWPC · Band
forecast: N0NBH hamqsl.com" at the bottom of the popup.

- **NOAA Space Weather Prediction Center (SWPC)** — https://www.swpc.noaa.gov/
- **N0NBH Solar-Terrestrial Data (Paul L. Herrman, N0NBH)** — https://www.hamqsl.com/solar.html

| Shown as | Source | URL |
|---|---|---|
| SFI (10.7 cm solar flux) | NOAA SWPC, Geophysical Alert Message (WWV); the newer 10.7 cm flux report if there is one | `https://services.swpc.noaa.gov/text/wwv.txt`<br>`https://services.swpc.noaa.gov/products/summary/10cm-flux.json` |
| A-index | NOAA SWPC, Geophysical Alert Message (WWV) | `https://services.swpc.noaa.gov/text/wwv.txt` |
| Kp, Kp chart (past and forecast) | NOAA SWPC, planetary K-index observed + forecast | `https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json` |
| SSN (sunspot number) | N0NBH; if unavailable, NOAA SWPC daily solar indices (previous day) | `https://www.hamqsl.com/solarxml.php`<br>`https://services.swpc.noaa.gov/text/daily-solar-indices.txt` |
| X-ray level, latest flare | NOAA SWPC, GOES primary satellite X-ray flares | `https://services.swpc.noaa.gov/json/goes/primary/xray-flares-latest.json` |
| Protons ≥10 MeV | NOAA SWPC, GOES primary satellite integral protons | `https://services.swpc.noaa.gov/json/goes/primary/integral-protons-6-hour.json` |
| Solar wind speed | NOAA SWPC, real-time solar wind summary | `https://services.swpc.noaa.gov/products/summary/solar-wind-speed.json` |
| Bt / Bz | NOAA SWPC, real-time solar wind magnetic field summary | `https://services.swpc.noaa.gov/products/summary/solar-wind-mag-field.json` |
| R / S / G scales and probabilities | NOAA SWPC, NOAA Space Weather Scales | `https://services.swpc.noaa.gov/products/noaa-scales.json` |
| SWPC alerts | NOAA SWPC, alerts, watches and warnings | `https://services.swpc.noaa.gov/products/alerts.json` |
| HF band forecast, noise level | N0NBH, calculated band conditions | `https://www.hamqsl.com/solarxml.php` |

**Events in progress** are judged by this plugin from the data above: a radio
blackout (Dellinger effect) from the GOES X-ray level, a proton event from the
≥10 MeV proton flux, a geomagnetic storm from Kp — each raised to NOAA's own
R/S/G scale when that is higher — plus Bz and solar wind speed thresholds. They
are not official NOAA event declarations; for those, see the SWPC alerts.

### Network use

All read-only HTTPS GETs, about 100 KB per round, every `refreshMinutes`
(N0NBH at most every 30 minutes). Requests are made with `curl` (8.4 or newer,
part of Omarchy), run with an argument list rather than a shell. curl enforces
each feed's byte limit while receiving (`--max-filesize`), allows HTTPS only and
times out after 20 seconds, so the shell never buffers an oversized response.
What it returns is validated in `Model.js`, and all text is shown as plain text.

## Tests

```bash
node --test tests/
```

## Translations

All user-facing text lives in `i18n/<lang>.json`, one flat catalog per Omarchy
language code (`en`, `ja`, `de`, `pt-BR`…; the full list is in
`/usr/share/omarchy/default/i18n/locales.json`). The widget follows the
language chosen under Setup > Region > Language, live. A key missing from a
catalog falls back to the base language (`pt-BR` → `pt`), then to `en.json`.

To add a language, copy `en.json` to `i18n/<code>.json` and translate the
values. Keep the `%1`, `%2` placeholders (their order may change), and leave
brand names and units (SFI, Kp, pfu, nT, N0NBH) as they are. SWPC alert
headlines are shown as NOAA issues them, in English.

## License

MIT — see [LICENSE](LICENSE). The data shown comes from the providers listed
under [Data sources](#data-sources).
