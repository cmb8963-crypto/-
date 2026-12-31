/* notebook.js - one ongoing notebook (Gemini Notebook / NotebookLM) per client.
 * Every saved recording goes into the client's own notebook, so a summary can follow the whole process.
 * The first time, the owner picks the notebook by hand: names there are not uniform, and a wrong guess
 * would put one client's meeting in another client's notebook.
 * Asking for the summary itself is still done by hand: Google opened it only to early-access users. */
var Notebook = (function () {
  "use strict";
  var C = Core, h = UI.h, raw = UI.raw;
  var link = null, work = {}, box = null;
  var STYLES = [
    { name: "מלא", text: "כתוב סיכום מלא של הפגישה: נקודות שעלו, תובנות, החלטות ושיעורי בית." },
    { name: "תעסוקתי", text: "כתוב סיכום תעסוקתי מסודר: מצב נוכחי, חוזקות, כיוונים שנבדקו וצעדים הבאים." },
    { name: "ייעוץ עסקי", text: "כתוב סיכום של ייעוץ עסקי: מצב העסק, נתונים שעלו, החלטות ומשימות עם תאריכים." },
    { name: "קצר", text: "כתוב סיכום קצר בחמש שורות: עיקר הפגישה ומה עושים עד הפעם הבאה." }
  ];

  function on() { return !!App.db && C.bool(App.meta.notebook); }
  function styles() { var s = App.settings().summaryStyles; return Array.isArray(s) && s.length ? s : STYLES; }
  function rows(sessionId) { return (App.db.recordings || []).filter(function (r) { return r.sessionId === sessionId; }).sort(function (a, b) { return String(a.startedAt).localeCompare(String(b.startedAt)) || C.num(a.part) - C.num(b.part); }); }
  function title(r) { return "פגישה " + C.fmtDate(r.startedAt) + " " + C.fmtTime(r.startedAt) + (C.num(r.parts) > 1 ? " חלק " + r.part : ""); }
  function href(nb) { return "https://notebooklm.google.com/notebook/" + String(nb).replace(/^notebooks\//, ""); }
  function pause(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function must(r) { if (!r.ok) throw new Error({ bridge_auth: "קוד החיבור לנוטבוק לא מתאים. צריך לבדוק אותו בהגדרות.", network: "אין חיבור לשרת." }[r.error] || r.message || "הפעולה לא הצליחה"); return r; }

  async function bridge(op, data) {
    if (Api.isDemo()) return must(await Api.call("demoNotebook", Object.assign({ op: op }, data)));
    if (!link || Date.now() > link.until) {
      var l = must(await App.call("notebookLink"));
      link = { url: l.url, token: l.token, until: Date.now() + 8 * 60e3 };
    }
    var res;
    try {
      res = await fetch(link.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, credentials: "omit", redirect: "follow",
        body: JSON.stringify(Object.assign({ op: op, token: link.token }, data)) });
      res = await res.json();
    } catch (e) { throw new Error("אין תשובה מהחיבור לנוטבוק. ייתכן שצריך לאשר אותו מחדש."); }
    return must(res);
  }
  // Reads the recording piece by piece. A piece that got lost on the way is asked for again.
  // A server that does not know pieces yet returns the whole file at once (no "size").
  async function readFile(id, progress) {
    var data = [], from = 0, f;
    do {
      for (var n = 0; ; n++) {
        f = await App.call("recordingFile", { id: id, from: from });
        if (f.ok || f.error !== "network" || n === 2) break;
        await pause(1500);
      }
      must(f);
      data.push(f.data);
      if (f.size === undefined) break;
      if (f.next <= from && f.next < f.size) throw new Error("קריאת ההקלטה מהשרת נעצרה באמצע.");
      from = f.next;
      progress(Math.round(from / (f.size || 1) * 100));
    } while (from < f.size);
    return { mimeType: f.mimeType, data: data.join("") };
  }
  async function note(row, patch) {
    var r = must(await App.call("recordingSent", Object.assign({ id: row.id }, patch)));
    Object.assign(row, r.row);
  }

  // Puts the meeting's recordings in the client's notebook. Safe to repeat: what is already there is skipped.
  async function send(sessionId) {
    var w = work[sessionId];
    if (w && w.busy) return;
    var list = rows(sessionId), c = list.length && App.client(list[0].clientId);
    if (!c || !c.notebookId) return;
    w = work[sessionId] = { busy: true, text: "", error: "" };
    var did = false;
    try {
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (r.notebookSource && r.notebookState === "ACTIVE") continue;
        did = true;
        if (!r.notebookSource) {
          w.text = "קורא את ההקלטה מהשרת..."; draw();
          var f = await readFile(r.id, function (p) { w.text = "קורא את ההקלטה מהשרת... " + p + "%"; draw(); });
          w.text = "מעלה את ההקלטה למחברת..."; draw();
          var up = await bridge("upload", { notebook: c.notebookId, title: title(r), mimeType: f.mimeType, data: f.data });
          await note(r, { source: up.source.name, state: up.source.state || "PROCESSING" });
        }
        w.text = "הנוטבוק מקשיב להקלטה. זה יכול לקחת כמה דקות, אפשר להמשיך לעבוד."; draw();
        for (var n = 0, st = { state: r.notebookState }; st.state !== "ACTIVE"; n++) {
          if (st.state === "FAILED") { await note(r, { source: "", state: "" }); throw new Error("הנוטבוק לא הצליח לקרוא את ההקלטה" + (st.error ? ": " + st.error : ".")); }
          if (n > 120) throw new Error("הנוטבוק עדיין מעבד את ההקלטה. אפשר לבדוק שוב בעוד כמה דקות.");
          if (n) await pause(Api.isDemo() ? 300 : 6000);
          st = (await bridge("source", { source: r.notebookSource })).source;
        }
        await note(r, { source: r.notebookSource, state: "ACTIVE" });
      }
    } catch (e) { w.error = String(e.message || e); }
    w.busy = false; w.sources = null;
    draw();
    if (w.error) UI.toast("העברה לנוטבוק: " + w.error, true);
    else if (did) UI.toast("ההקלטה מוכנה בנוטבוק. אפשר לבקש את הסיכום.");
  }

  // ---------------------------------------------------------------- the window
  function open(sessionId) {
    var s = C.byId(App.db.sessions, sessionId), first = rows(sessionId)[0];
    if (!first) return;
    var c = App.client(first.clientId);
    box = { sessionId: sessionId, client: c, style: 0, list: null, q: "", err: "" };
    var me = box;
    box.m = UI.modal({ title: "סיכום בנוטבוק - " + c.name + (s ? " · " + C.fmtDate(s.date) : ""), wide: true, noFocus: true, body: h`<div class="nb" id="nbBox"></div>`, onClose: function () { if (box === me) box = null; } });
    box.m.el.addEventListener("input", function (e) { if (e.target.id === "nbFind") { box.q = e.target.value; UI.setHtml(box.m.$("#nbList"), choices()); } });
    box.m.el.addEventListener("paste", function (e) { if (e.target.id === "nbSum") SummaryEditor.pasteInto(e.target, e); });
    if (c.notebookId) send(sessionId); else loadList();
    draw();
  }
  function saved(sessionId) { return (App.db.summaries || []).filter(function (m) { return m.sessionId === sessionId; })[0]; }
  function written(m) { return !!m && ["points", "decisions", "homework", "text"].some(function (k) { return String(m[k] || "").trim(); }); }
  async function loadList() {
    var me = box;
    try { var r = await bridge("list"); me.list = r.notebooks; } catch (e) { me.err = String(e.message || e); }
    if (box === me) draw();
  }
  async function loadSources() {
    var me = box;
    me.loading = true;
    try { me.sources = (await bridge("sources", { notebook: me.client.notebookId })).sources; } catch (e) { me.sources = []; }
    me.loading = false;
    if (box === me) draw();
  }
  function words(x) { return String(x || "").replace(/[^\u0590-\u05FFA-Za-z0-9 ]/g, " ").split(/\s+/).filter(function (w) { return w.length > 1; }); }
  function score(t) { var mine = words(box.client.name), theirs = words(t); return mine.filter(function (w) { return theirs.indexOf(w) !== -1; }).length; }
  function choices() {
    if (box.err) return h`<p class="rec-warn">${box.err}</p>`;
    if (!box.list) return h`<p class="muted"><span class="spinner"></span> טוען את המחברות שלך...</p>`;
    var taken = {};
    (App.db.clients || []).forEach(function (c) { if (c.notebookId) taken[c.notebookId] = c.name; });
    var list = box.list.map(function (n) { return { n: n, s: score(n.title) }; })
      .filter(function (x) { return box.q ? x.n.title.indexOf(box.q.trim()) !== -1 : x.s > 0; })
      .sort(function (a, b) { return b.s - a.s; }).slice(0, 12);
    return h`${list.map(function (x) {
      return h`<button class="nb-pick" data-act="nbPick" data-nb="${x.n.name}"><span>${x.n.title || "ללא שם"}</span><span class="small muted">${taken[x.n.name] ? "כבר שייכת ל" + taken[x.n.name] : x.s > 1 ? "נראה מתאים" : ""}</span></button>`;
    })}${!list.length ? h`<p class="small muted">${box.q ? "אין מחברת עם השם הזה" : "לא נמצאה מחברת עם שם דומה. אפשר לחפש, או לפתוח חדשה."}</p>` : ""}
      <button class="nb-pick" data-act="nbNew">+ מחברת חדשה: ${box.client.name}</button>`;
  }
  function ask() {
    var names = rows(box.sessionId).map(title);
    return "סכם את ההקלטה החדשה שבמחברת: " + names.join(", ") + ".\n" + styles()[box.style].text +
      "\nהיעזר גם בפגישות הקודמות שבמחברת: מה התקדם מאז הפגישה הקודמת, ומה נשאר פתוח.\nכתוב בעברית, ורק דברים שנאמרו בפגישות.";
  }
  // the notebook's answer when no source is ticked there, pasted by mistake as if it were the summary
  function refused(t) { return t.length < 900 && !/^\s*[-•*]\s/m.test(t) && /מקורות[^.\n]{0,80}\s(אינם|אינו|לא)\s+(מסומנ|מסומן|נבחר|פעיל)/.test(t); }
  function draw() {
    if (App.db && location.hash === "#biz/today" && !/INPUT|TEXTAREA/.test((document.activeElement || {}).tagName || "")) App.render();
    if (!box) return;
    var el = box.m.$("#nbBox"), c = box.client, w = work[box.sessionId] || {}, pasted = (box.m.$("#nbSum") || {}).value || "";
    if (!c.notebookId) {
      UI.setHtml(el, h`<h4>לאיזו מחברת בנוטבוק הלקוח שייך?</h4><p class="small muted">שואלים רק פעם אחת. מהפגישה הבאה זה נכנס לבד.</p>
        <input type="search" id="nbFind" value="${box.q}" placeholder="חיפוש מחברת אחרת לפי שם" aria-label="חיפוש מחברת"><div class="nb-list" id="nbList">${choices()}</div>`);
      return;
    }
    var ready = rows(box.sessionId).every(function (r) { return r.notebookState === "ACTIVE"; });
    if (ready && !w.busy && !box.sources && !box.loading) loadSources();
    var mine = {}; rows(box.sessionId).forEach(function (r) { mine[r.notebookSource] = true; });
    var usable = (box.sources || []).filter(function (s) { return s.state !== "FAILED"; }).length;
    UI.setHtml(el, h`<div class="row"><h4>המחברת: ${c.notebookName || c.name}</h4><button class="linkish small" data-act="nbChange">החלפת מחברת</button></div>
      ${w.busy ? h`<div class="rec-progress" role="progressbar" aria-label="מעלה"><i></i></div><p class="small muted">${w.text}</p>${Notify.can() && !Notify.on() ? h`<button class="btn btn-outline btn-sm" data-act="noteOn">🔔 להודיע לי במחשב כשזה מסתיים</button>` : ""}` : ""}
      ${w.error ? h`<p class="rec-warn">${w.error}</p><div class="row"><button class="btn btn-outline btn-sm" data-act="nbRetry">לנסות שוב</button></div>` : ""}
      ${ready ? h`<div class="nb-list">${(box.sources || []).map(function (s) { return h`<div class="nb-src ${mine[s.name] ? "new" : ""}"><span>${s.title}</span><span class="small">${mine[s.name] ? "✓ ההקלטה הזאת" : ""}</span></div>`; })}</div>
        <h4>איזה סגנון סיכום?</h4><div class="row">${styles().map(function (s, i) { return h`<button class="btn btn-sm ${i === box.style ? "btn-primary" : "btn-outline"}" data-act="nbStyle" data-i="${i}" aria-pressed="${i === box.style}">${s.name}</button>`; })}</div>
        <div class="nb-ask">${ask()}</div>
        <div class="row"><button class="btn btn-outline" data-act="nbCopy">1. העתקת הבקשה</button><a class="btn btn-primary" href="${href(c.notebookId)}" target="_blank" rel="noopener">2. פתיחת המחברת</a></div>
        ${usable ? h`<div class="nb-check"><b>בנוטבוק, לפני ששולחים:</b> לסמן ✓ ליד "כל המקורות". ליד שורת הכתיבה צריך להופיע <b>${usable === 1 ? "מקור אחד" : usable + " מקורות"}</b>. אם כתוב "0 מקורות", הנוטבוק לא יסכם.</div>` : ""}
        <p class="small muted">בנוטבוק מדביקים את הבקשה. לא ללחוץ שם על 👍 או 👎, כי אז אנשים מטעם גוגל יכולים לקרוא את התוכן.</p>
        <h4>3. הדבקת הסיכום מהנוטבוק</h4><textarea id="nbSum" rows="7" aria-label="הסיכום מהנוטבוק" placeholder="להדביק כאן את הסיכום">${pasted}</textarea>
        <div class="row"><button class="btn btn-primary" data-act="nbSave">שמירה ומעבר לעריכה</button>${written(saved(box.sessionId)) ? h`<button class="btn btn-outline" data-act="nbEdit">לעריכת הסיכום השמור</button>` : ""}<span class="small muted">נשמר כטיוטה פרטית. נשלח ללקוח רק אחרי שתאשר.</span></div>` : ""}`);
  }

  async function connect(nb) {
    var c = box.client, id = box.sessionId, me = box;
    c.notebookId = nb.name; c.notebookName = nb.title;
    var ok = await App.save("clients", [{ id: c.id, notebookId: nb.name, notebookName: nb.title }], { toast: false, silent: true });
    if (box === me) box.client = App.client(c.id);
    if (ok) send(id); else draw();
  }
  var A = window.Actions = window.Actions || {};
  A.nbOpen = function (t) { open(t.dataset.id); };
  A.nbPick = async function (t) {
    var nb = box.list.filter(function (n) { return n.name === t.dataset.nb; })[0], other = (App.db.clients || []).filter(function (c) { return c.notebookId === nb.name; })[0];
    if (other && !(await UI.confirm("המחברת כבר תפוסה", "המחברת הזאת כבר שייכת ל" + other.name + ". לחבר אליה גם את " + box.client.name + "?", "לחבר", true))) return;
    connect(nb);
  };
  A.nbNew = async function (t) {
    t.disabled = true;
    try { connect((await bridge("create", { title: box.client.name })).notebook); } catch (e) { t.disabled = false; UI.toast(String(e.message || e), true); }
  };
  A.nbChange = async function () {
    var w = work[box.sessionId];
    if (w && w.busy) { UI.toast("ההקלטה עוד עולה. אפשר להחליף אחר כך.", true); return; }
    if (!(await UI.confirm("החלפת מחברת", "ההקלטות הבאות ייכנסו למחברת אחרת. מה שכבר נמצא במחברת הנוכחית יישאר בה, ואפשר למחוק אותו בנוטבוק.", "החלפה"))) return;
    var c = box.client;
    try { for (const r of rows(box.sessionId)) await note(r, { source: "", state: "" }); } catch (e) { UI.toast(String(e.message || e), true); return; }
    await App.save("clients", [{ id: c.id, notebookId: "", notebookName: "" }], { toast: false, silent: true });
    if (!box) return;
    box.client = App.client(c.id); box.sources = null; box.list = null; box.err = ""; delete work[box.sessionId];
    draw(); loadList();
  };
  A.nbRetry = function () { send(box.sessionId); };
  A.nbStyle = function (t) { box.style = +t.dataset.i; draw(); };
  A.nbCopy = function () { navigator.clipboard.writeText(ask()).then(function () { UI.toast("הבקשה הועתקה"); }, function () { UI.toast("ההעתקה לא הצליחה. אפשר לסמן את הבקשה ולהעתיק.", true); }); };
  A.nbSave = async function (t) {
    var txt = box.m.$("#nbSum").value.trim();
    if (!txt) { UI.toast("קודם להדביק את הסיכום", true); return; }
    if (txt.length > 45000) { UI.toast("הסיכום ארוך מדי לשמירה", true); return; }
    if (refused(txt) && !(await UI.confirm("זה לא נראה כמו סיכום", 'הנוטבוק כתב שהמקורות לא מסומנים. צריך לסמן שם ✓ ליד "כל המקורות" ולשלוח את הבקשה שוב. לשמור בכל זאת?', "לשמור בכל זאת", true))) return;
    var id = box.sessionId, old = saved(id), parts = Object.assign(SummaryEditor.split(txt), { text: "" });
    if (written(old) && !(await UI.confirm("כבר יש סיכום", "לפגישה הזאת כבר נשמר סיכום. להחליף אותו במה שהודבק עכשיו?", "החלפה", true))) return;
    t.disabled = true;
    var first = rows(id)[0], s = C.byId(App.db.sessions, id) || {};
    var row = old ? Object.assign({ id: old.id, shared: "false" }, parts) : Object.assign({ id: C.uid("sm"), sessionId: id, clientId: first.clientId, date: s.date || first.startedAt, shared: "false" }, parts);
    var ok = await App.save("summaries", [row], { msg: "הסיכום נשמר כטיוטה בתיק הלקוח" });
    t.disabled = false;
    if (!ok) return;
    if (box) box.m.close();
    SummaryEditor.open(row.id);
  };
  A.nbEdit = function () { var m = saved(box.sessionId); box.m.close(); SummaryEditor.open(m.id); };

  // ---------------------------------------------------------------- parts shown elsewhere
  function button(sessionId, small) {
    if (!on() || !rows(sessionId).length) return "";
    var w = work[sessionId] || {}, ready = rows(sessionId).every(function (r) { return r.notebookState === "ACTIVE"; });
    return h`<button class="btn ${small ? "btn-outline btn-xs" : "btn-primary btn-sm"}" data-act="nbOpen" data-id="${sessionId}">${w.busy ? "עולה לנוטבוק..." : w.error ? "הנוטבוק: צריך לבדוק" : ready ? "לסיכום בנוטבוק" : "העברה לנוטבוק"}</button>`;
  }
  // after a recording was saved: a connected client's recording goes in by itself
  function afterSaved(sessionId) {
    var r = rows(sessionId)[0], c = r && on() && App.client(r.clientId);
    if (c && c.notebookId) send(sessionId);
  }
  function settingsCard() {
    return h`<div class="card" id="setNotebook"><div class="card-title"><h3>חיבור לנוטבוק</h3>${on() ? h`<span class="badge good">מחובר</span>` : h`<span class="badge">לא מחובר</span>`}</div>
      <label class="field"><span>כתובת החיבור (Web app URL)</span><input type="url" id="nbUrl" class="ltr" autocomplete="off" placeholder="https://script.google.com/macros/s/.../exec"></label>
      <label class="field" style="margin-top:10px"><span>קוד החיבור (סודי, נשמר רק בשרת)</span><input type="text" id="nbCode" class="ltr masked" autocomplete="off" spellcheck="false"></label>
      <div class="row" style="margin-top:12px"><button class="btn btn-primary" data-act="nbLink">שמירה ובדיקת החיבור</button></div>
      <details style="margin-top:14px"><summary class="small">סגנונות הסיכום</summary><div id="nbStyles">${styles().map(function (s) {
        return h`<div class="nb-style"><input type="text" value="${s.name}" aria-label="שם הסגנון"><textarea rows="3" aria-label="הבקשה">${s.text}</textarea></div>`;
      })}</div><div class="row" style="margin-top:8px"><button class="btn btn-outline btn-sm" data-act="nbStyles">שמירת הסגנונות</button></div></details></div>`;
  }
  A.nbLink = async function (t) {
    t.disabled = true;
    try {
      must(await App.call("setNotebookLink", { url: UI.$("#nbUrl").value.trim(), code: UI.$("#nbCode").value.trim() }));
      link = null;
      var r = await bridge("list");
      App.meta.notebook = "true"; App.render(); UI.toast("החיבור עובד. נמצאו " + r.notebooks.length + " מחברות.");
    } catch (e) { UI.toast(String(e.message || e), true); }
    t.disabled = false;
  };
  A.nbStyles = function () {
    var list = UI.$$("#nbStyles .nb-style").map(function (d) { return { name: d.querySelector("input").value.trim(), text: d.querySelector("textarea").value.trim() }; }).filter(function (s) { return s.name && s.text; });
    App.setSetting("summaryStyles", list).then(function (ok) { if (ok) UI.toast("הסגנונות נשמרו"); });
  };

  return { button: button, afterSaved: afterSaved, settingsCard: settingsCard, href: href, busy: function () { return Object.keys(work).some(function (k) { return work[k].busy; }); } };
})();
