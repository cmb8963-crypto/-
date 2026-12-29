/* mailer.js - e-mails that go out later: picking a time, the waiting list, approving homework,
 * and "waiting for you" on the today screen. The sending itself is done by the server, every 15 minutes. */
var Mailer = (function () {
  "use strict";
  var C = Core, h = UI.h, raw = UI.raw;
  var A = window.Actions = window.Actions || {};

  function on() { return !!App.db && C.bool(App.meta.outbox); }   // the server code already knows how to schedule
  function name() { return String(App.settings().assistantName || "צפוני"); }
  function queue() { return (App.db.outbox || []).filter(function (q) { return q.status === "scheduled"; }).sort(function (a, b) { return String(a.sendAt).localeCompare(String(b.sendAt)); }); }

  // ---------------------------------------------------------------- picking a time
  function at(days, hour, min) { var n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate() + days, hour, min || 0); }
  function choices() {
    var list = [["היום בערב", at(0, 20)], ["מחר בבוקר", at(1, 8, 30)], ["מחר בערב", at(1, 20)], ["בעוד 3 ימים", at(3, 8, 30)], ["בעוד שבוע", at(7, 8, 30)]];
    return list.filter(function (x) { return x[1] > new Date() && !C.quietTime(x[1]); });
  }
  function picker(value) {
    var first = choices()[0];
    return h`<div class="when-pick"><div class="chips">${choices().map(function (x) { return h`<button type="button" class="chip" data-when="${C.ymdhm(x[1])}">${x[0]}</button>`; })}</div>
      <label class="field"><span>יום ושעה</span><input type="datetime-local" data-when-input value="${value || (first ? C.ymdhm(first[1]) : "")}"></label></div>`;
  }
  function bindPicker(el) {
    el.addEventListener("click", function (e) { var b = e.target.closest("[data-when]"); if (b) el.querySelector("[data-when-input]").value = b.dataset.when; });
  }
  // the chosen time, or "" after telling what is wrong with it
  function chosen(el) {
    var v = el.querySelector("[data-when-input]").value.slice(0, 16), d = v && C.toDate(v);
    if (!d || d <= new Date()) { UI.toast("צריך לבחור מועד עתידי", true); return ""; }
    if (C.quietTime(d)) { UI.toast("המועד יוצא בשבת או בחג. צריך לבחור מועד אחר", true); return ""; }
    return v;
  }
  function problem(r) { return { no_email: "אין כתובת מייל ללקוח", unknown_action: "צריך לעדכן את קוד השרת" }[r.error] || r.message || "הפעולה לא הצליחה"; }

  // ---------------------------------------------------------------- e-mails that wait
  function queueCard() {
    if (!on()) return "";
    var list = queue(), bad = (App.db.outbox || []).filter(function (q) { return (q.status === "failed" || (q.status === "skipped" && q.template !== "homework")) && q.closedAt && (new Date() - C.toDate(q.closedAt)) < 7 * 864e5; });
    if (!list.length && !bad.length) return "";
    return h`<div class="card section" id="mailQueue"><div class="card-title"><h3>מיילים מתוזמנים (${list.length})</h3><span class="sub">יוצאים עד 15 דקות אחרי השעה שנבחרה. לא בשבת ובחג</span></div>
      <div class="alist">${list.map(function (q) {
        return h`<div class="aitem"><span class="who"><a href="#biz/client/${q.clientId}">${App.clientName(q.clientId)}</a></span><span class="when">${EmailTemplates.TYPES[q.template] || q.template} · ${UI.when(q.sendAt)}</span>
          <span class="acts"><button class="btn btn-outline btn-xs" data-act="mailMove" data-id="${q.id}">שינוי מועד</button><button class="btn btn-bad btn-xs" data-act="mailCancel" data-id="${q.id}">ביטול</button></span></div>`;
      })}${bad.map(function (q) {
        return h`<div class="aitem warn"><span class="who">${App.clientName(q.clientId)}</span><span class="when">${EmailTemplates.TYPES[q.template] || q.template} לא נשלח: ${q.error}</span></div>`;
      })}</div></div>`;
  }
  A.mailCancel = async function (t) {
    if (!(await UI.confirm("ביטול מייל מתוזמן", "לבטל את השליחה? המייל לא יצא ללקוח.", "ביטול השליחה", true))) return;
    var r = await App.call("outboxCancel", { id: t.dataset.id });
    UI.toast(r.ok ? "השליחה בוטלה" : problem(r), !r.ok);
    App.reload();
  };
  A.mailMove = function (t) {
    var q = C.byId(App.db.outbox, t.dataset.id);
    var m = UI.modal({ title: "שינוי מועד השליחה", body: picker(q.sendAt), foot: h`<button class="btn btn-primary" data-ok>שמירה</button><button class="btn btn-outline" data-close>ביטול</button>` });
    bindPicker(m.el);
    m.$("[data-ok]").addEventListener("click", async function () {
      var v = chosen(m.el); if (!v) return;
      this.disabled = true;
      var r = await App.call("outboxMove", { id: q.id, sendAt: v });
      this.disabled = false;
      if (!r.ok) { UI.toast(problem(r), true); return; }
      m.close(); UI.toast("המועד שונה"); App.reload();
    });
  };

  // ---------------------------------------------------------------- homework
  function items(text) {
    return EmailTemplates.plain(text).split(/\r?\n/).map(function (l) { return l.replace(/^[\s•*\-–·]+|^\s*\d+[.)]\s+/g, "").trim(); }).filter(Boolean);
  }
  function needsApproval(sm) {
    var age = (new Date() - C.toDate(sm.date)) / 864e5;
    return on() && !!sm.sessionId && !sm.hwState && !C.bool(sm.imported) && age < 14 && items(sm.homework).length > 0;
  }
  function homework(id) {
    var sm = C.byId(App.db.summaries, id); if (!sm || !needsApproval(sm)) return;
    var c = App.client(sm.clientId), acc = App.accounts()[c.id] || {}, s = C.byId(App.db.sessions, sm.sessionId) || sm;
    var time = C.homeworkTime(s.date, acc.nextSession && acc.nextSession.date, new Date());
    var row = function (t) { return h`<div class="hw-row"><input type="checkbox" checked aria-label="לשלוח את המשימה"><input type="text" value="${t}" aria-label="משימה"></div>`; };
    var m = UI.modal({
      title: "שיעורי בית - " + c.name, wide: true, noFocus: true,
      body: h`<div class="se-who">${UI.mascot(38)}<span>אלה שיעורי הבית מהסיכום. מה לשלוח ללקוח?</span></div>
        <div id="hwRows">${items(sm.homework).map(row)}</div><button type="button" class="btn btn-ghost btn-sm" id="hwAdd">+ משימה</button>
        <h4 style="margin:14px 0 8px">מתי לשלוח? (פעם אחת)</h4>${picker(C.ymdhm(time))}
        ${!c.email ? h`<p class="rec-warn" style="margin-top:10px">ללקוח אין כתובת מייל. צריך להוסיף אותה בפרטי הלקוח.</p>` : ""}`,
      foot: h`<button class="btn btn-primary" data-ok ${c.email ? "" : raw("disabled")}>אישור ותזמון</button><button class="btn btn-outline" data-skip>לא לשלוח הפעם</button><button class="btn btn-ghost" data-close>אחר כך</button>`
    });
    bindPicker(m.el);
    m.$("#hwAdd").addEventListener("click", function () { m.$("#hwRows").insertAdjacentHTML("beforeend", UI.fmt(row(""))); m.$("#hwRows .hw-row:last-child input[type=text]").focus(); });
    async function go(btn, data, msg) {
      btn.disabled = true;
      var r = await App.call("homeworkApprove", Object.assign({ summaryId: sm.id }, data));
      btn.disabled = false;
      if (!r.ok) { UI.toast(problem(r), true); return; }
      m.close(); UI.toast(msg); App.reload();
    }
    m.$("[data-ok]").addEventListener("click", function () {
      var list = UI.$$(".hw-row", m.el).filter(function (x) { return x.querySelector("[type=checkbox]").checked; }).map(function (x) { return x.querySelector("[type=text]").value.trim(); }).filter(Boolean);
      if (!list.length) { UI.toast("לא נבחרה אף משימה", true); return; }
      var v = chosen(m.el); if (v) go(this, { items: list, sendAt: v }, "אושר. המייל יישלח ב" + UI.when(v));
    });
    m.$("[data-skip]").addEventListener("click", function () { go(this, { skip: true }, "לא יישלח מייל שיעורי בית לפגישה הזאת"); });
  }
  A.hwOpen = function (t) { homework(t.dataset.id); };

  // ---------------------------------------------------------------- "waiting for you" on the today screen
  // Rows hidden by hand. Kept in the settings, so they stay hidden on every computer; hiding changes nothing else.
  var showHidden = false;
  function hiddenRows() { var v = App.settings().waitingHidden; return Array.isArray(v) ? v : []; }
  function waitingCard() {
    var db = App.db, now = new Date(), st = App.settings(), out = [], seen = {};
    var gone = {}; (db.outbox || []).forEach(function (q) { if (q.status === "dismissed") gone[q.id.slice(3)] = true; });
    var accs = Object.keys(App.accounts()).map(function (k) { return App.accounts()[k]; });
    (db.recordings || []).forEach(function (r) {
      if (!r.sessionId || seen[r.sessionId] || (now - C.toDate(r.startedAt)) > 30 * 864e5) return;
      seen[r.sessionId] = true;
      var has = (db.summaries || []).some(function (m) { return m.sessionId === r.sessionId && (m.points || m.decisions || m.homework || m.text); });
      if (!has) out.push(["🎙", r.clientId, "הוקלטה ב-" + C.fmtDate(r.startedAt) + ", עוד אין סיכום", Notebook.button(r.sessionId, true) || h`<a class="btn btn-outline btn-xs" href="#biz/client/${r.clientId}/summaries">לסיכום</a>`, "rec_" + r.sessionId]);
    });
    (db.summaries || []).filter(needsApproval).forEach(function (m) { out.push(["📝", m.clientId, "שיעורי בית מחכים לאישור", h`<button class="btn btn-primary btn-xs" data-act="hwOpen" data-id="${m.id}">לאישור</button>`, "hw_" + m.id]); });
    C.unpaidRequests(accs, db.payments, db.email_log || [], C.num(st.paymentFollowDays) || 10, now).filter(function (x) { return !gone[x.key]; }).forEach(function (x) {
      out.push(["💰", x.client.id, "לא שילם " + x.days + " ימים אחרי בקשת התשלום", h`<button class="btn btn-outline btn-xs" data-act="email" data-client="${x.client.id}" data-template="payment">שליחה חוזרת</button>`, x.key]);
    });
    C.lostClients(accs, C.num(st.lostClientDays) || 21, now).filter(function (x) { return !gone[x.key]; }).forEach(function (x) {
      var tel = String(x.client.phone || "").replace(/[^\d+]/g, "");
      out.push(["📞", x.client.id, x.days + " ימים בלי פגישה", h`${tel ? h`<a class="btn btn-outline btn-xs" href="tel:${tel}">חיוג</a>` : ""}<button class="btn btn-outline btn-xs" data-act="finishClient" data-client="${x.client.id}">סיים תהליך</button>`, x.key]);
    });
    var hid = hiddenRows(), open = out.filter(function (x) { return hid.indexOf(x[4]) === -1; }), away = out.filter(function (x) { return hid.indexOf(x[4]) !== -1; });
    if (!out.length) return "";
    var row = function (x, back) {
      return h`<div class="aitem ${back ? "away" : ""}"><span class="who">${x[0]} <a href="#biz/client/${x[1]}">${App.clientName(x[1])}</a></span><span class="when">${x[2]}</span>
        <span class="acts">${back ? "" : x[3]}<button class="btn btn-ghost btn-xs" data-act="${back ? "waitShow" : "waitHide"}" data-key="${x[4]}">${back ? "החזרה לרשימה" : "הסתרה"}</button></span></div>`;
    };
    return h`<div class="card" id="waiting"><div class="card-title"><h3>מחכה לך (${open.length})</h3>
        ${away.length ? h`<button class="linkish small" data-act="waitToggle" aria-expanded="${showHidden}">${showHidden ? "סגירת המוסתרות" : "מוסתרות (" + away.length + ")"}</button>` : ""}</div>
      <div class="alist wait-list">${open.map(function (x) { return row(x); })}${open.length ? "" : h`<p class="small muted">אין כרגע דברים שמחכים.</p>`}${showHidden ? away.map(function (x) { return row(x, true); }) : ""}</div></div>`;
  }
  A.waitToggle = function () { showHidden = !showHidden; App.render(); };
  A.waitHide = function (t) {
    var key = t.dataset.key;
    App.setSetting("waitingHidden", hiddenRows().filter(function (k) { return k !== key; }).concat(key).slice(-500)).then(function (ok) { if (ok) UI.toast("השורה הוסתרה"); });
  };
  A.waitShow = function (t) {
    var key = t.dataset.key;
    App.setSetting("waitingHidden", hiddenRows().filter(function (k) { return k !== key; })).then(function (ok) { if (ok) UI.toast("השורה חזרה לרשימה"); });
  };

  // ---------------------------------------------------------------- settings
  function settingsCard() {
    var st = App.settings();
    return h`<div class="card" id="setReminders"><div class="card-title"><h3>התזכורות של ${name()}</h3>${on() ? "" : h`<span class="badge warn">צריך לעדכן את קוד השרת</span>`}</div>
      <div class="form-grid">
        <label class="check span-2"><input type="checkbox" name="autoMeetingReminders" ${C.bool(st.autoMeetingReminders) ? raw("checked") : ""}> לשלוח לבד ללקוח תזכורת 24 שעות לפני כל פגישה מתוכננת</label>
        <label class="field"><span>להודיע לי שלקוח לא שילם אחרי בקשת תשלום (ימים)</span><input type="number" name="paymentFollowDays" min="1" max="60" value="${st.paymentFollowDays}"></label>
        <label class="field"><span>להודיע לי על לקוח שלא היה (ימים)</span><input type="number" name="lostClientDays" min="7" max="90" value="${st.lostClientDays}"></label></div>
      <p class="small muted" style="margin-top:8px">שיעורי בית נשלחים רק אחרי אישור. מיילים לא יוצאים בשבת ובחג.</p>
      <div class="row" style="margin-top:12px"><button class="btn btn-primary" data-act="saveSettings" data-box="setReminders">שמירה</button><button class="btn btn-outline" data-act="mailSample">לשלוח דוגמה אליי</button></div></div>`;
  }
  A.mailSample = async function (t) {
    t.disabled = true;
    var r = await App.call("sendSample"); t.disabled = false;
    UI.toast(r.ok ? "נשלחו שתי דוגמאות אל " + r.to : problem(r), !r.ok);
  };

  return { on: on, picker: picker, bindPicker: bindPicker, chosen: chosen, problem: problem, queue: queue, queueCard: queueCard, waitingCard: waitingCard, settingsCard: settingsCard, homework: homework, needsApproval: needsApproval };
})();
