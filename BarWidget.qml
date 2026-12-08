import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// Solar Condition: the numbers a DXer checks before getting on the air (SFI,
// A, Kp, SSN, X-ray, protons, solar wind) in the bar, and space weather events
// in progress (radio blackout = Dellinger effect, proton event = PCA,
// geomagnetic storm…) in a popup.
//
// Network use, all read-only HTTPS GETs, about 100 KB per round:
//   - NOAA SWPC (services.swpc.noaa.gov): 10 small products, every
//     `refreshMinutes` (default 10) while `backgroundRefresh` is on (default),
//     and when the popup opens on data older than 2 minutes.
//   - N0NBH (www.hamqsl.com/solarxml.php): HF band forecast, at most every 30
//     minutes, and only while `hamqsl` is on (default).
// With `backgroundRefresh` off, nothing is fetched until the popup is opened.
// Everything is size-limited and validated in Model.js.
BarWidget {
  id: root
  moduleName: "hamradio.solar-condition"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  // shell.json settings, on this widget's entry:
  //   { "backgroundRefresh": true, "refreshMinutes": 10, "hamqsl": true,
  //     "notifications": true, "notifyMinor": false, "renotifyMinutes": 0,
  //     "endGraceMinutes": 15 }
  readonly property bool backgroundRefresh: setting("backgroundRefresh", true) !== false
  readonly property int refreshMinutes: {
    var n = Number(setting("refreshMinutes", 10))
    return isFinite(n) ? Math.max(5, Math.min(120, Math.round(n))) : 10
  }
  readonly property bool hamqslEnabled: setting("hamqsl", true) !== false
  readonly property bool notificationsEnabled: setting("notifications", true) !== false
  // Also notify flares below M1, Kp 4, Bz down to -10 nT and fast solar wind.
  readonly property bool notifyMinor: setting("notifyMinor", false) === true
  // Remind every N minutes while an event lasts; 0 never.
  readonly property int renotifyMinutes: clampSetting("renotifyMinutes", 0, 0, 1440)
  // An event is over once it has been gone this long (and for two rounds).
  readonly property int endGraceMinutes: clampSetting("endGraceMinutes", 15, 0, 180)

  function clampSetting(name, fallback, min, max) {
    var n = Number(setting(name, fallback))
    return isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback
  }

  // Parsed products; null until loaded.
  property var scales: null
  property var kp: null
  property var wwv: null
  property var solar: null
  property var f107: null
  property var flare: null
  property var protons: null
  property var wind: null
  property var mag: null
  property var alerts: []
  property var ham: null

  property var eventList: []
  property real lastRound: 0
  property real lastHamqsl: 0
  property int roundPending: 0
  property int roundFailures: 0
  property bool loadedOnce: false
  // Notification state per event group (Model.trackEvents). Events already
  // in progress on the first round are adopted without a notification, so
  // restarting the shell mid-storm doesn't repeat it; their end is announced.
  property var tracked: ({})
  property bool primed: false
  property bool popupOpen: false
  // Ticks once a minute while the popup is open, to keep "now" fresh.
  property real clock: Date.now()

  readonly property bool hasEvents: eventList.length > 0
  readonly property bool alerting: {
    for (var i = 0; i < eventList.length; i++) if (eventList[i].severity >= 2) return true
    return false
  }
  readonly property real sfiValue: wwv && isFinite(wwv.sfi) ? (f107 && f107.time > wwv.issued ? f107.sfi : wwv.sfi)
    : f107 ? f107.sfi : NaN
  readonly property real aValue: wwv ? wwv.a : NaN
  readonly property real kpValue: kp ? kp.current.kp : wwv ? wwv.k : NaN

  readonly property bool opened: popupOpen
  function open() { popupOpen = true }
  function close() { popupOpen = false }

  function isPrimary() {
    if (!bar || typeof bar.moduleWidgets !== "function") return true
    var items = bar.moduleWidgets(moduleName)
    return items.length === 0 || items[0] === root
  }

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  // ---- formatting -------------------------------------------------------

  function fmt(value, decimals) {
    return isFinite(value) ? Commons.I18n.formatNumber(value, decimals || 0) : "--"
  }

  function pfuText(pfu) {
    if (!isFinite(pfu)) return "--"
    return fmt(pfu, pfu < 10 ? 2 : pfu < 100 ? 1 : 0)
  }

  function signed(n) {
    if (!isFinite(n)) return "--"
    return (n > 0 ? "+" : "") + fmt(n, Math.abs(n) < 10 && n !== Math.round(n) ? 1 : 0)
  }

  function eventTitle(e) {
    switch (e.id) {
    case "blackout": return strings.t("event.blackout.title").arg(e.level)
    case "flare": return strings.t("event.flare.title").arg(e.flareClass)
    case "proton": return strings.t("event.proton.title").arg(e.level)
    case "storm": return strings.t("event.storm.title").arg(e.level)
    case "active": return strings.t("event.active.title").arg(fmt(e.kp, 2))
    case "bzSouth": return strings.t("event.bzSouth.title").arg(signed(e.bz))
    case "fastWind": return strings.t("event.fastWind.title").arg(fmt(e.speed))
    }
    return ""
  }

  function eventDetail(e) {
    switch (e.id) {
    case "blackout": return strings.t("event.blackout.detail").arg(e.flareClass || "--")
    case "flare": return strings.t("event.flare.detail")
    case "proton": return strings.t("event.proton.detail").arg(pfuText(e.pfu))
    case "storm": return strings.t("event.storm.detail").arg(fmt(e.kp, 2))
    case "active": return strings.t("event.active.detail")
    case "bzSouth": return strings.t("event.bzSouth.detail")
    case "fastWind": return strings.t("event.fastWind.detail")
    }
    return ""
  }

  // "R2 S1 G3" for the bar.
  function eventCodes() {
    var codes = []
    for (var i = 0; i < eventList.length; i++) {
      var e = eventList[i]
      if (e.id === "blackout" || e.id === "proton" || e.id === "storm") codes.push(strings.t("event." + e.id + ".short").arg(e.level))
    }
    return codes.join(" ")
  }

  function levelColor(level) {
    return level >= 3 ? Commons.Color.urgent : level >= 1 ? Commons.Color.warning : "transparent"
  }

  function kpColor(kp) {
    var tier = Model.kpTier(kp)
    return tier >= 2 ? Commons.Color.urgent : tier === 1 ? Commons.Color.warning : Commons.Color.accent
  }

  function conditionColor(c) {
    return c === "good" ? Commons.Color.accent : c === "fair" ? Commons.Color.warning : c === "poor" ? Commons.Color.urgent : Commons.Color.popups.text
  }

  // ---- networking -------------------------------------------------------

  readonly property int timeoutMs: 20000
  property var pending: ({})

  // GET a Model.SOURCES entry as text into `done(text)`, "" on any failure.
  // The size limit is enforced while the response arrives, not after: a
  // Content-Length over the limit aborts at the headers, and `sizeGuard`
  // aborts a transfer as soon as the received body passes the limit.
  function fetchText(slot, done) {
    var source = Model.SOURCES[slot]
    var prev = pending[slot]
    if (prev) {
      if (Date.now() - prev.started < timeoutMs) return false
      cancel(slot, prev, "timeout")
    }
    var xhr = new XMLHttpRequest()
    var entry = { xhr: xhr, started: Date.now(), done: done, finished: false, max: source.max }
    pending[slot] = entry
    watchdog.start()
    xhr.onreadystatechange = function() {
      if (entry.finished) return
      if (xhr.readyState === XMLHttpRequest.HEADERS_RECEIVED) {
        var declared = Number(xhr.getResponseHeader("Content-Length"))
        if (declared > entry.max) root.cancel(slot, entry, "Content-Length " + declared)
      } else if (xhr.readyState === XMLHttpRequest.LOADING) {
        if (!root.oversized(entry)) sizeGuard.start()
      } else if (xhr.readyState === XMLHttpRequest.DONE) {
        root.finish(slot, entry, xhr.status === 200 && xhr.responseText.length <= entry.max ? xhr.responseText : "")
      }
    }
    xhr.open("GET", source.url)
    xhr.send()
    return true
  }

  function finish(slot, entry, text) {
    if (entry.finished) return
    entry.finished = true
    if (pending[slot] === entry) delete pending[slot]
    entry.done(text)
  }

  // Fails the request first, so the abort's own DONE callback is ignored and
  // the last valid data stays on screen.
  function cancel(slot, entry, reason) {
    if (entry.finished) return
    console.warn("solar-condition: aborted " + slot + " (" + reason + ")")
    finish(slot, entry, "")
    entry.xhr.abort()
  }

  // True (and aborted) once a transfer in progress has passed its limit.
  function oversized(entry) {
    if (entry.finished || entry.xhr.readyState !== XMLHttpRequest.LOADING) return false
    if (entry.xhr.responseText.length <= entry.max) return false
    for (var slot in pending) if (pending[slot] === entry) cancel(slot, entry, "over " + entry.max + " bytes")
    return true
  }

  // Checks transfers in progress against their size limit; runs only while
  // something is downloading.
  Timer {
    id: sizeGuard
    interval: 100
    repeat: true
    onTriggered: {
      var loading = false
      for (var slot in root.pending) {
        var entry = root.pending[slot]
        if (!root.oversized(entry) && entry.xhr.readyState === XMLHttpRequest.LOADING) loading = true
      }
      if (!loading) stop()
    }
  }

  // Aborts requests that have hung past the timeout.
  Timer {
    id: watchdog
    interval: 5000
    repeat: true
    onTriggered: {
      var any = false
      for (var slot in root.pending) {
        var entry = root.pending[slot]
        if (Date.now() - entry.started > root.timeoutMs) root.cancel(slot, entry, "timeout")
        else any = true
      }
      if (!any) stop()
    }
  }

  // Each parser returns null on bad input; a failed product keeps its old value.
  function request(slot, parse, assign) {
    if (!fetchText(slot, function(text) {
      var value = text ? parse(text) : null
      if (value !== null) assign(value)
      else root.roundFailures++
      root.roundDone()
    })) return
    roundPending++
  }

  function refreshAll() {
    if (roundPending > 0) return
    lastRound = Date.now()
    clock = lastRound
    roundFailures = 0
    var now = Date.now()
    request("scales", function(t) { return Model.parseScales(Model.parseJson(t)) }, function(v) { root.scales = v })
    request("kp", function(t) { return Model.parseKp(Model.parseJson(t), now, 24, 24) }, function(v) { root.kp = v })
    request("wwv", Model.parseWwv, function(v) { root.wwv = v })
    request("solar", Model.parseSolarIndices, function(v) { root.solar = v })
    request("f107", function(t) { return Model.parseF107(Model.parseJson(t)) }, function(v) { root.f107 = v })
    request("flare", function(t) { return Model.parseFlare(Model.parseJson(t)) }, function(v) { root.flare = v })
    request("protons", function(t) { return Model.parseProtons(Model.parseJson(t)) }, function(v) { root.protons = v })
    request("wind", function(t) { return Model.parseWind(Model.parseJson(t)) }, function(v) { root.wind = v })
    request("mag", function(t) { return Model.parseMag(Model.parseJson(t)) }, function(v) { root.mag = v })
    request("alerts", function(t) {
      var arr = Model.parseJson(t)
      return Array.isArray(arr) ? Model.parseAlerts(arr, now, 24, 5) : null
    }, function(v) { root.alerts = v })
    if (hamqslEnabled && now - lastHamqsl > 30 * 60 * 1000) {
      lastHamqsl = now
      request("hamqsl", Model.parseHamqsl, function(v) { root.ham = v })
    }
  }

  function roundDone() {
    roundPending = Math.max(0, roundPending - 1)
    if (roundPending > 0) return
    loadedOnce = loadedOnce || roundFailures < 10
    eventList = Model.events({ scales: scales, kp: kp, flare: flare, protons: protons, wind: wind, mag: mag })
    if (!loadedOnce) return
    var step = Model.trackEvents(tracked, eventList, Date.now(), {
      minor: notifyMinor,
      renotifyMs: renotifyMinutes * 60 * 1000,
      endGraceMs: endGraceMinutes * 60 * 1000,
      prime: !primed
    })
    tracked = step.tracked
    primed = true
    if (notificationsEnabled && isPrimary())
      for (var i = 0; i < step.notices.length; i++) notify(step.notices[i])
  }

  function durationText(ms) {
    var d = Model.duration(ms)
    return d.h > 0 ? strings.t("duration.hm").arg(d.h).arg(d.m) : strings.t("duration.m").arg(d.m)
  }

  // One notification per notice from Model.trackEvents.
  function notify(n) {
    var title, body, urgency = "normal", glyph = "\u{F0F37}"
    var e = n.event
    switch (n.kind) {
    case "start":
      title = eventTitle(e)
      body = eventDetail(e)
      break
    case "worse":
      title = strings.t("notify.worse").arg(eventTitle(e))
      body = eventDetail(e)
      break
    case "ongoing":
      title = strings.t("notify.ongoing").arg(eventTitle(e))
      body = strings.t("notify.ongoingBody").arg(durationText(Date.now() - n.startedAt)).arg(eventTitle(n.peak))
      break
    case "end":
      title = strings.t("notify.ended").arg(strings.t("event." + n.peak.id + ".name"))
      body = strings.t("notify.endedBody").arg(eventTitle(n.peak)).arg(durationText(n.endedAt - n.startedAt))
      urgency = "low"
      glyph = "\u{F05E1}"
      break
    default:
      return
    }
    if (n.kind !== "end" && e.severity >= 3) urgency = "critical"
    // argv, never a shell string.
    Quickshell.execDetached(["omarchy-notification-send", "--app-name", strings.t("notify.app"), "-g", glyph,
                             "-u", urgency, title, body])
  }

  // ---- timers -----------------------------------------------------------

  Timer {
    interval: root.refreshMinutes * 60 * 1000
    repeat: true
    running: root.backgroundRefresh
    triggeredOnStart: true
    onTriggered: root.refreshAll()
  }

  Timer {
    interval: 60 * 1000
    repeat: true
    running: root.popupOpen
    onTriggered: root.clock = Date.now()
  }

  onPopupOpenChanged: {
    if (!popupOpen) return
    clock = Date.now()
    if (Date.now() - lastRound > 2 * 60 * 1000) refreshAll()
  }

  // ---- bar --------------------------------------------------------------

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    active: root.alerting
    text: {
      var icon = root.hasEvents ? "\u{F0F37}" : "\u{F0599}"
      if (root.vertical) return icon
      if (!isFinite(root.sfiValue) && !isFinite(root.kpValue)) return icon
      var parts = [icon, root.fmt(root.sfiValue), strings.t("bar.kp").arg(root.fmt(Math.round(root.kpValue)))]
      var codes = root.eventCodes()
      if (codes) parts.push(codes)
      return parts.join(" ")
    }
    tooltipText: {
      if (root.popupOpen) return ""
      if (!root.loadedOnce) return root.backgroundRefresh ? strings.t("loading") : strings.t("tooltip.disabled")
      var head = strings.t("tooltip.head").arg(root.fmt(root.sfiValue)).arg(root.fmt(root.aValue)).arg(root.fmt(root.kpValue, 2))
      if (!root.hasEvents) return head + "\n" + strings.t("tooltip.quiet")
      var lines = [head]
      for (var i = 0; i < root.eventList.length; i++) lines.push(root.eventTitle(root.eventList[i]))
      return lines.join("\n")
    }
    onPressed: function(mouseButton) {
      if (mouseButton === Qt.MiddleButton) { root.lastHamqsl = 0; root.refreshAll() }
      else root.popupOpen = !root.popupOpen
    }
  }

  // ---- popup ------------------------------------------------------------

  component Label: Text {
    textFormat: Text.PlainText
    color: Commons.Color.popups.text
    font.family: Style.font.family
    font.pixelSize: Style.font.body
    elide: Text.ElideRight
  }

  component Caption: Label {
    opacity: 0.6
    font.pixelSize: Style.font.caption
  }

  component SectionTitle: Label {
    font.bold: true
    topPadding: Style.space(4)
  }

  // One cell of the indices grid.
  component Stat: Column {
    id: stat
    property string label: ""
    property string value: ""
    property string note: ""
    property color valueColor: Commons.Color.popups.text
    spacing: Style.space(1)
    Caption { width: stat.width; text: stat.label }
    Label {
      width: stat.width
      text: stat.value
      color: stat.valueColor
      font.pixelSize: Style.font.subtitle
      font.bold: true
    }
    Caption { width: stat.width; visible: stat.note !== ""; text: stat.note }
  }

  // R / S / G scale chip.
  component ScaleChip: Rectangle {
    id: chip
    property string letter: ""
    property int level: 0
    property string label: ""
    property string note: ""
    readonly property bool lit: level >= 1
    height: chipColumn.implicitHeight + Style.space(10)
    radius: Style.space(4)
    color: root.levelColor(level)
    border.width: 1
    border.color: lit ? color : Commons.Color.popups.border
    Column {
      id: chipColumn
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      anchors.margins: Style.space(6)
      Label {
        width: parent.width
        text: chip.letter + chip.level
        font.pixelSize: Style.font.subtitle
        font.bold: true
        color: chip.lit ? Commons.Color.background : Commons.Color.popups.text
      }
      Caption {
        width: parent.width
        text: chip.label
        opacity: chip.lit ? 1 : 0.6
        color: chip.lit ? Commons.Color.background : Commons.Color.popups.text
      }
      Caption {
        width: parent.width
        visible: chip.note !== ""
        text: chip.note
        color: chip.lit ? Commons.Color.background : Commons.Color.popups.text
      }
    }
  }

  PopupCard {
    id: popup
    anchorItem: root
    bar: root.bar
    owner: root
    open: root.popupOpen
    contentWidth: popup.fittedContentWidth(Style.space(400))
    contentHeight: popup.fittedContentHeight(column.implicitHeight)

    Column {
      id: column
      width: parent.width
      spacing: Style.space(8)

      // Header.
      Row {
        width: parent.width
        Label {
          width: parent.width * 0.65
          text: strings.t("title")
          font.pixelSize: Style.font.subtitle
          font.bold: true
        }
        Caption {
          width: parent.width * 0.35
          anchors.baseline: parent.children[0].baseline
          horizontalAlignment: Text.AlignRight
          text: root.roundPending > 0 && !root.loadedOnce ? strings.t("loading")
            : root.lastRound > 0 ? strings.t("updated").arg(Model.utcClock(root.lastRound)) : ""
        }
      }

      Label {
        visible: root.lastRound > 0 && root.roundPending === 0 && !root.loadedOnce
        width: parent.width
        color: Commons.Color.urgent
        text: strings.t("failed")
      }

      // ---- events
      SectionTitle { text: strings.t("events") }

      Label {
        visible: root.loadedOnce && !root.hasEvents
        width: parent.width
        wrapMode: Text.Wrap
        elide: Text.ElideNone
        color: Commons.Color.accent
        text: "\u{F05E1}  " + strings.t("events.none")
      }

      Repeater {
        model: root.eventList
        delegate: Rectangle {
          required property var modelData
          readonly property bool filled: modelData.severity >= 2
          width: column.width
          height: eventColumn.implicitHeight + Style.space(12)
          radius: Style.space(4)
          color: modelData.severity >= 3 ? Commons.Color.urgent : filled ? Commons.Color.warning : "transparent"
          border.width: 1
          border.color: filled ? color : Commons.Color.warning
          Column {
            id: eventColumn
            anchors.fill: parent
            anchors.margins: Style.space(6)
            spacing: Style.space(2)
            Label {
              width: parent.width
              font.bold: true
              color: parent.parent.filled ? Commons.Color.background : Commons.Color.popups.text
              text: "\u{F0026}  " + root.eventTitle(parent.parent.modelData)
            }
            Label {
              width: parent.width
              wrapMode: Text.Wrap
              elide: Text.ElideNone
              font.pixelSize: Style.font.bodySmall
              color: parent.parent.filled ? Commons.Color.background : Commons.Color.popups.text
              text: root.eventDetail(parent.parent.modelData)
            }
          }
        }
      }

      // ---- NOAA scales
      Row {
        width: parent.width
        spacing: Style.space(6)
        readonly property real cell: (width - spacing * 2) / 3
        ScaleChip {
          width: parent.cell
          letter: "R"
          level: root.eventLevel("blackout", root.scales ? root.scales.r : 0)
          label: strings.t("scale.r")
          note: root.scales && root.scales.rMinorProb >= 0
            ? strings.t("scale.rProb").arg(root.scales.rMinorProb).arg(Math.max(0, root.scales.rMajorProb)) : ""
        }
        ScaleChip {
          width: parent.cell
          letter: "S"
          level: root.eventLevel("proton", root.scales ? root.scales.s : 0)
          label: strings.t("scale.s")
          note: root.scales && root.scales.sProb >= 0 ? strings.t("scale.sProb").arg(root.scales.sProb) : ""
        }
        ScaleChip {
          width: parent.cell
          letter: "G"
          level: root.eventLevel("storm", root.scales ? root.scales.g : 0)
          label: strings.t("scale.g")
          note: root.scales ? strings.t("scale.gNext").arg(root.scales.gNext) : ""
        }
      }

      // ---- indices
      Grid {
        id: grid
        width: parent.width
        columns: 2
        columnSpacing: Style.space(12)
        rowSpacing: Style.space(8)
        readonly property real cell: (width - columnSpacing) / 2

        Stat {
          width: grid.cell
          label: strings.t("index.sfi")
          value: root.fmt(root.sfiValue)
        }
        Stat {
          width: grid.cell
          label: strings.t("index.ssn")
          value: root.ham && isFinite(root.ham.ssn) ? root.fmt(root.ham.ssn) : root.solar ? root.fmt(root.solar.ssn) : "--"
          note: root.ham && isFinite(root.ham.ssn) ? "N0NBH" : root.solar ? Model.utcDate(root.solar.date) : ""
        }
        Stat {
          width: grid.cell
          label: strings.t("index.a")
          value: root.fmt(root.aValue)
          valueColor: root.aValue >= 30 ? Commons.Color.urgent : root.aValue >= 16 ? Commons.Color.warning : Commons.Color.popups.text
        }
        Stat {
          width: grid.cell
          label: strings.t("index.kp")
          value: isFinite(root.kpValue) ? strings.t("index.kpValue").arg(root.fmt(root.kpValue, 2)).arg(Model.kpThirds(root.kpValue)) : "--"
          valueColor: Model.kpTier(root.kpValue) > 0 ? root.kpColor(root.kpValue) : Commons.Color.popups.text
          note: root.kp ? Model.utcClock(root.kp.current.time) : ""
        }
        Stat {
          width: grid.cell
          label: strings.t("index.xray")
          value: root.flare && root.flare.currentClass ? root.flare.currentClass : "--"
          readonly property int rLevel: Model.rScaleForFlux(root.flare ? root.flare.currentFlux : 0)
          valueColor: rLevel >= 1 ? root.levelColor(rLevel) : Commons.Color.popups.text
          note: root.flare && root.flare.maxClass ? strings.t("index.xrayLast").arg(root.flare.maxClass).arg(Model.utcClock(root.flare.maxTime)) : ""
        }
        Stat {
          width: grid.cell
          label: strings.t("index.proton")
          value: root.protons ? strings.t("index.pfu").arg(root.pfuText(root.protons.pfu)) : "--"
          valueColor: root.protons && root.protons.pfu >= 10 ? Commons.Color.warning : Commons.Color.popups.text
        }
        Stat {
          width: grid.cell
          label: strings.t("index.wind")
          value: root.wind ? strings.t("index.kms").arg(root.fmt(root.wind.speed)) : "--"
          valueColor: root.wind && root.wind.speed >= 600 ? Commons.Color.warning : Commons.Color.popups.text
        }
        Stat {
          width: grid.cell
          label: strings.t("index.bz")
          value: root.mag ? strings.t("index.nt").arg(root.fmt(root.mag.bt)).arg(root.signed(root.mag.bz)) : "--"
          valueColor: root.mag && root.mag.bz <= -10 ? Commons.Color.warning : Commons.Color.popups.text
        }
      }

      // ---- Kp chart
      SectionTitle { visible: kpChart.visible; text: strings.t("kp.title") }

      Item {
        id: kpChart
        visible: root.kp !== null && root.kp.bars.length > 0
        width: parent.width
        height: Style.space(56)
        readonly property var bars: root.kp ? root.kp.bars : []
        readonly property real slot: bars.length > 0 ? width / bars.length : width

        // Kp 5 (G1) threshold.
        Rectangle {
          x: 0; width: parent.width; height: 1
          y: parent.height - parent.height * 5 / 9
          color: Commons.Color.urgent
          opacity: 0.35
        }

        Repeater {
          model: kpChart.bars
          delegate: Rectangle {
            required property var modelData
            required property int index
            readonly property bool isNow: modelData.time <= root.clock && root.clock < modelData.time + 3 * 3600 * 1000
            x: index * kpChart.slot + 1
            width: Math.max(1, kpChart.slot - 2)
            height: Math.max(2, kpChart.height * modelData.kp / 9)
            y: kpChart.height - height
            radius: Style.space(2)
            color: root.kpColor(modelData.kp)
            opacity: modelData.kind === "predicted" ? 0.4 : isNow ? 1 : 0.8
            border.width: isNow ? 2 : 0
            border.color: Commons.Color.popups.text
          }
        }
      }

      Item {
        visible: kpChart.visible
        width: parent.width
        height: kpLegend.implicitHeight
        Caption { id: kpLegend; anchors.left: parent.left; text: strings.t("kp.past") }
        Caption { anchors.horizontalCenter: parent.horizontalCenter; text: strings.t("kp.now") }
        Caption { anchors.right: parent.right; text: strings.t("kp.future") }
      }

      // ---- HF bands
      SectionTitle {
        visible: bandGrid.visible
        text: strings.t("bands.title") + (root.ham && root.ham.noise ? "  ·  " + strings.t("bands.noise").arg(root.ham.noise) : "")
      }

      Row {
        id: bandGrid
        visible: root.hamqslEnabled && root.ham !== null && root.ham.bands.length > 0
        width: parent.width
        Caption { width: column.width / 3; text: "" }
        Caption { width: column.width / 3; text: strings.t("bands.day") }
        Caption { width: column.width / 3; text: strings.t("bands.night") }
      }

      Column {
        visible: bandGrid.visible
        width: parent.width
        spacing: Style.space(2)
        Repeater {
          model: root.ham ? root.ham.bands : []
          delegate: Row {
            required property var modelData
            width: column.width
            Label { width: column.width / 3; text: modelData.name }
            Label {
              width: column.width / 3
              font.bold: true
              color: root.conditionColor(modelData.day)
              text: modelData.day ? strings.t("bands." + modelData.day) : "--"
            }
            Label {
              width: column.width / 3
              font.bold: true
              color: root.conditionColor(modelData.night)
              text: modelData.night ? strings.t("bands." + modelData.night) : "--"
            }
          }
        }
      }

      // ---- alerts
      SectionTitle { text: strings.t("alerts.title") }

      Caption {
        visible: root.loadedOnce && root.alerts.length === 0
        width: parent.width
        text: strings.t("alerts.none")
      }

      Repeater {
        model: root.alerts
        delegate: Row {
          required property var modelData
          width: column.width
          spacing: Style.space(6)
          Caption {
            id: alertTime
            text: Model.utcClock(modelData.time)
            anchors.baseline: alertText.baseline
          }
          Label {
            id: alertText
            width: parent.width - alertTime.width - parent.spacing
            font.pixelSize: Style.font.bodySmall
            wrapMode: Text.Wrap
            elide: Text.ElideNone
            maximumLineCount: 2
            text: modelData.headline
          }
        }
      }

      Caption {
        width: parent.width
        wrapMode: Text.Wrap
        elide: Text.ElideNone
        opacity: 0.5
        text: strings.t("credit")
      }
    }
  }

  // The level a chip shows: NOAA's own scale, raised to what the live
  // numbers say if NOAA hasn't caught up yet.
  function eventLevel(id, fallback) {
    for (var i = 0; i < eventList.length; i++) if (eventList[i].id === id) return Math.max(fallback, eventList[i].level)
    return fallback
  }
}
