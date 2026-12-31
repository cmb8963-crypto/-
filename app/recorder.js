/* recorder.js - records a meeting in the browser and saves it to the client's Drive folder.
 * Stage 2 of the personal meeting assistant (see docs/ASSISTANT-PLAN.md).
 *
 * - In person / phone: the microphone. Online (computer): microphone + the sound of the Meet tab.
 * - Every few seconds the audio is also kept in this browser (IndexedDB), so a closed tab or a failed
 *   upload never loses a meeting. It is deleted from the browser once Drive has it.
 * - Long meetings are cut into parts, because one request to the server is limited in size.
 * - Recordings are private: they live in their own table and never reach a client's view or e-mail.
 */
var Recorder = (function () {
  "use strict";
  var C = Core, h = UI.h;
  var PART_BYTES = 28 * 1024 * 1024, SLICE_MS = 5000;
  var rec = null;          // the current recording (also kept after saving, to show "saved")
  var starting = false, pending = [], pip = null, mode = {};

  // ---------------------------------------------------------------- browser storage
  var dbp = null;
  function idb() {
    return dbp || (dbp = new Promise(function (resolve, reject) {
      var r = indexedDB.open("crm_recordings", 1);
      r.onupgradeneeded = function () {
        r.result.createObjectStore("recs", { keyPath: "id" });
        r.result.createObjectStore("chunks", { autoIncrement: true }).createIndex("rec", "rec");
      };
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { dbp = null; reject(r.error); };
    }));
  }
  function tx(modeName, fn) {
    return idb().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction(["recs", "chunks"], modeName), out = fn(t);
        t.oncomplete = function () { resolve(out && out.result); };
        t.onerror = t.onabort = function () { reject(t.error); };
      });
    });
  }
  function metaOf(r) {
    return { id: r.id, sessionId: r.sessionId, clientId: r.clientId, clientName: r.clientName, date: r.date, startedAt: r.startedAt,
      mime: r.mime, marks: r.marks.slice(), seconds: elapsed(r), partSeconds: Object.assign({}, r.partSeconds), sent: Object.assign({}, r.sent) };
  }
  function keep(r, part, blob) {
    r.writes = r.writes.then(function () {
      return tx("readwrite", function (t) {
        t.objectStore("recs").put(metaOf(r));
        if (blob) t.objectStore("chunks").add({ rec: r.id, part: part, blob: blob });
      });
    }).catch(function (e) {
      console.error(e);
      if (!r.noBackup) { r.noBackup = true; refresh(); }
    });
    return r.writes;
  }
  function forget(id) {
    return tx("readwrite", function (t) {
      t.objectStore("recs").delete(id);
      t.objectStore("chunks").index("rec").openCursor(IDBKeyRange.only(id)).onsuccess = function (e) {
        var cur = e.target.result; if (cur) { cur.delete(); cur.continue(); }
      };
    }).catch(function (e) { console.error(e); });
  }
  // Recordings left from a closed tab or a failed upload (not those another open tab is still recording).
  async function findPending() {
    try {
      var all = await tx("readonly", function (t) { return t.objectStore("recs").getAll(); });
      var held = {};
      if (navigator.locks) (await navigator.locks.query()).held.forEach(function (l) { held[l.name] = true; });
      pending = (all || []).filter(function (r) { return !(rec && rec.id === r.id) && !held["crm_" + r.id]; });
      if (pending.length) refresh();
    } catch (e) { console.error(e); }
  }
  async function partsOf(id) {
    var rows = await tx("readonly", function (t) { return t.objectStore("chunks").index("rec").getAll(id); });
    var out = {};
    rows.forEach(function (x) { (out[x.part] = out[x.part] || []).push(x.blob); });
    return out;
  }

  // ---------------------------------------------------------------- helpers
  function elapsed(r) { return Math.floor((r.acc + (r.since ? Date.now() - r.since : 0)) / 1000); }
  function clock(sec) {
    sec = Math.max(0, Math.round(C.num(sec)));
    var hr = Math.floor(sec / 3600), m = C.pad(Math.floor(sec / 60) % 60), s = C.pad(sec % 60);
    return (hr ? hr + ":" : "") + m + ":" + s;
  }
  function live() { return !!rec && (rec.phase === "rec" || rec.phase === "paused"); }
  function busy() { return starting || live() || (!!rec && rec.phase === "saving"); }
  function canTab() { return !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent); }
  function supported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder); }
  function pickMime() {
    // AAC in an m4a file first: NotebookLM takes m4a
    return ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"].filter(function (m) { return MediaRecorder.isTypeSupported(m); })[0] || "";
  }
  function stopStream(s) { if (s) s.getTracks().forEach(function (t) { t.stop(); }); }
  function refresh() { if (App.db) App.render(); paint(); }
  function saved(sessionId) {
    return ((App.db && App.db.recordings) || []).filter(function (r) { return r.sessionId === sessionId; }).sort(byPart);
  }
  function byPart(a, b) { return String(a.startedAt).localeCompare(String(b.startedAt)) || C.num(a.part) - C.num(b.part); }

  // ---------------------------------------------------------------- sound sources
  function askTab() {
    var opts = { video: { displaySurface: "browser", frameRate: 1 }, audio: { suppressLocalAudioPlayback: false },
      selfBrowserSurface: "exclude", systemAudio: "include", surfaceSwitching: "include" };
    // stay on this page after choosing, so the small window can be opened
    try { opts.controller = new CaptureController(); opts.controller.setFocusBehavior("no-focus-change"); } catch (e) { /* older browsers */ }
    return navigator.mediaDevices.getDisplayMedia(opts);
  }
  function askMic(withTab) {
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: withTab, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  }
  function connectTab(r, stream) {
    r.tab = stream;
    r.ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(r.out);
    stream.getAudioTracks()[0].addEventListener("ended", function () {
      if (rec !== r || !live() || r.tab !== stream) return;
      r.tabLost = true; refresh();
    });
  }

  async function start(session, online, micOnly) {
    if (busy()) { UI.toast("כבר יש הקלטה פעילה", true); return; }
    if (!supported()) { UI.toast("הדפדפן הזה לא תומך בהקלטה. כדאי לפתוח את המערכת בכרום.", true); return; }
    starting = true;
    var tab = null, mic = null, withTab = online && canTab() && !micOnly;
    try {
      if (withTab) {
        try { tab = await askTab(); }
        catch (e) { UI.toast("לא נבחרה כרטיסייה, אז ההקלטה לא התחילה", true); return; }
        if (!tab.getAudioTracks().length) { stopStream(tab); tab = null; noSound(session); return; }
      }
      try { mic = await askMic(withTab); }
      catch (e) {
        UI.toast(e.name === "NotFoundError" ? "לא נמצא מיקרופון מחובר" : e.name === "NotReadableError" ? "המיקרופון תפוס בתוכנה אחרת" : "אין הרשאה למיקרופון. יש לאשר אותו בסמל שליד כתובת האתר ולנסות שוב.", true);
        return;
      }
      var r = { id: C.uid("rec"), sessionId: session.id, clientId: session.clientId, clientName: App.clientName(session.clientId), date: session.date,
        startedAt: C.ymdhm(new Date()), mime: pickMime(), marks: [], acc: 0, since: 0, part: 0, phase: "rec",
        mic: mic, chunks: {}, partSeconds: {}, sent: {}, stops: [], writes: Promise.resolve() };
      if (withTab) {
        r.ctx = new (window.AudioContext || window.webkitAudioContext)();
        r.out = r.ctx.createMediaStreamDestination(); r.out.channelCount = 1;
        r.ctx.createMediaStreamSource(mic).connect(r.out);
        r.ctx.addEventListener("statechange", function () { if (rec === r && live() && r.ctx.state !== "running") r.ctx.resume().catch(function () {}); });
        await r.ctx.resume();
        r.stream = r.out.stream;
      } else r.stream = mic;
      mic.getAudioTracks()[0].addEventListener("ended", function () { if (rec === r && live()) { r.micLost = true; refresh(); } });
      mic.getAudioTracks()[0].addEventListener("mute", function () { if (rec === r && live()) { r.micMuted = true; refresh(); } });
      mic.getAudioTracks()[0].addEventListener("unmute", function () { if (r.micMuted) { r.micMuted = false; if (rec === r) refresh(); } });
      r.online = withTab;
      newPart(r);
      rec = r;
      r.since = Date.now();
      if (withTab) connectTab(r, tab);
      if (navigator.locks) navigator.locks.request("crm_" + r.id, function () { return new Promise(function (free) { r.unlock = free; }); }).catch(function () {});
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
      wake();
      if (withTab) openFloat(true);
    } catch (e) {
      console.error(e); stopStream(tab); stopStream(mic); rec = null;
      UI.toast("ההקלטה לא התחילה: " + (e.message || e), true);
    } finally {
      starting = false;
      if (!rec || rec.phase !== "rec") { stopStream(tab); stopStream(mic); }
      refresh();
    }
  }

  function noSound(session) {
    UI.modal({ title: "השמע של הפגישה לא שותף", noFocus: true,
      body: h`<p>כדי להקליט גם את הלקוח, בחלון הבחירה:</p><ol style="padding-inline-start:20px;margin-top:8px"><li>לבחור <b>כרטיסייה</b> ולסמן את ה-Meet.</li><li>להשאיר דלוק את <b>שיתוף השמע של הכרטיסייה</b>.</li></ol>`,
      foot: h`<button class="btn btn-primary" data-again>לנסות שוב</button><button class="btn btn-outline" data-mic>להקליט רק את המיקרופון</button>`,
      onMount: function (m) {
        m.$("[data-again]").addEventListener("click", function () { m.close(); start(session, true); });
        m.$("[data-mic]").addEventListener("click", function () { m.close(); start(session, true, true); });
      } });
  }

  // One MediaRecorder per part. The next part starts before the previous one stops, so nothing is missed.
  function newPart(r) {
    var part = ++r.part, bytes = 0, from = elapsed(r), rotated = false;
    var opts = { audioBitsPerSecond: /mp4/.test(r.mime) ? 48000 : 32000 };
    if (r.mime) opts.mimeType = r.mime;
    var m = new MediaRecorder(r.stream, opts);
    r.mime = r.mime || m.mimeType;
    r.chunks[part] = [];
    r.stops.push(new Promise(function (done) {
      m.addEventListener("stop", function () {
        r.partSeconds[part] = elapsed(r) - from;
        done();
        if (rec === r && live() && r.m === m) { UI.toast("ההקלטה נעצרה מעצמה. מה שהוקלט נשמר.", true); finish(); }
      });
    }));
    m.addEventListener("dataavailable", function (e) {
      if (!e.data || !e.data.size) return;
      r.chunks[part].push(e.data); bytes += e.data.size;
      r.partSeconds[part] = elapsed(r) - from;
      keep(r, part, e.data);
      if (bytes > PART_BYTES && !rotated && rec === r && r.phase === "rec") { rotated = true; newPart(r); m.stop(); }
    });
    m.start(SLICE_MS);
    r.m = m;
  }

  // ---------------------------------------------------------------- controls
  function pause() {
    if (!live()) return;
    if (rec.phase === "rec") { rec.acc += Date.now() - rec.since; rec.since = 0; rec.phase = "paused"; rec.m.pause(); }
    else { rec.since = Date.now(); rec.phase = "rec"; rec.m.resume(); }
    keep(rec); refresh();
  }
  function mark() {
    if (!live()) return;
    rec.marks.push(elapsed(rec)); keep(rec); refresh();
  }
  async function finish() {
    if (!live()) return;
    var r = rec;
    if (r.since) { r.acc += Date.now() - r.since; r.since = 0; }
    r.phase = "saving";
    closeFloat(); refresh();
    if (r.m.state !== "inactive") r.m.stop();
    await Promise.all(r.stops);
    stopStream(r.mic); stopStream(r.tab);
    if (r.ctx) r.ctx.close().catch(function () {});
    if (r.wake) r.wake.release().catch(function () {});
    await keep(r);
    await upload(r, r.chunks);
  }
  async function reconnect() {
    var r = rec;
    if (!live() || !r.ctx) return;
    var s;
    try { s = await askTab(); } catch (e) { return; }
    if (rec !== r || !live()) { stopStream(s); return; }
    if (!s.getAudioTracks().length) { stopStream(s); UI.toast("השמע של הכרטיסייה לא סומן. כדאי לנסות שוב ולהדליק אותו.", true); return; }
    stopStream(r.tab); connectTab(r, s); r.tabLost = false; refresh();
  }

  // The screen must stay on: a locked phone stops the microphone.
  function wake() {
    var r = rec;
    if (!live() || !navigator.wakeLock || document.visibilityState !== "visible") return;
    navigator.wakeLock.request("screen").then(function (w) { if (rec === r && live()) r.wake = w; else w.release(); }).catch(function () {});
  }
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("beforeunload", function (e) { if (busy()) { e.preventDefault(); e.returnValue = ""; } });

  // ---------------------------------------------------------------- saving
  function fileName(r, part, many) {
    return "הקלטה - " + r.clientName + " - " + String(r.startedAt).slice(0, 16).replace("T", " ").replace(":", "-") + (many ? " - חלק " + part : "") + (/mp4/.test(r.mime) ? ".m4a" : /ogg/.test(r.mime) ? ".ogg" : ".webm");
  }
  function blobOf(r, list) { return new Blob(list, { type: String(r.mime || "audio/webm").split(";")[0] }); }

  async function upload(r, parts) {
    r.phase = "saving"; r.error = ""; refresh();
    var nums = Object.keys(parts).filter(function (p) { return parts[p].length; }).sort(function (a, b) { return a - b; });
    if (!nums.length) {
      r.phase = "failed"; r.empty = true; r.error = "לא נקלט קול, אין מה לשמור."; await forget(r.id); release(r); refresh(); return;
    }
    for (var i = 0; i < nums.length; i++) {
      var p = nums[i];
      if (r.sent[p]) continue;
      var res;
      try {
        var blob = blobOf(r, parts[p]);
        res = await App.call("saveRecording", {
          recording: { id: r.id + "_" + p, clientId: r.clientId, sessionId: r.sessionId, part: p, parts: nums.length, startedAt: r.startedAt,
            durationSec: C.num(r.partSeconds[p]), marks: r.marks },
          file: { name: fileName(r, p, nums.length > 1), mimeType: blob.type, data: await UI.fileToBase64(blob) }
        });
      } catch (e) { res = { ok: false, message: String(e && e.message || e) }; }
      if (!res.ok) {
        r.phase = "failed";
        r.error = { unknown_action: "השרת עוד לא מעודכן להקלטות.", network: "אין חיבור לשרת.", auth: "צריך להתחבר שוב." }[res.error] || res.message || "השמירה לא הצליחה.";
        release(r); refresh(); UI.toast("שמירת ההקלטה: " + r.error, true); return;
      }
      r.sent[p] = true; await keep(r);
      if (App.db) {
        var list = App.db.recordings = App.db.recordings || [];
        if (!C.byId(list, res.row.id)) list.push(res.row);
      }
    }
    await forget(r.id);
    r.phase = "done"; r.chunks = {}; release(r); refresh();
    UI.toast("ההקלטה נשמרה ב-Drive");
    if (App.db) Notebook.afterSaved(r.sessionId);
  }
  function release(r) { if (r.unlock) { r.unlock(); r.unlock = null; } }

  function pendingRec(id) { return pending.filter(function (x) { return x.id === id; })[0]; }
  async function savePending(id) {
    var m = pendingRec(id);
    if (!m || busy()) return;
    var parts = await partsOf(id);
    pending = pending.filter(function (x) { return x !== m; });
    rec = Object.assign({ acc: C.num(m.seconds) * 1000, since: 0, writes: Promise.resolve(), chunks: parts, recovered: true }, m);
    await upload(rec, parts);
  }
  async function dropPending(id) {
    var m = pendingRec(id) || (rec && rec.id === id && rec.phase === "failed" ? rec : null);
    if (!m) return;
    if (!m.empty && !(await UI.confirm("מחיקת הקלטה", "ההקלטה של " + m.clientName + " עוד לא נשמרה ב-Drive. למחוק אותה לגמרי?", "מחיקה", true))) return;
    await forget(id);
    pending = pending.filter(function (x) { return x.id !== id; });
    if (rec && rec.id === id) rec = null;
    refresh();
  }
  async function downloadLocal(id) {
    var m = rec && rec.id === id ? rec : pendingRec(id);
    if (!m) return;
    var parts = m.chunks && Object.keys(m.chunks).length ? m.chunks : await partsOf(id), nums = Object.keys(parts);
    nums.forEach(function (p) {
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blobOf(m, parts[p])); a.download = fileName(m, p, nums.length > 1);
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
    });
  }

  // ---------------------------------------------------------------- the small window above the Meet
  function canFloat() { return "documentPictureInPicture" in window; }
  async function openFloat(quiet) {
    if (!canFloat() || !live() || pip) return;
    try {
      var w = await window.documentPictureInPicture.requestWindow({ width: 400, height: 84 });
      if (!live()) { w.close(); return; }
      pip = w;
      var d = w.document;
      d.documentElement.lang = "he"; d.documentElement.dir = "rtl"; d.title = "הקלטת פגישה";
      var st = d.createElement("style");
      st.textContent = "body{margin:0;background:#14202F;color:#fff;font:700 14px Heebo,Arial,sans-serif;height:100vh;display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap}" +
        "b{font-size:20px;font-variant-numeric:tabular-nums;margin-inline-end:6px;direction:ltr}button{font:inherit;min-height:38px;padding:6px 13px;border-radius:99px;border:1.5px solid #E4C9AE;background:#fff;color:#96723F;cursor:pointer}" +
        "button.main{background:#96723F;color:#fff;border-color:#96723F}button.stop{color:#B4452F;border-color:#EBC6BC}small{flex-basis:100%;text-align:center;color:#FFD9A0}";
      d.head.appendChild(st);
      function add(tag, key, cls, txt, fn) {
        var el = d.createElement(tag); el.dataset.k = key; el.className = cls; el.textContent = txt;
        if (fn) el.addEventListener("click", fn);
        d.body.appendChild(el); return el;
      }
      add("b", "clock", "", "");
      var mk = add("button", "mark", "main", "★ רגע חשוב", function () { mark(); mk.textContent = "✓ סומן"; setTimeout(function () { mk.textContent = "★ רגע חשוב"; }, 1200); });
      add("button", "pause", "", "השהיה", pause);
      add("button", "stop", "stop", "סיום", finish);
      add("small", "warn", "", "");
      w.addEventListener("pagehide", function () { if (pip === w) { pip = null; if (live()) refresh(); } });
      refresh();
    } catch (e) { if (!quiet) UI.toast("החלון הקטן לא נפתח", true); }
  }
  function closeFloat() { if (pip) { var w = pip; pip = null; w.close(); } }

  // ---------------------------------------------------------------- what the screen shows
  function warning() {
    if (!live()) return "";
    return rec.micLost ? "המיקרופון התנתק!" : rec.micMuted ? "המיקרופון מושתק כרגע, הקול שלך לא נקלט" : rec.tabLost ? "שיתוף השמע נעצר: הלקוח לא מוקלט" : "";
  }
  // Clock and small window, every second. The bar at the bottom shows only when the recording card is not on screen.
  function paint() {
    var on = live(), t = on ? clock(elapsed(rec)) : "", state = on && rec.phase === "rec" ? "● מקליט" : "ההקלטה מושהית";
    if (on) UI.$$("[data-rec-clock]").forEach(function (e) { e.textContent = t; });
    if (pip && on) {
      var q = function (k) { return pip.document.querySelector("[data-k=" + k + "]"); };
      q("clock").textContent = t; q("pause").textContent = rec.phase === "rec" ? "השהיה" : "המשך"; q("warn").textContent = warning();
    }
    var bar = document.getElementById("recbar"), show = on && !document.querySelector("[data-rec-card]");
    if (!show) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement("div"); bar.id = "recbar"; bar.className = "rec-bar"; document.body.appendChild(bar); }
    var key = rec.id + rec.phase + warning();
    if (bar.dataset.key !== key) {
      bar.dataset.key = key;
      UI.setHtml(bar, h`<b data-rec-clock>${t}</b><span>${state} · ${rec.clientName}</span>${warning() ? h`<span class="rec-barwarn">${warning()}</span>` : ""}
        <button class="btn btn-primary btn-sm" data-act="recMark">★ רגע חשוב</button><button class="btn btn-outline btn-sm" data-act="recPause">${rec.phase === "rec" ? "השהיה" : "המשך"}</button><button class="btn btn-bad btn-sm" data-act="recStop">סיום</button>`);
    }
  }
  setInterval(paint, 1000);

  function isFor(s) { return !!rec && !!s && rec.sessionId === s.id && rec.phase !== "done"; }
  function marksList(list) {
    return list.length ? h`<ul class="rec-marks">${list.map(function (m) { return h`<li>★ רגע חשוב בדקה <b>${clock(m)}</b></li>`; })}</ul>` : "";
  }
  // The recording part of the meeting card, while recording / saving.
  function panel() {
    var r = rec, warn = warning();
    if (live()) return h`<div data-rec-card class="rec ${r.phase}">
      <div class="rec-clock" data-rec-clock>${clock(elapsed(r))}</div>
      <div class="rec-state">${r.phase === "rec" ? "● מקליט" : "ההקלטה מושהית"}</div>
      ${warn ? h`<div class="rec-warn">${warn}${r.tabLost && !r.micLost ? h` <button class="linkish" data-act="recReconnect">לחבר שוב</button>` : ""}</div>` : ""}
      ${r.noBackup ? h`<div class="rec-warn">אין גיבוי בדפדפן. לא לסגור את הדף עד סוף השמירה.</div>` : ""}
      <div class="tz-actions"><button class="btn btn-primary" data-act="recMark">★ רגע חשוב</button>
        <button class="btn btn-outline" data-act="recPause">${r.phase === "rec" ? "השהיה" : "המשך"}</button>
        <button class="btn btn-bad" data-act="recStop">סיום ושמירה</button></div>
      ${r.online && canFloat() && !pip ? h`<div style="margin-top:12px"><button class="btn btn-outline btn-sm" data-act="recFloat">פתיחת החלון הקטן מעל ה-Meet</button></div>` : ""}
      ${!r.online ? h`<p class="small muted" style="margin-top:12px">להשאיר את הדף פתוח ואת המסך דלוק.</p>` : ""}
      ${marksList(r.marks)}</div>`;
    if (r.phase === "saving") return h`<div data-rec-card class="rec"><div class="rec-progress" role="progressbar" aria-label="שומר"><i></i></div>
      <p>שומר בתיקיית הלקוח ב-Drive...</p><p class="small muted">זה יכול לקחת דקה או שתיים. לא לסגור את הדף.</p></div>`;
    return h`<div data-rec-card class="rec"><p class="rec-warn">${r.error}${r.empty ? "" : " ההקלטה שמורה בדפדפן הזה."}</p>
      <div class="tz-actions">${r.empty ? h`<button class="btn btn-outline" data-act="recDrop" data-id="${r.id}">סגירה</button>` : h`<button class="btn btn-primary" data-act="recRetry">לנסות לשמור שוב</button>
        <button class="btn btn-outline" data-act="recDownload" data-id="${r.id}">הורדה למכשיר</button><button class="btn btn-bad" data-act="recDrop" data-id="${r.id}">מחיקה</button>`}</div></div>`;
  }
  function onlineFor(s, def) { return canTab() && (mode[s.id] === undefined ? def : mode[s.id]); }
  function hint(s, def) {
    var online = onlineFor(s, def);
    return h`<p class="small muted" style="margin-top:12px">${online ? "הדפדפן יבקש לבחור את הכרטיסייה של ה-Meet, וכך יוקלטו שני הצדדים." : def && !canTab() ? "בטלפון מוקלט רק מה שהמיקרופון שומע. לפגישת Meet עדיף להקליט מהמחשב." : "ההקלטה תיעשה דרך המיקרופון."}
      ${canTab() ? h` <button class="linkish" data-act="recMode" data-id="${s.id}" data-online="${online ? "0" : "1"}">${online ? "זו פגישה פנים אל פנים" : "זו פגישה ב-Meet"}</button>` : ""}</p>`;
  }
  function savedLine(s) {
    var list = saved(s.id);
    if (!list.length) return "";
    var total = list.reduce(function (n, r) { return n + C.num(r.durationSec); }, 0);
    return h`<div class="rec-saved"><p class="rec-ok">✓ ההקלטה נשמרה</p><p class="small muted">אורך: <span class="ltr">${clock(total)}</span> · ${list.some(function (r) { return r.sharedAt; }) ? "נשלחה גם ללקוח" : "פרטית, רק אתה רואה אותה"}</p><div>${links(list)} ${Notebook.button(s.id)}</div></div>`;
  }
  function links(list) {
    return list.map(function (r, i) { return UI.safeUrl(r.fileUrl) ? h` <a class="btn btn-ghost btn-xs" href="${UI.safeUrl(r.fileUrl)}" target="_blank" rel="noopener">🎧 האזנה${list.length > 1 ? " " + (i + 1) : ""}</a>` : ""; });
  }
  function pendingCard() {
    // a failed recording whose meeting card is not on screen must stay reachable
    if (!pending.length) return "";
    return h`<div class="alist">${pending.map(function (m) {
      return h`<div class="aitem warn"><span class="who">הקלטה שעוד לא נשמרה: ${m.clientName}</span><span class="when">${UI.when(m.startedAt)} · ${clock(m.seconds)}</span>
        <span class="acts"><button class="btn btn-primary btn-xs" data-act="recSavePending" data-id="${m.id}">שמירה ב-Drive</button><button class="btn btn-outline btn-xs" data-act="recDownload" data-id="${m.id}">הורדה</button><button class="btn btn-bad btn-xs" data-act="recDrop" data-id="${m.id}">מחיקה</button></span></div>`;
    })}</div>`;
  }
  // The client's file: every recording, newest first.
  function clientCard(clientId) {
    var list = ((App.db && App.db.recordings) || []).filter(function (r) { return r.clientId === clientId; }).sort(byPart).reverse();
    if (!list.length) return "";
    return h`<div class="card" style="margin-bottom:12px"><div class="card-title"><h3>הקלטות (${list.length})</h3><span class="badge">פרטי</span></div><div class="alist">${list.map(function (r) {
      var marks = []; try { marks = JSON.parse(r.marks || "[]"); } catch (e) { /* old row */ }
      return h`<div class="aitem"><span class="who">${UI.when(r.startedAt)}${C.num(r.parts) > 1 ? " · חלק " + r.part : ""}</span><span class="when">${clock(r.durationSec)}${marks.length ? h` · ★ ${marks.map(clock).join(", ")}` : ""}</span>${r.sharedAt ? h`<span class="badge good">נשלחה ללקוח</span>` : ""}<span class="acts">${links([r])}${C.num(r.part) === 1 ? Notebook.button(r.sessionId, true) : ""}</span></div>`;
    })}</div></div>`;
  }

  var A = window.Actions = window.Actions || {};
  A.recStart = function (t) { var s = C.byId(App.db.sessions, t.dataset.id); if (s) start(s, t.dataset.online === "1"); };
  A.recMode = function (t) { mode[t.dataset.id] = t.dataset.online === "1"; App.render(); };
  A.recMark = mark; A.recPause = pause; A.recStop = finish; A.recReconnect = reconnect;
  A.recFloat = function () { openFloat(false); };
  A.recRetry = function () { if (rec && rec.phase === "failed") upload(rec, rec.chunks); };
  A.recSavePending = function (t) { savePending(t.dataset.id); };
  A.recDrop = function (t) { dropPending(t.dataset.id); };
  A.recDownload = function (t) { downloadLocal(t.dataset.id); };

  if (window.indexedDB) document.addEventListener("DOMContentLoaded", findPending);   // app.js loads after this file

  return { busy: busy, live: live, isFor: isFor, phase: function () { return rec ? rec.phase : ""; }, panel: panel, hint: hint, onlineFor: onlineFor,
    savedLine: savedLine, hasSaved: function (s) { return saved(s.id).length > 0; }, pendingCard: pendingCard, clientCard: clientCard };
})();
