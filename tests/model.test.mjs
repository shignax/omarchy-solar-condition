// node --test tests/
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"

const here = new URL(".", import.meta.url)
const src = readFileSync(new URL("../Model.js", here), "utf8").replace(/^\.pragma library\s*$/m, "")
const ctx = { module: { exports: {} } }
vm.runInNewContext(src, ctx)
const M = ctx.module.exports
const fixture = (name) => readFileSync(new URL("fixtures/" + name, here), "utf8")
const json = (name) => JSON.parse(fixture(name))
const NOW = Date.UTC(2026, 11, 7, 23, 55)

test("x-ray classes round-trip", () => {
  assert.equal(M.xrayClass(1.6954772945609875e-06), "C1.6")
  assert.equal(M.xrayClass(5.2e-5), "M5.2")
  assert.equal(M.xrayClass(2.3e-3), "X23.0")
  assert.equal(M.xrayFlux("M1.0"), 1e-5)
  assert.ok(isNaN(M.xrayFlux("<b>X9</b>")))
  assert.equal(M.rScaleForFlux(M.xrayFlux("M4.9")), 1)
  assert.equal(M.rScaleForFlux(M.xrayFlux("M5.0")), 2)
  assert.equal(M.rScaleForFlux(M.xrayFlux("X1.0")), 3)
  assert.equal(M.rScaleForFlux(M.xrayFlux("C9.9")), 0)
})

test("S and G scales", () => {
  assert.equal(M.sScaleForFlux(9.9), 0)
  assert.equal(M.sScaleForFlux(10), 1)
  assert.equal(M.sScaleForFlux(150), 2)
  assert.equal(M.sScaleForFlux(1e6), 5)
  assert.equal(M.gScaleForKp(4.67), 0)
  assert.equal(M.gScaleForKp(5), 1)
  assert.equal(M.gScaleForKp(8.67), 4)
  assert.equal(M.gScaleForKp(9), 5)
  assert.equal(M.kpThirds(2.67), "3-")
  assert.equal(M.kpThirds(2.33), "2+")
  assert.equal(M.kpThirds(3), "3o")
})

test("live products parse", () => {
  const scales = M.parseScales(json("scales.json"))
  assert.equal(scales.r, 0); assert.equal(scales.g, 0)
  assert.equal(scales.rMinorProb, 20)

  const kp = M.parseKp(json("kp.json"), NOW, 24, 24)
  assert.equal(kp.current.kp, 2.67)
  assert.equal(kp.current.kind, "estimated")
  assert.ok(kp.bars.length >= 14 && kp.bars.length <= 18, String(kp.bars.length))
  assert.ok(kp.bars.some((b) => b.kind === "predicted"))

  const wwv = M.parseWwv(fixture("wwv.txt"))
  assert.equal(wwv.sfi, 125); assert.equal(wwv.a, 9); assert.equal(wwv.k, 2.67)
  assert.equal(wwv.issued, Date.UTC(2026, 11, 7, 21, 5))

  const solar = M.parseSolarIndices(fixture("solar.txt"))
  assert.equal(solar.ssn, 63)
  assert.equal(solar.date, Date.UTC(2026, 11, 6))

  const flare = M.parseFlare(json("flare.json"))
  assert.match(flare.currentClass, /^[ABCMX]\d/); assert.match(flare.maxClass, /^[ABCMX]\d/)
  assert.equal(flare.ongoing, false)

  const protons = M.parseProtons(json("protons.json"))
  assert.ok(protons.pfu >= 0 && protons.pfu < 10)

  const alerts = M.parseAlerts(json("alerts.json"), NOW, 72, 5)
  assert.ok(alerts.length > 0)
  assert.match(alerts[0].headline, /^(CONTINUED )?(ALERT|WARNING|WATCH)/)

  const ham = M.parseHamqsl(fixture("hamqsl.xml"))
  assert.equal(ham.bands.length, 4)
  assert.deepEqual({ ...ham.bands[3] }, { name: "12m-10m", day: "fair", night: "poor" })
  assert.equal(ham.noise, "S1-S2")
  assert.equal(ham.ssn, 96)

  assert.deepEqual([...M.events({ scales, kp, flare, protons, wind: { speed: 496 }, mag: { bt: 4, bz: 1 } })], [])
})

test("events from a disturbed day", () => {
  const d = {
    scales: { r: 0, s: 0, g: 0 },
    flare: M.parseFlare([{ time_tag: "2026-12-07T23:51:00Z", current_class: "M6.1", max_class: "X1.2",
                          begin_time: "2026-12-07T23:40:00Z", max_time: "2026-12-07T23:48:00Z", end_time: null }]),
    protons: { pfu: 230 },
    kp: { current: { kp: 6.33 } },
    mag: { bz: -22 },
    wind: { speed: 720 }
  }
  const ev = M.events(d)
  const ids = ev.map((e) => e.id)
  assert.deepEqual([...ids], ["blackout", "proton", "storm", "bzSouth", "fastWind"])
  assert.equal(ev[0].level, 3); assert.equal(ev[0].flareClass, "X1.2")
  assert.equal(ev.find((e) => e.id === "proton").level, 2)
  assert.equal(ev.find((e) => e.id === "storm").level, 2)

})

test("an ongoing C flare is info only; Kp 4 is 'active'", () => {
  const ev = M.events({
    flare: { currentFlux: 3e-6, currentClass: "C3.0", ongoing: true, maxFlux: 4e-6, maxClass: "C4.0" },
    kp: { current: { kp: 4.33 } }
  })
  assert.deepEqual([...ev.map((e) => e.id)].sort(), ["active", "flare"])
  assert.equal(M.trackEvents({}, ev, NOW, {}).notices.length, 0)
  assert.equal(M.trackEvents({}, ev, NOW, { minor: true }).notices.length, 2)
})

test("markup-shaped and hostile input is neutralised", () => {
  const evil = '<img src="https://example.invalid/tracker">ALERT'
  assert.equal(M.cleanText(evil).includes("<"), false)
  assert.equal(M.cleanText("a‮b\nc"), "a b c")
  assert.equal(M.cleanText("x".repeat(500)).length, 120)

  const alerts = M.parseAlerts([{ issue_datetime: "2026-12-07 20:00:00.000",
    message: 'Space Weather Message Code: <b>\r\n\r\nALERT: <img src="https://example.invalid/x"> X-ray' }], NOW, 24, 5)
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].code, "")
  assert.equal(/[<>"]/.test(alerts[0].headline), false)

  const ham = M.parseHamqsl('<solardata><band name="<script>" time="day">Good</band>' +
    '<band name="30m-20m" time="day">Excellent<b></band><signalnoise><img></signalnoise>' +
    '<sunspots>99999</sunspots><geomagfield>Q&lt;b&gt;</geomagfield></solardata>')
  assert.equal(ham.bands.length, 0)
  assert.equal(ham.noise, "")
  assert.ok(isNaN(ham.ssn))
  assert.equal(/[<>&]/.test(ham.geomag), false)

  assert.equal(M.parseFlare([{ current_class: "<b>X9</b>", max_class: "javascript:" }]), null)
  assert.equal(M.parseScales("not an object"), null)
  assert.equal(M.parseScales({ "0": { R: { Scale: "99" }, S: { Scale: "-3" }, G: { Scale: "2" } } }).r, 0)
  assert.equal(M.parseKp({}, NOW), null)
  assert.equal(M.parseWwv("Solar flux 99999"), null)
  assert.ok(isNaN(M.parseUtc("2026-13-45T99:00:00Z")))
  assert.equal(M.parseMag([{ bt: "1e9", bz_gsm: "NaN" }]), null)
  assert.equal(M.parseWind([{ proton_speed: -5 }]), null)
})

// ---- notification state machine

const MIN = 60e3
const R = (level, cls) => ({ id: "blackout", level, severity: level >= 3 ? 3 : 2, flareClass: cls })
const FLARE = (cls) => ({ id: "flare", level: 0, severity: 1, flareClass: cls })
const S = (level) => ({ id: "proton", level, severity: level >= 3 ? 3 : 2, pfu: 10 ** level })

// Runs rounds [ [minutesFromStart, events], ... ] and returns the notices of each.
function run(rounds, opts = {}) {
  let tracked = {}
  return rounds.map(([min, list]) => {
    const r = M.trackEvents(tracked, list, NOW + min * MIN, opts)
    tracked = r.tracked
    // An end is reported by its peak.
    return JSON.parse(JSON.stringify(r.notices.map((n) => {
      const e = n.kind === "end" ? n.peak : n.event
      return n.kind + ":" + e.id + (e.level ? e.level : "")
    })))
  })
}

test("an event is announced once while it continues, and its end once", () => {
  assert.deepEqual(run([
    [0, [S(1)]], [10, [S(1)]], [20, [S(1)]],
    [30, []],                // missing once: not over yet
    [40, []],                // missing twice, 20 min since last seen: over
    [50, []]
  ]), [["start:proton1"], [], [], [], ["end:proton1"], []])
})

test("worsening is announced, easing and returning to the same level is not", () => {
  assert.deepEqual(run([
    [0, [S(1)]], [10, [S(2)]], [20, [S(1)]], [30, [S(2)]], [40, [S(3)]]
  ]), [["start:proton1"], ["worse:proton2"], [], [], ["worse:proton3"]])
})

test("a flare growing into a blackout is one event", () => {
  assert.deepEqual(run([
    [0, [FLARE("C8.0")]], [10, [R(1, "M2.0")]], [20, [FLARE("C9.0")]], [30, []], [50, []]
  ], { minor: true }), [["start:flare"], ["worse:blackout1"], [], [], ["end:blackout1"]])
  // Without minor events only the blackout part counts.
  assert.deepEqual(run([
    [0, [FLARE("C8.0")]], [10, [R(1, "M2.0")]], [20, [FLARE("C9.0")]], [30, []], [50, []]
  ]), [[], ["start:blackout1"], [], ["end:blackout1"], []])
})

test("a blip below the threshold doesn't end and restart an event", () => {
  assert.deepEqual(run([
    [0, [R(1, "M1.1")]], [10, []], [20, [R(1, "M1.0")]], [30, []], [32, []], [50, []]
  ]), [["start:blackout1"], [], [], [], [], ["end:blackout1"]])
})

test("the end carries the peak and the duration", () => {
  let t = M.trackEvents({}, [S(1)], NOW, {})
  t = M.trackEvents(t.tracked, [S(3)], NOW + 60 * MIN, {})
  t = M.trackEvents(t.tracked, [S(1)], NOW + 90 * MIN, {})
  t = M.trackEvents(t.tracked, [], NOW + 100 * MIN, {})
  t = M.trackEvents(t.tracked, [], NOW + 110 * MIN, {})
  assert.equal(t.notices.length, 1)
  const end = t.notices[0]
  assert.equal(end.kind, "end"); assert.equal(end.peak.level, 3)
  assert.deepEqual({ ...M.duration(end.endedAt - end.startedAt) }, { h: 1, m: 30 })
})

test("re-notification every renotifyMs while it continues", () => {
  assert.deepEqual(run([
    [0, [S(1)]], [30, [S(1)]], [60, [S(1)]], [90, [S(1)]], [120, [S(2)]], [150, [S(2)]], [180, [S(2)]]
  ], { renotifyMs: 60 * MIN }), [["start:proton1"], [], ["ongoing:proton1"], [], ["worse:proton2"], [], ["ongoing:proton2"]])
})

test("events already in progress at startup are adopted silently", () => {
  let t = M.trackEvents({}, [S(2)], NOW, { prime: true })
  assert.equal(t.notices.length, 0)
  t = M.trackEvents(t.tracked, [S(2)], NOW + 10 * MIN, {})
  assert.equal(t.notices.length, 0)
  t = M.trackEvents(t.tracked, [], NOW + 20 * MIN, {})
  t = M.trackEvents(t.tracked, [], NOW + 40 * MIN, {})
  assert.deepEqual(JSON.parse(JSON.stringify(t.notices.map((n) => n.kind))), ["end"])
})
