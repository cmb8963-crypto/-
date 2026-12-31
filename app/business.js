/* business.js - "ניהול העסק": KPIs, CRM, packages, sessions, payments, P&L, e-mails. */
(function () {
  "use strict";
  var C = Core, h = UI.h, raw = UI.raw;
  var Pages = window.Pages = window.Pages || {};
  var Actions = window.Actions = window.Actions || {};
  var ui = { clientFilter: "active", clientSearch: "", clientSort: "name", sessMonth: "", sessStatus: "", payMonth: "", payMethod: "", paySearch: "", pnlYear: "", pnlMonth: "" };

  function unitLabel(t) { return t === "hour" ? "שעות" : "פגישות"; }
  function rateText(c) {
    var per = c.unitType === "hour" ? " לשעה" : " לפגישה";
    return C.num(c.discount) > 0 ? C.fmtMoney(C.effectiveRate(c)) + per + " (" + C.fmtMoney(c.rate) + " פחות הנחה " + C.fmtMoney(c.discount) + ")"
      : C.fmtMoney(c.rate) + per;
  }
  function r2(n) { return C.round2(n); }
  function initials(name) { return String(name || "?").trim().charAt(0); }

  // ================================================================ dashboard
  Pages["biz/dashboard"] = function () {
    var db = App.db, now = new Date();
    var k = C.kpi(db, now);
    var accs = App.accounts();
    var list = Object.keys(accs).map(function (id) { return accs[id]; });
    var awaiting = [];
    list.forEach(function (a) { a.awaiting.forEach(function (s) { awaiting.push(s); }); });
    awaiting.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    var renew = [];
    var debts = list.filter(function (a) { return a.balance > 0.5 && a.client.status !== "inactive"; }).sort(function (a, b) { return b.balance - a.balance; });
    var pendingB = (db.bookings || []).filter(function (b) { return b.status === "pending"; });
    var unread = (db.messages || []).filter(function (m) { return C.bool(m.fromClient) && !C.bool(m.read); });
    var unassigned = (db.sessions || []).filter(function (s) { return s.status === "unassigned"; });
    var nowStr = C.ymdhm(now), weekEnd = C.ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
    var upcoming = (db.sessions || []).filter(function (s) { return s.clientId && s.status === "planned" && s.date >= nowStr && s.date <= weekEnd + "T23:59"; })
      .sort(function (a, b) { return a.date.localeCompare(b.date); });
    var paceTxt = { done: "היעד הושג!", good: "בקצב טוב", warn: "קצת מאחור", behind: "מאחורי הקצב" };

    // 12-month chart
    var months = [], mk = C.addMonths(k.month, -11);
    for (var i = 0; i < 12; i++) { months.push(mk); mk = C.addMonths(mk, 1); }
    var bms = months.map(function (m) { return C.businessMonth(db, m); });

    return h`<div class="page-head"><div><h1>ניהול העסק</h1><div class="sub">${C.monthLabel(k.month)} · נותרו ${k.daysLeft} ימים בחודש</div></div>
      <div class="row"><button class="btn btn-outline btn-sm" data-act="syncCal">⟳ סנכרון יומן</button><button class="btn btn-primary btn-sm" data-act="newSession">+ פגישה</button><button class="btn btn-outline btn-sm" data-act="newPayment">+ תשלום</button></div></div>

    <div class="kpi-hero">
      <div class="kpi ${k.weeklyPace}">
        <div class="kpi-top"><div><div class="kpi-lbl">פגישות שנקבעו השבוע</div>
          <div class="kpi-big">${k.weekScheduled}<small> / ${k.weeklyTarget}</small></div></div>${UI.ring(k.weeklyPct)}</div>
        ${UI.bar(k.weeklyPct, k.weeklyPace === "behind" ? "bad" : k.weeklyPace === "warn" ? "warn" : "good")}
        <div class="kpi-meta"><span class="pace ${k.weeklyPace}"><i></i>${paceTxt[k.weeklyPace]}</span>
          <span>התקיימו: <b>${k.weekHeld}</b></span><span>בוטלו בחיוב: <b>${k.weekCancelLate}</b></span>
          <span>עתידיות: <b>${k.weekPlanned}</b></span><span>נותרו ליעד: <b>${k.weekLeft}</b></span></div>
      </div>
      <div class="kpi ${k.sessionsPace}">
        <div class="kpi-top"><div><div class="kpi-lbl">פגישות שהתקיימו החודש</div>
          <div class="kpi-big">${k.sessionsHeld}<small> / ${k.sessionTarget}</small></div></div>${UI.ring(k.sessionsPct)}</div>
        ${UI.bar(k.sessionsPct, k.sessionsPace === "behind" ? "bad" : k.sessionsPace === "warn" ? "warn" : "good")}
        <div class="kpi-meta"><span class="pace ${k.sessionsPace}"><i></i>${paceTxt[k.sessionsPace]}</span>
          <span>נותרו ליעד: <b>${k.sessionsLeft}</b></span><span>צפוי עד היום: <b>${k.expectedSessionsByNow}</b></span></div>
      </div>
      <div class="kpi ${k.incomePace}">
        <div class="kpi-top"><div><div class="kpi-lbl">נגבה החודש</div>
          <div class="kpi-big">${C.fmtMoney(k.incomeCollected)}<small> / ${C.fmtMoney(k.incomeTarget)}</small></div></div>${UI.ring(Math.max(0, k.incomePct))}</div>
        ${UI.bar(Math.max(0, k.incomePct), k.incomePace === "behind" ? "bad" : k.incomePace === "warn" ? "warn" : "good")}
        <div class="kpi-meta"><span class="pace ${k.incomePace}"><i></i>${paceTxt[k.incomePace]}</span>
          <span>חסר ליעד: <b>${C.fmtMoney(k.incomeLeft)}</b></span></div>
      </div>
    </div>

    <div class="grid grid-2 section">
      <div class="card"><div class="card-title"><h3>דורש טיפול</h3><span class="sub">${awaiting.length + renew.length + pendingB.length + unread.length + unassigned.length} פריטים</span></div>
        <div class="alist">
          ${awaiting.slice(0, 12).map(function (s) { return awaitingItem(s); })}
          ${awaiting.length > 12 ? h`<a href="#biz/sessions" class="small">ועוד ${awaiting.length - 12} פגישות ממתינות לאישור ←</a>` : ""}
          ${pendingB.length ? h`<div class="aitem"><span>📅</span><span class="who">${pendingB.length} בקשות לפגישה ממתינות</span><span class="acts"><a class="btn btn-outline btn-xs" href="#biz/inbox">לטיפול</a></span></div>` : ""}
          ${unread.length ? h`<div class="aitem"><span>✉️</span><span class="who">${unread.length} הודעות חדשות מלקוחות</span><span class="acts"><a class="btn btn-outline btn-xs" href="#biz/inbox">לקריאה</a></span></div>` : ""}
          ${unassigned.length ? h`<div class="aitem"><span>❓</span><span class="who">${unassigned.length} אירועי יומן לא שויכו ללקוח</span><span class="acts"><a class="btn btn-outline btn-xs" href="#biz/sessions">לשיוך</a></span></div>` : ""}
          ${!awaiting.length && !renew.length && !pendingB.length && !unread.length && !unassigned.length ? h`<div class="empty">הכל מטופל ✓</div>` : ""}
        </div></div>
      <div class="card"><div class="card-title"><h3>השבוע הקרוב</h3><a class="small" href="#biz/sessions">ליומן ←</a></div>
        ${upcoming.length ? h`<div class="alist">${upcoming.map(function (s) {
          return h`<div class="aitem"><span class="who"><a href="#biz/client/${s.clientId}">${App.clientName(s.clientId)}</a></span><span class="when">${UI.when(s.date)} · ${s.location || ""}</span></div>`;
        })}</div>` : h`<div class="empty">אין פגישות מתוכננות לשבוע הקרוב</div>`}
        <div class="card-title" style="margin-top:18px"><h3>יתרות חוב פתוחות</h3><a class="small" href="#biz/emails">לשליחת תזכורות ←</a></div>
        ${debts.length ? h`<div class="table-wrap"><table class="t"><tbody>${debts.slice(0, 6).map(function (a) {
          var sent = lastSent(a.client.id);
          return h`<tr class="click" data-href="#biz/client/${a.client.id}/finance"><td>${a.client.name}${sent ? h` <span class="small muted">· נשלח ${C.fmtDate(sent.date)}</span>` : ""}</td><td class="n">${UI.money(a.balance, true)}</td></tr>`;
        })}</tbody><tfoot><tr><td>סה"כ חובות</td><td class="n">${C.fmtMoney(debts.reduce(function (s, a) { return s + a.balance; }, 0))}</td></tr></tfoot></table></div>` : h`<div class="empty">אין חובות פתוחים</div>`}
      </div>
    </div>

    <div class="card section"><div class="card-title"><h3>גבייה מול הוצאות - 12 חודשים</h3><a class="small" href="#biz/pnl">לדוח רווח והפסד ←</a></div>
      ${UI.barChart({ title: "גבייה מול הוצאות", labels: months.map(function (m) { return C.HE_MONTHS[+m.slice(5) - 1].slice(0, 3) + "׳"; }), fullLabels: months.map(C.monthLabel),
        series: [{ name: "גבייה בפועל", color: "var(--series-1)", values: bms.map(function (b) { return b.collected; }) },
          { name: "הוצאות", color: "var(--series-2)", values: bms.map(function (b) { return b.expenseTotal; }) }], format: C.fmtMoney })}
    </div>`;
  };

  function awaitingItem(s) {
    return h`<div class="aitem"><span>⏳</span><span class="who"><a href="#biz/client/${s.clientId}">${App.clientName(s.clientId)}</a></span>
      <span class="when">${UI.when(s.date)}</span>
      <span class="acts status-btns">
        <button class="btn btn-good btn-xs" data-act="setStatus" data-id="${s.id}" data-status="held">✓ התקיימה</button>
        <button class="btn btn-outline btn-xs" data-act="setStatus" data-id="${s.id}" data-status="cancel_ontime">בוטלה בזמן</button>
        <button class="btn btn-bad btn-xs" data-act="setStatus" data-id="${s.id}" data-status="cancel_late">בוטלה באיחור (חיוב)</button>
        <button class="btn btn-ghost btn-xs" data-act="hideSession" data-id="${s.id}" title="אירוע ביומן שאינו פגישה עם הלקוח (למשל אירוע משפחתי)">לא פגישה - הסתרה</button>
      </span></div>`;
  }
  // Hidden, not deleted: the calendar sync remembers it and never brings it back.
  Actions.hideSession = function (t) {
    App.save("sessions", [{ id: t.dataset.id, clientId: "", status: "ignored", clientLocked: "true" }], { msg: "הוסתר - האירוע ביומן נשאר כמו שהוא" });
  };

  Actions.setStatus = async function (t) {
    var s = C.byId(App.db.sessions, t.dataset.id);
    if (!s) return;
    var st = t.dataset.status;
    await App.save("sessions", [{ id: s.id, status: st, confirmedAt: C.ymdhm(new Date()) }], { msg: C.SESSION_STATUS[st] + " ✓" });
  };
  Actions.statusSelect = function (t) {
    App.save("sessions", [{ id: t.dataset.id, status: t.value, confirmedAt: C.ymdhm(new Date()) }], { msg: "הסטטוס עודכן" });
  };

  // ================================================================ clients directory
  Pages["biz/clients"] = function () {
    var accs = App.accounts();
    var q = ui.clientSearch.trim().toLowerCase();
    var rows = Object.keys(accs).map(function (id) { return accs[id]; }).filter(function (a) {
      var c = a.client;
      if (ui.clientFilter === "active" && c.status === "inactive" && !q) return false;   // a search also finds inactive cards
      if (ui.clientFilter === "inactive" && c.status !== "inactive") return false;
      if (ui.clientFilter === "debt" && !(a.balance > 0.5)) return false;
      if (ui.clientFilter === "credit" && !(a.balance < -0.5)) return false;
      if (ui.clientFilter === "renew" && !a.renewalAlert) return false;
      if (q && [c.name, c.phone, c.email, c.referrer, c.code].join(" ").toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var sorters = {
      name: function (a, b) { return String(a.client.name).localeCompare(String(b.client.name), "he"); },
      balance: function (a, b) { return b.balance - a.balance; },
      recent: function (a, b) { return String((b.lastHeld || {}).date || "").localeCompare(String((a.lastHeld || {}).date || "")); },
      code: function (a, b) { return C.num(a.client.code) - C.num(b.client.code); }
    };
    rows.sort(sorters[ui.clientSort] || sorters.name);
    var tot = { units: 0, used: 0, charges: 0, paid: 0, bal: 0 };
    rows.forEach(function (a) { tot.units += a.consumedUnits; tot.charges += a.totalCharges; tot.paid += a.totalPaid; tot.bal += a.balance; });
    var filters = [["active", "פעילים"], ["debt", "עם חוב"], ["credit", "ביתרת זכות"], ["inactive", "לא פעילים"], ["all", "הכל"]];
    return h`<div class="page-head"><div><h1>לקוחות</h1><div class="sub">${rows.length} לקוחות מוצגים</div></div>
      <div class="row"><button class="btn btn-outline btn-sm" data-act="exportClients">ייצוא ל-Excel</button><button class="btn btn-primary btn-sm" data-act="newClient">+ לקוח חדש</button></div></div>
    ${dupBanner()}
    <div class="toolbar">
      <input type="search" placeholder="חיפוש לפי שם, טלפון, מייל, גורם מפנה..." value="${ui.clientSearch}" data-input="clientSearch" aria-label="חיפוש לקוחות" id="clientSearch">
      <div class="chips">${filters.map(function (f) { return h`<button class="chip ${ui.clientFilter === f[0] ? "active" : ""}" data-act="clientFilter" data-f="${f[0]}">${f[1]}</button>`; })}</div>
      <select data-change="clientSort" aria-label="מיון">${UI.options([["name", "מיון: שם"], ["balance", "מיון: יתרת חוב"], ["recent", "מיון: פגישה אחרונה"], ["code", "מיון: מספר לקוח"]], ui.clientSort)}</select>
    </div>
    <div class="table-wrap"><table class="t">
      <thead><tr><th>שם</th><th>גורם מפנה</th><th>הסדר</th><th class="n">נרכש</th><th class="n">נוצל</th><th class="n">נותר</th><th class="n">לתשלום</th><th class="n">שולם</th><th class="n">יתרה</th><th>פגישה הבאה</th></tr></thead>
      <tbody>${rows.length ? rows.map(function (a) {
        var c = a.client, pkg = a.currentPackage;
        var flag = a.renewalAlert ? "flag" : a.balance > 0.5 ? "flag-bad" : "";
        return h`<tr class="click ${flag}" data-href="#biz/client/${c.id}">
          <td><b>${c.name}</b>${c.status === "inactive" ? h` <span class="badge">לא פעיל</span>` : ""}${a.renewalAlert ? h` <span class="badge warn">חידוש סל</span>` : ""}${a.awaiting.length ? h` <span class="badge info">${a.awaiting.length} לאישור</span>` : ""}</td>
          <td>${c.referrer || ""}</td>
          <td class="small">${pkg ? pkg.name : C.PRICING_MODELS[a.model] ? (a.model === "single" ? rateText(c) : C.PRICING_MODELS[a.model]) : ""}</td>
          <td class="n">${a.packages.length ? r2(a.unitsPurchased) : "—"}</td>
          <td class="n">${r2(a.consumedUnits)}</td>
          <td class="n">${a.packages.length ? h`<b class="${a.renewalAlert ? "t-bad" : ""}">${r2(a.unitsRemaining)}</b>` : "—"}</td>
          <td class="n">${C.fmtMoney(a.totalCharges)}</td><td class="n">${C.fmtMoney(a.totalPaid)}</td>
          <td class="n">${UI.money(a.balance, true)}</td>
          <td class="small nowrap">${a.nextSession ? UI.when(a.nextSession.date) : h`<span class="muted">—</span>`}</td></tr>`;
      }) : h`<tr><td colspan="10" class="empty">לא נמצאו לקוחות</td></tr>`}</tbody>
      <tfoot><tr><td colspan="4">סה"כ</td><td class="n">${r2(tot.units)}</td><td></td><td class="n">${C.fmtMoney(tot.charges)}</td><td class="n">${C.fmtMoney(tot.paid)}</td><td class="n">${C.fmtMoney(tot.bal)}</td><td></td></tr></tfoot>
    </table></div>`;
  };
  function dupBanner() {
    var pairs = duplicatePairs();
    if (!pairs.length) return "";
    return h`<div class="card" style="margin-bottom:14px;border-color:#EED9B0;background:var(--warn-bg)">
      <div class="card-title"><h3>נמצאו ${pairs.length} לקוחות שרשומים פעמיים</h3><span class="sub">אותו שם בשני כרטיסים - כדאי למזג</span></div>
      <div class="alist">${pairs.map(function (p) {
        return h`<div class="aitem"><span class="who">${p.keep.name}</span><span class="when">ו-</span><span class="who">${p.dup.name}</span>
          <span class="when">${p.dup.source === "legacy" ? "(מהגיליון הקודם)" : ""}</span>
          <span class="acts"><button class="btn btn-primary btn-xs" data-act="mergeClient" data-client="${p.dup.id}" data-target="${p.keep.id}">מיזוג</button>
          <a class="btn btn-ghost btn-xs" href="#biz/client/${p.keep.id}">לכרטיס</a></span></div>`;
      })}</div></div>`;
  }
  Pages["biz/clients"].after = function () {
    var s = UI.$("#clientSearch");
    if (s && ui.focusSearch) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); ui.focusSearch = false; }
  };
  Actions.clientSearch = function (t) { ui.clientSearch = t.value; ui.focusSearch = true; App.render(); };
  Actions.clientFilter = function (t) { ui.clientFilter = t.dataset.f; if (location.hash !== "#biz/clients") location.hash = "#biz/clients"; else App.render(); };
  Actions.clientSort = function (t) { ui.clientSort = t.value; App.render(); };
  Actions.exportClients = function () {
    var accs = App.accounts();
    var rows = [["מספר", "שם", "טלפון", "מייל", "גורם מפנה", "נרכש", "נוצל", "נותר", "לתשלום", "שולם", "יתרה"]];
    Object.keys(accs).forEach(function (id) {
      var a = accs[id], c = a.client;
      rows.push([c.code, c.name, c.phone, c.email, c.referrer, a.unitsPurchased, a.consumedUnits, a.unitsRemaining, a.totalCharges, a.totalPaid, a.balance]);
    });
    UI.download("clients-" + C.ymd(new Date()) + ".csv", UI.toCsv(rows));
  };

  // ================================================================ client form
  function clientForm(c, opts) {
    opts = opts || {};
    var st = App.settings();
    c = c || { pricingModel: "single", unitType: "session", rate: st.defaultRate, status: "active" };
    var maxCode = (App.db.clients || []).reduce(function (m, x) { return Math.max(m, C.num(x.code)); }, 0);
    var presets = C.priceList(st).packages;
    // A package can be sold right here for a new client (or one that has none yet).
    var curPkgs = c.id ? C.clientAccount(App.db, c.id).packages : [];
    var offerPkg = !curPkgs.some(function (x) { return x.remaining > 0.0001; });
    var pkgChoice = "";
    var m = UI.modal({
      title: c.id ? "עריכת פרטי לקוח" : "לקוח חדש", wide: true,
      body: h`<div class="form-grid" id="clientFormBox">
        <label class="field"><span>שם מלא *</span><input type="text" name="name" value="${c.name}" required></label>
        <label class="field"><span>מספר לקוח</span><input type="text" name="code" value="${c.code || (c.id ? "" : maxCode + 1)}"></label>
        <label class="field"><span>טלפון</span><input type="tel" name="phone" value="${c.phone}" class="ltr"></label>
        <label class="field"><span>אימייל</span><input type="email" name="email" value="${c.email}" class="ltr"></label>
        <label class="field"><span>גורם מפנה</span><input type="text" name="referrer" value="${c.referrer}" list="refList"></label>
        <label class="field"><span>סטטוס</span><select name="status">${UI.options([["active", "פעיל"], ["lead", "מתעניין"], ["inactive", "לא פעיל"]], c.status)}</select></label>
        <label class="field"><span>הסדר תשלום</span><select name="pricingModel">${UI.options(Object.keys(C.PRICING_MODELS).map(function (k) { return [k, C.PRICING_MODELS[k]]; }), c.pricingModel)}</select></label>
        <label class="field"><span>יחידת חיוב</span><select name="unitType">${UI.options([["session", "לפי פגישה"], ["hour", "לפי שעה"]], c.unitType)}</select></label>
        <div class="field span-2" id="rateBox"><span>מחיר לפגישה בודדת / לשעה ₪ (מחוץ לסל)</span>
          <div class="row"><div class="chips">${C.priceList(st).sessionPrices.map(function (v) { return h`<button type="button" class="chip ${C.num(c.rate) === v ? "active" : ""}" data-rate="${v}">${C.fmtMoney(v)}</button>`; })}</div>
            <input type="number" name="rate" value="${c.rate}" min="0" style="width:130px" aria-label="מחיר אחר">
            <span class="small muted">הנחה לכל פגישה ₪</span><input type="number" name="discount" value="${c.discount}" min="0" style="width:110px" placeholder="0" aria-label="הנחה לכל פגישה">
            <b class="small" id="rateFinal"></b></div></div>
        <label class="field monthly-only"><span>תשלום חודשי קבוע ₪</span><input type="number" name="monthlyFee" value="${c.monthlyFee}" min="0"></label>
        <label class="field monthly-only"><span>חודש התחלה</span><input type="month" name="monthlyStart" value="${String(c.monthlyStart || "").slice(0, 7) || (c.id ? "" : C.thisMonth())}"></label>
        <label class="field monthly-only"><span>חודש סיום (ריק = הליווי נמשך)</span><input type="month" name="monthlyEnd" value="${String(c.monthlyEnd || "").slice(0, 7)}"></label>
        <label class="field"><span>שם התהליך (מוצג ללקוח)</span><input type="text" name="processName" value="${c.processName}" placeholder="למשל: תהליך אישי ועסקי"></label>
        <label class="field"><span>מילת זיהוי ביומן (אופציונלי)</span><input type="text" name="calendarKeyword" value="${c.calendarKeyword}" placeholder="אם השם ביומן שונה"></label>
        <label class="field span-2"><span>הערות פנימיות (לא מוצגות ללקוח)</span><textarea name="notes">${c.notes}</textarea></label>
        <datalist id="refList">${Array.from(new Set((App.db.clients || []).map(function (x) { return x.referrer; }).filter(Boolean))).map(function (r) { return h`<option value="${r}">`; })}</datalist>
      </div>
      ${offerPkg ? h`<div class="card" id="newPkgCard" style="margin-top:14px;display:none">
        <div class="card-title"><h3>${curPkgs.length ? "סל חדש ללקוח (הסל הקודם נוצל)" : "סל פגישות ללקוח"}</h3><span class="sub">המחיר נרשם כחיוב, והפגישות יורדות מהסל. פגישות מעבר לסל יחויבו במחיר לפגישה בודדת</span></div>
        <div class="chips" style="margin-bottom:12px">${presets.map(function (x, i) {
          return h`<button type="button" class="chip" data-npreset="${i}">${x.name || C.packageName(x.units, x.unitType)} · ${C.fmtMoney(x.price)}</button>`; })}<button type="button" class="chip" data-npreset="custom">סל מותאם</button><button type="button" class="chip" data-npreset="none">בלי סל כרגע</button></div>
        <div class="form-grid" id="newPkgBox" style="display:none">
          <label class="field"><span>כמות</span><input type="number" name="units" min="0" step="0.5"></label>
          <label class="field"><span>יחידה</span><select name="unitType">${UI.options([["session", "פגישות"], ["hour", "שעות"]], "session")}</select></label>
          <label class="field"><span>מחיר הסל ₪</span><input type="number" name="price" min="0"></label>
          <label class="field"><span>הנחה ₪ (סכום שיורד מהמחיר)</span><input type="number" name="discount" min="0" placeholder="0"></label>
          <div class="span-2 aitem" id="newPkgFinal"></div>
        </div></div>` : ""}`,
      foot: h`<button class="btn btn-primary" data-save>שמירה</button><button class="btn btn-outline" data-close>ביטול</button>`
    });
    function rateFinal() {
      var r = C.num(m.$("[name=rate]").value), dsc = C.num(m.$("[name=discount]").value);
      m.$("#rateFinal").textContent = dsc > 0 ? "= " + C.fmtMoney(Math.max(0, r - dsc)) + " לפגישה אחרי הנחה" : "";
      UI.$$("[data-rate]", m.el).forEach(function (b) { b.classList.toggle("active", +b.dataset.rate === r); });
    }
    UI.$$("[data-rate]", m.el).forEach(function (b) { b.addEventListener("click", function () { m.$("[name=rate]").value = b.dataset.rate; rateFinal(); }); });
    m.$("[name=rate]").addEventListener("input", rateFinal);
    m.$("[name=discount]").addEventListener("input", rateFinal);
    rateFinal();
    function monthlyView() {
      var on = m.$("[name=pricingModel]").value === "monthly";
      UI.$$(".monthly-only", m.el).forEach(function (el) { el.style.display = on ? "" : "none"; });
    }
    m.$("[name=pricingModel]").addEventListener("change", monthlyView);
    monthlyView();
    function pkgView() {
      if (!offerPkg) return;
      var isPkg = m.$("[name=pricingModel]").value === "package";
      m.$("#newPkgCard").style.display = isPkg ? "" : "none";
      m.$("#newPkgBox").style.display = isPkg && pkgChoice && pkgChoice !== "none" ? "" : "none";
      var price = C.num(m.$("#newPkgBox [name=price]").value), dsc = C.num(m.$("#newPkgBox [name=discount]").value);
      var units = C.num(m.$("#newPkgBox [name=units]").value), unit = m.$("#newPkgBox [name=unitType]").value;
      var pay = Math.max(0, price - dsc);
      UI.setHtml(m.$("#newPkgFinal"), price ? h`<span>הלקוח צריך לשלם על הסל: <b style="font-size:17px">${C.fmtMoney(pay)}</b></span>
        ${dsc > 0 ? h`<span class="when">(${C.fmtMoney(price)} פחות הנחה ${C.fmtMoney(dsc)})</span>` : ""}
        ${units ? h`<span class="when">· ${C.fmtMoney(pay / units)} ל${unit === "hour" ? "שעה" : "פגישה"}</span>` : ""}` : h`<span class="when">יש להזין כמות ומחיר</span>`);
    }
    if (offerPkg) {
      m.$("[name=pricingModel]").addEventListener("change", pkgView);
      UI.$$("[data-npreset]", m.el).forEach(function (b) {
        b.addEventListener("click", function () {
          UI.$$("[data-npreset]", m.el).forEach(function (x) { x.classList.toggle("active", x === b); });
          pkgChoice = b.dataset.npreset;
          if (pkgChoice !== "none" && pkgChoice !== "custom") {
            var x = presets[+pkgChoice];
            m.$("#newPkgBox [name=units]").value = x.units; m.$("#newPkgBox [name=unitType]").value = x.unitType;
            m.$("#newPkgBox [name=price]").value = x.price;
          }
          pkgView();
          if (pkgChoice === "custom") m.$("#newPkgBox [name=units]").focus();
        });
      });
      UI.$$("#newPkgBox input, #newPkgBox select", m.el).forEach(function (el) { el.addEventListener("input", pkgView); });
      pkgView();
    }
    m.$("[data-save]").addEventListener("click", async function () {
      var d = UI.formData(m.$("#clientFormBox"));
      var pkg = null;
      if (offerPkg && d.pricingModel === "package" && pkgChoice && pkgChoice !== "none") {
        pkg = UI.formData(m.$("#newPkgBox"));
        if (!(C.num(pkg.units) > 0)) { UI.toast("יש להזין כמות לסל", true); return; }
        if (!(C.num(pkg.price) > 0)) { UI.toast("יש להזין מחיר לסל", true); return; }
        if (C.num(pkg.discount) > C.num(pkg.price)) { UI.toast("ההנחה גדולה ממחיר הסל", true); return; }
        var preset = presets[+pkgChoice];
        pkg.name = preset && C.num(preset.units) === C.num(pkg.units) && preset.unitType === pkg.unitType ? (preset.name || C.packageName(pkg.units, pkg.unitType)) : C.packageName(pkg.units, pkg.unitType);
        if (!pkg.discount) delete pkg.discount;
      }
      if (!d.name) { UI.toast("יש להזין שם", true); return; }
      if (C.num(d.discount) > C.num(d.rate) && C.num(d.rate) > 0) { UI.toast("ההנחה גדולה מהמחיר", true); return; }
      if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) { UI.toast("כתובת המייל אינה תקינה", true); return; }
      if (d.pricingModel === "monthly" && !(C.num(d.monthlyFee) > 0)) { UI.toast("יש להזין את התשלום החודשי", true); return; }
      if (d.monthlyStart && d.monthlyEnd && d.monthlyEnd < d.monthlyStart) { UI.toast("חודש הסיום לפני חודש ההתחלה", true); return; }
      d.id = c.id || C.uid("cl");
      if (!c.id) d.createdAt = C.ymd(new Date());
      m.close();
      if (!(await App.save("clients", [d], pkg ? { toast: false } : undefined))) return;
      if (pkg) {
        pkg.id = C.uid("pa"); pkg.clientId = d.id; pkg.startDate = C.ymd(new Date());
        await App.save("packages", [pkg], { msg: "נשמר, כולל " + pkg.name });
      }
      if (opts.onSaved) opts.onSaved(d.id);
      else if (!c.id) location.hash = "#biz/client/" + d.id;
    });
  }
  Actions.newClient = function () { clientForm(null); };
  // "➕ לקוח חדש..." inside a client list: create the client, then select it there (the open form stays).
  function clientPicker(sel, onPicked) {
    var add = document.createElement("option");
    add.value = "__newClient"; add.textContent = "➕ לקוח חדש...";
    sel.appendChild(add);
    var prev = sel.value;
    sel.addEventListener("change", function () {
      if (sel.value !== "__newClient") { prev = sel.value; return; }
      sel.value = prev;
      clientForm(null, { onSaved: function (id) {
        var c = App.client(id), o = document.createElement("option");
        o.value = id; o.textContent = c ? c.name : id;
        sel.insertBefore(o, add);
        sel.value = id; prev = id;
        if (onPicked) onPicked(id);
        sel.dispatchEvent(new Event("change"));
      } });
    });
  }
  Actions.editClient = function (t) { clientForm(App.client(t.dataset.client)); };

  // ================================================================ client profile
  var TABS = [["sessions", "פגישות"], ["finance", "פיננסים ותשלומים"], ["summaries", "סיכומי פגישות"], ["tasks", "משימות"], ["details", "פרטים"], ["messages", "הודעות ומיילים"]];
  Pages["biz/client"] = function (params) {
    var id = params[0], tab = params[1] || "sessions";
    var c = App.client(id);
    if (!c) return h`<div class="card empty">הלקוח לא נמצא. <a href="#biz/clients">חזרה לרשימה</a></div>`;
    var a = App.accounts()[id];
    var pkg = a.currentPackage;
    var unread = (App.db.messages || []).filter(function (m) { return m.clientId === id && C.bool(m.fromClient) && !C.bool(m.read); }).length;
    var body = ({ sessions: tabSessions, finance: tabFinance, summaries: tabSummaries, tasks: tabTasks, details: tabDetails, messages: tabMessages }[tab] || tabSessions)(c, a);
    return h`<div class="small" style="margin-bottom:8px"><a href="#biz/clients">← כל הלקוחות</a></div>
    <div class="card ${a.renewalAlert ? "renew" : ""}">
      <div class="profile-head">
        <div class="avatar">${initials(c.name)}</div>
        <div><h1>${c.name}</h1>
          <div class="row small muted" style="margin-top:4px">
            ${c.code ? h`<span>#${c.code}</span>` : ""}${c.phone ? h`<a class="ltr" href="tel:${c.phone}">${c.phone}</a>` : ""}${c.email ? h`<a class="ltr" href="mailto:${c.email}">${c.email}</a>` : h`<span class="badge warn">אין מייל</span>`}
            ${c.referrer ? h`<span>הופנה ע"י ${c.referrer}</span>` : ""}
            ${c.status === "inactive" ? h`<span class="badge">לא פעיל</span>` : c.status === "lead" ? h`<span class="badge info">מתעניין</span>` : h`<span class="badge good">פעיל</span>`}
            ${C.bool(c.hasPassword) ? h`<span class="badge gold">מחובר לאזור האישי</span>` : ""}
          </div></div>
        <div class="qa">
          <button class="btn btn-outline btn-sm" data-act="emailPick" data-client="${id}" data-template="summary">✉ סיכום פגישה</button>
          <button class="btn btn-outline btn-sm" data-act="email" data-client="${id}" data-template="invite">📅 זימון</button>
          <button class="btn btn-outline btn-sm" data-act="email" data-client="${id}" data-template="account">💳 מצב חשבון</button>
          <button class="btn btn-outline btn-sm" data-act="email" data-client="${id}" data-template="payment">💰 תזכורת לתשלום</button>
          <button class="btn btn-outline btn-sm" data-act="email" data-client="${id}" data-template="reminder">⏰ תזכורת</button>
          <button class="btn btn-outline btn-sm" data-act="email" data-client="${id}" data-template="welcome">🔑 הזמנה לאזור האישי</button>
        </div>
        ${(function () {
          var mine = emailLog().filter(function (l) { return l.clientId === id; }).slice(0, 4);
          return mine.length ? h`<div class="small muted" style="margin-top:8px">מיילים אחרונים: ${mine.map(function (l, i) { return h`${i ? " · " : ""}${EmailTemplates.TYPES[l.template] || l.template} ${C.fmtDate(l.date)}`; })} · <a href="#biz/emails">לכל המיילים</a></div>` : "";
        })()}
      </div>
      <div class="grid grid-4" style="margin-top:16px">
        <div class="tile ${a.renewalAlert ? "warn" : ""}"><div class="lbl">${pkg ? "נותרו בסל (" + pkg.name + ")" : "הסדר"}</div>
          <div class="val">${pkg ? h`${r2(pkg.remaining)} <small class="muted" style="font-size:14px">/ ${r2(pkg.units)} ${unitLabel(pkg.unitType)}</small>` : h`<span style="font-size:17px">${C.PRICING_MODELS[a.model]}</span>`}</div>
          ${pkg ? UI.bar(pkg.units ? pkg.used / pkg.units : 0, a.renewalAlert ? "warn" : "") : h`<div class="hint">${a.model === "monthly" ? C.fmtMoney(c.monthlyFee) + " לחודש" : rateText(c)}</div>`}</div>
        <div class="tile ${a.balance > 0.5 ? "bad" : a.balance < -0.5 ? "good" : ""}"><div class="lbl">${a.balance < -0.5 ? "יתרת זכות" : "יתרת חוב"}</div><div class="val">${C.fmtMoney(Math.abs(a.balance))}</div>
          <div class="hint">לתשלום ${C.fmtMoney(a.totalCharges)} · שולם ${C.fmtMoney(a.totalPaid)}</div></div>
        <div class="tile"><div class="lbl">פגישות שהתקיימו</div><div class="val">${a.heldCount}</div><div class="hint">${a.hoursTotal} שעות · ${r2(a.consumedUnits)} יח' חיוב</div></div>
        <div class="tile"><div class="lbl">הפגישה הבאה</div><div class="val" style="font-size:17px">${a.nextSession ? UI.when(a.nextSession.date) : "לא נקבעה"}</div>
          <div class="hint">${a.lastHeld ? "אחרונה: " + C.fmtDate(a.lastHeld.date) : ""}</div></div>
      </div>
    </div>
    <div class="tabs" role="tablist">${TABS.map(function (t) {
      return h`<a class="tab ${tab === t[0] ? "active" : ""}" role="tab" href="#biz/client/${id}/${t[0]}">${t[1]}${t[0] === "messages" && unread ? h` <span class="badge bad">${unread}</span>` : ""}${t[0] === "sessions" && a.awaiting.length ? h` <span class="badge info">${a.awaiting.length}</span>` : ""}</a>`;
    })}</div>
    ${body}`;
  };

  function sessionRow(s, showClient) {
    var nowStr = C.ymdhm(new Date());
    var past = s.date && s.date < nowStr;
    var sm = (App.db.summaries || []).filter(function (x) { return x.sessionId === s.id; })[0];
    return h`<tr class="${s.status === "planned" && past ? "flag" : ""}">
      <td class="nowrap">${UI.when(s.date)}<div class="small muted">${s.date ? UI.hebDate(s.date) : ""}</div></td>
      ${showClient ? h`<td>${s.clientId ? h`<a href="#biz/client/${s.clientId}">${App.clientName(s.clientId)}</a>` : h`<span class="muted">${s.calendarTitle || "—"}</span>`}</td>` : ""}
      <td class="n">${s.durationMin ? s.durationMin + " דק'" : ""}${s.units !== undefined && s.units !== "" ? h`<div class="small muted">${s.units} יח'</div>` : ""}</td>
      <td>${s.location || ""}</td>
      <td>${s.status === "planned" && past ? h`<div class="status-btns">
          <button class="btn btn-good btn-xs" data-act="setStatus" data-id="${s.id}" data-status="held">✓ התקיימה</button>
          <button class="btn btn-outline btn-xs" data-act="setStatus" data-id="${s.id}" data-status="cancel_ontime">בוטלה בזמן</button>
          <button class="btn btn-bad btn-xs" data-act="setStatus" data-id="${s.id}" data-status="cancel_late">באיחור</button></div>`
        : h`<select data-change="statusSelect" data-id="${s.id}" aria-label="סטטוס" style="min-height:32px;padding:4px 8px;font-size:13px;width:auto">${UI.options(["planned", "held", "cancel_ontime", "cancel_late"].map(function (k) { return [k, C.SESSION_STATUS[k]]; }), s.status)}</select>`}</td>
      <td class="nowrap">${s.calendarEventId ? h`<span title="מסונכרן ליומן Google">📅</span> ` : ""}
        ${s.clientId && s.status !== "cancel_ontime" ? h`<button class="btn btn-ghost btn-xs" data-act="summary" data-session="${s.id}">${sm ? (sm.sentAt ? "✉ סיכום נשלח" : "📝 סיכום") : "+ סיכום"}</button>` : ""}
        <button class="btn btn-ghost btn-xs" data-act="editSession" data-id="${s.id}" aria-label="עריכה">✎</button></td></tr>`;
  }

  function tabSessions(c, a) {
    var list = a.sessions.filter(function (s) { return s.status !== "ignored"; }).slice().reverse();
    return h`<div class="card"><div class="card-title"><h3>היסטוריית פגישות</h3><button class="btn btn-primary btn-sm" data-act="newSession" data-client="${c.id}">+ פגישה</button></div>
      <div class="table-wrap"><table class="t"><thead><tr><th>מועד</th><th class="n">משך</th><th>מיקום</th><th>סטטוס</th><th></th></tr></thead>
      <tbody>${list.length ? list.map(function (s) { return sessionRow(s, false); }) : h`<tr><td colspan="5" class="empty">עוד אין פגישות</td></tr>`}</tbody></table></div></div>`;
  }

  function tabFinance(c, a) {
    return h`<div class="grid grid-2">
      <div class="card"><div class="card-title"><h3>סלי פגישות</h3><button class="btn btn-primary btn-sm" data-act="newPackage" data-client="${c.id}">+ סל חדש</button></div>
        ${a.packages.length ? a.packages.map(function (p) {
          return h`<div class="pkg ${p.remaining <= 0 ? "done" : ""}"><div class="row between"><b>${p.name}</b><span class="small muted">${C.fmtDate(p.startDate)} · ${C.fmtMoney(p.price)}${p.discount > 0 ? " (אחרי הנחה " + C.fmtMoney(p.discount) + ")" : ""}</span></div>
            <div class="row between small" style="margin:6px 0"><span>נוצלו <b>${r2(p.used)}</b> מתוך ${r2(p.units)} ${unitLabel(p.unitType)}</span><span>נותרו <b class="${p.remaining <= C.num(App.settings().renewalThreshold) ? "t-bad" : ""}">${r2(p.remaining)}</b></span></div>
            ${UI.bar(p.units ? p.used / p.units : 0)}
            <div class="row small" style="margin-top:6px;gap:12px;flex-wrap:wrap"><span>שולם <b class="${p.unpaid > 0 ? "t-bad" : ""}">${C.fmtMoney(p.paid)}</b>${p.unpaid > 0 ? " (חסר " + C.fmtMoney(p.unpaid) + ")" : " ✓"}</span><span>נוצל ${C.fmtMoney(p.valueUsed)}</span><span>נשאר זיכוי <b>${C.fmtMoney(p.credit)}</b></span></div>
            <div class="row" style="margin-top:6px"><button class="btn btn-ghost btn-xs" data-act="editPackage" data-id="${p.id}">עריכה</button><button class="btn btn-ghost btn-xs" data-act="delRow" data-table="packages" data-id="${p.id}">מחיקה</button></div></div>`;
        }) : h`<div class="empty">אין סלים. ${a.model === "single" ? "הלקוח מחויב לפי פגישה." : ""}</div>`}
        ${a.overflowUnits > 0 && a.packages.length ? h`<p class="small muted" style="margin-top:8px">${r2(a.overflowUnits)} יח' מעבר לסלים חויבו לפי ${C.fmtMoney(C.effectiveRate(c))} ליחידה.</p>` : ""}
        <div class="card-title" style="margin-top:18px"><h3>חיובים חד-פעמיים</h3><button class="btn btn-outline btn-sm" data-act="newCharge" data-client="${c.id}">+ חיוב חד-פעמי</button></div>
        ${(App.db.charges || []).filter(function (x) { return x.clientId === c.id; }).map(function (x) {
          return h`<div class="aitem"><span class="who">${C.fmtMoney(x.amount)}</span><span class="when">${x.reason} ${x.date ? "· " + C.fmtDate(x.date) : ""}</span>
            <span class="acts"><button class="btn btn-ghost btn-xs" data-act="delRow" data-table="charges" data-id="${x.id}">מחיקה</button></span></div>`;
        })}
      </div>
      <div class="card"><div class="card-title"><h3>תשלומים</h3><button class="btn btn-primary btn-sm" data-act="newPayment" data-client="${c.id}">+ תשלום</button></div>
        <div class="table-wrap"><table class="t"><thead><tr><th>תאריך</th><th class="n">סכום</th><th>אמצעי</th><th></th></tr></thead><tbody>
          ${a.payments.length ? a.payments.slice().reverse().map(function (p) {
            return h`<tr><td>${C.fmtDate(p.date) || "—"}</td><td class="n">${C.fmtMoney(p.amount)}</td><td>${C.PAY_METHODS[p.method] || p.method}${p.methodNote ? " - " + p.methodNote : ""}</td>
              <td class="nowrap"><button class="btn btn-ghost btn-xs" data-act="editPayment" data-id="${p.id}">✎</button></td></tr>`;
          }) : h`<tr><td colspan="4" class="empty">אין תשלומים</td></tr>`}</tbody>
          <tfoot><tr><td>סה"כ שולם</td><td class="n">${C.fmtMoney(a.totalPaid)}</td><td colspan="2"></td></tr></tfoot></table></div>
      </div>
    </div>
    <div class="card section"><div class="card-title"><h3>כרטסת - חיובים מול תשלומים</h3><span class="sub">כל חיוב נוצר אוטומטית מסטטוס הפגישות, הסלים והחיובים החד-פעמיים</span></div>
      <div class="table-wrap"><table class="t ledger"><thead><tr><th>תאריך</th><th>פירוט</th><th class="n">חיוב</th><th class="n">תשלום</th></tr></thead><tbody>
      ${a.chargeLines.map(function (l) { return { d: l.date, t: l.label, c: l.amount, m: l.kind === "monthly" ? l.month : "" }; })
        .concat(a.pendingMonth ? [{ d: a.pendingMonth.month + "-01", t: "ליווי חודשי - " + C.monthLabel(a.pendingMonth.month) + " · ייקבע בסוף החודש (עדיין לא חויב)", m: a.pendingMonth.month, pend: true }] : []).concat(a.payments.map(function (p) { return { d: p.date, t: "תשלום - " + (C.PAY_METHODS[p.method] || ""), p: C.num(p.amount) }; }))
        .sort(function (x, y) { return String(x.d || "").localeCompare(String(y.d || "")); })
        .map(function (l) { return h`<tr class="${l.pend ? "muted" : ""}"><td>${C.fmtDate(l.d) || "—"}</td><td>${l.t}${l.m ? (l.pend ? h` <button class="btn btn-outline btn-xs" data-act="monthFee" data-client="${c.id}" data-m="${l.m}">קביעת סכום</button>` : h` <button class="btn btn-ghost btn-xs" data-act="monthFee" data-client="${c.id}" data-m="${l.m}" title="שינוי הסכום לחודש הזה" aria-label="שינוי סכום">✎</button>`) : ""}${l.m && monthNotes(c)[l.m] ? h`<div class="small muted">📝 ${monthNotes(c)[l.m]}</div>` : ""}</td><td class="n">${l.c !== undefined ? C.fmtMoney(l.c) : ""}</td><td class="n neg">${l.p !== undefined ? C.fmtMoney(l.p) : ""}</td></tr>`; })}
      </tbody><tfoot><tr><td colspan="2">${a.balance > 0.5 ? "יתרת חוב" : a.balance < -0.5 ? "יתרת זכות" : "מאוזן"}</td><td class="n">${C.fmtMoney(a.totalCharges)}</td><td class="n">${C.fmtMoney(a.totalPaid)}</td></tr></tfoot></table></div></div>`;
  }

  // Change the monthly fee for one month, or from that month on (earlier months keep their price).
  // private notes per month for monthly-retainer clients (why this amount) - never shown to the client
  function monthNotes(c) {
    var v = c && c.monthlyNotes;
    if (typeof v === "string") { try { v = JSON.parse(v); } catch (e) { v = null; } }
    return v && typeof v === "object" ? v : {};
  }
  Actions.monthFee = function (t) {
    var c = App.client(t.dataset.client), mk = t.dataset.m, notes = monthNotes(c);
    var ov = C.monthlyOverrides(c), cur = ov[mk] !== undefined ? C.num(ov[mk]) : C.num(c.monthlyFee);
    var m = UI.modal({ title: "ליווי חודשי - " + C.monthLabel(mk),
      body: h`<label class="field"><span>סכום לחודש ${C.monthLabel(mk)} ₪</span><input type="number" id="mfAmt" value="${cur}" min="0"></label>
        <label class="field" style="margin-top:12px"><span>הערה - למה הסכום הזה (רק לך, הלקוח לא רואה)</span><textarea id="mfNote" rows="2" placeholder="למשל: 2 פגישות בלבד החודש בגלל החגים">${notes[mk] || ""}</textarea></label>
        <label class="check" style="margin-top:12px"><input type="radio" name="mfScope" value="one" checked> רק לחודש הזה</label>
        <label class="check" style="margin-top:6px"><input type="radio" name="mfScope" value="on"> מהחודש הזה והלאה (המחיר החודשי הקבוע ישתנה; החודשים שלפני נשארים כמו שהיו)</label>
        ${ov[mk] !== undefined ? h`<p class="small muted" style="margin-top:10px">כרגע: מחיר מיוחד לחודש הזה. <a href="#" data-reset>חזרה למחיר הרגיל (${C.fmtMoney(c.monthlyFee)})</a></p>` : ""}`,
      foot: h`<button class="btn btn-primary" data-ok>שמירה</button><button class="btn btn-outline" data-close>ביטול</button>` });
    async function save(newOv, extra, keepNote) {
      var n = Object.assign({}, notes), txt = keepNote === false ? "" : m.$("#mfNote").value.trim();
      if (txt) n[mk] = txt; else delete n[mk];
      var row = Object.assign({ id: c.id, monthlyOverrides: JSON.stringify(newOv), monthlyNotes: JSON.stringify(n) }, extra || {});
      m.close();
      await App.save("clients", [row], { msg: "עודכן" });
    }
    var rs = m.$("[data-reset]");
    if (rs) rs.addEventListener("click", function (e) { e.preventDefault(); var o = Object.assign({}, ov); delete o[mk]; save(o, null, false); });
    m.$("[data-ok]").addEventListener("click", function () {
      var amt = C.num(m.$("#mfAmt").value);
      if (amt < 0) { UI.toast("סכום לא תקין", true); return; }
      var scope = m.$("[name=mfScope]:checked").value, o = Object.assign({}, ov);
      if (scope === "one") { o[mk] = amt; save(o); return; }
      // from this month on: freeze every earlier billed month at the price it had, then change the fee
      var a = C.clientAccount(App.db, c.id);
      a.chargeLines.forEach(function (l) { if (l.kind === "monthly" && l.month < mk && o[l.month] === undefined) o[l.month] = l.amount; });
      Object.keys(o).forEach(function (k) { if (k >= mk) delete o[k]; });
      o[mk] = amt;   // this month is now set (a running month is billed only once set)
      save(o, { monthlyFee: amt });
    });
  };

  function tabSummaries(c, a) {
    var all = (App.db.summaries || []).filter(function (s) { return s.clientId === c.id; });
    var files = all.filter(function (s) { return s.kind === "file" || s.kind === "doc"; })
      .sort(function (x, y) { return String(y.date || "").localeCompare(String(x.date || "")) || String(x.title).localeCompare(String(y.title), "he"); });
    var sums = all.filter(function (s) { return files.indexOf(s) === -1; })
      .sort(function (x, y) { return String(y.date || "").localeCompare(String(x.date || "")); });
    var heldNoSum = a.sessions.filter(function (s) { return s.status === "held" && !sums.some(function (x) { return x.sessionId === s.id || (C.bool(x.imported) && String(x.date).slice(0, 10) === String(s.date).slice(0, 10)); }); }).slice(-5).reverse();
    return h`${heldNoSum.length ? h`<div class="card"><div class="card-title"><h3>פגישות ללא סיכום</h3></div><div class="alist">${heldNoSum.map(function (s) {
        return h`<div class="aitem"><span class="who">${UI.when(s.date)}</span><span class="acts"><button class="btn btn-primary btn-xs" data-act="summary" data-session="${s.id}">+ כתיבת סיכום</button></span></div>`;
      })}</div></div>` : ""}
    ${files.length ? h`<div class="card" style="margin-bottom:12px"><div class="card-title"><h3>מסמכים וקבצים (${files.length})</h3></div><div class="alist">${files.map(function (f) {
        return h`<div class="aitem"><span class="who">${f.title}</span><span class="when">${f.date ? C.fmtDate(f.date) : ""}</span><span class="acts">${UI.safeUrl(f.sourceUrl) ? h`<a class="btn btn-ghost btn-xs" href="${UI.safeUrl(f.sourceUrl)}" target="_blank" rel="noopener">פתיחה ב-Drive</a>` : ""}</span></div>
          ${f.text ? h`<details style="margin:4px 0 10px"><summary class="small">קריאת המסמך</summary><div class="pre small" style="margin-top:6px">${f.text}</div></details>` : ""}`;
      })}</div></div>` : ""}
    ${Recorder.clientCard(c.id)}
    <div class="section">${sums.length ? sums.map(function (sm) {
      if (C.bool(sm.imported) && !sm.docId) return h`<div class="card" style="margin-bottom:12px"><div class="card-title"><h3>${sm.date ? C.fmtDate(sm.date) : "סיכום"}</h3>
        <div class="row"><span class="badge">פרטי</span><span class="badge info">מהארכיון</span>
        ${UI.safeUrl(sm.sourceUrl) ? h`<a class="btn btn-ghost btn-xs" href="${UI.safeUrl(sm.sourceUrl)}" target="_blank" rel="noopener">מסמך ב-Drive</a>` : ""}</div></div>
        <div class="small muted">${sm.title}</div>
        <details style="margin-top:10px"><summary class="small">קריאת הסיכום</summary><div class="pre small" style="margin-top:6px">${raw(EmailTemplates.rich(sm.text))}</div></details></div>`;
      var s = C.byId(App.db.sessions, sm.sessionId) || {};
      return h`<div class="card" style="margin-bottom:12px"><div class="card-title"><h3>${UI.when(s.date || sm.date)}</h3>
        <div class="row">${C.bool(sm.shared) ? h`<span class="badge good">משותף עם הלקוח</span>` : h`<span class="badge">פרטי</span>`}${sm.sentAt ? h`<span class="badge info">נשלח ${C.fmtDate(sm.sentAt)}</span>` : ""}
        ${UI.safeUrl(sm.docUrl) ? h`<a class="btn btn-ghost btn-xs" href="${UI.safeUrl(sm.docUrl)}" target="_blank" rel="noopener">מסמך ב-Drive</a>` : ""}
        ${UI.safeUrl(sm.recordingUrl) ? h`<a class="btn btn-ghost btn-xs" href="${UI.safeUrl(sm.recordingUrl)}" target="_blank" rel="noopener">🎧 הקלטה</a>` : ""}
        <button class="btn btn-outline btn-xs" data-act="sumEdit" data-id="${sm.id}">🎙 עריכה עם ${App.settings().assistantName || "העוזר"}</button>
        <button class="btn btn-outline btn-xs" data-act="summary" data-session="${sm.sessionId}">עריכה</button>
        <button class="btn btn-primary btn-xs" data-act="email" data-client="${c.id}" data-template="summary" data-session="${sm.sessionId}">✉ שליחה ללקוח</button></div></div>
        <div class="grid grid-3">
          ${sm.points ? h`<div><h4 class="small muted">נקודות שעלו</h4><div class="pre small">${raw(EmailTemplates.rich(sm.points))}</div></div>` : ""}
          ${sm.decisions ? h`<div><h4 class="small muted">החלטות</h4><div class="pre small">${raw(EmailTemplates.rich(sm.decisions))}</div></div>` : ""}
          ${sm.homework ? h`<div><h4 class="small muted">שיעורי בית</h4><div class="pre small">${raw(EmailTemplates.rich(sm.homework))}</div></div>` : ""}
        </div>${sm.text ? h`<details style="margin-top:10px"><summary class="small">סיכום מלא (Notebook)</summary><div class="pre small" style="margin-top:6px">${raw(EmailTemplates.rich(sm.text))}</div></details>` : ""}
        ${sm.internalNotes ? h`<div class="small muted" style="margin-top:8px">🔒 ${sm.internalNotes}</div>` : ""}</div>`;
    }) : h`<div class="card empty">עוד אין סיכומי פגישות</div>`}</div>`;
  }

  function tabTasks(c) {
    var tasks = (App.db.tasks || []).filter(function (t) { return t.clientId === c.id; })
      .sort(function (x, y) { return (C.bool(x.done) - C.bool(y.done)) || String(x.createdAt || "").localeCompare(String(y.createdAt || "")); });
    return h`<div class="card"><div class="card-title"><h3>משימות ומעקב לפגישה הבאה</h3></div>
      <div class="row" id="taskAdd" style="margin-bottom:12px"><input type="text" name="text" placeholder="משימה חדשה..." class="grow" style="flex:1;min-width:200px">
        <input type="date" name="dueDate" style="width:auto"><label class="check"><input type="checkbox" name="shared"> גלוי ללקוח</label>
        <button class="btn btn-primary btn-sm" data-act="addTask" data-client="${c.id}">הוספה</button></div>
      ${tasks.length ? h`<div class="alist">${tasks.map(function (t) {
        return h`<div class="aitem"><label class="check"><input type="checkbox" data-change="toggleTask" data-id="${t.id}" ${C.bool(t.done) ? raw("checked") : ""}>
          <span style="${C.bool(t.done) ? "text-decoration:line-through;color:var(--muted)" : ""}">${t.text}</span></label>
          <span class="when">${t.dueDate ? "עד " + C.fmtDate(t.dueDate) : ""}</span>
          <span class="acts"><button class="btn btn-ghost btn-xs" data-act="shareTask" data-id="${t.id}">${C.bool(t.shared) ? "👁 גלוי ללקוח" : "🔒 פרטי"}</button>
          <button class="btn btn-ghost btn-xs" data-act="delRow" data-table="tasks" data-id="${t.id}" aria-label="מחיקה">✕</button></span></div>`;
      })}</div>` : h`<div class="empty">אין משימות</div>`}</div>`;
  }
  Actions.addTask = function (t) {
    var d = UI.formData(UI.$("#taskAdd"));
    if (!d.text) return;
    App.save("tasks", [{ clientId: t.dataset.client, text: d.text, dueDate: d.dueDate, shared: d.shared, done: "false", createdAt: C.ymdhm(new Date()) }], { toast: false });
  };
  Actions.toggleTask = function (t) { App.save("tasks", [{ id: t.dataset.id, done: t.checked ? "true" : "false" }], { toast: false }); };
  Actions.shareTask = function (t) {
    var x = C.byId(App.db.tasks, t.dataset.id);
    App.save("tasks", [{ id: x.id, shared: C.bool(x.shared) ? "false" : "true" }], { toast: false });
  };

  function tabDetails(c) {
    var portal = App.settings().siteUrl.replace(/\/$/, "") + "/portal/";
    return h`<div class="grid grid-2"><div class="card"><div class="card-title"><h3>פרטי לקוח</h3><button class="btn btn-primary btn-sm" data-act="editClient" data-client="${c.id}">עריכה</button></div>
      <dl class="kv">
        <dt>שם</dt><dd>${c.name}</dd><dt>מספר לקוח</dt><dd>${c.code || "—"}</dd><dt>טלפון</dt><dd class="ltr">${c.phone || "—"}</dd><dt>אימייל</dt><dd class="ltr">${c.email || "—"}</dd>
        <dt>גורם מפנה</dt><dd>${c.referrer || "—"}</dd><dt>הסדר תשלום</dt><dd>${C.PRICING_MODELS[c.pricingModel || "single"]}</dd>
        <dt>מחיר ליחידה</dt><dd>${rateText(c)}</dd>
        ${c.pricingModel === "monthly" ? h`<dt>תשלום חודשי</dt><dd>${C.fmtMoney(c.monthlyFee)} לחודש (מה-1 עד סוף החודש)</dd>
          <dt>תקופת הליווי</dt><dd>${c.monthlyStart ? "מ" + C.monthLabel(String(c.monthlyStart).slice(0, 7)) : "מהפגישה הראשונה"}${c.monthlyEnd ? " עד " + C.monthLabel(String(c.monthlyEnd).slice(0, 7)) : " - נמשך"}</dd>` : ""}
        <dt>שם התהליך</dt><dd>${c.processName || "—"}</dd><dt>מילת זיהוי ביומן</dt><dd>${c.calendarKeyword || "—"}</dd>
        <dt>נוצר</dt><dd>${C.fmtDate(c.createdAt) || "—"}</dd>
      </dl>${c.notes ? h`<div class="small pre" style="margin-top:12px;padding:10px;background:var(--cream);border-radius:10px">🔒 ${c.notes}</div>` : ""}</div>
      <div class="card"><div class="card-title"><h3>אזור אישי ללקוח</h3></div>
        <p class="small muted">הלקוח נכנס עם המייל שלו וסיסמה שהוא בוחר בעצמו (מקבל קישור בחירת סיסמה במייל "הזמנה לאזור האישי"). הוא רואה רק את ההתקדמות, התשלומים, הפגישות, הסיכומים והמשימות שסימנת כגלויים.</p>
        <div class="row" style="margin-top:12px">
          <button class="btn btn-primary btn-sm" data-act="email" data-client="${c.id}" data-template="welcome">שליחת הזמנה / קישור סיסמה</button>
          <button class="btn btn-outline btn-sm" data-act="copyLink" data-url="${portal}">העתקת כתובת האזור האישי</button>
          ${C.bool(c.hasPassword) ? h`<button class="btn btn-bad btn-sm" data-act="revokePortal" data-client="${c.id}">ניתוק גישה</button>` : ""}
        </div>
        ${c.driveFolderId ? h`<div style="margin-top:14px"><a href="https://drive.google.com/drive/folders/${c.driveFolderId}" target="_blank" rel="noopener">📁 תיקיית הלקוח ב-Drive</a></div>` : ""}
      </div>
      <div class="card"><div class="card-title"><h3>לקוח כפול / מחיקה</h3></div>
        <p class="small muted">אם הלקוח הזה רשום פעמיים, אפשר <b>למזג</b> אותו לתוך הכרטיס השני: כל הפגישות, התשלומים, הסלים, הסיכומים, המשימות וההודעות עוברים לכרטיס השני, והכרטיס הזה נמחק.</p>
        <div class="row" style="margin-top:12px">
          <button class="btn btn-outline btn-sm" data-act="mergeClient" data-client="${c.id}">⇄ מיזוג לתוך לקוח אחר</button>
          <button class="btn btn-bad btn-sm" data-act="deleteClient" data-client="${c.id}">מחיקת הלקוח</button>
        </div>
      </div></div>`;
  }

  // Every table that points at a client.
  var LINKED = [["sessions", "פגישות"], ["payments", "תשלומים"], ["packages", "סלים"], ["charges", "חיובים חד-פעמיים"],
    ["summaries", "סיכומים"], ["tasks", "משימות"], ["messages", "הודעות"], ["bookings", "בקשות לפגישה"], ["email_log", "מיילים שנשלחו"]];
  function linkedRows(clientId) {
    var out = {};
    LINKED.forEach(function (t) { out[t[0]] = (App.db[t[0]] || []).filter(function (r) { return r.clientId === clientId; }); });
    return out;
  }
  function linkedSummary(rows) {
    return LINKED.filter(function (t) { return rows[t[0]].length; }).map(function (t) { return rows[t[0]].length + " " + t[1]; }).join(", ");
  }
  // Two names are probably the same person when they share all name words (any order).
  function sameNameWords(a, b) {
    var wa = C.nameTokens(a).sort().join(" "), wb = C.nameTokens(b).sort().join(" ");
    return wa && wa === wb;
  }

  var LIVE = { planned: true, held: true, cancel_late: true };
  function day(s) { return String(s.date || "").slice(0, 10); }
  function hasPrice(s) { return s.price !== undefined && s.price !== null && s.price !== ""; }

  /*
   * Plan a merge of src into tgt (nothing is written here).
   *  - A src meeting on a day the kept card already has a meeting is the same meeting
   *    recorded twice: the src copy is deleted. If src billed it (e.g. the old workbook),
   *    the kept meeting takes that price, since it is the recorded history.
   *  - Other src meetings move and keep exactly the amount src billed for them.
   *  - A src payment with the same date and amount as a kept-card payment is a double.
   */
  function mergePlan(src, tgt) {
    var db = App.db, rows = linkedRows(src.id);
    var srcAcc = C.clientAccount(db, src.id);
    var billed = {};
    srcAcc.chargeLines.forEach(function (l) { if (l.sessionId) billed[l.sessionId] = l.amount; });
    var tgtByDay = {};
    (db.sessions || []).forEach(function (x) { if (x.clientId === tgt.id && LIVE[x.status] && x.date && !tgtByDay[day(x)]) tgtByDay[day(x)] = x; });
    var ops = { delSessions: [], stamp: [], moveSessions: [], delPayments: [], movePayments: [] };
    rows.sessions.forEach(function (x) {
      var twin = LIVE[x.status] && x.date ? tgtByDay[day(x)] : null;
      if (twin) {
        ops.delSessions.push(x.id);
        if (billed[x.id] > 0 && !hasPrice(twin)) ops.stamp.push({ id: twin.id, price: billed[x.id] });
      } else {
        var mv = { id: x.id, clientId: tgt.id };
        if (billed[x.id] !== undefined && !hasPrice(x)) mv.price = billed[x.id];
        ops.moveSessions.push(mv);
      }
    });
    var tgtPays = {};
    (db.payments || []).forEach(function (p) { if (p.clientId === tgt.id) tgtPays[p.date + "|" + C.num(p.amount)] = (tgtPays[p.date + "|" + C.num(p.amount)] || 0) + 1; });
    rows.payments.forEach(function (p) {
      var k = p.date + "|" + C.num(p.amount);
      if (p.date && tgtPays[k]) { tgtPays[k]--; ops.delPayments.push(p.id); }
      else ops.movePayments.push({ id: p.id, clientId: tgt.id });
    });
    // simulate the result for the preview
    var del = {};
    ops.delSessions.concat(ops.delPayments).forEach(function (id) { del[id] = true; });
    var patch = {};
    ops.stamp.concat(ops.moveSessions, ops.movePayments).forEach(function (o) { patch[o.id] = o; });
    var sim = Object.assign({}, db);
    LINKED.forEach(function (t) {
      sim[t[0]] = (db[t[0]] || []).filter(function (r) { return !del[r.id]; }).map(function (r) {
        var o = patch[r.id] ? Object.assign({}, r, patch[r.id]) : r;
        return o.clientId === src.id ? Object.assign({}, o, { clientId: tgt.id }) : o;
      });
    });
    var after = C.clientAccount(sim, tgt.id);
    return { rows: rows, ops: ops, balance: after.balance, tgtBalance: C.clientAccount(db, tgt.id).balance, srcBalance: srcAcc.balance };
  }

  async function doMerge(src, tgt) {
    var plan = mergePlan(src, tgt), ops = plan.ops;
    UI.toast("ממזג...");
    var patch = { id: tgt.id }, changed = false;
    ["phone", "email", "referrer", "processName", "calendarKeyword", "code"].forEach(function (k) { if (!tgt[k] && src[k]) { patch[k] = src[k]; changed = true; } });
    if (src.notes && String(tgt.notes || "").indexOf(src.notes) === -1) { patch.notes = (tgt.notes ? tgt.notes + " | " : "") + src.notes; changed = true; }
    if (tgt.status === "inactive" && src.status !== "inactive") { patch.status = src.status || "active"; changed = true; }
    var opt = { toast: false, silent: true };
    if (changed && !(await App.save("clients", [patch], opt))) return false;
    if (ops.delSessions.length && !(await App.remove("sessions", ops.delSessions))) return false;
    if (ops.delPayments.length && !(await App.remove("payments", ops.delPayments))) return false;
    var sess = ops.stamp.concat(ops.moveSessions);
    if (sess.length && !(await App.save("sessions", sess, opt))) return false;
    if (ops.movePayments.length && !(await App.save("payments", ops.movePayments, opt))) return false;
    for (var i = 0; i < LINKED.length; i++) {
      var tbl = LINKED[i][0];
      if (tbl === "email_log" || tbl === "sessions" || tbl === "payments") continue;   // e-mail log is read-only history
      var moved = plan.rows[tbl].map(function (r) { return { id: r.id, clientId: tgt.id }; });
      if (moved.length && !(await App.save(tbl, moved, opt))) return false;
    }
    return App.remove("clients", src.id);
  }

  function mergeModal(src, presetTarget) {
    var others = (App.db.clients || []).filter(function (c) { return c.id !== src.id; })
      .sort(function (a, b) { return (sameNameWords(b.name, src.name) - sameNameWords(a.name, src.name)) || String(a.name).localeCompare(String(b.name), "he"); });
    var m = UI.modal({
      title: "מיזוג \"" + src.name + "\" לתוך לקוח אחר",
      body: h`<label class="field"><span>הכרטיס שנשאר (הכרטיס הנכון)</span>
          <select id="mergeTarget">${UI.options(others.map(function (c) { return [c.id, c.name + (c.code ? " (#" + c.code + ")" : "") + (sameNameWords(c.name, src.name) ? "  ← אותו שם" : "")]; }), presetTarget || "", "בחירת לקוח...")}</select></label>
        <div id="mergePreview" style="margin-top:12px"></div>
        <p class="small muted" style="margin-top:10px">פרטים שחסרים בכרטיס שנשאר (טלפון, מייל, גורם מפנה) יילקחו מהכרטיס הזה, וההערות יתווספו. אחרי המיזוג הכרטיס "${src.name}" יימחק.</p>`,
      foot: h`<button class="btn btn-primary" data-ok>מיזוג ומחיקת הכפול</button><button class="btn btn-outline" data-close>ביטול</button>`
    });
    function preview() {
      var tid = m.$("#mergeTarget").value;
      if (!tid) { UI.setHtml(m.$("#mergePreview"), ""); return; }
      var p = mergePlan(src, App.client(tid));
      UI.setHtml(m.$("#mergePreview"), h`<div class="alist">
        <div class="aitem">יעבור לכרטיס שנבחר: <b>${linkedSummary(p.rows) || "אין נתונים מקושרים"}</b></div>
        ${p.ops.delSessions.length ? h`<div class="aitem warn">${p.ops.delSessions.length} פגישות רשומות בשני הכרטיסים באותו תאריך - יישאר עותק אחד מכל פגישה.</div>` : ""}
        ${p.ops.delPayments.length ? h`<div class="aitem warn">${p.ops.delPayments.length} תשלומים רשומים בשני הכרטיסים (אותו תאריך ואותו סכום) - יישאר עותק אחד.</div>` : ""}
        <div class="aitem">יתרה אחרי המיזוג: <b>${UI.money(p.balance, true)}</b> <span class="when">(עכשיו בנפרד: ${C.fmtMoney(p.tgtBalance)} ו-${C.fmtMoney(p.srcBalance)})</span></div>
        <div class="aitem"><span class="when">פגישות ישנות שומרות בדיוק את המחיר שבו חויבו. כדאי להציץ בכרטסת אחרי המיזוג.</span></div>
      </div>`);
    }
    m.$("#mergeTarget").addEventListener("change", preview);
    preview();
    m.$("[data-ok]").addEventListener("click", async function () {
      var tid = m.$("#mergeTarget").value;
      if (!tid) { UI.toast("יש לבחור את הכרטיס שנשאר", true); return; }
      var tgt = App.client(tid);
      m.close();
      if (await doMerge(src, tgt)) {
        UI.toast("המיזוג הושלם - הכל נמצא עכשיו אצל " + tgt.name);
        location.hash = "#biz/client/" + tgt.id;
      }
    });
  }
  Actions.mergeClient = function (t) { mergeModal(App.client(t.dataset.client), t.dataset.target); };

  // Pairs of cards whose names have the same words (e.g. "אהרון גשטטנר" / "גשטטנר אהרון").
  function duplicatePairs() {
    var groups = {};
    (App.db.clients || []).forEach(function (c) {
      var k = C.nameTokens(c.name).sort().join(" ");
      if (k) (groups[k] = groups[k] || []).push(c);
    });
    var out = [];
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      if (g.length < 2) return;
      // keep the card that is not from the old import (it is the one linked to the calendar)
      g.sort(function (a, b) { return (a.source === "legacy") - (b.source === "legacy"); });
      for (var i = 1; i < g.length; i++) out.push({ keep: g[0], dup: g[i] });
    });
    return out;
  }

  Actions.deleteClient = async function (t) {
    var c = App.client(t.dataset.client);
    var rows = linkedRows(c.id);
    var summary = linkedSummary(rows);
    if (summary) {
      var m = UI.modal({
        title: "מחיקת " + c.name,
        body: h`<div class="aitem bad">לכרטיס הזה מקושרים: <b>${summary}</b>.</div>
          <p style="margin-top:10px">אם זה לקוח כפול - עדיף <b>מיזוג</b>, כדי שהנתונים לא ילכו לאיבוד.</p>
          <p class="small muted" style="margin-top:8px">מחיקה תמחק את הכרטיס ואת כל הנתונים המקושרים אליו (פגישות ביומן Google לא יימחקו). כדי לאשר, הקלידו את שם הלקוח:</p>
          <input type="text" id="delConfirm" placeholder="${c.name}" style="margin-top:6px">`,
        foot: h`<button class="btn btn-primary" data-merge>מיזוג במקום</button><button class="btn btn-bad" data-del>מחיקה לצמיתות</button><button class="btn btn-outline" data-close>ביטול</button>`
      });
      m.$("[data-merge]").addEventListener("click", function () { m.close(); Actions.mergeClient(t); });
      m.$("[data-del]").addEventListener("click", async function () {
        if (m.$("#delConfirm").value.trim() !== String(c.name).trim()) { UI.toast("השם שהוקלד לא תואם", true); return; }
        m.close();
        for (var i = 0; i < LINKED.length; i++) {
          var tbl = LINKED[i][0];
          if (tbl === "email_log" || !rows[tbl].length) continue;
          if (!(await App.remove(tbl, rows[tbl].map(function (r) { return r.id; })))) return;
        }
        if (await App.remove("clients", c.id)) location.hash = "#biz/clients";
      });
      return;
    }
    if (!(await UI.confirm("מחיקת לקוח", "למחוק את \"" + c.name + "\"? אין לו נתונים מקושרים.", "מחיקה", true))) return;
    if (await App.remove("clients", c.id)) location.hash = "#biz/clients";
  };
  Actions.revokePortal = async function (t) {
    if (!(await UI.confirm("ניתוק גישה", "הלקוח יתנתק מהאזור האישי והקישורים הקודמים יבוטלו. אפשר לשלוח הזמנה חדשה בהמשך.", "ניתוק", true))) return;
    var r = await App.call("revokePortal", { clientId: t.dataset.client });
    if (r.ok) { UI.toast("הגישה נותקה"); App.reload(); }
  };

  function tabMessages(c) {
    var msgs = (App.db.messages || []).filter(function (m) { return m.clientId === c.id; }).sort(function (x, y) { return String(y.date).localeCompare(String(x.date)); });
    var log = (App.db.email_log || []).filter(function (m) { return m.clientId === c.id; }).sort(function (x, y) { return String(y.date).localeCompare(String(x.date)); });
    return h`<div class="grid grid-2"><div class="card"><div class="card-title"><h3>הודעות מהלקוח</h3></div>
      ${msgs.length ? h`<div class="alist">${msgs.map(messageItem)}</div>` : h`<div class="empty">אין הודעות</div>`}</div>
      <div class="card"><div class="card-title"><h3>מיילים שנשלחו</h3></div>
      ${log.length ? h`<div class="table-wrap"><table class="t"><tbody>${log.map(function (l) {
        return h`<tr><td class="nowrap">${C.fmtDate(l.date)} ${C.fmtTime(l.date)}</td><td>${EmailTemplates.TYPES[l.template] || l.template}</td><td class="n">${viewBtn(l)}</td></tr>`;
      })}</tbody></table></div>` : h`<div class="empty">עוד לא נשלחו מיילים</div>`}</div></div>`;
  }
  function messageItem(m) {
    var c = App.client(m.clientId) || {};
    return h`<div class="aitem ${C.bool(m.read) ? "" : "warn"}" style="align-items:flex-start;flex-direction:column">
      <div class="row" style="width:100%"><b>${c.name}</b>${m.kind === "details" ? h`<span class="badge info">בקשה לשינוי פרטים</span>` : ""}<span class="when">${C.fmtDate(m.date)} ${C.fmtTime(m.date)}</span>
        <span class="acts">${!C.bool(m.read) ? h`<button class="btn btn-outline btn-xs" data-act="markRead" data-id="${m.id}">✓ נקרא</button>` : ""}
        ${c.email ? h`<a class="btn btn-ghost btn-xs" href="mailto:${c.email}?subject=${encodeURIComponent("בהמשך להודעתך")}">השבה במייל</a>` : ""}</span></div>
      <div class="pre small">${m.text}</div>
      ${UI.safeUrl(m.attachmentUrl) ? h`<a class="small" href="${UI.safeUrl(m.attachmentUrl)}" target="_blank" rel="noopener">📎 ${m.attachmentName || "קובץ מצורף"}</a>` : m.attachmentName ? h`<span class="small muted">📎 ${m.attachmentName}</span>` : ""}</div>`;
  }
  Actions.markRead = function (t) { App.save("messages", [{ id: t.dataset.id, read: "true" }], { toast: false }); };

  // ================================================================ packages / charges / payments
  function packageForm(clientId, p) {
    var c = App.client(clientId);
    var presets = C.priceList(App.settings()).packages;
    p = p || { unitType: c.unitType || "session", startDate: C.ymd(new Date()) };
    var m = UI.modal({
      title: p.id ? "עריכת סל" : "מכירת סל - " + c.name,
      body: h`${p.id ? "" : h`<div class="small muted" style="margin-bottom:6px">בחירה מהמחירון:</div><div class="chips" style="margin-bottom:14px">${presets.map(function (x, i) {
          return h`<button type="button" class="chip" data-preset="${i}">${x.name || C.packageName(x.units, x.unitType)} · ${C.fmtMoney(x.price)}</button>`; })}<button type="button" class="chip" data-preset="custom">סל מותאם</button><button type="button" class="chip" data-preset="period">סל לתקופה (סכום קבוע עד תאריך)</button></div>`}
        <div class="form-grid" id="pkgBox">
          <label class="field span-2"><span>שם הסל</span><input type="text" name="name" value="${p.name}"></label>
          <label class="field span-2 period-only"><span>מכסה את כל הפגישות עד תאריך (כולל)</span><input type="date" name="endDate" value="${p.endDate || ""}">
            <span class="small muted">כל הפגישות מתאריך הרכישה ועד התאריך הזה נכללות במחיר הסל, לא משנה כמה היו</span></label>
          <label class="field units-only"><span>כמות</span><input type="number" name="units" value="${p.units}" min="0" step="0.5"></label>
          <label class="field"><span>יחידה</span><select name="unitType">${UI.options([["hour", "שעות"], ["session", "פגישות"]], p.unitType)}</select></label>
          <label class="field"><span>מחיר הסל ₪</span><input type="number" name="price" value="${p.price}" min="0"></label>
          <label class="field"><span>הנחה ₪ (סכום שיורד מהמחיר)</span><input type="number" name="discount" value="${p.discount}" min="0" placeholder="0"></label>
          <div class="span-2 aitem" id="pkgFinal"></div>
          <label class="field"><span>תאריך רכישה</span><input type="date" name="startDate" value="${p.startDate}"></label>
          <label class="field"><span>הערות</span><input type="text" name="notes" value="${p.notes}"></label>
        </div>`,
      foot: h`<button class="btn btn-primary" data-save>שמירה</button><button class="btn btn-outline" data-close>ביטול</button>`
    });
    var isPeriod = !!p.endDate;
    function periodView() {
      UI.$$(".period-only", m.el).forEach(function (el) { el.style.display = isPeriod ? "" : "none"; });
      UI.$$(".units-only", m.el).forEach(function (el) { el.style.display = isPeriod ? "none" : ""; });
    }
    periodView();
    function final() {
      var price = C.num(m.$("[name=price]").value), dsc = C.num(m.$("[name=discount]").value);
      var units = isPeriod ? 0 : C.num(m.$("[name=units]").value), unit = m.$("[name=unitType]").value;
      var pay = Math.max(0, price - dsc);
      UI.setHtml(m.$("#pkgFinal"), price ? h`<span>הלקוח צריך לשלם: <b style="font-size:17px">${C.fmtMoney(pay)}</b></span>
        ${dsc > 0 ? h`<span class="when">(${C.fmtMoney(price)} פחות הנחה ${C.fmtMoney(dsc)})</span>` : ""}
        ${units ? h`<span class="when">· ${C.fmtMoney(pay / units)} ל${unit === "hour" ? "שעה" : "פגישה"}</span>` : ""}` : h`<span class="when">יש לבחור סל מהמחירון או להזין מחיר</span>`);
    }
    UI.$$("[data-preset]", m.el).forEach(function (b) {
      b.addEventListener("click", function () {
        UI.$$("[data-preset]", m.el).forEach(function (x) { x.classList.toggle("active", x === b); });
        isPeriod = b.dataset.preset === "period";
        periodView();
        if (isPeriod) { m.$("[name=name]").value = "סל לתקופה"; m.$("[name=endDate]").focus(); final(); return; }
        if (b.dataset.preset === "custom") { m.$("[name=name]").value = "סל מותאם"; m.$("[name=units]").focus(); final(); return; }
        var x = presets[+b.dataset.preset];
        m.$("[name=name]").value = x.name || C.packageName(x.units, x.unitType); m.$("[name=units]").value = x.units;
        m.$("[name=unitType]").value = x.unitType; m.$("[name=price]").value = x.price;
        final();
      });
    });
    UI.$$("#pkgBox input, #pkgBox select", m.el).forEach(function (el) { el.addEventListener("input", final); });
    final();
    m.$("[data-save]").addEventListener("click", async function () {
      var d = UI.formData(m.$("#pkgBox"));
      if (isPeriod) {
        if (!d.endDate) { UI.toast("יש לבחור עד איזה תאריך הסל מכסה", true); return; }
        if (d.startDate && d.endDate < d.startDate) { UI.toast("תאריך הסיום לפני תאריך הרכישה", true); return; }
        if (!(C.num(d.price) > 0)) { UI.toast("יש להזין את מחיר הסל", true); return; }
        d.units = "";
      } else {
        d.endDate = "";
        if (!(C.num(d.units) > 0)) { UI.toast("יש להזין כמות", true); return; }
      }
      if (C.num(d.discount) > C.num(d.price)) { UI.toast("ההנחה גדולה ממחיר הסל", true); return; }
      if (!d.name) d.name = isPeriod ? "סל לתקופה" : C.packageName(d.units, d.unitType);
      d.id = p.id; d.clientId = clientId;
      m.close();
      await App.save("packages", [d]);
      if (!p.id && c.pricingModel !== "package") App.save("clients", [{ id: clientId, pricingModel: "package" }], { toast: false });
    });
  }
  Actions.newPackage = function (t) { packageForm(t.dataset.client); };
  // The client finished: no more renewal alerts or reminder e-mails. All history stays.
  Actions.finishClient = async function (t) {
    var c = App.client(t.dataset.client);
    if (!c) return;
    if (!(await UI.confirm("סיום תהליך - " + c.name, "הלקוח יסומן כ\"לא פעיל\": לא תופיע יותר התראת חידוש סל, ולא יישלחו אליו תזכורות. כל ההיסטוריה (פגישות, תשלומים, יתרה) נשמרת. אם יחזור - אפשר להחזיר ל\"פעיל\" בפרטי הלקוח, או פשוט לשייך אליו פגישה חדשה." + (c.pricingModel === "monthly" && !c.monthlyEnd ? " שים לב: זה לקוח בתשלום חודשי, וחיובים חודשיים שאחרי הפגישה האחרונה לא ייספרו." : ""), "סיום התהליך"))) return;
    App.save("clients", [{ id: c.id, status: "inactive" }], { msg: c.name + " סומן כמי שסיים את התהליך" });
  };
  Actions.editPackage = function (t) { var p = C.byId(App.db.packages, t.dataset.id); packageForm(p.clientId, p); };

  Actions.newCharge = function (t) {
    var cid = t.dataset.client;
    var m = UI.modal({
      title: "תשלום / חיוב חד-פעמי",
      body: h`<div class="form-grid" id="chBox">
        <label class="field"><span>סכום ₪ (שלילי = הנחה)</span><input type="number" name="amount" required></label>
        <label class="field"><span>תאריך</span><input type="date" name="date" value="${C.ymd(new Date())}"></label>
        <label class="field span-2"><span>סיבת החיוב *</span><input type="text" name="reason" required placeholder="למשל: אבחון, סדנה, דמי פתיחת תיק"></label></div>`,
      foot: h`<button class="btn btn-primary" data-save>שמירה</button><button class="btn btn-outline" data-close>ביטול</button>`
    });
    m.$("[data-save]").addEventListener("click", function () {
      var d = UI.formData(m.$("#chBox"));
      if (!C.num(d.amount)) { UI.toast("יש להזין סכום", true); return; }
      if (!d.reason) { UI.toast("חובה לציין את סיבת התשלום", true); m.$("[name=reason]").focus(); return; }
      d.clientId = cid;
      m.close();
      App.save("charges", [d]);
    });
  };

  function paymentForm(p) {
    p = p || { date: C.ymd(new Date()), method: "transfer" };
    var clients = (App.db.clients || []).filter(function (c) { return c.status !== "inactive" || c.id === p.clientId; })
      .sort(function (a, b) { return String(a.name).localeCompare(String(b.name), "he"); });
    var m = UI.modal({
      title: p.id ? "עריכת תשלום" : "רישום תשלום",
      body: h`<div class="form-grid" id="payBox">
        <label class="field span-2"><span>לקוח *</span><select name="clientId">${UI.options(clients.map(function (c) { return [c.id, c.name]; }), p.clientId, "בחירת לקוח...")}</select></label>
        <div class="span-2 small" id="payDue"></div>
        <label class="field"><span>סכום ששולם ₪ *</span><input type="number" name="amount" value="${p.amount}" min="0" step="0.01"></label>
        <label class="field"><span>תאריך התשלום</span><input type="date" name="date" value="${p.date}"></label>
        <label class="field"><span>אמצעי תשלום</span><select name="method">${UI.options(Object.keys(C.PAY_METHODS).map(function (k) { return [k, C.PAY_METHODS[k]]; }), p.method)}</select></label>
        <label class="field"><span>פירוט (חובה באמצעי "אחר")</span><input type="text" name="methodNote" value="${p.methodNote}"></label>
        <label class="field span-2"><span>הערות</span><input type="text" name="notes" value="${p.notes}"></label></div>`,
      foot: h`<button class="btn btn-primary" data-save>שמירה</button>${p.id ? h`<button class="btn btn-bad" data-del>מחיקה</button>` : ""}<button class="btn btn-outline" data-close>ביטול</button>`
    });
    function showDue() {
      var cid = m.$("[name=clientId]").value;
      if (!cid) { m.$("#payDue").textContent = ""; return; }
      var a = App.accounts()[cid] || C.clientAccount(App.db, cid);   // a client created a moment ago
      UI.setHtml(m.$("#payDue"), h`<div class="aitem ${a.balance > 0.5 ? "warn" : ""}">סכום לתשלום: <b>${C.fmtMoney(a.totalCharges)}</b> · שולם: <b>${C.fmtMoney(a.totalPaid)}</b> · יתרה: <b>${C.fmtMoney(a.balance)}</b>
        ${a.balance > 0.5 && !p.id ? h`<button class="btn btn-outline btn-xs" data-fill="${a.balance}">מילוי היתרה</button>` : ""}</div>`);
      var f = m.$("[data-fill]");
      if (f) f.addEventListener("click", function () { m.$("[name=amount]").value = f.dataset.fill; });
    }
    m.$("[name=clientId]").addEventListener("change", showDue);
    clientPicker(m.$("[name=clientId]"));
    showDue();
    m.$("[data-save]").addEventListener("click", function () {
      var d = UI.formData(m.$("#payBox"));
      if (!d.clientId) { UI.toast("יש לבחור לקוח", true); return; }
      if (!(C.num(d.amount) > 0)) { UI.toast("יש להזין סכום", true); return; }
      if (d.method === "other" && !d.methodNote) { UI.toast("יש לפרט את אמצעי התשלום", true); return; }
      d.id = p.id;
      m.close();
      App.save("payments", [d], { msg: "התשלום נרשם" });
    });
    var del = m.$("[data-del]");
    if (del) del.addEventListener("click", async function () {
      if (!(await UI.confirm("מחיקת תשלום", "למחוק את התשלום?", "מחיקה", true))) return;
      m.close(); App.remove("payments", p.id);
    });
  }
  Actions.newPayment = function (t) { paymentForm({ clientId: t.dataset.client, date: C.ymd(new Date()), method: "transfer" }); };
  Actions.editPayment = function (t) { paymentForm(C.byId(App.db.payments, t.dataset.id)); };

  Actions.delRow = async function (t) {
    if (!(await UI.confirm("מחיקה", "למחוק את הפריט?", "מחיקה", true))) return;
    App.remove(t.dataset.table, t.dataset.id);
  };

  // ================================================================ sessions
  function sessionForm(s) {
    var st = App.settings();
    var isNew = !s.id;
    var clients = (App.db.clients || []).filter(function (c) { return c.status !== "inactive" || c.id === s.clientId; })
      .sort(function (a, b) { return String(a.name).localeCompare(String(b.name), "he"); });
    var locs = Array.isArray(st.locations) ? st.locations : [];
    var def = new Date(); def.setMinutes(0); def.setHours(def.getHours() + 1);
    var m = UI.modal({
      title: isNew ? "פגישה חדשה" : "עריכת פגישה",
      body: h`<div class="form-grid" id="sessBox">
        <label class="field span-2"><span>לקוח *</span><select name="clientId">${UI.options(clients.map(function (c) { return [c.id, c.name]; }), s.clientId, "בחירת לקוח...")}</select></label>
        <label class="field"><span>מועד</span><input type="datetime-local" name="date" value="${s.date || C.ymdhm(def)}"></label>
        <label class="field"><span>משך (דקות)</span><input type="number" name="durationMin" value="${s.durationMin || st.defaultSessionMinutes}" min="5" step="5"></label>
        <label class="field"><span>מיקום</span><input type="text" name="location" value="${s.location || locs[0] || ""}" list="locList"><datalist id="locList">${locs.map(function (l) { return h`<option value="${l}">`; })}</datalist></label>
        <label class="field"><span>סטטוס</span><select name="status">${UI.options(["planned", "held", "cancel_ontime", "cancel_late"].map(function (k) { return [k, C.SESSION_STATUS[k]]; }), s.status || "planned")}</select></label>
        <label class="field"><span>יחידות חיוב (ריק = אוטומטי)</span><input type="number" name="units" value="${s.units}" min="0" step="0.25" placeholder="אוטומטי"></label>
        <label class="field"><span>מחיר קבוע לפגישה זו (עוקף סל/תעריף, ריק = רגיל)</span><input type="number" name="price" value="${s.price}" min="0" step="0.5" placeholder="רגיל"></label>
        ${isNew || !s.calendarEventId ? h`<label class="check span-2"><input type="checkbox" name="addToCalendar" checked> להוסיף ליומן Google</label>` : h`<div class="span-2 small muted">📅 מסונכרן ליומן Google - שינוי מועד יעודכן גם ביומן</div>`}
        <label class="field span-2"><span>הערות</span><input type="text" name="notes" value="${s.notes}"></label></div>`,
      foot: h`<button class="btn btn-primary" data-save>שמירה</button>${!isNew ? h`<button class="btn btn-bad" data-del>מחיקה</button>` : ""}<button class="btn btn-outline" data-close>ביטול</button>`
    });
    if (m.$("#sessBox [name=clientId]")) clientPicker(m.$("#sessBox [name=clientId]"));
    m.$("[data-save]").addEventListener("click", function () {
      var d = UI.formData(m.$("#sessBox"));
      if (!d.clientId) { UI.toast("יש לבחור לקוח", true); return; }
      if (!d.date) { UI.toast("יש לבחור מועד", true); return; }
      d.id = s.id;
      if (isNew) d.source = "manual";
      else if (d.clientId !== s.clientId) d.clientLocked = "true";   // chosen by hand: the calendar sync keeps it
      // a price typed (or changed) here overrides packages; an untouched price from a merge does not
      d.priceManual = d.price !== "" && d.price != null && (String(d.price) !== String(s.price == null ? "" : s.price) || C.bool(s.priceManual)) ? "true" : "";
      var createEvents = d.addToCalendar === "true";
      if (!createEvents) delete d.addToCalendar;
      m.close();
      App.save("sessions", [d], { createEvents: createEvents, msg: createEvents ? "נשמר ונוסף ליומן" : "נשמר" });
    });
    var del = m.$("[data-del]");
    if (del) del.addEventListener("click", async function () {
      if (s.calendarEventId) {
        var q = UI.modal({
          title: "הפגישה מקושרת ליומן Google",
          body: h`<p><b>לא פגישה עם לקוח</b> (למשל אירוע משפחתי) - בחרו "הסתרה". האירוע נשאר ביומן, והמערכת לא תציג אותו שוב.</p>
            <p style="margin-top:8px"><b>פגישה שבוטלה</b> - עדיף לסמן "בוטלה בזמן" או "בוטלה באיחור" בסטטוס.</p>
            <p class="small muted" style="margin-top:8px">"מחיקה מהיומן" מוחקת את האירוע גם מיומן Google.</p>`,
          foot: h`<button class="btn btn-primary" data-hide>הסתרה (היומן לא משתנה)</button><button class="btn btn-bad" data-delcal>מחיקה מהמערכת ומהיומן</button><button class="btn btn-outline" data-close>ביטול</button>`
        });
        q.$("[data-hide]").addEventListener("click", function () { q.close(); m.close(); Actions.hideSession({ dataset: { id: s.id } }); });
        q.$("[data-delcal]").addEventListener("click", function () { q.close(); m.close(); App.remove("sessions", s.id, { deleteEvent: true }); });
        return;
      }
      if (!(await UI.confirm("מחיקת פגישה", "למחוק את הפגישה?", "מחיקה", true))) return;
      m.close(); App.remove("sessions", s.id);
    });
  }
  Actions.newSession = function (t) { sessionForm({ clientId: t.dataset.client || "" }); };
  Actions.editSession = function (t) { sessionForm(C.byId(App.db.sessions, t.dataset.id)); };

  Pages["biz/sessions"] = function () {
    var db = App.db;
    if (!ui.sessMonth) ui.sessMonth = C.thisMonth();
    var nowStr = C.ymdhm(new Date());
    var awaiting = (db.sessions || []).filter(function (s) { return s.clientId && s.status === "planned" && s.date && s.date < nowStr; })
      .sort(function (a, b) { return a.date.localeCompare(b.date); });
    var unassigned = (db.sessions || []).filter(function (s) { return s.status === "unassigned"; }).sort(function (a, b) { return a.date.localeCompare(b.date); });
    var list = (db.sessions || []).filter(function (s) {
      if (!s.clientId || s.status === "ignored") return false;
      if (ui.sessMonth !== "all" && C.monthKey(s.date) !== ui.sessMonth) return false;
      if (ui.sessStatus && s.status !== ui.sessStatus) return false;
      return true;
    }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    var bm = ui.sessMonth !== "all" ? C.businessMonth(db, ui.sessMonth) : null;
    var clients = (db.clients || []).slice().sort(function (a, b) { return ((a.status === "inactive") - (b.status === "inactive")) || String(a.name).localeCompare(String(b.name), "he"); });
    return h`<div class="page-head"><div><h1>יומן פגישות</h1><div class="sub">מסונכרן עם Google Calendar${App.meta.lastSync ? " · עודכן " + C.fmtDate(App.meta.lastSync) + " " + C.fmtTime(App.meta.lastSync) : ""}</div></div>
      <div class="row"><button class="btn btn-outline btn-sm" data-act="syncCal">⟳ סנכרון עכשיו</button><button class="btn btn-primary btn-sm" data-act="newSession">+ פגישה</button></div></div>
    ${awaiting.length ? h`<div class="card"><div class="card-title"><h3>ממתינות לאישור סטטוס (${awaiting.length})</h3><span class="sub">אחרי שהפגישה עברה - לסמן מה קרה. "התקיימה" ו"בוטלה באיחור" מורידות יחידה מהסל או מוסיפות חיוב.</span></div>
      <div class="alist">${awaiting.map(awaitingItem)}</div></div>` : ""}
    ${unassigned.length ? h`<div class="card section"><div class="card-title"><h3>אירועי יומן שלא זוהו (${unassigned.length})</h3><span class="sub">בחרו לקוח לשיוך, או הסתירו אירוע שאינו פגישה</span></div>
      <div class="alist">${unassigned.map(function (s) {
        return h`<div class="aitem"><span class="who">${s.calendarTitle || "(ללא כותרת)"}</span><span class="when">${UI.when(s.date)}</span>
          <span class="acts"><select data-change="assignSession" data-id="${s.id}" style="width:auto;min-height:32px;padding:4px 8px;font-size:13px">${UI.options(clients.map(function (c) { return [c.id, c.name + (c.status === "inactive" ? " (לא פעיל)" : "")]; }), "", "שיוך ללקוח...")}</select>
          <button class="btn btn-ghost btn-xs" data-act="ignoreSession" data-id="${s.id}">הסתרה</button></span></div>`;
      })}</div></div>` : ""}
    <div class="card section">
      <div class="toolbar">${monthNav("sessMonth", ui.sessMonth, true)}
        <select data-change="sessStatus" aria-label="סינון סטטוס">${UI.options([["", "כל הסטטוסים"]].concat(["planned", "held", "cancel_ontime", "cancel_late"].map(function (k) { return [k, C.SESSION_STATUS[k]]; })), ui.sessStatus)}</select>
        ${bm ? h`<span class="small muted">התקיימו <b>${bm.heldCount}</b> · בוטלו באיחור <b>${bm.lateCancelCount}</b> · מתוכננות <b>${bm.plannedCount}</b> · ${bm.heldHours} שעות</span>` : ""}</div>
      <div class="table-wrap"><table class="t"><thead><tr><th>מועד</th><th>לקוח</th><th class="n">משך</th><th>מיקום</th><th>סטטוס</th><th></th></tr></thead>
        <tbody>${list.length ? list.map(function (s) { return sessionRow(s, true); }) : h`<tr><td colspan="6" class="empty">אין פגישות בתקופה</td></tr>`}</tbody></table></div></div>`;
  };
  Actions.sessStatus = function (t) { ui.sessStatus = t.value; App.render(); };
  Actions.assignSession = function (t) {
    if (!t.value) return;
    var s = C.byId(App.db.sessions, t.dataset.id);
    var nowStr = C.ymdhm(new Date());
    var c = App.client(t.value);
    App.save("sessions", [{ id: s.id, clientId: t.value, status: "planned", clientLocked: "true" }], { msg: "שויך" + (s.date < nowStr ? " - כעת אפשר לאשר את הסטטוס" : "") });
    // a new meeting means the client is back: active again, so future meetings are recognised automatically
    if (c && c.status === "inactive") App.save("clients", [{ id: c.id, status: "active" }], { msg: c.name + " סומן שוב כלקוח פעיל" });
  };
  Actions.ignoreSession = function (t) { App.save("sessions", [{ id: t.dataset.id, status: "ignored" }], { toast: false }); };

  function monthNav(key, value, allowAll) {
    return h`<div class="month-nav"><button data-act="monthStep" data-key="${key}" data-d="1" aria-label="חודש הבא">›</button>
      <span>${value === "all" ? "כל התקופה" : C.monthLabel(value)}</span><button data-act="monthStep" data-key="${key}" data-d="-1" aria-label="חודש קודם">‹</button></div>
      ${allowAll ? h`<button class="chip ${value === "all" ? "active" : ""}" data-act="monthAll" data-key="${key}">הכל</button>` : ""}`;
  }
  Actions.monthStep = function (t) {
    var k = t.dataset.key, cur = ui[k] === "all" || !ui[k] ? C.thisMonth() : ui[k];
    ui[k] = C.addMonths(cur, +t.dataset.d);
    App.render();
  };
  Actions.monthAll = function (t) { var k = t.dataset.key; ui[k] = ui[k] === "all" ? C.thisMonth() : "all"; App.render(); };

  // ================================================================ payments log
  Pages["biz/payments"] = function () {
    if (!ui.payMonth) ui.payMonth = "all";
    var q = ui.paySearch.trim();
    var list = (App.db.payments || []).filter(function (p) {
      if (ui.payMonth !== "all" && C.monthKey(p.date) !== ui.payMonth) return false;
      if (ui.payMethod && p.method !== ui.payMethod) return false;
      if (q && App.clientName(p.clientId).indexOf(q) === -1) return false;
      return true;
    }).sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
    var total = list.reduce(function (s, p) { return s + C.num(p.amount); }, 0);
    var byMethod = {};
    list.forEach(function (p) { byMethod[p.method] = (byMethod[p.method] || 0) + C.num(p.amount); });
    var accs = App.accounts();
    return h`<div class="page-head"><div><h1>יומן תשלומים</h1><div class="sub">${list.length} תשלומים · ${C.fmtMoney(total)}</div></div>
      <div class="row"><button class="btn btn-outline btn-sm" data-act="exportPayments">ייצוא</button><button class="btn btn-primary btn-sm" data-act="newPayment">+ תשלום</button></div></div>
    <div class="grid grid-4">${Object.keys(byMethod).map(function (k) { return h`<div class="tile"><div class="lbl">${C.PAY_METHODS[k] || k}</div><div class="val" style="font-size:21px">${C.fmtMoney(byMethod[k])}</div></div>`; })}</div>
    <div class="card section"><div class="toolbar">${monthNav("payMonth", ui.payMonth, true)}
      <select data-change="payMethod" aria-label="אמצעי תשלום">${UI.options([["", "כל האמצעים"]].concat(Object.keys(C.PAY_METHODS).map(function (k) { return [k, C.PAY_METHODS[k]]; })), ui.payMethod)}</select>
      <input type="search" placeholder="חיפוש לקוח" value="${ui.paySearch}" data-change="paySearch" aria-label="חיפוש"></div>
    <div class="table-wrap"><table class="t"><thead><tr><th>תאריך</th><th>לקוח</th><th class="n">סכום ששולם</th><th>אמצעי</th><th class="n">יתרת הלקוח כעת</th><th></th></tr></thead><tbody>
      ${list.length ? list.map(function (p) {
        var a = accs[p.clientId];
        return h`<tr><td>${C.fmtDate(p.date) || "—"}</td><td><a href="#biz/client/${p.clientId}/finance">${App.clientName(p.clientId)}</a></td><td class="n">${C.fmtMoney(p.amount)}</td>
          <td>${C.PAY_METHODS[p.method] || p.method}${p.methodNote ? " - " + p.methodNote : ""}</td><td class="n">${a ? UI.money(a.balance, true) : ""}</td>
          <td><button class="btn btn-ghost btn-xs" data-act="editPayment" data-id="${p.id}">✎</button></td></tr>`;
      }) : h`<tr><td colspan="6" class="empty">אין תשלומים</td></tr>`}</tbody>
      <tfoot><tr><td colspan="2">סה"כ</td><td class="n">${C.fmtMoney(total)}</td><td colspan="3"></td></tr></tfoot></table></div></div>`;
  };
  Actions.payMethod = function (t) { ui.payMethod = t.value; App.render(); };
  Actions.paySearch = function (t) { ui.paySearch = t.value; App.render(); };
  Actions.exportPayments = function () {
    var rows = [["תאריך", "לקוח", "סכום", "אמצעי", "פירוט"]];
    (App.db.payments || []).forEach(function (p) { rows.push([p.date, App.clientName(p.clientId), p.amount, C.PAY_METHODS[p.method] || p.method, p.methodNote]); });
    UI.download("payments-" + C.ymd(new Date()) + ".csv", UI.toCsv(rows));
  };

  // ================================================================ P&L
  Actions.pnlDetail = function () { ui.pnlDetail = !ui.pnlDetail; App.render(); };
  Pages["biz/pnl"] = function () {
    var db = App.db, st = App.settings();
    if (!ui.pnlYear) ui.pnlYear = String(new Date().getFullYear());
    if (!ui.pnlMonth) ui.pnlMonth = C.thisMonth();
    var months = [];
    for (var i = 1; i <= 12; i++) months.push(ui.pnlYear + "-" + C.pad(i));
    var bms = months.map(function (m) { return C.businessMonth(db, m); });
    var cats = {};
    bms.forEach(function (b) { Object.keys(b.expensesByCategory).forEach(function (k) { cats[k] = true; }); });
    cats = Object.keys(cats);
    var allCats = cats;
    if (!ui.pnlDetail) cats = [];   // compact by default: one "total expenses" column
    var target = C.num(st.monthlyIncomeTarget);
    var sessT = C.monthlySessionTarget(st);
    // Year totals count months up to today; later months are a forecast of recurring costs.
    var nowMk = C.thisMonth();
    var tot = { held: 0, col: 0, exp: 0, net: 0 };
    bms.forEach(function (b) { if (b.month > nowMk) return; tot.held += b.heldCount; tot.col += b.income; tot.exp += b.expenseTotal; tot.net += b.net; });
    var cur = C.businessMonth(db, ui.pnlMonth);
    var yearOpts = [];
    for (var y = new Date().getFullYear() + 1; y >= 2024; y--) yearOpts.push(String(y));
    return h`<div class="page-head"><div><h1>רווח והפסד - הקליניקה</h1><div class="sub">גבייה בפועל פחות הוצאות העסק = רווח נקי${C.bool(st.familyIncludeBusiness) ? " · הרווח הנקי מוזרם אוטומטית לכלכלת המשפחה" : ""}</div></div>
      <div class="row"><select data-change="pnlYear" aria-label="שנה" style="width:auto">${UI.options(yearOpts, ui.pnlYear)}</select><button class="btn btn-outline btn-sm" data-act="newOtherIncome">+ הכנסה אחרת</button><button class="btn btn-primary btn-sm" data-act="newExpense">+ הוצאה</button></div></div>
    <div class="grid grid-4"><div class="tile"><div class="lbl">גבייה ${ui.pnlYear} (עד היום)</div><div class="val">${C.fmtMoney(tot.col)}</div></div>
      <div class="tile"><div class="lbl">הוצאות ${ui.pnlYear}</div><div class="val">${C.fmtMoney(tot.exp)}</div></div>
      <div class="tile ${tot.net >= 0 ? "good" : "bad"}"><div class="lbl">רווח נקי ${ui.pnlYear}</div><div class="val">${C.fmtMoney(tot.net)}</div><div class="hint">יעד שנתי ${C.fmtMoney(target * 12)} · ${target ? Math.round(tot.net / (target * 12) * 100) : 0}% מהיעד השנתי</div></div>
      <div class="tile"><div class="lbl">פגישות שהתקיימו</div><div class="val">${tot.held}</div><div class="hint">יעד שנתי ${sessT * 12}</div></div></div>
    <div class="card section">${UI.barChart({ title: "רווח נקי חודשי", labels: months.map(function (m) { return C.HE_MONTHS[+m.slice(5) - 1].slice(0, 3) + "׳"; }), fullLabels: months.map(C.monthLabel),
        series: [{ name: "גבייה בפועל", color: "var(--series-1)", values: bms.map(function (b) { return b.collected; }) }, { name: "הוצאות", color: "var(--series-2)", values: bms.map(function (b) { return b.expenseTotal; }) }], format: C.fmtMoney })}</div>
    <div class="card section"><div class="card-title"><h3>טבלה חודשית</h3><div class="row">${allCats.length ? h`<button class="chip ${ui.pnlDetail ? "active" : ""}" data-act="pnlDetail">${ui.pnlDetail ? "הסתרת פירוט ההוצאות" : "פירוט הוצאות לפי קטגוריה"}</button>` : ""}<button class="btn btn-outline btn-sm" data-act="exportPnl">ייצוא</button></div></div>
      <div class="table-wrap"><table class="t"><thead><tr><th>חודש</th><th class="n">פגישות</th><th class="n">הכנסות</th>${cats.map(function (k) { return h`<th class="n">${k}</th>`; })}<th class="n">סה"כ הוצאות</th><th class="n">רווח נקי</th><th class="n">% מהיעד</th></tr></thead>
      <tbody>${bms.map(function (b, i) {
        var pct = target ? b.net / target : 0;
        return h`<tr class="click" data-act="pnlMonth" data-m="${months[i]}" style="${months[i] > nowMk ? "opacity:.55" : ""}"><td class="nowrap">${C.monthLabel(months[i])}${months[i] > nowMk ? h` <span class="badge">צפי</span>` : ""}</td><td class="n">${b.heldCount}</td><td class="n" title="${b.otherIncome ? "מלקוחות " + C.fmtMoney(b.collected) + " + אחרות " + C.fmtMoney(b.otherIncome) : ""}">${C.fmtMoney(b.income)}${b.otherIncome ? h`<div class="small muted">כולל אחרות ${C.fmtMoney(b.otherIncome)}</div>` : ""}</td>
          ${cats.map(function (k) { return h`<td class="n">${b.expensesByCategory[k] ? C.fmtMoney(b.expensesByCategory[k]) : ""}</td>`; })}
          <td class="n" title="${Object.keys(b.expensesByCategory).map(function (k) { return k + ": " + C.fmtMoney(b.expensesByCategory[k]); }).join("\n")}">${C.fmtMoney(b.expenseTotal)}</td><td class="n"><b class="${b.net < 0 ? "t-bad" : ""}">${C.fmtMoney(b.net)}</b></td>
          <td class="n"><span class="badge ${pct >= 1 ? "good" : pct >= .8 ? "warn" : b.collected || b.expenseTotal ? "bad" : ""}">${Math.round(pct * 100)}%</span></td></tr>`;
      })}</tbody><tfoot><tr><td>סה"כ</td><td class="n">${tot.held}</td><td class="n">${C.fmtMoney(tot.col)}</td>${cats.map(function () { return h`<td></td>`; })}<td class="n">${C.fmtMoney(tot.exp)}</td><td class="n">${C.fmtMoney(tot.net)}</td><td></td></tr></tfoot></table></div></div>
    ${cur.otherIncomes.length ? h`<div class="card section"><div class="card-title"><h3>הכנסות אחרות ${C.monthLabel(ui.pnlMonth)}</h3><span class="sub">הכנסות של העסק שאינן מלקוחות</span></div>
      <div class="table-wrap"><table class="t"><tbody>${cur.otherIncomes.map(function (e) {
        return h`<tr><td>${e.category}</td><td class="n t-good">+${C.fmtMoney(e.amount)}</td><td>${C.PAY_METHODS[e.method] || ""}</td><td>${e.recurring ? h`<span class="badge info">קבועה</span>` : "חד-פעמית"}</td><td>${e.notes || ""}</td>
          <td><button class="btn btn-ghost btn-xs" data-act="editExpense" data-id="${e.id}">✎</button></td></tr>`;
      })}</tbody></table></div></div>` : ""}
    <div class="card section"><div class="card-title"><h3>הוצאות ${C.monthLabel(ui.pnlMonth)}</h3>${monthNav("pnlMonth", ui.pnlMonth, false)}</div>
      <div class="table-wrap"><table class="t"><thead><tr><th>קטגוריה</th><th class="n">סכום</th><th>סוג</th><th>הערות</th><th></th></tr></thead><tbody>
      ${cur.expenses.length ? cur.expenses.map(function (e) {
        return h`<tr><td>${e.category}</td><td class="n">${C.fmtMoney(e.amount)}</td><td>${e.fromFamily ? h`<span class="badge gold">💼 מהאשראי / הבנק</span>` : e.recurring ? h`<span class="badge info">קבועה</span>` : "חד-פעמית"}</td><td>${e.notes || ""}${e.ownNotes ? h`<div class="small">📝 ${e.ownNotes}</div>` : ""}</td>
          <td class="nowrap">${e.fromFamily ? h`<button class="btn btn-ghost btn-xs" data-act="editFamBizNote" data-id="${e.id}" title="הערות" aria-label="עריכת הערות">✎</button><a class="btn btn-ghost btn-xs" href="#family/month" title="מנוהל בכלכלת המשפחה (כפתור ↩ משפחה מחזיר)">←</a>` : h`<button class="btn btn-ghost btn-xs" data-act="editExpense" data-id="${e.id}">✎</button>`}</td></tr>`;
      }) : h`<tr><td colspan="5" class="empty">אין הוצאות בחודש זה</td></tr>`}</tbody>
      <tfoot><tr><td>סה"כ</td><td class="n">${C.fmtMoney(cur.expenseTotal)}</td><td colspan="3">גבייה ${C.fmtMoney(cur.collected)}${cur.otherIncome ? " + הכנסות אחרות " + C.fmtMoney(cur.otherIncome) : ""} · רווח נקי <b>${C.fmtMoney(cur.net)}</b></td></tr></tfoot></table></div></div>`;
  };
  // business expense paid from the family card / bank: edit its notes (and business category) here
  Actions.editFamBizNote = function (t) {
    var tx = C.byId(App.db.family_tx, t.dataset.id); if (!tx) return;
    var cats = C.businessCats(App.settings());
    var m = UI.modal({ title: "הוצאת עסק · " + tx.description,
      body: h`<div class="small muted" style="margin-bottom:10px">${C.fmtDate(tx.date)} · ${C.fmtMoney(tx.amount)} · ${tx.account || ""}</div>
        ${C.bool(tx.business) ? h`<label class="field"><span>קטגוריה בעסק</span><select id="fbCat">${UI.options(cats.indexOf(tx.businessCategory) === -1 && tx.businessCategory ? cats.concat([tx.businessCategory]) : cats, tx.businessCategory || "שונות")}</select></label>` : ""}
        <label class="field" style="margin-top:10px"><span>הערות</span><textarea id="fbNote" rows="3" placeholder="למשל: מנוי שנתי, ציוד לקליניקה...">${tx.notes || ""}</textarea></label>`,
      foot: h`<button class="btn btn-primary" data-ok>שמירה</button><button class="btn btn-outline" data-close>ביטול</button>` });
    m.$("[data-ok]").addEventListener("click", function () {
      var row = { id: tx.id, notes: m.$("#fbNote").value.trim() };
      if (m.$("#fbCat")) row.businessCategory = m.$("#fbCat").value;
      m.close(); App.save("family_tx", [row], { msg: "נשמר" });
    });
  };
  Actions.pnlYear = function (t) { ui.pnlYear = t.value; App.render(); };
  Actions.pnlMonth = function (t) { ui.pnlMonth = t.dataset.m; App.render(); };
  Actions.exportPnl = function () {
    var rows = [["חודש", "פגישות", "גבייה", "הוצאות", "רווח נקי"]];
    for (var i = 1; i <= 12; i++) { var m = ui.pnlYear + "-" + C.pad(i), b = C.businessMonth(App.db, m); rows.push([m, b.heldCount, b.collected, b.expenseTotal, b.net]); }
    UI.download("pnl-" + ui.pnlYear + ".csv", UI.toCsv(rows));
  };

  function expenseForm(e, kind) {
    kind = (e && e.kind) || kind || "";
    var inc = kind === "income";
    e = e || { date: C.ymd(new Date()), recurring: inc ? "monthly" : "none", category: inc ? "השכרת המשרד" : C.businessCats(App.settings())[0] };
    var m = UI.modal({
      title: inc ? (e.id ? "עריכת הכנסה אחרת" : "הכנסה אחרת לעסק (לא מלקוחות)") : (e.id ? "עריכת הוצאה" : "הוצאה עסקית חדשה"),
      body: h`<div class="form-grid" id="expBox">
        <label class="field"><span>${inc ? "מקור ההכנסה" : "קטגוריה"}</span><input type="text" name="category" value="${e.category}" list="expCats"><datalist id="expCats">${(inc ? ["השכרת המשרד", "הרצאות", "שונות"] : C.businessCats(App.settings())).map(function (c) { return h`<option value="${c}">`; })}</datalist></label>
        <label class="field"><span>סכום ₪</span><input type="number" name="amount" value="${e.amount}" min="0" step="0.01"></label>
        <label class="field"><span>תאריך / חודש התחלה</span><input type="date" name="date" value="${e.date}"></label>
        <label class="field"><span>חזרה</span><select name="recurring">${UI.options([["none", "חד-פעמית"], ["monthly", "כל חודש"], ["yearly", "כל שנה"]], e.recurring)}</select></label>
        ${inc ? h`<label class="field"><span>אמצעי תשלום</span><select name="method">${UI.options(Object.keys(C.PAY_METHODS).map(function (k) { return [k, C.PAY_METHODS[k]]; }), e.method || "cash")}</select></label>` : ""}
        <label class="field"><span>עד תאריך (${inc ? "להכנסה חוזרת" : "להוצאה חוזרת"}, אופציונלי)</span><input type="date" name="endDate" value="${e.endDate}"></label>
        <label class="field"><span>הערות</span><input type="text" name="notes" value="${e.notes}"></label></div>`,
      foot: h`<button class="btn btn-primary" data-save>שמירה</button>${e.id ? h`<button class="btn btn-bad" data-del>מחיקה</button>` : ""}<button class="btn btn-outline" data-close>ביטול</button>`
    });
    m.$("[data-save]").addEventListener("click", function () {
      var d = UI.formData(m.$("#expBox"));
      if (!(C.num(d.amount) > 0) || !d.category) { UI.toast("יש למלא קטגוריה וסכום", true); return; }
      d.id = e.id; d.kind = kind; m.close(); App.save("expenses", [d]);
    });
    var del = m.$("[data-del]");
    if (del) del.addEventListener("click", async function () {
      if (!(await UI.confirm(inc ? "מחיקת הכנסה" : "מחיקת הוצאה", e.recurring !== "none" ? "זו רשומה חוזרת - היא תימחק מכל החודשים. כדי להפסיק אותה מעכשיו, עדיף להגדיר 'עד תאריך'." : "למחוק את ההוצאה?", "מחיקה", true))) return;
      m.close(); App.remove("expenses", e.id);
    });
  }
  Actions.newExpense = function () { expenseForm(null); };
  Actions.newOtherIncome = function () { expenseForm(null, "income"); };
  Actions.editExpense = function (t) { expenseForm(C.byId(App.db.expenses, t.dataset.id)); };

  // ================================================================ inbox
  // ================================================================ e-mails & reminders
  Pages["biz/emails"] = function () {
    var accs = App.accounts();
    var log = emailLog();
    var mk = C.thisMonth(new Date());
    var debts = Object.keys(accs).map(function (id) { return accs[id]; })
      .filter(function (a) { return a.balance > 0.5 && a.client.status !== "inactive"; })
      .sort(function (a, b) { return b.balance - a.balance; });
    var f = ui.emailFilter || "money";
    var shown = log.filter(function (l) { return f === "all" || (f === "money" ? (l.template === "payment" || l.template === "account") : l.template === f); });
    var filters = [["money", "תזכורות ומצב חשבון"], ["payment", "תזכורת לתשלום"], ["account", "מצב חשבון"], ["all", "הכל"]];
    return h`<div class="page-head"><div><h1>מיילים ותזכורות</h1><div class="sub">למי יש חוב, ולמי כבר נשלח מייל</div></div></div>

    ${Mailer.queueCard()}
    <div class="card section"><div class="card-title"><h3>לקוחות עם יתרת חוב</h3><span class="sub">${debts.length} לקוחות · ${C.fmtMoney(debts.reduce(function (s, a) { return s + a.balance; }, 0))}</span></div>
      ${debts.length ? h`<div class="table-wrap"><table class="t"><thead><tr><th>לקוח</th><th class="n">יתרה</th><th>נשלח לאחרונה</th><th></th></tr></thead><tbody>${debts.map(function (a) {
        var s = lastSent(a.client.id), thisMonth = s && C.monthKey(s.date) === mk;
        return h`<tr><td><a href="#biz/client/${a.client.id}/finance">${a.client.name}</a></td><td class="n">${UI.money(a.balance, true)}</td>
          <td>${s ? h`<span class="badge ${thisMonth ? "good" : ""}">${thisMonth ? "✓ " : ""}${EmailTemplates.TYPES[s.template]} · ${C.fmtDate(s.date)}</span>` : h`<span class="small muted">עוד לא נשלח</span>`}</td>
          <td class="n"><button class="btn btn-outline btn-xs" data-act="email" data-client="${a.client.id}" data-template="payment">💰 תזכורת לתשלום</button></td></tr>`;
      })}</tbody></table></div>` : h`<div class="empty">אין חובות פתוחים ✓</div>`}
    </div>

    <div class="card section"><div class="card-title"><h3>מיילים שנשלחו</h3>
      <div class="chips">${filters.map(function (x) { return h`<button class="chip ${f === x[0] ? "active" : ""}" data-act="emailFilter" data-f="${x[0]}">${x[1]}</button>`; })}</div></div>
      ${shown.length ? h`<div class="table-wrap"><table class="t"><thead><tr><th>תאריך</th><th>לקוח</th><th>סוג</th><th>נוסח שנערך</th><th></th></tr></thead><tbody>${shown.slice(0, 200).map(function (l) {
        return h`<tr><td>${UI.when(l.date)}</td><td><a href="#biz/client/${l.clientId}">${App.clientName(l.clientId)}</a></td><td>${EmailTemplates.TYPES[l.template] || l.template}</td><td class="small muted">${l.note || ""}</td><td class="n">${viewBtn(l)}</td></tr>`;
      })}</tbody></table></div>` : h`<div class="empty">עוד לא נשלחו מיילים מהסוג הזה</div>`}
    </div>`;
  };
  Actions.emailFilter = function (t) { ui.emailFilter = t.dataset.f; App.render(); };

  Pages["biz/inbox"] = function () {
    var db = App.db;
    var pending = (db.bookings || []).filter(function (b) { return b.status === "pending"; }).sort(function (a, b) { return String(a.start).localeCompare(String(b.start)); });
    var past = (db.bookings || []).filter(function (b) { return b.status !== "pending"; }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); }).slice(0, 10);
    var msgs = (db.messages || []).filter(function (m) { return C.bool(m.fromClient); }).sort(function (a, b) { return (C.bool(a.read) - C.bool(b.read)) || String(b.date).localeCompare(String(a.date)); });
    return h`<div class="page-head"><div><h1>בקשות והודעות</h1><div class="sub">בקשות לפגישה והודעות שהגיעו מהאזור האישי של הלקוחות</div></div></div>
    <div class="grid grid-2">
      <div class="card"><div class="card-title"><h3>בקשות לפגישה</h3></div>
        ${pending.length ? h`<div class="alist">${pending.map(function (b) {
          return h`<div class="aitem" style="flex-direction:column;align-items:stretch"><div class="row"><b><a href="#biz/client/${b.clientId}">${App.clientName(b.clientId)}</a></b>
            <span class="when">${UI.when(b.start)} · ${b.location}</span></div>
            ${b.note ? h`<div class="small pre">"${b.note}"</div>` : ""}
            <div class="row"><input type="datetime-local" value="${b.start}" id="bk_${b.id}" style="width:auto;min-height:34px" aria-label="מועד">
              <button class="btn btn-good btn-sm" data-act="approveBooking" data-id="${b.id}">אישור + זימון במייל</button>
              <button class="btn btn-bad btn-sm" data-act="declineBooking" data-id="${b.id}">דחייה</button></div></div>`;
        })}</div>` : h`<div class="empty">אין בקשות ממתינות</div>`}
        ${past.length ? h`<details style="margin-top:12px"><summary class="small">בקשות קודמות</summary><div class="alist" style="margin-top:8px">${past.map(function (b) {
          return h`<div class="aitem"><span>${App.clientName(b.clientId)}</span><span class="when">${UI.when(b.start)}</span><span class="badge ${b.status === "approved" ? "good" : ""}">${b.status === "approved" ? "אושרה" : "נדחתה"}</span></div>`;
        })}</div></details>` : ""}</div>
      <div class="card"><div class="card-title"><h3>הודעות מלקוחות</h3></div>
        ${msgs.length ? h`<div class="alist">${msgs.slice(0, 40).map(messageItem)}</div>` : h`<div class="empty">אין הודעות</div>`}</div>
    </div>`;
  };
  Actions.approveBooking = async function (t) {
    var start = (UI.$("#bk_" + t.dataset.id) || {}).value;
    t.disabled = true;
    var r = await App.call("approveBooking", { id: t.dataset.id, start: start });
    t.disabled = false;
    if (!r.ok) { UI.toast("האישור נכשל", true); return; }
    UI.toast("הפגישה נקבעה, נוספה ליומן ונשלח זימון");
    App.reload();
  };
  Actions.declineBooking = async function (t) {
    if (!(await UI.confirm("דחיית בקשה", "לדחות את הבקשה? מומלץ לעדכן את הלקוח במועד חלופי.", "דחייה", true))) return;
    var r = await App.call("approveBooking", { id: t.dataset.id, decline: true });
    if (r.ok) App.reload();
  };

  // ================================================================ summaries
  function summaryForm(sessionId) {
    var s = C.byId(App.db.sessions, sessionId);
    var c = App.client(s.clientId);
    var sm = (App.db.summaries || []).filter(function (x) { return x.sessionId === sessionId; })[0] || { sessionId: sessionId, clientId: s.clientId, date: s.date, shared: "true" };
    var m = UI.modal({
      title: "סיכום פגישה - " + c.name + " · " + C.fmtDate(s.date), wide: true,
      body: h`<div class="form-grid" id="sumBox">
        <div class="span-2 row small sum-tools"><button type="button" class="btn btn-outline btn-xs" id="sumBold"><b>הדגשה</b></button><span class="muted">מסמנים מילים ולוחצים. המילים יופיעו כאן בין כוכביות, ואצל הלקוח מודגשות.</span></div>
        <label class="field span-2"><span>נקודות שעלו בפגישה - שורה קצרה מעל רשימה = כותרת, שורה שמתחילה ב"-" = סעיף ברשימה</span><textarea name="points" rows="6">${sm.points}</textarea></label>
        <label class="field"><span>החלטות שהתקבלו</span><textarea name="decisions" rows="4">${sm.decisions}</textarea></label>
        <label class="field"><span>שיעורי בית</span><textarea name="homework" rows="4">${sm.homework}</textarea></label>
        <label class="field span-2"><span>סיכום מלא מ-Notebook (הדבקה)</span><textarea name="text" rows="5">${sm.text}</textarea></label>
        <label class="field span-2"><span>🔒 הערות פנימיות (לעולם לא נשלחות ללקוח)</span><textarea name="internalNotes" rows="2">${sm.internalNotes}</textarea></label>
        <div class="field span-2"><span>הקלטת הפגישה</span>
          <div class="row"><input type="file" id="recFile" accept="audio/*,video/*,.m4a,.mp3,.wav,.ogg,.webm" style="flex:1">
          <input type="url" name="recordingUrl" value="${sm.recordingUrl}" placeholder="או קישור להקלטה" class="ltr" style="flex:1"></div>
          <span class="small muted">הקובץ נשמר בתיקיית הלקוח ב-Google Drive (עד 40MB) ונשאר פרטי.</span></div>
        <label class="check span-2"><input type="checkbox" name="shared" ${C.bool(sm.shared) ? raw("checked") : ""}> להציג את הסיכום (ללא ההערות הפנימיות) באזור האישי של הלקוח</label>
      </div>`,
      foot: h`<button class="btn btn-primary" data-save>שמירה</button><button class="btn btn-outline" data-save-send>שמירה ושליחה במייל</button><button class="btn btn-ghost" data-close>ביטול</button>`
    });
    var lastArea = null;
    UI.$$("textarea", m.el).forEach(function (t) { t.addEventListener("focus", function () { lastArea = t; }); });
    m.$("#sumBold").addEventListener("mousedown", function (e) { e.preventDefault(); });   // keep the marked words selected
    m.$("#sumBold").addEventListener("click", function () {
      var t = lastArea, a = t && t.selectionStart, b = t && t.selectionEnd;
      if (!t || a === b) { UI.toast("קודם מסמנים את המילים שרוצים להדגיש", true); return; }
      var sel = t.value.slice(a, b);
      var out = sel.indexOf("**") !== -1 ? sel.replace(/\*\*/g, "") :
        sel.split("\n").map(function (l) { return l.replace(/^(\s*(?:[-•]\s*)?)(.*?)(\s*)$/, function (_, p, w, z) { return w ? p + "**" + w + "**" + z : l; }); }).join("\n");
      t.setRangeText(out, a, b, "select"); t.focus();
    });
    async function doSave(send) {
      var d = UI.formData(m.$("#sumBox"));
      d.id = sm.id || C.uid("sm"); d.sessionId = sessionId; d.clientId = s.clientId; d.date = s.date;
      var f = m.$("#recFile").files[0];
      UI.$$("[data-save],[data-save-send]", m.el).forEach(function (b) { b.disabled = true; });
      if (f) {
        if (f.size > 40 * 1024 * 1024) { UI.toast("הקובץ גדול מ-40MB - העלו אותו ישירות ל-Drive והדביקו קישור", true); UI.$$("[data-save],[data-save-send]", m.el).forEach(function (b) { b.disabled = false; }); return; }
        UI.toast("מעלה את ההקלטה ל-Drive...");
        var b64 = await UI.fileToBase64(f);
        var up = await App.call("uploadFile", { clientId: s.clientId, file: { name: C.ymd(C.toDate(s.date) || new Date()) + " - " + f.name, mimeType: f.type, data: b64 }, folder: "הקלטות וסיכומים" });
        if (!up.ok) { UI.toast("העלאת ההקלטה נכשלה", true); UI.$$("[data-save],[data-save-send]", m.el).forEach(function (b) { b.disabled = false; }); return; }
        d.recordingUrl = up.file.url; d.recordingFileId = up.file.id;
      }
      m.close();
      var saved = await App.save("summaries", [d], { msg: "הסיכום נשמר ב-Drive" });
      if (saved && send) emailPreview("summary", s.clientId, sessionId);
      else if (saved) Mailer.homework(d.id);
    }
    m.$("[data-save]").addEventListener("click", function () { doSave(false); });
    m.$("[data-save-send]").addEventListener("click", function () { doSave(true); });
  }
  Actions.summary = function (t) { summaryForm(t.dataset.session); };

  // ================================================================ e-mails
  // newest first
  function emailLog() {
    return (App.db.email_log || []).slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  }
  // last payment reminder / account statement sent to a client
  function lastSent(clientId) {
    return emailLog().filter(function (l) { return l.clientId === clientId && (l.template === "payment" || l.template === "account"); })[0] || null;
  }
  var NOTE_TEMPLATES = ["payment", "account"];
  function viewBtn(l) {
    return C.bool(l.hasBody) ? h`<button class="btn btn-ghost btn-xs" data-act="viewSent" data-id="${l.id}">👁 צפייה</button>`
      : h`<span class="small muted" title="מיילים שנשלחו לפני שנוספה הצפייה - אפשר לראות אותם ב-Gmail, בתיקיית נשלחו">ב-Gmail</span>`;
  }
  Actions.viewSent = async function (t) {
    var l = (App.db.email_log || []).filter(function (x) { return x.id === t.dataset.id; })[0] || {};
    var r = await App.call("sentEmail", { id: t.dataset.id });
    if (!r.ok) { UI.toast("לא נמצא עותק של המייל הזה", true); return; }
    var m = UI.modal({ title: (EmailTemplates.TYPES[l.template] || "מייל") + " → " + App.clientName(l.clientId), wide: true,
      body: h`<div class="small muted" style="margin-bottom:8px">נשלח ב-${UI.when(l.date)} אל <span class="ltr">${l.to || ""}</span> · נושא: <b>${l.subject || ""}</b></div>
        <iframe class="email-frame" sandbox="" title="המייל שנשלח"></iframe>`,
      foot: h`<button class="btn btn-outline" data-close>סגירה</button>` });
    m.$("iframe").srcdoc = r.html;
  };

  async function emailPreview(template, clientId, sessionId) {
    var c = App.client(clientId);
    if (!c.email) { UI.toast("ללקוח אין כתובת מייל - יש להוסיף בפרטי הלקוח", true); return; }
    var withNote = NOTE_TEMPLATES.indexOf(template) !== -1;
    var prev = lastSent(clientId);
    var r = await App.call("previewEmail", { template: template, clientId: clientId, sessionId: sessionId });
    if (!r.ok) { UI.toast("לא ניתן להכין את המייל" + (r.message ? ": " + r.message : ""), true); return; }
    var waiting = Mailer.queue().filter(function (q) { return q.clientId === clientId && q.template === template && (q.sessionId || "") === (sessionId || ""); })[0];
    var pdf = null, psm = null, editor = null;
    function makePdf() { return Letterhead.make(EmailTemplates.summaryDoc(psm || {}, c.name), App.settings()); }
    function pdfView(p) {
      return h`<h4 style="margin:14px 0 6px">📎 הקובץ המצורף (${p.pages.length === 1 ? "עמוד אחד" : p.pages.length + " עמודים"})</h4>
        <div class="pdf-pages">${p.pages.map(function (x, i) { return h`<img src="${x}" alt="עמוד ${i + 1}">`; })}</div>`;
    }
    if (template === "summary") {
      psm = (App.db.summaries || []).filter(function (x) { return x.sessionId === sessionId; })[0];
      try { pdf = await makePdf(); }
      catch (e) { UI.toast("לא ניתן להכין את קובץ ה-PDF. אפשר לרענן את הדף ולנסות שוב", true); return; }
    }
    var m = UI.modal({
      title: EmailTemplates.TYPES[template] + " → " + c.name, wide: true,
      body: h`<div class="small muted" style="margin-bottom:8px">אל: <span class="ltr">${r.to}</span> · נושא: <b>${r.subject}</b></div>
        ${waiting ? h`<div class="badge warn" style="margin-bottom:8px">מייל כזה כבר מתוזמן ללקוח ל-${UI.when(waiting.sendAt)}</div>` : ""}
        ${withNote && prev ? h`<div class="badge warn" style="margin-bottom:8px">כבר נשלח ללקוח הזה: ${EmailTemplates.TYPES[prev.template]} ב-${C.fmtDate(prev.date)}</div>` : ""}
        ${withNote ? h`<div class="small" style="margin-bottom:8px">✏️ אפשר ללחוץ על השורות המסומנות במסגרת בתוך המייל (הפנייה והמשפט הפותח) ולשנות אותן.</div>` : ""}
        ${template !== "summary" || r.recordings === undefined ? "" : r.recordings ? h`<div class="rec-link"><label class="check"><input type="checkbox" id="emRec" ${r.withRecording ? raw("checked") : ""}> <b>לצרף קישור להקלטה${r.recordings > 1 ? " (" + r.recordings + " חלקים)" : ""}</b></label>
          <p class="small muted">${r.withRecording ? "זו ההקלטה שהוספת בעצמך בסיכום. אם הדבקת קישור, כדאי לוודא שהוא משותף עם הלקוח." : h`ההקלטה תיפתח רק לכתובת <span class="ltr">${r.to}</span>. ייתכן שהלקוח יצטרך להיכנס עם הכתובת הזו כדי להאזין.`}</p></div>` : h`<p class="small muted" style="margin:0 0 10px">🎧 אין הקלטה שמורה לפגישה הזו.</p>`}
        ${psm ? h`<div class="row" style="margin-bottom:8px"><button type="button" class="btn btn-outline btn-sm" id="emEdit">✏️ עריכת הסיכום</button></div>
          <div class="de" id="emEditor" hidden></div>
          <div class="row de-actions" id="emEditActions" hidden><button type="button" class="btn btn-primary" id="emEditSave">שמירת השינויים</button><button type="button" class="btn btn-ghost" id="emEditCancel">ביטול העריכה</button></div>` : ""}
        <iframe class="email-frame" sandbox="${withNote ? "allow-same-origin" : ""}" title="תצוגה מקדימה"></iframe>
        ${pdf ? h`<div id="emPdf">${pdfView(pdf)}</div>` : ""}
        ${withNote ? h`<label class="check" style="margin-top:10px;display:flex"><input type="checkbox" id="emSaveGreet" checked> לזכור את הפנייה (השם) ללקוח הזה גם במיילים הבאים</label>
          <label class="check" style="margin-top:6px;display:flex"><input type="checkbox" id="emSaveIntro"> לשמור את המשפט הפותח לכל הלקוחות (גם במיילים הבאים)</label>` : ""}
        ${template === "welcome" ? h`<p class="small muted" style="margin-top:8px">הקישור לבחירת סיסמה במייל האמיתי אישי, חתום ותקף לשבוע.</p>` : ""}`,
      foot: h`<button class="btn btn-primary" data-send>שליחה עכשיו</button>${Mailer.on() ? h`<button class="btn btn-outline" data-later aria-expanded="false">🕒 תזמון</button>` : ""}<button class="btn btn-ghost" data-close>ביטול</button>
        <div class="later" hidden>${Mailer.picker()}<button class="btn btn-primary" data-schedule>לתזמן את המייל</button></div>`,
      // closing the window in the middle of editing must not throw the changes away
      onClose: async function () {
        var ed = editor; editor = null;
        if (ed && ed.changed()) {
          var row = ed.values();
          if (await UI.confirm("השינויים עוד לא נשמרו", "לשמור את השינויים בסיכום?", "שמירה")) App.save("summaries", [row], { msg: "הסיכום נשמר" });
        }
      }
    });
    Mailer.bindPicker(m.el);
    if (m.$("[data-later]")) m.$("[data-later]").addEventListener("click", function () {
      var box = m.$(".later"); box.hidden = !box.hidden; this.setAttribute("aria-expanded", String(!box.hidden));
      if (!box.hidden) box.scrollIntoView({ block: "end" });
    });
    var frame = m.$("iframe"), introKey = template === "payment" ? "paymentIntro" : "accountIntro";
    var savedIntro = String(App.settings()[introKey] || "").trim();
    // the opening paragraph is edited in place inside the preview (no scripts run in the frame)
    function editEl(k) { try { return frame.contentDocument && frame.contentDocument.querySelector('[data-edit="' + k + '"]'); } catch (e) { return null; } }
    if (withNote) frame.addEventListener("load", function () {
      ["greeting", "intro"].forEach(function (k) {
        var el = editEl(k); if (!el) return;
        el.contentEditable = "true";
        el.setAttribute("title", "לחיצה לעריכה");
        el.style.outline = "2px dashed #c9a96e"; el.style.outlineOffset = "4px"; el.style.borderRadius = "6px"; el.style.cursor = "text";
      });
    });
    frame.srcdoc = r.html;
    function editVal(k) { var el = editEl(k); return el ? el.innerText.replace(/\n{3,}/g, "\n\n").trim() : ""; }
    function introVal() { return editVal("intro"); }
    var greetShown = null;
    frame.addEventListener("load", function () { if (greetShown === null) greetShown = editVal("greeting"); });
    var recBox = m.$("#emRec");
    // editing the summary in place of the preview; nothing is sent while it is open
    function editing(on) {
      m.$("#emEditor").hidden = m.$("#emEditActions").hidden = !on;
      frame.hidden = m.$("#emEdit").hidden = m.$(".modal-foot").hidden = on;
      if (m.$("#emPdf")) m.$("#emPdf").hidden = on;
      if (recBox) recBox.disabled = on;
      if (!on) { editor = null; UI.setHtml(m.$("#emEditor"), ""); }
    }
    if (psm) {
      m.$("#emEdit").addEventListener("click", function () {
        var s = C.byId(App.db.sessions, sessionId) || {}, day = s.date ? C.fmtDate(s.date) : "";
        editing(true);
        editor = DocEditor.mount(m.$("#emEditor"), psm, c.name, day ? "פגישה מתאריך " + day : "");
      });
      m.$("#emEditCancel").addEventListener("click", async function () {
        if (editor.changed() && !(await UI.confirm("ביטול העריכה", "לבטל את השינויים בלי לשמור?", "לבטל את השינויים", true))) return;
        editing(false);
      });
      m.$("#emEditSave").addEventListener("click", async function () {
        if (!editor.changed()) { editing(false); return; }
        var btns = UI.$$("#emEditSave,#emEditCancel", m.el);
        btns.forEach(function (b) { b.disabled = true; });
        var saved = await App.save("summaries", [editor.values()], { msg: "הסיכום נשמר" });
        btns.forEach(function (b) { b.disabled = false; });
        if (!saved) return;       // the page stays open with the text, to try again
        editing(false);
        if (waiting) UI.toast("יש מייל מתוזמן עם הנוסח הקודם. הוא לא יישלח - צריך לתזמן מחדש", true);
        await refresh();
      });
    }
    // the preview and the PDF again, from the saved summary; no sending until both are ready
    async function refresh() {
      var btns = UI.$$("[data-send],[data-schedule],#emEdit", m.el);
      btns.forEach(function (b) { b.disabled = true; });
      psm = (App.db.summaries || []).filter(function (x) { return x.sessionId === sessionId; })[0];
      var p = await App.call("previewEmail", { template: template, clientId: clientId, sessionId: sessionId, withRecording: recBox ? recBox.checked : undefined });
      var fresh = null;
      try { fresh = await makePdf(); } catch (e) {}
      if (!p.ok || !fresh) { m.close(); UI.toast("השינויים נשמרו, אבל התצוגה לא התעדכנה. אפשר לפתוח את המייל שוב", true); return; }
      frame.srcdoc = p.html; pdf = fresh;
      UI.setHtml(m.$("#emPdf"), pdfView(pdf));
      btns.forEach(function (b) { b.disabled = false; });
    }
    if (recBox) recBox.addEventListener("change", async function () {
      // the preview always shows the e-mail exactly as it will be sent
      var btns = UI.$$("[data-send],[data-schedule]", m.el), want = recBox.checked;
      recBox.disabled = true; btns.forEach(function (b) { b.disabled = true; });
      var p = await App.call("previewEmail", { template: template, clientId: clientId, sessionId: sessionId, withRecording: want });
      recBox.disabled = false; btns.forEach(function (b) { b.disabled = false; });
      if (p.ok) frame.srcdoc = p.html;
      else { recBox.checked = !want; UI.toast("לא ניתן לעדכן את המייל: " + Mailer.problem(p), true); }
    });
    m.$("[data-send]").addEventListener("click", function () { go(this, ""); });
    m.$("[data-schedule]").addEventListener("click", function () { var v = Mailer.chosen(m.el); if (v) go(this, v); });
    async function go(btn, sendAt) {
      btn.disabled = true;
      var txt = withNote ? introVal() : "", edited = txt && txt !== savedIntro;
      if (edited && m.$("#emSaveIntro").checked) App.setSetting(introKey, txt);
      var greet = withNote ? editVal("greeting") : "", greetEdited = greet && greet !== greetShown;
      if (greetEdited && m.$("#emSaveGreet").checked) App.save("clients", [{ id: clientId, greeting: greet }], { toast: false });
      var res = await App.call(sendAt ? "scheduleEmail" : "sendEmail", { template: template, clientId: clientId, sessionId: sessionId, intro: edited ? txt : "", greeting: greetEdited ? greet : "", pdf: pdf ? pdf.base64 : "", sendAt: sendAt, withRecording: recBox ? recBox.checked : undefined });
      if (!res.ok) { btn.disabled = false; UI.toast((sendAt ? "התזמון נכשל: " : "השליחה נכשלה: ") + Mailer.problem(res), true); return; }
      m.close();
      UI.toast(sendAt ? "המייל תוזמן ל" + UI.when(sendAt) : res.demo ? "במצב הדגמה המייל לא נשלח באמת" : "המייל נשלח ל-" + res.to);
      App.reload();
    }
  }
  Actions.email = function (t) { emailPreview(t.dataset.template, t.dataset.client, t.dataset.session); };
  // read only: works without an e-mail address, and has no way to send
  function summaryView(id) {
    var sm = C.byId(App.db.summaries, id); if (!sm) return;
    var s = C.byId(App.db.sessions, sm.sessionId) || {}, link = UI.safeUrl(sm.docUrl || sm.sourceUrl);
    var part = function (title, txt) { return txt ? h`<h4 class="small muted" style="margin-top:12px">${title}</h4><div class="pre">${raw(EmailTemplates.rich(txt))}</div>` : ""; };
    UI.modal({ title: "סיכום פגישה - " + App.clientName(sm.clientId) + " · " + C.fmtDate(s.date || sm.date), wide: true,
      body: h`${part("נקודות שעלו", sm.points)}${part("החלטות", sm.decisions)}${part("שיעורי בית", sm.homework)}${part("סיכום מלא", sm.text)}`,
      foot: h`${link ? h`<a class="btn btn-outline" href="${link}" target="_blank" rel="noopener">מסמך ב-Drive</a>` : ""}<button class="btn btn-ghost" data-close>סגירה</button>` });
  }
  Actions.emailPick = function (t) {
    var cid = t.dataset.client;
    var sums = (App.db.summaries || []).filter(function (s) { return s.clientId === cid; }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    var held = C.sessionsOf(App.db, cid).filter(function (s) { return s.status === "held"; }).reverse().slice(0, 8);
    var m = UI.modal({
      title: "סיכום פגישה - בחירת פגישה",
      body: h`<div class="alist">${held.length ? held.map(function (s) {
        var sm = sums.filter(function (x) { return x.sessionId === s.id; })[0];
        return h`<div class="aitem"><span class="who">${UI.when(s.date)}</span>${sm ? h`<span class="badge ${sm.sentAt ? "info" : "good"}">${sm.sentAt ? "נשלח" : "יש סיכום"}</span>` : h`<span class="badge">אין סיכום</span>`}
          <span class="acts">${sm ? h`<button class="btn btn-primary btn-xs" data-pick-view="${sm.id}">👁 תצוגה</button><button class="btn btn-outline btn-xs" data-pick-send="${s.id}">✉ שליחה</button>` : ""}<button class="btn btn-outline btn-xs" data-pick-edit="${s.id}">${sm ? "עריכה" : "כתיבת סיכום"}</button></span></div>`;
      }) : h`<div class="empty">אין פגישות שהתקיימו</div>`}</div>`
    });
    UI.$$("[data-pick-view]", m.el).forEach(function (b) { b.addEventListener("click", function () { summaryView(b.dataset.pickView); }); });
    UI.$$("[data-pick-send]", m.el).forEach(function (b) { b.addEventListener("click", function () { m.close(); emailPreview("summary", cid, b.dataset.pickSend); }); });
    UI.$$("[data-pick-edit]", m.el).forEach(function (b) { b.addEventListener("click", function () { m.close(); summaryForm(b.dataset.pickEdit); }); });
  };
})();

