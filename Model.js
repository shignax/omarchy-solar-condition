.pragma library

// Pure helpers for the Solar Condition widget: source URLs, validation of
// everything that comes back from the network, and the rules that turn the
// numbers into "events" (radio blackout, proton event, geomagnetic storm…).
// Nothing in here touches QML, so tests/model.test.mjs runs it under node.

var SWPC = "https://services.swpc.noaa.gov"

// Every source, with the most bytes we accept from it.
var SOURCES = {
  scales:  { url: SWPC + "/products/noaa-scales.json",                       max: 16 * 1024 },
  kp:      { url: SWPC + "/products/noaa-planetary-k-index-forecast.json",   max: 64 * 1024 },
  wwv:     { url: SWPC + "/text/wwv.txt",                                    max: 8 * 1024 },
  solar:   { url: SWPC + "/text/daily-solar-indices.txt",                    max: 32 * 1024 },
  f107:    { url: SWPC + "/products/summary/10cm-flux.json",                 max: 4 * 1024 },
  flare:   { url: SWPC + "/json/goes/primary/xray-flares-latest.json",       max: 8 * 1024 },
  protons: { url: SWPC + "/json/goes/primary/integral-protons-6-hour.json",  max: 512 * 1024 },
  wind:    { url: SWPC + "/products/summary/solar-wind-speed.json",          max: 4 * 1024 },
  mag:     { url: SWPC + "/products/summary/solar-wind-mag-field.json",      max: 4 * 1024 },
  alerts:  { url: SWPC + "/products/alerts.json",                            max: 256 * 1024 },
  hamqsl:  { url: "https://www.hamqsl.com/solarxml.php",                     max: 32 * 1024 }
}

var MAX_TEXT = 120
var MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 }

// ---- primitives ----------------------------------------------------------

function pad(n, width) {
  var s = String(n)
  while (s.length < width) s = "0" + s
  return s
}

// A finite number within [min, max], else NaN.
function num(value, min, max) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return NaN
  var n = typeof value === "number" ? value : Number(String(value).trim())
  if (!isFinite(n) || n < min || n > max) return NaN
  return n
}

// Plain, short, single-line text. Control characters and anything that
// could be read as markup are removed even though every sink is PlainText.
function cleanText(value, maxLen) {
  if (value === undefined || value === null) return ""
  var s = String(value).slice(0, 4096)
  s = s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ")
  s = s.replace(/[<>&"`\\]/g, "")
  s = s.replace(/\s+/g, " ").trim()
  var limit = maxLen || MAX_TEXT
  return s.length > limit ? s.slice(0, limit - 1) + "…" : s
}

// "2026-12-07T23:51:00Z", "2026-12-07T23:51:00", "2026-12-07 05:12:21.717"
// (all UTC) -> epoch ms, NaN if malformed or implausible.
function parseUtc(text) {
  var s = String(text === undefined || text === null ? "" : text).slice(0, 40)
  var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?Z?$/.exec(s)
  if (!m) return NaN
  var y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], se = m[6] ? +m[6] : 0
  if (y < 2000 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 60) return NaN
  return Date.UTC(y, mo - 1, d, h, mi, se)
}

// "2026 Dec 07 2105 UTC" -> epoch ms.
function parseSwpcStamp(text) {
  var m = /(\d{4}) ([A-Z][a-z]{2}) (\d{1,2}) (\d{2})(\d{2}) UTC/.exec(String(text || "").slice(0, 200))
  if (!m || !(m[2] in MONTHS)) return NaN
  var h = +m[4], mi = +m[5]
  if (h > 23 || mi > 59) return NaN
  return Date.UTC(+m[1], MONTHS[m[2]], +m[3], h, mi)
}

function utcClock(ms) {
  if (!isFinite(ms)) return ""
  var d = new Date(ms)
  return pad(d.getUTCHours(), 2) + ":" + pad(d.getUTCMinutes(), 2) + "Z"
}

function utcDate(ms) {
  if (!isFinite(ms)) return ""
  var d = new Date(ms)
  return pad(d.getUTCMonth() + 1, 2) + "/" + pad(d.getUTCDate(), 2)
}

function parseJson(text) {
  try { return JSON.parse(text) } catch (e) { return null }
}

// ---- X-ray classes -------------------------------------------------------

var XRAY_LETTERS = ["A", "B", "C", "M", "X"]

// W/m² (0.1-0.8 nm) -> "C1.6".
function xrayClass(flux) {
  var f = num(flux, 1e-10, 1e-1)
  if (isNaN(f)) return ""
  var exp = Math.floor(Math.log(f) / Math.LN10 + 1e-9)
  var idx = Math.min(Math.max(exp + 8, 0), 4)
  var mant = f / Math.pow(10, idx - 8)
  return XRAY_LETTERS[idx] + (Math.floor(mant * 10 + 1e-6) / 10).toFixed(1)
}

// "C1.6" -> W/m², NaN if not a class.
function xrayFlux(cls) {
  var m = /^([ABCMX])(\d{1,3}(?:\.\d{1,2})?)$/.exec(String(cls || "").trim())
  if (!m) return NaN
  return Number(m[2]) * Math.pow(10, XRAY_LETTERS.indexOf(m[1]) - 8)
}

// NOAA R scale for a flux: M1 R1, M5 R2, X1 R3, X10 R4, X20 R5.
function rScaleForFlux(flux) {
  if (!(flux > 0)) return 0
  if (flux >= 2e-3) return 5
  if (flux >= 1e-3) return 4
  if (flux >= 1e-4) return 3
  if (flux >= 5e-5) return 2
  if (flux >= 1e-5) return 1
  return 0
}

// NOAA S scale for ≥10 MeV integral proton flux (pfu).
function sScaleForFlux(pfu) {
  if (!(pfu >= 10)) return 0
  return Math.min(5, Math.floor(Math.log(pfu) / Math.LN10 + 1e-9))
}

// NOAA G scale for Kp.
function gScaleForKp(kp) {
  if (!(kp >= 5)) return 0
  return Math.min(5, Math.floor(kp + 1e-6) - 4)
}

// Kp 2.67 -> "3-", 2.33 -> "2+", 3 -> "3o"; the thirds NOAA quotes.
function kpThirds(kp) {
  if (!isFinite(kp)) return ""
  var thirds = Math.round(kp * 3)
  var base = Math.floor(thirds / 3), rem = thirds - base * 3
  if (rem === 0) return base + "o"
  if (rem === 1) return base + "+"
  return (base + 1) + "-"
}

// ---- NOAA scales -----------------------------------------------------------

function scaleLevel(v) {
  var n = num(v, 0, 5)
  return isNaN(n) ? 0 : Math.round(n)
}

function scaleProb(v) {
  var n = num(v, 0, 100)
  return isNaN(n) ? -1 : Math.round(n)
}

// noaa-scales.json: "0" is now, "-1" the last 24 h, "1".."3" the next days.
function parseScales(obj) {
  if (!obj || typeof obj !== "object" || !obj["0"] || typeof obj["0"] !== "object") return null
  var now = obj["0"], next = obj["1"] || {}
  var out = {
    time: parseUtc(String(now.DateStamp || "") + "T" + String(now.TimeStamp || "")),
    r: scaleLevel(now.R && now.R.Scale),
    s: scaleLevel(now.S && now.S.Scale),
    g: scaleLevel(now.G && now.G.Scale),
    rMinorProb: scaleProb(next.R && next.R.MinorProb),
    rMajorProb: scaleProb(next.R && next.R.MajorProb),
    sProb: scaleProb(next.S && next.S.Prob),
    gNext: scaleLevel(next.G && next.G.Scale),
    rPast: 0, sPast: 0, gPast: 0
  }
  var past = obj["-1"]
  if (past && typeof past === "object") {
    out.rPast = scaleLevel(past.R && past.R.Scale)
    out.sPast = scaleLevel(past.S && past.S.Scale)
    out.gPast = scaleLevel(past.G && past.G.Scale)
  }
  return out
}

// ---- Kp --------------------------------------------------------------------

// noaa-planetary-k-index-forecast.json -> { current, bars } where `bars` is
// the 3-hour slots from `hoursBack` before `now` to `hoursAhead` after it.
function parseKp(arr, now, hoursBack, hoursAhead) {
  if (!Array.isArray(arr)) return null
  var back = (hoursBack || 24) * 3600e3, ahead = (hoursAhead || 24) * 3600e3
  var bars = [], current = null
  for (var i = 0; i < arr.length && i < 2000; i++) {
    var e = arr[i]
    if (!e || typeof e !== "object") continue
    var t = parseUtc(e.time_tag)
    var kp = num(e.kp !== undefined ? e.kp : e.Kp, 0, 9)
    if (isNaN(t) || isNaN(kp)) continue
    var kind = e.observed === "observed" || e.observed === "estimated" || e.observed === "predicted" ? e.observed : "observed"
    if (kind !== "predicted" && t <= now && (!current || t >= current.time)) current = { time: t, kp: kp, kind: kind }
    if (t + 3 * 3600e3 > now - back && t < now + ahead) bars.push({ time: t, kp: kp, kind: kind })
  }
  bars.sort(function(a, b) { return a.time - b.time })
  if (bars.length > 24) bars = bars.slice(bars.length - 24)
  return current ? { current: current, bars: bars } : null
}

// ---- text products -----------------------------------------------------------

// wwv.txt: the Geophysical Alert Message WWV/WWVH broadcast.
function parseWwv(text) {
  var s = String(text || "").slice(0, 8192)
  var sfi = /Solar flux (\d{2,3})\b/.exec(s)
  var a = /planetary A-index (\d{1,3})\b/.exec(s)
  var k = /planetary K-index at \d{4} UTC on \d{1,2} [A-Z][a-z]+ was (\d(?:\.\d{1,2})?)/.exec(s)
  var issued = /:Issued: (.{0,40})/.exec(s)
  var out = {
    sfi: sfi ? num(sfi[1], 30, 999) : NaN,
    a: a ? num(a[1], 0, 400) : NaN,
    k: k ? num(k[1], 0, 9) : NaN,
    issued: issued ? parseSwpcStamp(issued[1]) : NaN
  }
  return isNaN(out.sfi) && isNaN(out.a) ? null : out
}

// daily-solar-indices.txt -> the newest day's sunspot number.
function parseSolarIndices(text) {
  var lines = String(text || "").slice(0, 32768).split("\n")
  for (var i = lines.length - 1; i >= 0; i--) {
    var m = /^(\d{4}) (\d{2}) (\d{2})\s+(\d{1,3})\s+(\d{1,3})\s/.exec(lines[i])
    if (!m) continue
    var ssn = num(m[5], 0, 999), day = Date.UTC(+m[1], +m[2] - 1, +m[3])
    if (isNaN(ssn) || isNaN(day)) continue
    return { ssn: ssn, date: day, sfi: num(m[4], 30, 999) }
  }
  return null
}

// ---- small JSON products -------------------------------------------------

function firstObject(arr) {
  return Array.isArray(arr) && arr.length > 0 && arr[0] && typeof arr[0] === "object" ? arr[0] : null
}

function parseF107(arr) {
  var e = firstObject(arr)
  if (!e) return null
  var v = num(e.flux, 30, 999)
  return isNaN(v) ? null : { sfi: v, time: parseUtc(e.time_tag) }
}

function parseWind(arr) {
  var e = firstObject(arr)
  if (!e) return null
  var v = num(e.proton_speed, 100, 3000)
  return isNaN(v) ? null : { speed: v, time: parseUtc(e.time_tag) }
}

function parseMag(arr) {
  var e = firstObject(arr)
  if (!e) return null
  var bt = num(e.bt, 0, 500), bz = num(e.bz_gsm, -500, 500)
  return isNaN(bt) && isNaN(bz) ? null : { bt: bt, bz: bz, time: parseUtc(e.time_tag) }
}

function validClass(v) {
  var c = String(v === undefined || v === null ? "" : v).trim()
  return isNaN(xrayFlux(c)) ? "" : c
}

// xray-flares-latest.json: the current X-ray level and the latest flare.
function parseFlare(arr) {
  var e = firstObject(arr)
  if (!e) return null
  var out = {
    time: parseUtc(e.time_tag),
    currentClass: validClass(e.current_class),
    maxClass: validClass(e.max_class),
    beginTime: parseUtc(e.begin_time),
    maxTime: parseUtc(e.max_time),
    endTime: parseUtc(e.end_time)
  }
  out.currentFlux = xrayFlux(out.currentClass)
  out.maxFlux = xrayFlux(out.maxClass)
  // A flare is in progress once it has begun and has no end yet.
  out.ongoing = isFinite(out.beginTime) && !isFinite(out.endTime)
  return out.currentClass || out.maxClass ? out : null
}

// integral-protons-6-hour.json -> the newest ≥10 MeV flux.
function parseProtons(arr) {
  if (!Array.isArray(arr)) return null
  var best = null
  for (var i = 0; i < arr.length && i < 20000; i++) {
    var e = arr[i]
    if (!e || e.energy !== ">=10 MeV") continue
    var t = parseUtc(e.time_tag), f = num(e.flux, 0, 1e7)
    if (isNaN(t) || isNaN(f)) continue
    if (!best || t > best.time) best = { time: t, pfu: f }
  }
  return best
}

// ---- alerts ----------------------------------------------------------------

var HEADLINE = /^(?:CONTINUED |EXTENDED |CANCEL(?:LATION)? )?(?:ALERT|WARNING|WATCH|SUMMARY)\b/

// alerts.json -> the newest `limit` products issued within `hours` of `now`.
function parseAlerts(arr, now, hours, limit) {
  if (!Array.isArray(arr)) return []
  var since = now - (hours || 24) * 3600e3, out = []
  for (var i = 0; i < arr.length && i < 500; i++) {
    var e = arr[i]
    if (!e || typeof e !== "object") continue
    var t = parseUtc(e.issue_datetime)
    if (isNaN(t) || t < since || t > now + 3600e3) continue
    var lines = String(e.message || "").slice(0, 4096).split(/\r?\n/)
    var headline = "", code = ""
    for (var j = 0; j < lines.length; j++) {
      var line = lines[j].trim()
      var cm = /^Space Weather Message Code: ([A-Z0-9]{3,8})$/.exec(line)
      if (cm) code = cm[1]
      if (!headline && HEADLINE.test(line)) headline = line
    }
    if (!headline) continue
    out.push({ time: t, code: code, headline: cleanText(headline, 90) })
  }
  out.sort(function(a, b) { return b.time - a.time })
  return out.slice(0, limit || 6)
}

// ---- HamQSL (N0NBH) ----------------------------------------------------------

function xmlField(s, tag) {
  var m = new RegExp("<" + tag + ">([^<]{0,64})</" + tag + ">").exec(s)
  return m ? m[1].trim() : ""
}

var CONDITIONS = { Good: "good", Fair: "fair", Poor: "poor" }
var BANDS = ["80m-40m", "30m-20m", "17m-15m", "12m-10m"]

function parseHamqsl(text) {
  var s = String(text || "").slice(0, 32768)
  if (s.indexOf("<solardata>") < 0) return null
  var rows = {}, re = /<band name="([0-9m-]{3,12})" time="(day|night)">\s*([A-Za-z]{1,8})\s*<\/band>/g, m
  var guard = 0
  while ((m = re.exec(s)) !== null && guard++ < 32) {
    if (BANDS.indexOf(m[1]) < 0) continue
    rows[m[1]] = rows[m[1]] || { name: m[1], day: "", night: "" }
    rows[m[1]][m[2]] = CONDITIONS[m[3]] || ""
  }
  var bands = []
  for (var i = 0; i < BANDS.length; i++) if (rows[BANDS[i]]) bands.push(rows[BANDS[i]])
  var noise = xmlField(s, "signalnoise")
  return {
    bands: bands,
    noise: /^S\d(?:-S\d)?$/.test(noise) ? noise : "",
    ssn: num(xmlField(s, "sunspots"), 0, 999),
    aurora: num(xmlField(s, "aurora"), 0, 10),
    geomag: cleanText(xmlField(s, "geomagfield"), 24),
    updated: cleanText(xmlField(s, "updated"), 32)
  }
}

// ---- events ------------------------------------------------------------------

// Everything the widget knows -> the events in progress, worst first.
// `d` holds the parsed products (any may be null). Each event has an `id`,
// a `level` (NOAA scale or 0), `severity` 1 (info) .. 3 (urgent), and the
// numbers its text needs.
function events(d) {
  var out = []
  var scales = d.scales || null

  // Radio blackout = Dellinger effect / sudden ionospheric disturbance.
  var rFlux = 0, flareClass = ""
  if (d.flare) {
    if (d.flare.currentFlux > 0) { rFlux = d.flare.currentFlux; flareClass = d.flare.currentClass }
    if (d.flare.ongoing && d.flare.maxFlux > rFlux) { rFlux = d.flare.maxFlux; flareClass = d.flare.maxClass }
  }
  var r = Math.max(scales ? scales.r : 0, rScaleForFlux(rFlux))
  if (r >= 1) out.push({ id: "blackout", level: r, severity: r >= 3 ? 3 : 2, flareClass: flareClass })
  else if (d.flare && d.flare.ongoing && d.flare.maxFlux >= 1e-6)
    out.push({ id: "flare", level: 0, severity: 1, flareClass: d.flare.maxClass })

  // Solar radiation storm = proton event (polar cap absorption).
  var pfu = d.protons ? d.protons.pfu : NaN
  var s = Math.max(scales ? scales.s : 0, sScaleForFlux(pfu))
  if (s >= 1) out.push({ id: "proton", level: s, severity: s >= 3 ? 3 : 2, pfu: pfu })

  // Geomagnetic storm.
  var kp = d.kp && d.kp.current ? d.kp.current.kp : NaN
  var g = Math.max(scales ? scales.g : 0, gScaleForKp(kp))
  if (g >= 1) out.push({ id: "storm", level: g, severity: g >= 3 ? 3 : 2, kp: kp })
  else if (kp >= 4) out.push({ id: "active", level: 0, severity: 1, kp: kp })

  // Precursors: strongly southward IMF and fast solar wind.
  if (d.mag && d.mag.bz <= -10) out.push({ id: "bzSouth", level: 0, severity: d.mag.bz <= -20 ? 2 : 1, bz: d.mag.bz })
  if (d.wind && d.wind.speed >= 600) out.push({ id: "fastWind", level: 0, severity: 1, speed: d.wind.speed })

  out.sort(function(a, b) { return b.severity - a.severity || b.level - a.level })
  return out
}

// ---- notification tracking -------------------------------------------------

// Events that are one phenomenon at different strengths share a group, so a
// C flare growing into an R1 blackout is "worse", not a second event.
var GROUPS = { flare: "xray", blackout: "xray", proton: "proton", active: "geomag", storm: "geomag",
               bzSouth: "bzSouth", fastWind: "fastWind" }

function eventGroup(e) { return GROUPS[e.id] || e.id }
function eventScore(e) { return e.level * 10 + e.severity }

function copyEvent(e) {
  var o = {}
  for (var k in e) o[k] = e[k]
  return o
}

// One step of the notification state machine, run after every refresh round.
//   tracked: { group: entry } from the previous step ({} at first)
//   list:    events() for this round
//   opts:    { minor: bool, renotifyMs: 0 = never, endGraceMs, endRounds, prime: bool }
// Returns { tracked, notices } where each notice is
//   { kind: "start" | "worse" | "ongoing" | "end", event, peak, startedAt, endedAt }
// An event in progress is announced once; it is announced again only when it
// gets worse than anything announced so far, or every `renotifyMs` if set. It
// ends once it has been missing for `endRounds` rounds and `endGraceMs`, so a
// value wobbling around a threshold doesn't flap. With `prime`, events already
// in progress are adopted silently (their end is still announced).
function trackEvents(tracked, list, now, opts) {
  opts = opts || {}
  var endRounds = opts.endRounds || 2
  var endGraceMs = opts.endGraceMs === undefined ? 15 * 60e3 : opts.endGraceMs
  var renotifyMs = opts.renotifyMs || 0

  // The worst notifiable event of each group.
  var current = {}
  for (var i = 0; i < list.length; i++) {
    var e = list[i]
    if (e.severity < 2 && !opts.minor) continue
    var g = eventGroup(e)
    if (!current[g] || eventScore(e) > eventScore(current[g])) current[g] = e
  }

  var next = {}, notices = []
  for (var g1 in current) {
    var ev = current[g1], score = eventScore(ev), prev = tracked ? tracked[g1] : null
    if (!prev) {
      next[g1] = { event: copyEvent(ev), peak: copyEvent(ev), startedAt: now, lastSeen: now,
                   lastNotified: now, notifiedScore: score, missing: 0 }
      if (!opts.prime) notices.push({ kind: "start", event: ev, peak: ev, startedAt: now })
      continue
    }
    var entry = { event: copyEvent(ev), peak: prev.peak, startedAt: prev.startedAt, lastSeen: now,
                  lastNotified: prev.lastNotified, notifiedScore: prev.notifiedScore, missing: 0 }
    if (score > eventScore(entry.peak)) entry.peak = copyEvent(ev)
    if (score > entry.notifiedScore) {
      entry.notifiedScore = score
      entry.lastNotified = now
      notices.push({ kind: "worse", event: ev, peak: entry.peak, startedAt: entry.startedAt })
    } else if (renotifyMs > 0 && now - entry.lastNotified >= renotifyMs) {
      entry.lastNotified = now
      notices.push({ kind: "ongoing", event: ev, peak: entry.peak, startedAt: entry.startedAt })
    }
    next[g1] = entry
  }

  for (var g2 in tracked || {}) {
    if (g2 in current) continue
    var old = tracked[g2]
    var gone = { event: old.event, peak: old.peak, startedAt: old.startedAt, lastSeen: old.lastSeen,
                 lastNotified: old.lastNotified, notifiedScore: old.notifiedScore, missing: old.missing + 1 }
    if (gone.missing >= endRounds && now - gone.lastSeen >= endGraceMs)
      notices.push({ kind: "end", event: gone.event, peak: gone.peak, startedAt: gone.startedAt, endedAt: gone.lastSeen })
    else next[g2] = gone
  }

  // Worst first; ends last.
  notices.sort(function(a, b) {
    if ((a.kind === "end") !== (b.kind === "end")) return a.kind === "end" ? 1 : -1
    return eventScore(b.event) - eventScore(a.event)
  })
  return { tracked: next, notices: notices }
}

// ms -> { h, m } for "1 h 20 min".
function duration(ms) {
  var mins = Math.max(0, Math.round(ms / 60e3))
  return { h: Math.floor(mins / 60), m: mins % 60 }
}

// Kp -> 0 calm, 1 unsettled (4), 2 storm (≥5), 3 severe (≥7).
function kpTier(kp) {
  if (!(kp >= 4)) return 0
  if (kp >= 7) return 3
  if (kp >= 5) return 2
  return 1
}

// Exported for node.
if (typeof module !== "undefined") {
  module.exports = {
    SOURCES: SOURCES, pad: pad, num: num, cleanText: cleanText, parseUtc: parseUtc, parseSwpcStamp: parseSwpcStamp,
    utcClock: utcClock, utcDate: utcDate, parseJson: parseJson, xrayClass: xrayClass, xrayFlux: xrayFlux,
    rScaleForFlux: rScaleForFlux, sScaleForFlux: sScaleForFlux, gScaleForKp: gScaleForKp, kpThirds: kpThirds,
    parseScales: parseScales, parseKp: parseKp, parseWwv: parseWwv, parseSolarIndices: parseSolarIndices,
    parseF107: parseF107, parseWind: parseWind, parseMag: parseMag, parseFlare: parseFlare, parseProtons: parseProtons,
    parseAlerts: parseAlerts, parseHamqsl: parseHamqsl, events: events, trackEvents: trackEvents, eventGroup: eventGroup,
    duration: duration, kpTier: kpTier
  }
}
