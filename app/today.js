/* today.js - "היום": the day's meetings, the next meeting in focus, client drawer and pre-meeting brief.
 * Stage 1 of the personal meeting assistant (see docs/ASSISTANT-PLAN.md). */
(function () {
  "use strict";
  var C = Core, h = UI.h, raw = UI.raw;
  var Pages = window.Pages = window.Pages || {};
  var Actions = window.Actions = window.Actions || {};
  var ui = { day: "", focus: "", drawer: "", briefOpen: "" };
  var LIVE = { planned: true, held: true, cancel_late: true };

  function name() { return String(App.settings().assistantName || "צפוני"); }
  function coachFirst() { return String(App.settings().coachName || "").trim().split(/\s+/)[0] || ""; }
  function greeting(now) {
    var hr = now.getHours();
    return hr < 5 ? "לילה טוב" : hr < 12 ? "בוקר טוב" : hr < 17 ? "צהריים טובים" : hr < 21 ? "ערב טוב" : "לילה טוב";
  }
  function addDays(ymd, d) { var x = C.toDate(ymd); x.setDate(x.getDate() + d); return C.ymd(x); }
  function minutes(s) { return C.num(s.durationMin) || C.num(App.settings().defaultSessionMinutes) || 60; }
  function endOf(s) { var d = C.toDate(s.date); return new Date(d.getTime() + minutes(s) * 60000); }
  function timeRange(s) { var d = C.toDate(s.date); return C.fmtTime(s.date) + " - " + C.pad(endOf(s).getHours()) + ":" + C.pad(endOf(s).getMinutes()); }
  function isOnline(s) { return /meet|זום|zoom|online|מקוו/i.test(String(s.location || "")) || !!s.meetUrl; }
  function dayLabel(ymd) {
    var d = C.toDate(ymd), today = C.ymd(new Date());
    var rel = ymd === today ? "היום" : ymd === addDays(today, 1) ? "מחר" : ymd === addDays(today, -1) ? "אתמול" : "";
    return (rel ? rel + ", " : "") + "יום " + C.HE_DAYS[d.getDay()] + " · " + C.fmtDate(ymd);
  }

  // the client's meetings so far, for "פגישה מס' N"
  function sessionNumber(s) {
    var n = (App.db.sessions || []).filter(function (x) { return x.clientId === s.clientId && (x.status === "held" || x.status === "cancel_late") && String(x.date) < String(s.date); }).length;
    return n + 1;
  }
  function lastHeldBefore(s) {
    return (App.db.sessions || []).filter(function (x) { return x.clientId === s.clientId && x.status === "held" && String(x.date) < String(s.date); })
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })[0] || null;
  }
  function summaryOf(sess) {
    if (!sess) return null;
    return (App.db.summaries || []).filter(function (m) { return m.sessionId === sess.id; })[0] || null;
  }
  function lastSummary(clientId, beforeDate) {
    return (App.db.summaries || []).filter(function (m) { return m.clientId === clientId && m.kind !== "file" && m.kind !== "doc" && (!beforeDate || String(m.date || "") < String(beforeDate)); })
      .sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); })[0] || null;
  }
  function openTasks(clientId) {
    return (App.db.tasks || []).filter(function (t) { return t.clientId === clientId && !C.bool(t.done); });
  }
  // first lines of a summary field, as a short list
  function lines(txt, max) {
    return EmailTemplates.plain(txt).split(/\r?\n/).map(function (l) { return l.replace(/^[\s•*\-–·\d.)]+/, "").trim(); }).filter(Boolean).slice(0, max || 4);
  }

  function daySessions(ymd) {
    return (App.db.sessions || []).filter(function (s) { return s.clientId && LIVE[s.status] && String(s.date).slice(0, 10) === ymd; })
      .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  }
  // the meeting in focus: picked by hand, else the one running now / next today, else the day's first
  function focusOf(list, now) {
    var picked = list.filter(function (s) { return s.id === ui.focus; })[0];
    if (picked) return picked;
    var recorded = list.filter(function (s) { return Recorder.isFor(s); })[0];
    if (recorded) return recorded;
    return list.filter(function (s) { return s.status === "planned" && endOf(s) > now; })[0] || list[0] || null;
  }

  // ---------------------------------------------------------------- mascot (the compass from the logo)
  function mascot(size, mood) {
    var s = size || 56;
    return h`<svg class="tz-mascot ${mood || ""}" width="${s}" height="${s}" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="29" fill="#fff" stroke="var(--border,#E8DDCB)" stroke-width="1.5"></circle>
      <path d="M50.5 20.5 A22 22 0 1 1 41 12.4" fill="none" stroke="#1d2b3a" stroke-width="4.2" stroke-linecap="round"></path>
      <path d="M17 31 L44 20 L35 46 L31.5 35 Z" fill="#c69a4a"></path>
      <path d="M17 31 L44 20 L31.5 35 Z" fill="#1d2b3a"></path>
      <circle cx="47.5" cy="15.5" r="3.6" fill="#c69a4a"></circle>
    </svg>`;
  }

  // ---------------------------------------------------------------- page
  Pages["biz/today"] = function () {
    var now = new Date();
    var day = ui.day || C.ymd(now);
    var list = daySessions(day);
    var s = focusOf(list, now);
    var c = s ? App.client(s.clientId) || {} : null;
    var mins = s ? Math.round((C.toDate(s.date) - now) / 60000) : null;
    var running = s && s.status === "planned" && mins <= 0 && endOf(s) > now;
    var soon = s && s.status === "planned" && mins > 0 && mins <= 10;
    var head = !s ? "" : running ? "עכשיו בפגישה עם" : s.status === "held" ? "הפגישה התקיימה" : day === C.ymd(now) && mins > 0 && mins < 180 ? "עוד " + (mins < 60 ? mins + " דקות" : Math.floor(mins / 60) + ":" + C.pad(mins % 60) + " שעות") + " פגישה עם" : "פגישה עם";
    // next day that has meetings, for an empty day
    var nextDay = "";
    if (!list.length) {
      var fut = (App.db.sessions || []).filter(function (x) { return x.clientId && x.status === "planned" && String(x.date).slice(0, 10) > day; })
        .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); })[0];
      if (fut) nextDay = String(fut.date).slice(0, 10);
    }
    var recording = s && Recorder.isFor(s);
    var canRecord = s && s.status !== "cancel_late" && day === C.ymd(now) && !recording;
    var showBrief = s && (ui.briefOpen === s.id || ((soon || running) && ui.briefOpen !== "closed:" + s.id));

    return h`<div class="tz">
      <div class="tz-main">
        <div class="tz-hello">${mascot(46)}<div><b>${greeting(now)}${coachFirst() ? " " + coachFirst() : ""}, ${name()} כאן.</b>
          <div class="small muted">${list.length ? (day === C.ymd(now) ? "היום יש " : "ביום הזה יש ") + list.length + (list.length === 1 ? " פגישה" : " פגישות") + "." : "אין פגישות ביום הזה."}</div></div></div>

        ${Recorder.pendingCard()}
        ${s ? h`<div class="tz-card ${recording ? "recording" : running ? "live" : ""}">
          <div class="tz-head small muted">${head}</div>
          <div class="tz-name">${c.name || "—"}</div>
          <div class="tz-meta"><span>${timeRange(s)}</span><span>·</span><span>פגישה מס' ${sessionNumber(s)}</span></div>
          <div class="tz-badges">${isOnline(s) ? h`<span class="badge info">🎥 פגישה מקוונת</span>` : s.location ? h`<span class="badge">📍 ${s.location}</span>` : ""}
            ${s.status === "held" ? h`<span class="badge good">✓ התקיימה</span>` : ""}${s.status === "cancel_late" ? h`<span class="badge bad">בוטלה באיחור</span>` : ""}</div>
          ${recording ? Recorder.panel() : Recorder.savedLine(s)}
          <div class="tz-actions">
            ${canRecord ? h`<button class="btn ${Recorder.hasSaved(s) ? "btn-outline" : "btn-primary"}" data-act="recStart" data-id="${s.id}" data-online="${Recorder.onlineFor(s, isOnline(s)) ? "1" : "0"}">● ${Recorder.hasSaved(s) ? "הקלטה נוספת" : "התחלת הקלטה"}</button>` : ""}
            ${s.meetUrl ? h`<a class="btn btn-outline" href="${s.meetUrl}" target="_blank" rel="noopener">🎥 כניסה לפגישה</a>` : ""}
            <button class="btn btn-outline" data-act="tzBrief" data-id="${s.id}">📋 תקציר</button>
            <button class="btn btn-outline" data-act="tzDrawer" data-client="${s.clientId}">👤 פרטי לקוח</button>
            ${s.status === "planned" && C.toDate(s.date) < now ? h`<button class="btn btn-good" data-act="setStatus" data-id="${s.id}" data-status="held">✓ התקיימה</button>` : ""}
          </div>
          ${canRecord ? Recorder.hint(s, isOnline(s)) : ""}
        </div>
        ${showBrief ? brief(s, c) : ""}` : h`<div class="tz-card empty-day">
          <div class="tz-name" style="font-size:22px">אין פגישות ${day === C.ymd(now) ? "היום" : "ביום הזה"}</div>
          <div class="tz-actions">${nextDay ? h`<button class="btn btn-outline" data-act="tzDay" data-day="${nextDay}">לפגישה הבאה: ${dayLabel(nextDay)} ←</button>` : ""}
            <button class="btn btn-primary" data-act="newSession">+ פגישה</button></div></div>`}
      </div>

      <aside class="tz-side card">
        <div class="tz-daynav"><button class="btn btn-ghost btn-xs" data-act="tzDay" data-day="${addDays(day, -1)}" aria-label="יום קודם">›</button>
          <b>${dayLabel(day)}</b><button class="btn btn-ghost btn-xs" data-act="tzDay" data-day="${addDays(day, 1)}" aria-label="יום הבא">‹</button></div>
        ${day !== C.ymd(now) ? h`<button class="btn btn-ghost btn-xs" data-act="tzDay" data-day="" style="margin:-4px auto 6px;display:block">חזרה להיום</button>` : ""}
        <div class="tz-list">${list.length ? list.map(function (x) {
          var past = endOf(x) < now && x.status !== "planned";
          return h`<button class="tz-item ${s && x.id === s.id ? "on" : ""} ${past ? "past" : ""}" data-act="tzFocus" data-id="${x.id}">
            <span class="tz-time">${C.fmtTime(x.date)}</span><span class="tz-who">${App.clientName(x.clientId)}</span>
            <span class="tz-st">${x.status === "held" ? "✓" : x.status === "cancel_late" ? "✕" : isOnline(x) ? "🎥" : ""}</span></button>`;
        }) : h`<div class="empty">אין פגישות</div>`}</div>
        <div class="tz-sidefoot"><button class="btn btn-outline btn-sm" data-act="newSession">+ פגישה</button><a class="btn btn-ghost btn-sm" href="#biz/sessions">ליומן המלא</a></div>
      </aside>
    </div>
    ${ui.drawer ? drawer(App.client(ui.drawer)) : ""}`;
  };

  // ---------------------------------------------------------------- pre-meeting brief
  function brief(s, c) {
    var prev = lastHeldBefore(s), sm = summaryOf(prev) || lastSummary(s.clientId, s.date);
    // archive documents open with a title and date lines - skip those
    var talked = sm ? lines(sm.points || (C.bool(sm.imported) ? String(sm.text || "").split(/\r?\n/).filter(function (l) { return !/^\s*(סיכום פגיש|תאריך|נשלח|פגישה מס|פגישות \d|שם|לקוח|לכבוד|בס"ד)/.test(l); }).join("\n") : sm.text), 4) : [];
    var decided = sm ? lines(sm.decisions, 3) : [];
    var hw = sm ? lines(sm.homework, 4) : [];
    var tasks = openTasks(s.clientId);
    return h`<div class="tz-brief card">
      <div class="tz-brief-head">${mascot(38)}<div><b>לפני הפגישה עם ${String(c.name || "").split(" ").slice(-1)[0] || c.name}</b>
        <div class="small muted">${prev ? "הפגישה הקודמת: " + UI.when(prev.date) : "זו הפגישה הראשונה"}</div></div>
        <button class="btn btn-ghost btn-xs" data-act="tzBriefClose" data-id="${s.id}" aria-label="סגירה" style="margin-inline-start:auto">✕</button></div>
      ${c.openingQuestion ? h`<div class="tz-q"><span class="small muted">שאלת פתיחה</span><div>${c.openingQuestion}</div></div>` : ""}
      ${talked.length ? h`<div class="tz-sec"><span class="small muted">על מה דיברנו</span><ul>${talked.map(function (l) { return h`<li>${l}</li>`; })}</ul></div>` : ""}
      ${decided.length ? h`<div class="tz-sec"><span class="small muted">מה הוחלט</span><ul>${decided.map(function (l) { return h`<li>${l}</li>`; })}</ul></div>` : ""}
      ${tasks.length || hw.length ? h`<div class="tz-sec"><span class="small muted">מה ${c.name ? String(c.name).split(" ").slice(-1)[0] : "הלקוח"} היה צריך לעשות</span><ul>
        ${tasks.map(function (t) { return h`<li>${t.text}${t.dueDate ? h` <span class="small muted">(עד ${C.fmtDate(t.dueDate)})</span>` : ""}</li>`; })}
        ${tasks.length ? "" : hw.map(function (l) { return h`<li>${l}</li>`; })}</ul></div>` : ""}
      ${!sm && !tasks.length && !c.openingQuestion ? h`<p class="small muted">אין עדיין סיכום או משימות מפגישה קודמת.</p>` : ""}
      <div class="row" style="margin-top:10px"><button class="btn btn-outline btn-sm" data-act="tzDrawer" data-client="${s.clientId}">👤 פרטי הלקוח</button>
        ${sm && sm.sessionId ? h`<a class="btn btn-ghost btn-sm" href="#biz/client/${s.clientId}/summaries">לסיכום המלא ←</a>` : ""}</div>
    </div>`;
  }

  // ---------------------------------------------------------------- client drawer
  function drawer(c) {
    if (!c) return "";
    var tasks = (App.db.tasks || []).filter(function (t) { return t.clientId === c.id; })
      .sort(function (x, y) { return (C.bool(x.done) - C.bool(y.done)) || String(y.createdAt || "").localeCompare(String(x.createdAt || "")); }).slice(0, 8);
    var sums = (App.db.summaries || []).filter(function (m) { return m.clientId === c.id && m.kind !== "file" && m.kind !== "doc"; })
      .sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); }).slice(0, 5);
    var held = (App.db.sessions || []).filter(function (x) { return x.clientId === c.id && x.status === "held"; }).length;
    var a = App.accounts()[c.id];
    return h`<div class="tz-drawer-back" data-act="tzDrawerClose"></div>
    <aside class="tz-drawer" role="dialog" aria-label="פרטי לקוח">
      <div class="tz-drawer-head"><div><h3>${c.name}</h3><div class="small muted">${held} פגישות התקיימו${a && a.balance > 0.5 ? " · יתרה לתשלום " + C.fmtMoney(a.balance) : ""}</div></div>
        <button class="btn btn-ghost btn-xs" data-act="tzDrawerClose" aria-label="סגירה">✕</button></div>
      <label class="field"><span>תחום / נושא התהליך</span><input type="text" value="${c.topic || ""}" data-change="tzClientField" data-client="${c.id}" data-field="topic" placeholder="למשל: עסק, זוגיות, החלטה מקצועית"></label>
      <label class="field" style="margin-top:10px"><span>שאלת פתיחה לפגישה הבאה</span><textarea rows="2" data-change="tzClientField" data-client="${c.id}" data-field="openingQuestion" placeholder="למשל: איך הלך הניסיון עם...?">${c.openingQuestion || ""}</textarea></label>
      <div class="tz-sec"><span class="small muted">משימות</span>
        ${tasks.length ? h`<div class="alist">${tasks.map(function (t) {
          return h`<label class="check"><input type="checkbox" data-change="toggleTask" data-id="${t.id}" ${C.bool(t.done) ? raw("checked") : ""}> <span style="${C.bool(t.done) ? "text-decoration:line-through;color:var(--muted)" : ""}">${t.text}</span></label>`;
        })}</div>` : h`<div class="small muted">אין משימות</div>`}
        <div class="row" style="margin-top:6px"><input type="text" id="tzTask" placeholder="משימה חדשה..." style="flex:1"><button class="btn btn-outline btn-xs" data-act="tzAddTask" data-client="${c.id}">הוספה</button></div></div>
      <div class="tz-sec"><span class="small muted">סיכומים אחרונים</span>
        ${sums.length ? h`<div class="alist">${sums.map(function (m) { return h`<a class="aitem" href="#biz/client/${c.id}/summaries"><span>📄</span><span>${m.date ? C.fmtDate(m.date) : "סיכום"}</span><span class="when">${lines(m.points || m.text, 1)[0] || ""}</span></a>`; })}</div>` : h`<div class="small muted">אין עדיין סיכומים</div>`}</div>
      <div class="tz-sec small">${c.phone ? h`<div>📞 <a class="ltr" href="tel:${c.phone}">${c.phone}</a></div>` : ""}${c.email ? h`<div>✉️ <a class="ltr" href="mailto:${c.email}">${c.email}</a></div>` : ""}
        ${c.driveFolderId ? h`<div>📁 <a href="https://drive.google.com/drive/folders/${c.driveFolderId}" target="_blank" rel="noopener">תיקיית הלקוח ב-Drive</a></div>` : ""}</div>
      <a class="btn btn-primary btn-sm" href="#biz/client/${c.id}" style="margin-top:12px">לתיק הלקוח המלא ←</a>
    </aside>`;
  }

  // ---------------------------------------------------------------- actions
  Actions.tzDay = function (t) { ui.day = t.dataset.day || ""; ui.focus = ""; App.render(); };
  Actions.tzFocus = function (t) { ui.focus = t.dataset.id; App.render(); };
  Actions.tzBrief = function (t) { ui.briefOpen = ui.briefOpen === t.dataset.id ? "closed:" + t.dataset.id : t.dataset.id; App.render(); };
  Actions.tzBriefClose = function (t) { ui.briefOpen = "closed:" + t.dataset.id; App.render(); };
  Actions.tzDrawer = function (t) { ui.drawer = t.dataset.client; App.render(); };
  Actions.tzDrawerClose = function () { ui.drawer = ""; App.render(); };
  Actions.tzClientField = function (t) {
    var row = { id: t.dataset.client }; row[t.dataset.field] = t.value.trim();
    App.save("clients", [row], { toast: false, silent: true });
  };
  Actions.tzAddTask = function (t) {
    var inp = document.getElementById("tzTask"), txt = inp ? inp.value.trim() : "";
    if (!txt) return;
    App.save("tasks", [{ clientId: t.dataset.client, text: txt, done: "false", shared: "false", createdAt: C.ymdhm(new Date()) }], { toast: false });
  };
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && ui.drawer && location.hash === "#biz/today") { ui.drawer = ""; App.render(); } });

  // keep the countdown and the 10-minute brief fresh while the screen is open (not while typing)
  setInterval(function () {
    if (location.hash !== "#biz/today" || document.querySelector(".modal-back")) return;
    var a = document.activeElement;
    if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    App.render();
  }, 30000);
})();
