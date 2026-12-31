/*
 * core.js - business logic shared by the admin app, the client portal and the
 * Google Apps Script backend (copied there by apps-script/build.sh).
 *
 * Pure functions only: no DOM, no network, no storage. Everything takes the
 * in-memory "db" object ({ clients: [...], sessions: [...], ... }) and returns
 * derived numbers, so the browser and the server always agree on balances.
 *
 * Contains NO personal data - real data lives only in the private Google Sheet.
 */
var Core = (function () {
  "use strict";

  // ---------------------------------------------------------------- labels
  var SESSION_STATUS = {
    planned: "מתוכננת",
    held: "התקיימה",
    cancel_ontime: "בוטלה בזמן",
    cancel_late: "בוטלה באיחור (חיוב מלא)",
    unassigned: "לא משויכת",
    ignored: "הוסתרה"
  };
  // Statuses that use up a package unit / create a charge.
  var CONSUMING = { held: true, cancel_late: true };

  var PAY_METHODS = {
    transfer: "העברה בנקאית",
    cash: "מזומן",
    credit: "כרטיס אשראי",
    check: "צ'ק",
    bit: "ביט / פייבוקס",
    other: "אחר"
  };

  var PRICING_MODELS = {
    single: "פגישה בודדת / לפי שעה",
    package: "סל פגישות / שעות",
    monthly: "ליווי חודשי קבוע"
  };

  var UNIT_TYPES = { session: "פגישות", hour: "שעות" };

  // Default price list (editable in Settings -> price list).
  var PACKAGE_PRESETS = [
    { name: "סל 5 שעות", units: 5, unitType: "hour", price: 1500 },
    { name: "סל 10 שעות", units: 10, unitType: "hour", price: 3000 },
    { name: "סל 5 פגישות", units: 5, unitType: "session", price: 1500 },
    { name: "סל 10 פגישות", units: 10, unitType: "session", price: 3000 }
  ];
  var SESSION_PRICES = [350, 300];

  var BUSINESS_EXPENSE_CATS = [
    "שכירות חדר / קליניקה",
    "קורסים והכשרות",
    "מנטורינג",
    "אינטרנט / שרת / אתר",
    "מבדקים (זילבר וכד')",
    "שיווק ופרסום",
    "עמלות הפניה",
    "שונות"
  ];

  // Family budget structure (mirrors the planning workbook's sections).
  var FAMILY_GROUPS = {
    income: "הכנסות",
    fixed: "הוצאות קבועות",
    current: "צריכה שוטפת",
    variable: "הוצאות משתנות",
    maaser: "מעשרות וצדקה",
    annual: "הוצאות שנתיות / מעגל השנה",
    debt: "החזרי חובות וחסכונות",
    unexpected: "לא צפויות",
    business: "💼 של העסק (לא נספר במשפחה)"
  };

  var DEFAULT_FAMILY_CATEGORIES = [
    ["משכורת - בעל", "income"], ["משכורת - אשה", "income"], ["קצבאות ביטוח לאומי", "income"],
    ["הכנסה מנכס", "income"], ["החזרי מס", "income"], ["הכנסות אחרות", "income"],
    ["שכר דירה / משכנתא", "fixed"], ["ארנונה", "fixed"], ["ועד בית", "fixed"], ["ביטוחים", "fixed"],
    ["בריאות", "fixed"], ["קופת חולים", "fixed"], ["שכר לימוד", "fixed"], ["מטפלת / מעונות", "fixed"],
    ["חוגים ושיעורים", "fixed"], ["לימודי הורים", "fixed"], ["מנויים", "fixed"], ["הו\"ק שונות", "fixed"],
    ["קניות מרוכזות - סופר", "current"], ["מכולת", "current"], ["פירות וירקות", "current"],
    ["בשר ודגים", "current"], ["אוכל בחוץ", "current"], ["דלק לרכב", "current"], ["נסיעות", "current"],
    ["ביגוד והנעלה", "current"], ["רכישות קטנות", "current"], ["שונות", "current"],
    ["חשמל", "variable"], ["מים", "variable"], ["גז", "variable"], ["תקשורת", "variable"],
    ["עמלות וריבית", "variable"],
    ["מעשר / חומש", "maaser"], ["צדקה", "maaser"],
    ["חגים ומועדים", "annual"], ["ביגוד עונתי", "annual"], ["רכב - טסט וביטוח", "annual"],
    ["תיקונים ותחזוקה", "annual"], ["אירועים ומתנות", "annual"], ["חופשה", "annual"],
    ["החזר הלוואות", "debt"], ["חסכונות והפרשות", "debt"],
    ["הוצאה לא צפויה", "unexpected"],
    ["לא מסווג", "unexpected"]
  ];

  // Vendor -> category starter rules (generic Israeli vendors, editable in the app).
  var DEFAULT_FAMILY_RULES = [
    ["רמי לוי", "קניות מרוכזות - סופר"], ["אושר עד", "קניות מרוכזות - סופר"],
    ["שופרסל", "קניות מרוכזות - סופר"], ["יוחננוף", "קניות מרוכזות - סופר"],
    ["ויקטורי", "קניות מרוכזות - סופר"], ["יש חסד", "קניות מרוכזות - סופר"],
    ["חצי חינם", "קניות מרוכזות - סופר"], ["קשת טעמים", "קניות מרוכזות - סופר"],
    ["דלק", "דלק לרכב"], ["פז ", "דלק לרכב"], ["סונול", "דלק לרכב"], ["דור אלון", "דלק לרכב"],
    ["ten ", "דלק לרכב"], ["חברת החשמל", "חשמל"], ["חשמל", "חשמל"], ["תאגיד", "מים"], ["מי ", "מים"],
    ["סופרגז", "גז"], ["אמישראגז", "גז"], ["פזגז", "גז"], ["בזק", "תקשורת"], ["פרטנר", "תקשורת"],
    ["סלקום", "תקשורת"], ["פלאפון", "תקשורת"], ["הוט ", "תקשורת"], ["גולן טלקום", "תקשורת"],
    ["ארנונה", "ארנונה"], ["עירית", "ארנונה"], ["עיריית", "ארנונה"], ["מכבי", "קופת חולים"],
    ["כללית", "קופת חולים"], ["מאוחדת", "קופת חולים"], ["לאומית", "קופת חולים"],
    ["סופר פארם", "בריאות"], ["ביטוח", "ביטוחים"], ["הראל", "ביטוחים"], ["מגדל", "ביטוחים"],
    ["כלל ", "ביטוחים"], ["הפניקס", "ביטוחים"], ["עמלה", "עמלות וריבית"], ["ריבית", "עמלות וריבית"],
    ["משכנתא", "שכר דירה / משכנתא"], ["הלוואה", "החזר הלוואות"], ["רב קו", "נסיעות"], ["מונית", "נסיעות"],
    ["גט ", "נסיעות"]
  ];

  // Generic defaults - the real account names are set in the app and kept in the private sheet.
  var ACCOUNTS = [
    "עו\"ש - בנק 1",
    "עו\"ש - בנק 2",
    "כרטיס אשראי 1",
    "כרטיס אשראי 2",
    "מזומן / אחר"
  ];

  var DEFAULT_SETTINGS = {
    coachName: "חיים מאיר ברויער",
    coachTitle: "מאמן אישי ועסקי",  // under the name on the letterhead
    coachPhone: "",                // contact line of the summaries (typed in the settings, never in the code)
    coachEmail: "",
    assistantName: "צפוני",       // the meeting assistant's name (can be changed in the settings)
    businessName: "חיים מאיר ברויער - ייעוץ וליווי",
    siteUrl: "https://chaimbreuer.co.il",
    bookingLink: "",               // link for "book another meeting" in e-mails (booking page / WhatsApp); empty = "reply to this e-mail"
    weeklySessionTarget: 15,
    monthlySessionTarget: "",      // empty => weekly * 4.33
    monthlyIncomeTarget: 16000,
    renewalThreshold: 1,
    calendarId: "primary",
    calendarKeyword: "",           // optional: only events whose title contains this are synced
    defaultSessionMinutes: 60,
    defaultRate: 350,
    locations: ["בית שמש", "בני ברק", "זום"],
    slotMinutes: 60,
    bookingDaysAhead: 45,
    availability: [],              // [{day:0-6, from:"09:00", to:"13:00", location:"בית שמש"}]
    reminderAfterDays: 10,
    autoReminders: false,
    autoMeetingReminders: false,   // e-mail to the client 24 hours before each planned meeting
    paymentFollowDays: 10,         // the owner is told when a payment request had no payment after this many days
    lostClientDays: 21,            // ...and when an active client had no meeting for this long and none is booked
    shareRecordingsWithClient: true,
    familyIncludeBusiness: true,   // business net profit flows into the family budget
    paymentIntro: "תודה על הדרך המשותפת שלנו! זו תזכורת קטנה על יתרה פתוחה לתשלום.",   // opening text of the payment reminder (editable)
    accountIntro: "להלן סיכום מצב החשבון שלך נכון להיום:",                               // opening text of the account statement (editable)
    portalInEmails: false,         // e-mails link to the client's personal area (off until it is opened to clients)
    packagePresets: "",            // price list: [{name, units, unitType, price}] (empty = defaults)
    sessionPrices: ""              // price list: single-session prices, e.g. [350, 300]
  };

  // ---------------------------------------------------------------- utils
  function uid(prefix) {
    var s = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    return (prefix || "") + s;
  }
  function num(v) {
    if (v === null || v === undefined || v === "") return 0;
    if (typeof v === "number") return isFinite(v) ? v : 0;
    var n = parseFloat(String(v).replace(/[₪,\s]/g, ""));
    return isFinite(n) ? n : 0;
  }
  function round2(n) { return Math.round(n * 100) / 100; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }

  // Dates are stored as local strings: "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm".
  function toDate(s) {
    if (!s) return null;
    if (s instanceof Date) return s;
    var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
  }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function ymdhm(d) { return ymd(d) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function monthKey(s) { return s ? String(s).slice(0, 7) : ""; }
  function thisMonth(now) { return ymd(now || new Date()).slice(0, 7); }
  function addMonths(mk, delta) {
    var y = +mk.slice(0, 4), m = +mk.slice(5, 7) - 1 + delta;
    var d = new Date(y, m, 1);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1);
  }
  function daysInMonth(mk) { return new Date(+mk.slice(0, 4), +mk.slice(5, 7), 0).getDate(); }
  function fmtDate(s) {
    var d = toDate(s); if (!d) return "";
    return pad(d.getDate()) + "." + pad(d.getMonth() + 1) + "." + d.getFullYear();
  }
  function fmtTime(s) {
    if (!s || String(s).length < 16) return "";
    return String(s).slice(11, 16);
  }
  function fmtMoney(n) {
    n = num(n);
    var neg = n < 0; n = Math.abs(Math.round(n));
    return (neg ? "-" : "") + "₪" + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  var HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
  var HE_DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  function monthLabel(mk) { return HE_MONTHS[+mk.slice(5, 7) - 1] + " " + mk.slice(0, 4); }

  // The recordings of one meeting for the client: { list: [{ id, fileId, url }], byHand }.
  // One that the owner added by hand in the summary (a file, or a link such as a Meet recording) comes in place of the system's own.
  function meetingRecordings(d, clientId, sessionId) {
    if (!sessionId) return { list: [], byHand: false };
    var hand = (d.summaries || []).filter(function (s) { return s.sessionId === sessionId && s.clientId === clientId && /^https?:\/\//i.test(String(s.recordingUrl || "")); })[0];
    if (hand) return { list: [{ id: "", fileId: hand.recordingFileId || "", url: hand.recordingUrl }], byHand: true };
    return { byHand: false, list: (d.recordings || []).filter(function (r) { return r.sessionId === sessionId && r.clientId === clientId && r.fileId && r.fileUrl; })
      .sort(function (a, b) { return String(a.startedAt).localeCompare(String(b.startedAt)) || num(a.part) - num(b.part); })
      .map(function (r) { return { id: r.id, fileId: r.fileId, url: r.fileUrl }; }) };
  }
  // Whether the recording goes out: what was ticked, and when nothing was said - only one that was added by hand.
  function wantsRecording(v, recs) { return recs.list.length > 0 && (v === undefined || v === null || v === "" ? recs.byHand : bool(v)); }
  function byId(list, id) {
    for (var i = 0; i < (list || []).length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function bool(v) { return v === true || v === "true" || v === "TRUE" || v === 1 || v === "1"; }

  function settingsOf(db) {
    var out = {}, k;
    for (k in DEFAULT_SETTINGS) out[k] = DEFAULT_SETTINGS[k];
    (db.settings || []).forEach(function (row) {
      if (!row || !row.id) return;
      var v = row.value;
      if (typeof v === "string" && /^[\[{]/.test(v)) { try { v = JSON.parse(v); } catch (e) {} }
      out[row.id] = v;
    });
    return out;
  }

  // The editable price list: packages and single-session prices.
  function priceList(st) {
    var pk = st.packagePresets, sp = st.sessionPrices;
    if (typeof pk === "string") { try { pk = JSON.parse(pk); } catch (e) { pk = null; } }
    if (typeof sp === "string") { try { sp = JSON.parse(sp); } catch (e) { sp = null; } }
    return {
      packages: Array.isArray(pk) && pk.length ? pk : PACKAGE_PRESETS,
      sessionPrices: Array.isArray(sp) && sp.length ? sp.map(num).filter(function (x) { return x > 0; }) : SESSION_PRICES
    };
  }
  // Business expense categories: the list saved in Settings, or the defaults.
  function businessCats(st) {
    var v = st && st.businessExpenseCats;
    if (typeof v === "string") { try { v = JSON.parse(v); } catch (e) { v = null; } }
    return Array.isArray(v) && v.length ? v.map(String).filter(Boolean) : BUSINESS_EXPENSE_CATS.slice();
  }
  function packageName(units, unitType) { return "סל " + units + " " + (unitType === "hour" ? "שעות" : "פגישות"); }
  // Price per session/hour after the client's fixed discount.
  function effectiveRate(client) { return Math.max(0, num(client && client.rate) - num(client && client.discount)); }

  function monthlySessionTarget(st) {
    if (st.monthlySessionTarget !== "" && st.monthlySessionTarget != null && num(st.monthlySessionTarget) > 0) {
      return Math.round(num(st.monthlySessionTarget));
    }
    return Math.round(num(st.weeklySessionTarget) * 4.33);
  }

  // ---------------------------------------------------------------- clients
  // Billing units a session consumes, in the client's own unit (session/hour).
  function sessionUnits(s, client) {
    if (s.units !== undefined && s.units !== null && s.units !== "") return num(s.units);
    if (client && client.unitType === "hour") return num(s.durationMin || 60) / 60;
    return 1;
  }

  function sessionsOf(db, clientId) {
    return (db.sessions || []).filter(function (s) { return s.clientId === clientId; })
      .sort(function (a, b) { return String(a.date || "").localeCompare(String(b.date || "")); });
  }

  /*
   * Full financial / usage picture for one client.
   * Consuming sessions fill the client's packages in purchase order; anything
   * beyond the packages is billed at the client's rate (or, on the monthly
   * model, as a monthly fee for each month with activity).
   */
  function clientAccount(db, clientId, now) {
    now = now || new Date();
    var nowStr = ymdhm(now);
    var client = byId(db.clients, clientId) || { id: clientId, name: "?" };
    var sessions = sessionsOf(db, clientId);
    // historyOnly: meetings imported from old records - they count as held, but are never billed and use no package
    var consumed = sessions.filter(function (s) { return CONSUMING[s.status] && !bool(s.historyOnly); });
    var packages = (db.packages || []).filter(function (p) { return p.clientId === clientId; })
      .sort(function (a, b) { return String(a.startDate || "").localeCompare(String(b.startDate || "")); })
      .map(function (p) {
        return { id: p.id, name: p.name, unitType: p.unitType || "session", units: num(p.units),
          price: Math.max(0, num(p.price) - num(p.discount)), listPrice: num(p.price), discount: num(p.discount),
          startDate: p.startDate, notes: p.notes, used: 0, remaining: num(p.units), sessions: [],
          // A package for a period: a fixed price that covers every meeting from startDate to
          // endDate, however many there were (its units are simply what was used).
          endDate: /^\d{4}-\d{2}-\d{2}/.test(p.endDate || "") ? String(p.endDate).slice(0, 10) : "" };
      });
    packages.forEach(function (p) { if (p.endDate) p.remaining = 1e9; });
    function inPeriod(p, day) { return !p.endDate || day <= p.endDate; }

    var overflowUnits = 0, pi = 0, overflowSessions = [], pricedSessions = [];
    var restOf = {};   // session id -> part (0..1) of a session left after the packages ran out
    consumed.forEach(function (s) {
      // A session with its own fixed price (e.g. history kept when two cards are merged)
      // is billed exactly that amount and does not use package units - unless a package
      // bought on or before that day still has room: then the package covers it.
      // A price typed by hand in the meeting form (priceManual) always wins.
      if (s.price !== undefined && s.price !== null && s.price !== "") {
        var day = String(s.date || "").slice(0, 10);
        var covered = !bool(s.priceManual) && day && packages.some(function (p) { return p.remaining > 0.0001 && p.startDate && String(p.startDate).slice(0, 10) <= day && inPeriod(p, day); });
        if (!covered) { pricedSessions.push(s); return; }
      }
      // Fill packages in order. A session bigger than what is left in a package (e.g. 1.5
      // hours with 1 hour left) takes the rest of it, and the remainder continues to the
      // next package - or, when there is none, is billed for exactly that part.
      var part = 1;   // share of this session still to be covered
      while (pi < packages.length && part > 0.0001) {
        var p = packages[pi];
        // a package bought later does not cover an earlier meeting - except the remainder of a
        // meeting that already started in the previous package: that continues into the next one
        if (part >= 0.9999 && String(p.startDate || "") > String(s.date || "").slice(0, 10)) break; // package starts later than this session - leave it unassigned (overflow) rather than skip past a package that will still apply to later sessions
        if (!inPeriod(p, String(s.date || "").slice(0, 10))) { pi++; continue; }   // its period is over (meetings are in date order)
        var full = p.unitType === "hour" ? num(s.durationMin || 60) / 60 : 1;
        if (s.units !== undefined && s.units !== "" && s.units !== null) full = num(s.units);   // units written on the meeting (e.g. 1.5) always count as written
        var need = full * part;
        if (p.remaining > 0.0001 && need > 0) {
          var take = Math.min(need, p.remaining);
          p.used = round2(p.used + take); p.remaining = round2(p.remaining - take);
          p.sessions.push(s.id);
          part = take >= need - 0.0001 ? 0 : part * (1 - take / need);
          if (part <= 0.0001) break;
        } else if (need <= 0) { part = 0; break; }
        pi++;
      }
      if (part > 0.0001) {
        if (part < 0.9999) restOf[s.id] = part;
        if (s.price !== undefined && s.price !== null && s.price !== "") pricedSessions.push(s);
        else { overflowUnits += sessionUnits(s, client) * part; overflowSessions.push(s); }
      }
    });

    // a period package is complete: its units are what it covered, nothing remains
    packages.forEach(function (p) { if (p.endDate) { p.units = round2(p.used); p.remaining = 0; } });

    var model = client.pricingModel || "single";
    var rate = effectiveRate(client);
    var discountNote = num(client.discount) > 0 ? " - כולל הנחה " + fmtMoney(client.discount) : "";
    var chargeLines = [], pendingMonth = null;
    packages.forEach(function (p) {
      chargeLines.push({ date: p.startDate, label: (p.name || "סל") + (p.endDate ? " - כל הפגישות עד " + fmtDate(p.endDate) : "") + (p.discount > 0 ? " (" + fmtMoney(p.listPrice) + " פחות הנחה " + fmtMoney(p.discount) + ")" : ""),
        amount: p.price, kind: "package", packageId: p.id });
    });
    if (model === "monthly") {
      var ov = monthlyOverrides(client);
      var curMk = thisMonth(now || new Date());
      monthlyMonths(client, overflowSessions, now).forEach(function (mk) {
        var special = ov[mk] !== undefined;
        // the running month is billed only once its amount is set (at the end of the month);
        // a month that has ended without a set amount is billed at the regular monthly fee
        if (mk === curMk && !special) { pendingMonth = { month: mk, fee: num(client.monthlyFee) }; return; }
        chargeLines.push({ date: mk + "-01", label: "ליווי חודשי - " + monthLabel(mk) + " (1-" + daysInMonth(mk) + " בחודש)" + (special && num(ov[mk]) !== num(client.monthlyFee) ? " - מחיר מיוחד" : ""),
          amount: special ? num(ov[mk]) : num(client.monthlyFee), kind: "monthly", month: mk });
      });
    } else {
      overflowSessions.forEach(function (s) {
        var u = round2(sessionUnits(s, client) * (restOf[s.id] || 1));
        chargeLines.push({ date: s.date, label: (s.status === "cancel_late" ? "ביטול באיחור" : "פגישה") +
          (u !== 1 ? " (" + round2(u) + " " + (client.unitType === "hour" ? "שעות" : "יח'") + ")" : "") +
          (restOf[s.id] ? " - היתרה שמעבר לסל" : "") + discountNote,
          amount: round2(u * rate), kind: "session", sessionId: s.id });
      });
    }
    pricedSessions.forEach(function (s) {
      var share = restOf[s.id] || 1;
      chargeLines.push({ date: s.date, label: (s.status === "cancel_late" ? "ביטול באיחור" : "פגישה") + " (מחיר קבוע" + (share < 1 ? " - היתרה שמעבר לסל" : "") + ")",
        amount: round2(num(s.price) * share), kind: "session", sessionId: s.id });
    });
    (db.charges || []).forEach(function (c) {
      if (c.clientId === clientId) chargeLines.push({ date: c.date, label: c.reason || "תשלום חד-פעמי", amount: num(c.amount), kind: "oneoff", id: c.id });
    });
    chargeLines.sort(function (a, b) { return String(a.date || "").localeCompare(String(b.date || "")); });

    var payments = (db.payments || []).filter(function (p) { return p.clientId === clientId; })
      .sort(function (a, b) { return String(a.date || "").localeCompare(String(b.date || "")); });

    var totalCharges = round2(chargeLines.reduce(function (s, c) { return s + c.amount; }, 0));
    var totalPaid = round2(payments.reduce(function (s, p) { return s + num(p.amount); }, 0));

    // Payments cover the charges in date order, so each package knows how much of it is paid.
    var pool = totalPaid, paidByPkg = {};
    chargeLines.forEach(function (l) {
      if (l.amount <= 0) { pool += -l.amount; return; }
      var take = Math.max(0, Math.min(pool, l.amount)); pool -= take;
      if (l.packageId) paidByPkg[l.packageId] = round2(take);
    });
    // The package as a credit: its price spread over its units.
    packages.forEach(function (p) {
      var per = p.units > 0 ? p.price / p.units : 0;
      p.unitValue = round2(per);
      p.valueUsed = round2(per * p.used);
      p.credit = round2(per * p.remaining);
      p.paid = paidByPkg[p.id] || 0;
      p.unpaid = round2(Math.max(0, p.price - p.paid));
    });

    var unitsPurchased = packages.reduce(function (s, p) { return s + p.units; }, 0);
    var unitsUsedInPkgs = packages.reduce(function (s, p) { return s + p.used; }, 0);
    var activePackage = null;
    for (var i = 0; i < packages.length; i++) { if (packages[i].remaining > 0.0001) { activePackage = packages[i]; break; } }
    var lastPkg = packages.length ? packages[packages.length - 1] : null;
    var currentPkg = activePackage || lastPkg;
    var remaining = round2(packages.reduce(function (s, p) { return s + p.remaining; }, 0));

    var st = settingsOf(db);
    var threshold = num(st.renewalThreshold) || 1;
    var renewal = packages.length > 0 && client.status !== "inactive" && (
      remaining <= threshold || (currentPkg && currentPkg.unitType === "hour" && remaining <= 0)
    );

    var upcoming = sessions.filter(function (s) { return s.status === "planned" && String(s.date) >= nowStr; });
    var awaiting = sessions.filter(function (s) { return s.status === "planned" && s.date && String(s.date) < nowStr; });
    var held = sessions.filter(function (s) { return s.status === "held"; });
    var hoursTotal = round2(held.reduce(function (s, x) { return s + num(x.durationMin || 60) / 60; }, 0));

    return {
      client: client,
      model: model,
      sessions: sessions,
      consumedCount: consumed.length,
      consumedUnits: round2(consumed.reduce(function (s, x) { return s + sessionUnits(x, client); }, 0)),
      heldCount: held.length,
      hoursTotal: hoursTotal,
      packages: packages,
      currentPackage: currentPkg,
      unitsPurchased: round2(unitsPurchased),
      unitsUsed: round2(unitsUsedInPkgs),
      unitsRemaining: remaining,
      overflowUnits: round2(overflowUnits),
      chargeLines: chargeLines,
      payments: payments,
      totalCharges: totalCharges,
      totalPaid: totalPaid,
      balance: round2(totalCharges - totalPaid),   // > 0 => client owes
      renewalAlert: false,          // package-renewal reminders turned off (renewals are entered by hand)
      nearRenewal: !!renewal,
      nextSession: upcoming[0] || null,
      pendingMonth: pendingMonth,
      upcoming: upcoming,
      awaiting: awaiting,
      lastHeld: held.length ? held[held.length - 1] : null
    };
  }

  /*
   * Months billed on the monthly model: a fixed fee for every calendar month (the 1st
   * to the last day) from the start month to the end month, or to the current month
   * while the accompaniment is ongoing. Without a start month, it starts at the first
   * meeting. A meeting outside that period still counts its own month.
   */
  // Price set for a specific month of the monthly accompaniment: { "2026-10": 800, ... }
  function monthlyOverrides(client) {
    var v = client && client.monthlyOverrides;
    if (typeof v === "string") { try { v = JSON.parse(v); } catch (e) { v = null; } }
    return v && typeof v === "object" ? v : {};
  }
  function monthlyMonths(client, sessions, now) {
    var months = {};
    (sessions || []).forEach(function (s) { if (s.date) months[monthKey(s.date)] = true; });
    var first = Object.keys(months).sort()[0] || "";
    var start = /^\d{4}-\d{2}/.test(client.monthlyStart || "") ? String(client.monthlyStart).slice(0, 7) : first;
    var end = thisMonth(now || new Date());
    if (/^\d{4}-\d{2}/.test(client.monthlyEnd || "") && String(client.monthlyEnd).slice(0, 7) < end) end = String(client.monthlyEnd).slice(0, 7);
    // an inactive client with no end month set is not charged after the last meeting
    if (client.status === "inactive" && !client.monthlyEnd) { var last = Object.keys(months).sort().pop() || start; if (last < end) end = last; }
    if (start) for (var mk = start, guard = 0; mk <= end && guard < 600; mk = addMonths(mk, 1), guard++) months[mk] = true;
    return Object.keys(months).sort();
  }

  function allAccounts(db, now) {
    return (db.clients || []).map(function (c) { return clientAccount(db, c.id, now); });
  }

  // ---------------------------------------------------------------- business P&L
  function expensesForMonth(db, mk) {
    var out = [];
    (db.expenses || []).forEach(function (e) {
      var start = monthKey(e.date);
      if (!start) return;
      if (e.recurring === "monthly") {
        var end = e.endDate ? monthKey(e.endDate) : "9999-12";
        if (mk >= start && mk <= end) out.push({ id: e.id, category: e.category, amount: num(e.amount), notes: e.notes, recurring: true, kind: e.kind || "", method: e.method || "" });
      } else if (e.recurring === "yearly") {
        if (mk.slice(5) === start.slice(5) && mk >= start && (!e.endDate || mk <= monthKey(e.endDate))) {
          out.push({ id: e.id, category: e.category, amount: num(e.amount), notes: e.notes, recurring: true, kind: e.kind || "", method: e.method || "" });
        }
      } else if (start === mk) {
        out.push({ id: e.id, category: e.category, amount: num(e.amount), notes: e.notes, recurring: false, date: e.date, kind: e.kind || "", method: e.method || "" });
      }
    });
    // Business expenses paid from a family bank account / credit card ("💼 לעסק" in the family module)
    var bizNames = bizCategoryNames(db);
    (db.family_tx || []).forEach(function (t) {
      if (!isBusinessTx(t, bizNames) || bool(t.excluded) || monthKey(t.date) !== mk || t.type === "income") return;
      out.push({ id: t.id, category: bool(t.business) ? (t.businessCategory || "שונות") : t.category, amount: num(t.amount), notes: t.description + (t.account ? " · " + t.account : ""),
        recurring: false, date: t.date, fromFamily: true, ownNotes: t.notes || "" });
    });
    return out;
  }

  function businessMonth(db, mk) {
    var sessions = (db.sessions || []).filter(function (s) { return s.clientId && monthKey(s.date) === mk; });
    var held = sessions.filter(function (s) { return s.status === "held"; });
    var late = sessions.filter(function (s) { return s.status === "cancel_late"; });
    var planned = sessions.filter(function (s) { return s.status === "planned"; });
    var pays = (db.payments || []).filter(function (p) { return monthKey(p.date) === mk; });
    var collected = round2(pays.reduce(function (s, p) { return s + num(p.amount); }, 0));
    // rows marked kind "income" are other business income (e.g. renting out the office)
    var all = expensesForMonth(db, mk);
    var others = all.filter(function (e) { return e.kind === "income"; });
    var exps = all.filter(function (e) { return e.kind !== "income"; });
    var otherIncome = round2(others.reduce(function (s, e) { return s + e.amount; }, 0));
    var expByCat = {};
    exps.forEach(function (e) { expByCat[e.category || "שונות"] = round2((expByCat[e.category || "שונות"] || 0) + e.amount); });
    var expTotal = round2(exps.reduce(function (s, e) { return s + e.amount; }, 0));
    return {
      month: mk,
      heldCount: held.length,
      heldHours: round2(held.reduce(function (s, x) { return s + num(x.durationMin || 60) / 60; }, 0)),
      lateCancelCount: late.length,
      plannedCount: planned.length,
      collected: collected,
      payments: pays,
      expenses: exps,
      expensesByCategory: expByCat,
      expenseTotal: expTotal,
      otherIncome: otherIncome,        // business income that is not from clients
      otherIncomes: others,
      income: round2(collected + otherIncome),
      net: round2(collected + otherIncome - expTotal)
    };
  }

  function kpi(db, now) {
    now = now || new Date();
    var st = settingsOf(db);
    var mk = thisMonth(now);
    var bm = businessMonth(db, mk);
    var sessTarget = monthlySessionTarget(st);
    var incTarget = num(st.monthlyIncomeTarget);
    var dim = daysInMonth(mk);
    var elapsed = now.getDate() / dim;
    var expectedSess = sessTarget * elapsed;
    var pctSess = sessTarget ? bm.heldCount / sessTarget : 0;
    // the income goal counts what was collected this month (expenses are not deducted here)
    var pctInc = incTarget ? bm.collected / incTarget : 0;
    function pace(actual, expected, target) {
      if (target && actual >= target) return "done";
      if (actual >= expected) return "good";
      if (actual >= expected * 0.8) return "warn";
      return "behind";
    }
    // weekly
    var dow = now.getDay();
    var weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow);
    var weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7);
    var ws = ymd(weekStart), we = ymd(weekEnd);
    var weekSessions = (db.sessions || []).filter(function (s) { return s.clientId && s.date && s.date >= ws && s.date < we; });
    var weeklyTargetNum = num(st.weeklySessionTarget);
    var weekElapsed = Math.min(1, Math.max(0, (now - weekStart) / (weekEnd - weekStart)));
    var expectedWeek = weeklyTargetNum * weekElapsed;
    // A 2-hour meeting counts as 2 meetings; a late (charged) cancellation still
    // counts as scheduled, same as a held one - only a free on-time cancellation doesn't.
    function weekWeight(s) { return num(s.durationMin || 60) / 60; }
    function weekSum(status) { return round2(weekSessions.filter(function (s) { return s.status === status; }).reduce(function (sum, s) { return sum + weekWeight(s); }, 0)); }
    var weekHeldW = weekSum("held");
    var weekCancelLateW = weekSum("cancel_late");
    var weekPlannedW = weekSum("planned");
    var weekScheduled = round2(weekHeldW + weekCancelLateW + weekPlannedW);
    return {
      month: mk,
      bm: bm,
      sessionTarget: sessTarget,
      weeklyTarget: weeklyTargetNum,
      sessionsHeld: bm.heldCount,
      sessionsLeft: Math.max(0, sessTarget - bm.heldCount),
      sessionsPct: pctSess,
      sessionsPace: pace(bm.heldCount, expectedSess, sessTarget),
      expectedSessionsByNow: Math.round(expectedSess),
      incomeTarget: incTarget,
      incomeNet: bm.net,
      incomeCollected: bm.collected,
      incomeLeft: Math.max(0, incTarget - bm.collected),
      incomePct: pctInc,
      incomePace: pace(bm.collected, incTarget * elapsed, incTarget),
      weekScheduled: weekScheduled,
      weekHeld: weekHeldW,
      weekCancelLate: weekCancelLateW,
      weekPlanned: weekPlannedW,
      weekLeft: Math.max(0, weeklyTargetNum - weekScheduled),
      weeklyPct: weeklyTargetNum ? weekScheduled / weeklyTargetNum : 0,
      weeklyPace: pace(weekScheduled, expectedWeek, weeklyTargetNum),
      expectedWeekByNow: Math.round(expectedWeek),
      daysLeft: dim - now.getDate()
    };
  }

  // ---------------------------------------------------------------- family
  // The text must start a word: "מי " matches "מי כרמל" but not "דמי כרטיס" or "לאומי חד".
  function wordMatch(d, p) {
    var i = d.indexOf(p);
    while (i !== -1) {
      if (i === 0 || !/[א-תa-z0-9]/i.test(d.charAt(i - 1))) return true;
      i = d.indexOf(p, i + 1);
    }
    return false;
  }
  // Built-in hints, used after the user's own rules (they never override them).
  var BUILTIN_RULES = [
    ["ביטוח לאומי", "קצבאות ביטוח לאומי"], ["בטוח לאומי", "קצבאות ביטוח לאומי"], ["קצבת ילדים", "קצבאות ביטוח לאומי"],
    ["עמלת", "עמלות וריבית"], ["דמי כרטיס", "עמלות וריבית"], ["הלואה", "החזר הלוואות"], ["הלוואה", "החזר הלוואות"],
    ["משכנתא", "שכר דירה / משכנתא"], ["גמל", "חסכונות והפרשות"]
  ].map(function (r) { return { pattern: r[0], category: r[1], priority: "0" }; });   // same level as the starter rules: the more specific text wins
  function bestRule(desc, rules, known) {
    var d = String(desc || "").toLowerCase(), best = null;
    var builtin = known ? BUILTIN_RULES.filter(function (r) { return known.indexOf(r.category) !== -1; }) : BUILTIN_RULES;
    (rules || []).concat(builtin).forEach(function (r) {
      var p = String(r.pattern || "").toLowerCase();
      if (!p || !wordMatch(d, p)) return;
      if (!best || num(r.priority) > num(best.priority) || (num(r.priority) === num(best.priority) && p.length > String(best.pattern).length)) best = r;
    });
    return best;
  }
  function categorize(desc, rules) {
    var r = bestRule(desc, rules);
    return r && !bool(r.business) ? r.category : "לא מסווג";
  }
  // Credit-card exports (e.g. Cal) carry a merchant branch ("ענף") - a good default category.
  var BRANCH_CATEGORY = {
    "מזון ומשקאות": "מכולת", "מזון מהיר": "אוכל בחוץ", "מסעדות": "אוכל בחוץ", "פנאי בילוי": "שונות",
    "אופנה": "ביגוד והנעלה", "רפואה ובריאות": "בריאות", "עמותות ותרומות": "צדקה", "תקשורת ומחשבים": "תקשורת",
    "רכב ותחבורה": "נסיעות", "תיירות": "נסיעות", "אנרגיה": "דלק לרכב", "ריהוט ובית": "רכישות קטנות",
    "ציוד ומשרד": "רכישות קטנות", "תעשיה ומכירות": "רכישות קטנות", "ביטוח ופיננסים": "ביטוחים", "חינוך": "שכר לימוד",
    "מוסדות": "הו\"ק שונות", "שונות": "שונות"
  };
  /*
   * Classify one transaction: { category, business, businessCategory }.
   * A matching rule wins (personal rules first, then the most specific text); a rule marked
   * "business" sends the expense to the business. Otherwise the card's branch decides.
   */
  // known (optional): the family's current category names - only those may be chosen,
  // so a deleted category never comes back through an old rule or a built-in hint.
  function classify(desc, rules, branch, known) {
    var ok = function (name) { return !known || known.indexOf(name) !== -1; };
    var r = bestRule(desc, (rules || []).filter(function (x) { return bool(x.business) || ok(x.category); }), known);
    if (r && bool(r.business)) return { category: "לא מסווג", business: true, businessCategory: r.category };
    if (r) return { category: r.category, business: false };
    var b = BRANCH_CATEGORY[String(branch || "").trim()];
    return { category: b && ok(b) ? b : "לא מסווג", business: false };
  }
  // A credit-card bill in the bank statement: its details come from the card's own statement,
  // so counting it too would count every purchase twice.
  var CARD_BILL = /(דיינרס|כרטיסי אשראי|ישראכרט|לאומי קארד|מקס איט|אמריקן אקספרס|כאל\b|ויזה כ\.?א\.?ל|^max\b)/i;
  function isCardBill(desc) { return CARD_BILL.test(String(desc || "")); }

  function bizCategoryNames(db) {
    var m = {};
    (db.family_categories || []).forEach(function (c) { if (c.group === "business") m[c.name] = true; });
    return m;
  }
  function isBusinessTx(t, bizNames) { return bool(t.business) || !!(bizNames && bizNames[t.category]); }
  function familyCategoryMap(db) {
    var m = {};
    (db.family_categories || []).forEach(function (c) { m[c.name] = c; });
    return m;
  }

  function familyMonth(db, mk) {
    var cats = familyCategoryMap(db);
    var monthTx = (db.family_tx || []).filter(function (t) { return monthKey(t.date) === mk && !bool(t.excluded); });
    var bizNames = bizCategoryNames(db);
    var bizTx = monthTx.filter(function (t) { return isBusinessTx(t, bizNames) && t.type !== "income"; });
    var bizIn = monthTx.filter(function (t) { return bool(t.business) && t.type === "income"; });   // client payments deposited - already in the business income
    var tx = monthTx.filter(function (t) { return !isBusinessTx(t, bizNames); });
    var bm = businessMonth(db, mk);
    var byCat = {};
    var income = 0, expense = 0;
    tx.forEach(function (t) {
      var amt = num(t.amount);
      var cat = t.category || "לא מסווג";
      var isIncome = t.type === "income";
      var group = cats[cat] && cats[cat].group;
      // money back on an expense (a returned purchase): put in an expense category, it lowers that expense
      var refund = isIncome && cat !== "לא מסווג" && group && group !== "income" && group !== "business";
      // money going out, put in an income category (e.g. returning money received): it lowers that income
      var giveBack = !isIncome && group === "income";
      if (refund) expense -= amt; else if (giveBack) income -= amt; else if (isIncome) income += amt; else expense += amt;
      if (!byCat[cat]) byCat[cat] = { category: cat, group: group || (isIncome ? "income" : "unexpected"), actual: 0, count: 0, refunds: 0, budget: cats[cat] ? num(cats[cat].budget) : 0 };
      byCat[cat].actual = round2(byCat[cat].actual + (refund || giveBack ? -amt : amt));
      if (giveBack) byCat[cat].deductions = round2((byCat[cat].deductions || 0) + amt);
      if (refund) byCat[cat].refunds = round2((byCat[cat].refunds || 0) + amt);
      byCat[cat].count++;
    });
    // budgeted categories with no transactions still appear
    (db.family_categories || []).forEach(function (c) {
      if (num(c.budget) > 0 && !byCat[c.name]) byCat[c.name] = { category: c.name, group: c.group, actual: 0, count: 0, budget: num(c.budget) };
    });
    var rows = Object.keys(byCat).map(function (k) {
      var r = byCat[k];
      r.over = r.group !== "income" && r.budget > 0 && r.actual > r.budget;
      r.pct = r.budget > 0 ? r.actual / r.budget : 0;
      return r;
    });
    var businessNet = bool(settingsOf(db).familyIncludeBusiness) ? bm.net : 0;
    var totalIncome = round2(income + businessNet);
    return {
      month: mk,
      tx: tx,
      categories: rows,
      businessNet: businessNet,
      business: bm,
      otherIncome: round2(income),
      totalIncome: totalIncome,
      totalExpense: round2(expense),
      balance: round2(totalIncome - expense),
      overBudget: rows.filter(function (r) { return r.over; }),
      uncategorized: tx.filter(function (t) { return !t.category || t.category === "לא מסווג"; }).length,
      businessPaid: round2(bizTx.reduce(function (s2, t) { return s2 + num(t.amount); }, 0)),   // business costs paid from family accounts
      businessPaidCount: bizTx.length,
      businessDeposits: round2(bizIn.reduce(function (s2, t) { return s2 + num(t.amount); }, 0)),
      businessDepositsCount: bizIn.length
    };
  }

  /*
   * Bank deposits that are client payments already recorded in the business: same amount,
   * within `days` days. Each payment is matched once (also against deposits matched before).
   * Returns { txIndex: payment }.
   */
  function matchClientPayments(db, txs, days) {
    days = days || 7;
    var used = {};
    (db.family_tx || []).forEach(function (t) { if (t.paymentId) used[t.paymentId] = true; });
    var out = {};
    (txs || []).forEach(function (t, i) {
      if (t.type !== "income" || bool(t.business) || bool(t.excluded) || t.paymentId) return;
      var td = toDate(t.date); if (!td) return;
      var best = null, bestScore = 1e9;
      var desc = String(t.description || "");
      (db.payments || []).forEach(function (p) {
        if (used[p.id] || Math.abs(num(p.amount) - num(t.amount)) > 0.009) return;
        var pd = toDate(p.date); if (!pd) return;
        var gap = Math.abs(td - pd) / 864e5;
        if (gap > days) return;
        // the client's name in the bank description ("זיכוי ממרכנתיל מהולצמן...") makes it the best candidate
        var c = byId(db.clients, p.clientId);
        var named = c && nameTokens(c.name).some(function (w) { return w.length >= 3 && desc.indexOf(w) !== -1; });
        var score = gap - (named ? 100 : 0);
        if (score < bestScore) { best = p; bestScore = score; }
      });
      if (best) { used[best.id] = true; out[i] = best; }
    });
    return out;
  }

  /*
   * Transfers between the family's own accounts: money out of one account and the same
   * amount into another account within `days` days. Both sides are neither income nor
   * expense. txs: new transactions (with .account); returns { txIndex: existingTx | {i} }.
   */
  function matchTransfers(db, txs, days) {
    days = days || 3;
    var out = {}, taken = {};
    function near(a, b) { var x = toDate(a.date), y = toDate(b.date); return x && y && Math.abs(x - y) / 864e5 <= days; }
    function pair(a, b) {
      return a.account && b.account && a.account !== b.account && a.type !== b.type &&
        Math.abs(num(a.amount) - num(b.amount)) < 0.01 && near(a, b) && !bool(b.business);
    }
    (txs || []).forEach(function (t, i) {
      if (out[i] || bool(t.business)) return;
      var hit = null;
      (db.family_tx || []).some(function (e) { if (!taken[e.id] && !bool(e.excluded) && pair(t, e)) { hit = e; return true; } return false; });
      if (hit) { taken[hit.id] = true; out[i] = hit; return; }
      for (var j = i + 1; j < txs.length; j++) if (!out[j] && pair(t, txs[j])) { out[i] = { i: j }; out[j] = { i: i }; return; }
    });
    return out;
  }

  function loansSummary(db) {
    var loans = db.loans || [];
    var monthly = 0, balance = 0;
    loans.forEach(function (l) { monthly += num(l.monthlyPayment); balance += num(l.balance); });
    return { loans: loans, monthlyTotal: round2(monthly), balanceTotal: round2(balance) };
  }

  function txFingerprint(t) {
    var amt = t.originalAmount !== undefined && t.originalAmount !== "" ? t.originalAmount : t.amount;
    return [t.account || "", t.date || "", String(t.description || "").replace(/\s+/g, " ").trim(), round2(num(amt)), t.type || ""].join("|");
  }

  // ---------------------------------------------------------------- booking
  function hmToMin(hm) { var p = String(hm || "0:0").split(":"); return (+p[0]) * 60 + (+p[1] || 0); }
  function minToHm(m) { return pad(Math.floor(m / 60)) + ":" + pad(m % 60); }

  /*
   * Free slots between fromDate (Date) and N days ahead.
   * busy: [{start:"YYYY-MM-DDTHH:mm", end:"..."}] (calendar events + planned sessions)
   */
  function freeSlots(st, busy, fromDate, days) {
    var avail = st.availability || [];
    if (typeof avail === "string") { try { avail = JSON.parse(avail); } catch (e) { avail = []; } }
    var slotMin = num(st.slotMinutes) || 60;
    var out = [];
    var nowStr = ymdhm(fromDate);
    for (var i = 0; i <= days; i++) {
      var d = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate() + i);
      var dow = d.getDay();
      var dayStr = ymd(d);
      avail.forEach(function (w) {
        if (+w.day !== dow) return;
        var a = hmToMin(w.from), b = hmToMin(w.to);
        for (var t = a; t + slotMin <= b; t += slotMin) {
          var start = dayStr + "T" + minToHm(t), end = dayStr + "T" + minToHm(t + slotMin);
          if (start <= nowStr) continue;
          var clash = busy.some(function (x) { return x.start < end && x.end > start; });
          if (!clash) out.push({ start: start, end: end, location: w.location || "" });
        }
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- portal view
  // Only what the client is allowed to see. Never includes notes, other clients,
  // business totals or unshared summaries.
  function portalView(db, clientId, now) {
    var acc = clientAccount(db, clientId, now);
    var c = acc.client;
    var st = settingsOf(db);
    var summaries = (db.summaries || []).filter(function (s) { return s.clientId === clientId && bool(s.shared); });
    var sumBySession = {};
    summaries.forEach(function (s) { sumBySession[s.sessionId] = s; });
    var tasks = (db.tasks || []).filter(function (t) { return t.clientId === clientId && bool(t.shared); });
    function pub(s) {
      var sm = sumBySession[s.id];
      return {
        id: s.id, date: s.date, durationMin: num(s.durationMin || 60), location: s.location || "", status: s.status,
        statusLabel: SESSION_STATUS[s.status] || "",
        summary: sm ? { points: sm.points || "", decisions: sm.decisions || "", homework: sm.homework || "",
          text: sm.text || "", recordingUrl: sm.recordingUrl || "" } : null
      };
    }
    var visible = acc.sessions.filter(function (s) { return s.status !== "ignored" && s.status !== "unassigned"; });
    var pkg = acc.currentPackage;
    return {
      client: { name: c.name, firstName: String(c.name || "").trim().split(/\s+/).slice(-1)[0], email: c.email || "", phone: c.phone || "",
        processName: c.processName || (acc.model === "package" ? "תהליך ליווי (סל)" : "תהליך ליווי") },
      coachName: st.coachName,
      progress: {
        model: acc.model,
        packageName: pkg ? pkg.name : "",
        unitType: pkg ? pkg.unitType : (c.unitType || "session"),
        purchased: pkg ? pkg.units : 0,
        used: pkg ? pkg.used : 0,
        remaining: pkg ? pkg.remaining : 0,
        price: pkg ? pkg.price : 0,
        paid: pkg ? pkg.paid : 0,
        valueUsed: pkg ? pkg.valueUsed : 0,
        credit: pkg ? pkg.credit : 0,
        heldCount: acc.heldCount,
        hoursTotal: acc.hoursTotal
      },
      finance: { total: acc.totalCharges, paid: acc.totalPaid, balance: acc.balance },
      nextSession: acc.nextSession ? pub(acc.nextSession) : null,
      planned: visible.filter(function (s) { return s.status === "planned"; }).map(pub),
      past: visible.filter(function (s) { return s.status !== "planned"; }).reverse().map(pub),
      tasks: tasks.map(function (t) { return { id: t.id, text: t.text, done: bool(t.done), dueDate: t.dueDate || "" }; }),
      locations: st.locations
    };
  }

  // ---------------------------------------------------------------- misc
  function nameTokens(name) {
    // "בני ברק" in a card name only tells two clients apart - calendar titles rarely include it
    return String(name || "").replace(/בני[ -]ברק/g, " ").replace(/[-–(),.'"]/g, " ").split(/\s+/)
      .filter(function (w) { return w.length >= 2 && ["זוגי", "בחור", "הרצאה"].indexOf(w) === -1; });
  }
  // Hebrew spelling variants count as the same word: "וורצברגר" = "ורצברגר", "יי" = "י".
  function normWord(w) {
    return String(w || "").replace(/[\u0591-\u05C7"'׳״]/g, "").replace(/וו/g, "ו").replace(/יי/g, "י").toLowerCase();
  }
  function titleWords(t) {
    return String(t || "").replace(/[-–(),.:;!?\/\\|]/g, " ").split(/\s+/).filter(Boolean).map(normWord);
  }
  /*
   * Match a calendar event title to a client: every word of the client's name must
   * appear as a whole word in the title (so "לוי" does not match inside "וואלוי"),
   * or the client's own calendar keyword appears. If two clients match equally
   * well, nobody is chosen - the event waits for a manual pick.
   */
  function matchClient(clients, title) {
    var t = String(title || ""), words = titleWords(t);
    var best = null, bestScore = 0, tie = false;
    (clients || []).forEach(function (c) {
      if (c.status === "inactive") return;
      var score = 0;
      if (c.calendarKeyword && t.indexOf(c.calendarKeyword) !== -1) score = 1000 + String(c.calendarKeyword).length;
      else {
        var toks = nameTokens(c.name).map(normWord);
        if (!toks.length) return;
        var all = toks.every(function (w) { return words.indexOf(w) !== -1; });
        if (!all) return;
        score = toks.length * 100 + toks.join("").length;
      }
      if (score > bestScore) { best = c; bestScore = score; tie = false; }
      else if (score === bestScore && best && best.id !== c.id) tie = true;
    });
    return tie ? null : best;
  }

  // ---------------------------------------------------------------- Hebrew date
  // Gregorian -> Hebrew calendar (arithmetic, after "Calendrical Calculations"), so the
  // server can print Hebrew dates too, without depending on Intl calendar support.
  var HEB_EPOCH = -1373427;
  function mod(a, b) { return a - b * Math.floor(a / b); }
  function hebLeap(y) { return mod(7 * y + 1, 19) < 7; }
  function hebElapsed(y) {
    var months = Math.floor((235 * y - 234) / 19), parts = 12084 + 13753 * months;
    var days = 29 * months + Math.floor(parts / 25920);
    return mod(3 * (days + 1), 7) < 3 ? days + 1 : days;
  }
  function hebNewYear(y) {
    var a = hebElapsed(y - 1), b = hebElapsed(y), c = hebElapsed(y + 1);
    return HEB_EPOCH + b + (c - b === 356 ? 2 : b - a === 382 ? 1 : 0);
  }
  function hebYearDays(y) { return hebNewYear(y + 1) - hebNewYear(y); }
  function hebMonthDays(m, y) {
    if (m === 2 || m === 4 || m === 6 || m === 10 || m === 13) return 29;
    if (m === 12 && !hebLeap(y)) return 29;
    var n = hebYearDays(y) % 10;   // 3 = deficient, 4 = regular, 5 = complete (353/354/355, 383/384/385)
    if (m === 8 && n !== 5) return 29;
    if (m === 9 && n === 3) return 29;
    return 30;
  }
  function fixedFromGreg(y, m, d) {
    var leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return 365 * (y - 1) + Math.floor((y - 1) / 4) - Math.floor((y - 1) / 100) + Math.floor((y - 1) / 400) +
      Math.floor((367 * m - 362) / 12) + (m <= 2 ? 0 : leap ? -1 : -2) + d;
  }
  function fixedFromHeb(y, m, d) {
    var last = hebLeap(y) ? 13 : 12, sum = 0, k;
    if (m < 7) { for (k = 7; k <= last; k++) sum += hebMonthDays(k, y); for (k = 1; k < m; k++) sum += hebMonthDays(k, y); }
    else for (k = 7; k < m; k++) sum += hebMonthDays(k, y);
    return hebNewYear(y) + sum + d - 1;
  }
  var HEB_MONTHS = { 1: "ניסן", 2: "אייר", 3: "סיון", 4: "תמוז", 5: "אב", 6: "אלול", 7: "תשרי", 8: "חשון", 9: "כסלו", 10: "טבת", 11: "שבט", 12: "אדר", 13: "אדר ב׳" };
  function gematria(n) {
    var ones = ["", "א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"], tens = ["", "י", "כ", "ל"];
    var t = n === 15 ? "טו" : n === 16 ? "טז" : tens[Math.floor(n / 10)] + ones[n % 10];
    return t.length === 1 ? t + "׳" : t.slice(0, -1) + "״" + t.slice(-1);
  }
  // "2026-05-10" -> "כ״ג אייר"
  function hebDate(s) {
    var d = toDate(s); if (!d) return "";
    var date = fixedFromGreg(d.getFullYear(), d.getMonth() + 1, d.getDate());
    var y = Math.floor((date - HEB_EPOCH) / (35975351 / 98496));
    while (hebNewYear(y + 1) <= date) y++;
    var m = date < fixedFromHeb(y, 1, 1) ? 7 : 1;
    while (date > fixedFromHeb(y, m, hebMonthDays(m, y))) m = m === (hebLeap(y) ? 13 : 12) ? 1 : m + 1;
    var day = date - fixedFromHeb(y, m, 1) + 1;
    var name = m === 12 && hebLeap(y) ? "אדר א׳" : HEB_MONTHS[m];
    return gematria(day) + " " + name;
  }

  // ---------------------------------------------------------------- mail times
  // Shabbat and yom tov (as kept in Israel)
  function restDay(d) {
    if (d.getDay() === 6) return true;
    var f = fixedFromGreg(d.getFullYear(), d.getMonth() + 1, d.getDate()), y = d.getFullYear() + 3760;
    return [y, y + 1].some(function (h) {
      return [[7, 1], [7, 2], [7, 10], [7, 15], [7, 22], [1, 15], [1, 21], [3, 6]].some(function (x) { return fixedFromHeb(h, x[0], x[1]) === f; });
    });
  }
  // No e-mails go out from the afternoon before Shabbat / yom tov until the night it ends.
  function quietTime(d) {
    var next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    return (restDay(d) && d.getHours() < 21) || (d.getHours() >= 15 && restDay(next));
  }
  function atMorning(d, days) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 8, 30); }
  // Homework reminder: the morning 3 days after the meeting, or the day before the next one when that is sooner.
  function homeworkTime(held, next, now) {
    var t = atMorning(toDate(held), 3), end = next ? toDate(next) : null;
    if (end && t >= atMorning(end, 0)) t = atMorning(end, -1);
    if (t <= now) t = atMorning(now, 1);
    var fwd = t; while (quietTime(fwd)) fwd = atMorning(fwd, 1);
    if (!end || fwd < end) return fwd;
    while (quietTime(t)) t = atMorning(t, -1);
    return t > now ? t : fwd;
  }
  // Meeting reminder: 24 hours before; when that is Shabbat / yom tov, the last weekday time before it.
  function meetingReminderTime(start) {
    var t = new Date(toDate(start).getTime() - 864e5);
    while (quietTime(t)) t = new Date(t.getTime() - 18e5);
    return t;
  }
  // Clients who got a payment request at least `days` ago and have paid nothing since.
  function unpaidRequests(accs, payments, log, days, now) {
    return accs.map(function (a) {
      if (a.balance <= 0.5) return null;
      var last = log.filter(function (l) { return l.clientId === a.client.id && l.template === "payment"; })
        .sort(function (x, y) { return String(y.date).localeCompare(String(x.date)); })[0];
      var age = last ? (now - toDate(last.date)) / 864e5 : 0;
      if (!last || age < days || age > 90) return null;
      if ((payments || []).some(function (p) { return p.clientId === a.client.id && String(p.date).slice(0, 10) >= String(last.date).slice(0, 10); })) return null;
      return { key: "pf_" + last.id, client: a.client, balance: a.balance, sentAt: last.date, days: Math.floor(age) };
    }).filter(Boolean);
  }
  // Active clients who had no meeting for `days` and have none booked.
  function lostClients(accs, days, now) {
    return accs.map(function (a) {
      if (a.client.status !== "active" || a.nextSession || !a.lastHeld) return null;
      var age = (now - toDate(a.lastHeld.date)) / 864e5;
      return age >= days && age <= 120 ? { key: "lc_" + a.lastHeld.id, client: a.client, last: a.lastHeld.date, sessionId: a.lastHeld.id, days: Math.floor(age) } : null;
    }).filter(Boolean);
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  return {
    SESSION_STATUS: SESSION_STATUS, CONSUMING: CONSUMING, PAY_METHODS: PAY_METHODS, PRICING_MODELS: PRICING_MODELS,
    restDay: restDay, quietTime: quietTime, homeworkTime: homeworkTime, meetingReminderTime: meetingReminderTime, unpaidRequests: unpaidRequests, lostClients: lostClients,
    UNIT_TYPES: UNIT_TYPES, PACKAGE_PRESETS: PACKAGE_PRESETS, SESSION_PRICES: SESSION_PRICES, priceList: priceList,
    packageName: packageName, effectiveRate: effectiveRate, BUSINESS_EXPENSE_CATS: BUSINESS_EXPENSE_CATS, businessCats: businessCats,
    FAMILY_GROUPS: FAMILY_GROUPS, DEFAULT_FAMILY_CATEGORIES: DEFAULT_FAMILY_CATEGORIES, DEFAULT_FAMILY_RULES: DEFAULT_FAMILY_RULES,
    ACCOUNTS: ACCOUNTS, DEFAULT_SETTINGS: DEFAULT_SETTINGS, HE_MONTHS: HE_MONTHS, HE_DAYS: HE_DAYS,
    uid: uid, num: num, round2: round2, pad: pad, toDate: toDate, ymd: ymd, ymdhm: ymdhm, monthKey: monthKey,
    thisMonth: thisMonth, addMonths: addMonths, daysInMonth: daysInMonth, fmtDate: fmtDate, fmtTime: fmtTime,
    fmtMoney: fmtMoney, monthLabel: monthLabel, byId: byId, bool: bool, meetingRecordings: meetingRecordings, wantsRecording: wantsRecording, settingsOf: settingsOf,
    monthlySessionTarget: monthlySessionTarget, sessionUnits: sessionUnits, sessionsOf: sessionsOf,
    clientAccount: clientAccount, allAccounts: allAccounts, monthlyMonths: monthlyMonths, monthlyOverrides: monthlyOverrides, expensesForMonth: expensesForMonth,
    businessMonth: businessMonth, kpi: kpi, categorize: categorize, classify: classify, isCardBill: isCardBill, matchClientPayments: matchClientPayments, matchTransfers: matchTransfers,
    BRANCH_CATEGORY: BRANCH_CATEGORY, familyMonth: familyMonth,
    loansSummary: loansSummary, txFingerprint: txFingerprint, freeSlots: freeSlots, hmToMin: hmToMin,
    minToHm: minToHm, portalView: portalView, nameTokens: nameTokens, matchClient: matchClient, escapeHtml: escapeHtml, hebDate: hebDate
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = Core;
