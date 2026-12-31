/* chat.js - talking with the assistant: a small robot at the side of every screen.
 * It answers from what is already loaded in this browser, with fixed rules and a word search.
 * No artificial intelligence and no outside service: the questions and the answers are sent nowhere and kept nowhere.
 * (Only the microphone button uses the browser's speech recognition - in Chrome the voice passes through Google.)
 * Questions that need real understanding of the meetings go, by hand, to the client's own notebook. */
var Chat = (function () {
  "use strict";
  var C = Core, h = UI.h, raw = UI.raw, plain = EmailTemplates.plain;
  var A = window.Actions = window.Actions || {};
  var me = { open: false, log: [], client: null, rec: null };

  function name() { return String(App.settings().assistantName || "צפוני"); }
  function robot(size) {
    return h`<svg class="ch-robot" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
      <path d="M32 11V6" stroke="#1d2b3a" stroke-width="2.6" stroke-linecap="round"></path><circle cx="32" cy="5" r="3.2" fill="#c69a4a"></circle>
      <rect x="5" y="22" width="6" height="12" rx="3" fill="#c69a4a"></rect><rect x="53" y="22" width="6" height="12" rx="3" fill="#c69a4a"></rect>
      <rect x="10" y="11" width="44" height="32" rx="13" fill="#1d2b3a"></rect><rect x="15" y="17" width="34" height="20" rx="9" fill="#fff"></rect>
      <g class="eyes"><circle cx="25" cy="25.5" r="3.1" fill="#1d2b3a"></circle><circle cx="39" cy="25.5" r="3.1" fill="#1d2b3a"></circle></g>
      <path d="M26.5 31.2q5.5 3.8 11 0" fill="none" stroke="#c69a4a" stroke-width="2.4" stroke-linecap="round"></path>
      <path d="M17 60v-5q0-9 9-9h12q9 0 9 9v5z" fill="#c69a4a"></path>
      <circle cx="32" cy="54" r="5.6" fill="#fff"></circle><path d="M28.6 54.2l6.6-3-2.7 6.4-1-2.7z" fill="#1d2b3a"></path></svg>`;
  }

  // ---------------------------------------------------------------- words
  var FINAL = { "ם": "מ", "ן": "נ", "ץ": "צ", "ף": "פ", "ך": "כ" };
  function norm(w) { return C.normWord ? C.normWord(w) : String(w || "").replace(/[\u0591-\u05C7"'׳״]/g, "").replace(/וו/g, "ו").replace(/יי/g, "י").toLowerCase(); }
  function split(s) { return plain(s).replace(/["'׳״]/g, "").replace(/[^\u0590-\u05FFA-Za-z0-9.@]+/g, " ").split(/\s+/).map(function (w) { return norm(w.replace(/^\.+|\.+$/g, "")); }).filter(Boolean); }
  function base(w) { return w.replace(/[םןץףך]/g, function (x) { return FINAL[x]; }); }
  // the word as it is, and without the letters that are glued to its start ("ולמחירון" -> "מחירון")
  function forms(w) {
    var out = [w], x = w;
    for (var i = 0; i < 3 && x.length > 3 && /^[ושהבלמכ]/.test(x); i++) { x = x.slice(1); out.push(x); }
    return out;
  }
  // "מחיר" ~ "מחירים" ~ "והמחיר": the same start, and only a short ending apart
  var seen = {}, seenN = 0;
  function baseForms(w) {
    if (Object.prototype.hasOwnProperty.call(seen, w)) return seen[w];
    if (++seenN > 60000) { seen = {}; seenN = 1; }
    return (seen[w] = forms(base(w)));
  }
  function alike(a, b) {
    var x = baseForms(a), y = baseForms(b);
    return x.some(function (p) { return y.some(function (q) {
      if (p === q) return true;
      var s = p.length < q.length ? p : q, l = s === p ? q : p;
      return s.length >= 4 && l.length - s.length <= 3 && l.indexOf(s) === 0;
    }); });
  }
  var STOP = {};
  ("את של על עם אל זה זו זאת הוא היא הם אני אתה לי לו לה לך לנו להם שלי שלך שלו שלה שלהם איתו איתי אליו אליי ממנו עליו אצלו לגביו גם רק כל כמו או אם כי לא כן יש אין היה היתה הייתה היו יהיה להיות " +
   "מה מי מתי איפה איך כמה למה האם איזה איזו אילו מתוך לגבי בנוגע בקשר בעניין נושא תגיד ספר תספר תראה תמצא חפש תחפש מצא הראה תן רוצה לדעת צריך אפשר בבקשה צפוני עכשיו כבר עוד יותר הכל הכול כולם משהו " +
   "דיברנו דיבר דיברתי דיברתם אמר אמרתי אמרנו הזכיר הוזכר עלה עלו כתבתי כתוב כתבנו נאמר קרה לקוח הלקוח לקוחות הלקוחות פגישה הפגישה פגישות הפגישות בפגישה בפגישות סיכום הסיכום סיכומים בסיכום בסיכומים אחרון האחרון אחרונה האחרונה אחרונות האחרונות " +
   "מידע פרטים מצב שאלה תשובה").split(" ").forEach(function (w) { STOP[norm(w)] = true; });

  // ---------------------------------------------------------------- who is the question about
  function findClients(words) {
    var best = 0, out = [];
    (App.db.clients || []).forEach(function (c) {
      var toks = C.nameTokens(c.name).map(norm), hit = [];
      toks.forEach(function (t) { words.forEach(function (w) { if ((w === t || forms(w).indexOf(t) !== -1) && hit.indexOf(t) === -1) hit.push(t); }); });
      // one everyday word that is also part of a longer name is not enough
      if (!hit.length || (hit.length === 1 && toks.length > 1 && (STOP[hit[0]] || EVERYDAY.test(hit[0])))) return;
      if (hit.length > best) { best = hit.length; out = []; }
      if (hit.length === best) out.push({ c: c, all: hit.length === toks.length, words: hit });
    });
    var full = out.filter(function (x) { return x.all; }); if (full.length) out = full;
    var act = out.filter(function (x) { return x.c.status !== "inactive"; }); if (act.length) out = act;
    return out;
  }
  var EVERYDAY = /^(שלום|טוב|יום|בית|עסק|עסקי|כסף|חוב|שבוע|חודש|מחר|היום|דוגמה|אישי|תהליך|זמן)$/;

  // ---------------------------------------------------------------- small pieces of answers
  function cl(c) { return h`<a href="#biz/client/${c.id}">${c.name}</a>`; }
  function money(n) { return C.fmtMoney(n); }
  function list(items, max) {
    max = max || 8;
    var rest = items.slice(max);
    return h`<ul>${items.slice(0, max).map(function (x) { return h`<li>${x}</li>`; })}</ul>${rest.length ? h`<details><summary>עוד ${rest.length}</summary><ul>${rest.slice(0, 200).map(function (x) { return h`<li>${x}</li>`; })}</ul></details>` : ""}`;
  }
  function lines(t) { return String(t || "").split(/\r?\n/).map(function (l) { return plain(l).replace(/^[\s•*\-–·#]+|^\s*\d+[.)]\s+/g, "").trim(); }).filter(Boolean); }
  function go(href, text) { return { href: href, text: text }; }
  function say(q, text) { return { q: q, text: text || q }; }
  function sums(id) {
    return (App.db.summaries || []).filter(function (m) { return (!id || m.clientId === id) && m.kind !== "file" && m.kind !== "doc" && (m.points || m.decisions || m.homework || m.text); })
      .sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
  }
  function log(id) { return (App.db.email_log || []).filter(function (l) { return !id || l.clientId === id; }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }); }
  function tasks(id) { return (App.db.tasks || []).filter(function (t) { return (!id || t.clientId === id) && !C.bool(t.done); }); }
  function follow(c) {
    var out = [say("מה היה בפגישה האחרונה של " + c.name, "הפגישה האחרונה"), say("שיעורי בית של " + c.name, "שיעורי בית"), say("כמה חייב " + c.name, "יתרה"), say("הפגישה הבאה של " + c.name, "הפגישה הבאה")];
    return out;
  }
  function notebook(c, q) { return c.notebookId ? { nb: c.notebookId, q: q, text: "לשאול במחברת של הלקוח" } : null; }

  // ---------------------------------------------------------------- about one client
  function balance(c) {
    var a = App.accounts()[c.id], last = a.payments[a.payments.length - 1];
    var line = a.balance > 0.5 ? h`${cl(c)} חייב <b>${money(a.balance)}</b>.` : a.balance < -0.5 ? h`ל${cl(c)} יש יתרת זכות של <b>${money(-a.balance)}</b>.` : h`${cl(c)} לא חייב כלום.`;
    return { html: h`${line} שולם עד היום ${money(a.totalPaid)} מתוך ${money(a.totalCharges)}.${last ? h` התשלום האחרון: ${money(C.num(last.amount))} ב-${C.fmtDate(last.date)}.` : " עוד לא נרשם תשלום."}`,
      more: [go("#biz/client/" + c.id + "/finance", "לכרטסת")] };
  }
  function next(c) {
    var a = App.accounts()[c.id];
    return { html: a.nextSession ? h`הפגישה הבאה עם ${cl(c)}: <b>${UI.when(a.nextSession.date)}</b>${a.nextSession.location ? " · " + a.nextSession.location : ""}.${a.upcoming.length > 1 ? (a.upcoming.length === 2 ? " קבועה לו עוד אחת אחריה." : " קבועות לו עוד " + (a.upcoming.length - 1) + " אחריה.") : ""}`
      : h`ל${cl(c)} לא נקבעה פגישה הבאה.${a.lastHeld ? h` הפגישה האחרונה הייתה ב-${C.fmtDate(a.lastHeld.date)}.` : ""}` };
  }
  function count(c) {
    var a = App.accounts()[c.id], first = a.sessions.filter(function (s) { return s.status === "held"; })[0];
    var late = a.sessions.filter(function (s) { return s.status === "cancel_late"; }).length;
    return { html: a.heldCount ? h`עם ${cl(c)} התקיימו <b>${a.heldCount} פגישות</b> (${a.hoursTotal} שעות).${first ? h` הראשונה ב-${C.fmtDate(first.date)}, האחרונה ב-${C.fmtDate(a.lastHeld.date)}.` : ""}${late ? " " + (late === 1 ? "אחת בוטלה" : late + " בוטלו") + " באיחור." : ""}` : h`עם ${cl(c)} עוד לא התקיימה פגישה.`,
      more: [go("#biz/client/" + c.id + "/sessions", "לכל הפגישות")] };
  }
  function pkg(c) {
    var a = App.accounts()[c.id], p = a.currentPackage, unit = p && p.unitType === "hour" ? "שעות" : "פגישות";
    return { html: p ? h`ל${cl(c)} יש ${p.name}: נותרו <b>${p.remaining} מתוך ${p.units} ${unit}</b>.` : h`ל${cl(c)} אין סל. ההסדר: ${C.PRICING_MODELS[a.model] || "לא הוגדר"}.`, more: [go("#biz/client/" + c.id + "/finance", "לכספים")] };
  }
  function contact(c) {
    var tel = String(c.phone || "").replace(/[^\d+]/g, "");
    return { html: h`${cl(c)}: ${c.phone ? h`טלפון <a class="ltr" href="tel:${tel}">${c.phone}</a>` : "אין טלפון"}, ${c.email ? h`מייל <span class="ltr">${c.email}</span>` : "אין כתובת מייל"}.${c.referrer ? " הופנה על ידי " + c.referrer + "." : ""}`, more: [go("#biz/client/" + c.id + "/details", "לפרטי הלקוח")] };
  }
  function homework(c) {
    var open = tasks(c.id), sm = sums(c.id).filter(function (m) { return m.homework; })[0], out = [];
    if (open.length) out.push(h`<b>משימות פתוחות של ${c.name}:</b>${list(open.map(function (t) { return t.text + (t.dueDate ? " (עד " + C.fmtDate(t.dueDate) + ")" : ""); }))}`);
    if (sm) out.push(h`<b>שיעורי הבית מהסיכום של ${C.fmtDate(sm.date)}:</b>${list(lines(sm.homework))}`);
    return { html: out.length ? out : h`לא מצאתי משימות או שיעורי בית אצל ${cl(c)}.`, more: [go("#biz/client/" + c.id + "/tasks", "למשימות")] };
  }
  function lastTalk(c, only) {
    var sm = sums(c.id).filter(function (m) { return !only || m[only]; })[0], q = "מה היו הנקודות המרכזיות בפגישה האחרונה?";
    if (!sm) return { html: h`אין עדיין ${only === "decisions" ? "החלטות" : "סיכום"} שמורים אצל ${cl(c)}.`, more: [notebook(c, q)] };
    var part = function (t, k) { return sm[k] && (!only || only === k) ? h`<b>${t}</b>${list(lines(sm[k]), 6)}` : ""; };
    return { html: h`מהסיכום של ${cl(c)}, ${C.fmtDate(sm.date)}:<br>${part("הנקודות שעלו", "points")}${part("החלטות", "decisions")}${part("שיעורי בית", "homework")}${sm.text && !sm.points && !only ? list(lines(sm.text), 8) : ""}`,
      more: [go("#biz/client/" + c.id + "/summaries", "לכל הסיכומים"), notebook(c, q)] };
  }
  function mails(c) {
    var l = log(c.id);
    return { html: l.length ? h`המיילים האחרונים ל${cl(c)}:${list(l.map(function (x) { return (EmailTemplates.TYPES[x.template] || x.template) + " · " + C.fmtDate(x.date); }), 5)}` : h`לא מצאתי מיילים שנשלחו ל${cl(c)}.`, more: [go("#biz/client/" + c.id + "/messages", "להודעות ולמיילים")] };
  }
  function overview(c) {
    var a = App.accounts()[c.id], sm = sums(c.id)[0], n = tasks(c.id).length;
    return { html: h`<b>${cl(c)}</b>${c.status === "inactive" ? " (לא פעיל)" : ""}${list([].concat(
      c.topic || c.processName ? ["נושא: " + (c.topic || c.processName)] : [],
      a.heldCount + " פגישות התקיימו" + (a.lastHeld ? ", האחרונה ב-" + C.fmtDate(a.lastHeld.date) : ""),
      a.nextSession ? h`הפגישה הבאה: ${UI.when(a.nextSession.date)}` : "אין פגישה הבאה",
      a.balance > 0.5 ? "חייב " + money(a.balance) : "אין חוב",
      n ? n + " משימות פתוחות" : [], sm ? "הסיכום האחרון: " + C.fmtDate(sm.date) : "אין סיכומים שמורים"))}` };
  }

  // ---------------------------------------------------------------- about everything
  function iso(d) { return C.ymd(d); }
  function plus(n) { var d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  // the days a question speaks about: today, tomorrow, a weekday, a week, or a written date
  function range(t) {
    var m, now = new Date(), dow = now.getDay();
    if (/מחרתיים/.test(t)) return [iso(plus(2)), iso(plus(2)), "מחרתיים"];
    if (/מחר/.test(t)) return [iso(plus(1)), iso(plus(1)), "מחר"];
    if (/אתמול/.test(t)) return [iso(plus(-1)), iso(plus(-1)), "אתמול"];
    if (/שבוע (הבא|הקרוב)/.test(t)) return [iso(plus(7 - dow)), iso(plus(13 - dow)), "בשבוע הבא"];
    if (/שבוע (שעבר|הקודם)/.test(t)) return [iso(plus(-7 - dow)), iso(plus(-1 - dow)), "בשבוע שעבר"];
    if (/שבוע/.test(t)) return [iso(plus(-dow)), iso(plus(6 - dow)), "השבוע"];
    if ((m = /(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?/.exec(t))) {
      var d = new Date(m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : now.getFullYear(), m[2] - 1, +m[1]);
      return [iso(d), iso(d), "ב-" + C.fmtDate(iso(d))];
    }
    if ((m = /(?:יום|ביום) (ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)/.exec(t))) {
      var x = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"].indexOf(m[1]), day = plus((x - dow + 7) % 7);
      return [iso(day), iso(day), "ביום " + m[1] + ", " + C.fmtDate(iso(day))];
    }
    return /היום/.test(t) ? [iso(now), iso(now), "היום"] : null;
  }
  function meetings(t) {
    var r = range(t) || [iso(new Date()), iso(plus(7)), "בשבוע הקרוב"];
    var l = (App.db.sessions || []).filter(function (s) { var d = String(s.date).slice(0, 10); return s.clientId && (s.status === "planned" || s.status === "held" || s.status === "cancel_late") && d >= r[0] && d <= r[1]; })
      .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    return { html: l.length ? h`<b>${l.length === 1 ? "פגישה אחת" : l.length + " פגישות"} ${r[2]}:</b>${list(l.map(function (s) {
      return h`${r[0] === r[1] ? C.fmtTime(s.date) : UI.when(s.date)} · <a href="#biz/client/${s.clientId}">${App.clientName(s.clientId)}</a>${s.status === "cancel_late" ? " (בוטלה באיחור)" : s.status === "held" ? " ✓" : ""}`; }), 12)}` : "אין פגישות " + r[2] + ".", more: [go("#biz/sessions", "ליומן הפגישות")] };
  }
  var MONTHS = ["ינואר", "פברואר", "מר[סץ]", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
  function month(t) {
    var mk = C.thisMonth(new Date()), y = /\b(20\d\d)\b/.exec(t);
    if (/חודש (שעבר|הקודם)/.test(t)) return C.addMonths(mk, -1);
    for (var i = 0; i < 12; i++) if (new RegExp("(^|[\\s בלמ])" + MONTHS[i] + "(\\s|$)").test(t)) {
      var k = (y ? y[1] : mk.slice(0, 4)) + "-" + C.pad(i + 1);
      return !y && k > mk ? (mk.slice(0, 4) - 1) + k.slice(4) : k;
    }
    return mk;
  }
  function owes() {
    var l = Object.keys(App.accounts()).map(function (k) { return App.accounts()[k]; }).filter(function (a) { return a.balance > 0.5; }).sort(function (a, b) { return b.balance - a.balance; });
    var sum = l.reduce(function (s, a) { return s + a.balance; }, 0);
    return { html: l.length ? h`<b>${l.length} לקוחות חייבים, יחד ${money(sum)}:</b>${list(l.map(function (a) { return h`${cl(a.client)} · ${money(a.balance)}${a.client.status === "inactive" ? " (לא פעיל)" : ""}`; }), 10)}` : "אף לקוח לא חייב כרגע.", more: [go("#biz/emails", "לשליחת תזכורות תשלום")] };
  }
  function business(t) {
    var mk = month(t), b = C.businessMonth(App.db, mk), k = C.kpi(App.db, new Date()), now = mk === k.month;
    var cats = Object.keys(b.expensesByCategory).sort(function (x, y) { return b.expensesByCategory[y] - b.expensesByCategory[x]; });
    return { html: h`<b>העסק, ${C.monthLabel(mk)}:</b>${list([].concat("נגבו " + money(b.collected) + (now && k.incomeTarget ? " מתוך יעד של " + money(k.incomeTarget) : ""), b.otherIncome ? "הכנסות אחרות: " + money(b.otherIncome) : [],
      "הוצאות: " + money(b.expenseTotal), h`<b>רווח נקי: ${money(b.net)}</b>`, b.heldCount + " פגישות התקיימו" + (now ? ", היעד " + k.sessionTarget : "")))}
      ${/הוצא|הוצי/.test(t) && cats.length ? h`<b>ההוצאות לפי סוג:</b>${list(cats.map(function (c) { return c + " · " + money(b.expensesByCategory[c]); }))}` : ""}`, more: [go("#biz/pnl", "לרווח והפסד")] };
  }
  function category(words) {
    var best = null, top = 0;
    (App.db.family_categories || []).forEach(function (c) {
      var w = split(c.name).filter(function (x) { return x.length > 2; }), hit = w.filter(function (x) { return words.some(function (y) { return !STOP[y] && alike(x, y); }); }).length;
      if (hit > top) { top = hit; best = c; }
    });
    return best;
  }
  function family(t, words) {
    var mk = month(t), f = C.familyMonth(App.db, mk), c = category(words.filter(function (w) { return !/משפח|הוצא|הכנס|חודש|בית/.test(w); }));
    if (c) {
      var r = f.categories.filter(function (x) { return x.category === c.name; })[0] || { actual: 0, count: 0, budget: 0 };
      return { html: h`<b>${c.name}, ${C.monthLabel(mk)}:</b> ${money(r.actual)} ב-${r.count} תנועות${r.budget ? ", מתוך תקציב של " + money(r.budget) + (r.actual > r.budget ? " (חריגה)" : "") : ""}.`, more: [go("#family/cat", "לפי קטגוריה")] };
    }
    var top = f.categories.filter(function (x) { return x.group !== "income" && x.actual > 0; }).sort(function (a, b) { return b.actual - a.actual; });
    return { html: h`<b>המשפחה, ${C.monthLabel(mk)}:</b>${list(["הכנסות: " + money(f.totalIncome), "הוצאות: " + money(f.totalExpense), h`<b>נשאר: ${money(f.balance)}</b>`])}${top.length ? h`<b>ההוצאות הגדולות:</b>${list(top.map(function (x) { return x.category + " · " + money(x.actual) + (x.over ? " (מעל התקציב)" : ""); }), 5)}` : ""}`,
      more: [go("#family/month", "לחודש המלא")] };
  }
  function lost() {
    var l = C.lostClients(Object.keys(App.accounts()).map(function (k) { return App.accounts()[k]; }), C.num(App.settings().lostClientDays) || 21, new Date()).sort(function (a, b) { return a.days - b.days; });
    return { html: l.length ? h`<b>לקוחות פעילים שלא היו זמן רב ואין להם פגישה הבאה:</b>${list(l.map(function (x) { return h`${cl(x.client)} · ${x.days} ימים`; }))}` : "כל הלקוחות הפעילים היו לאחרונה או שכבר קבועה להם פגישה.", more: [go("#biz/today", "ל\"מחכה לך\"")] };
  }
  function waiting() {
    var db = App.db, now = C.ymdhm(new Date()), out = [];
    var add = function (n, one, many, href) { if (n) out.push(h`<a href="${href}">${n === 1 ? one : n + " " + many}</a>`); };
    add((db.sessions || []).filter(function (s) { return s.clientId && s.status === "planned" && s.date && s.date < now; }).length, "פגישה אחת ממתינה לסימון אם התקיימה", "פגישות ממתינות לסימון אם התקיימו", "#biz/sessions");
    add((db.sessions || []).filter(function (s) { return s.status === "unassigned"; }).length, "אירוע יומן אחד בלי לקוח", "אירועי יומן בלי לקוח", "#biz/sessions");
    add((db.bookings || []).filter(function (b) { return b.status === "pending"; }).length, "בקשה אחת לפגישה", "בקשות לפגישה", "#biz/inbox");
    add((db.messages || []).filter(function (m) { return C.bool(m.fromClient) && !C.bool(m.read); }).length, "הודעה חדשה אחת מלקוח", "הודעות חדשות מלקוחות", "#biz/inbox");
    add((db.summaries || []).filter(Mailer.needsApproval).length, "שיעורי בית אחד לאישור", "שיעורי בית לאישור", "#biz/today");
    return { html: out.length ? h`<b>מה שמחכה לך:</b>${list(out)}` : "אין כרגע דברים שמחכים לטיפול.", more: [go("#biz/today", "למסך היום")] };
  }
  function openTasks() {
    var by = {};
    tasks().forEach(function (t) { (by[t.clientId] = by[t.clientId] || []).push(t.text); });
    var ids = Object.keys(by).filter(function (id) { return App.client(id); });
    return { html: ids.length ? h`<b>משימות פתוחות:</b>${list(ids.map(function (id) { return h`${cl(App.client(id))}: ${by[id].join(" · ")}`; }))}` : "אין משימות פתוחות." };
  }
  function noSummary() {
    var from = iso(plus(-30)), l = (App.db.sessions || []).filter(function (s) {
      return s.clientId && s.status === "held" && s.date >= from && !sums(s.clientId).some(function (m) { return m.sessionId === s.id || String(m.date).slice(0, 10) === String(s.date).slice(0, 10); }); })
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    return { html: l.length ? h`<b>פגישות מ-30 הימים האחרונים בלי סיכום:</b>${list(l.map(function (s) { return h`<a href="#biz/client/${s.clientId}/summaries">${App.clientName(s.clientId)}</a> · ${C.fmtDate(s.date)}`; }))}` : "לכל הפגישות מהחודש האחרון יש סיכום." };
  }
  function scheduled() {
    var l = Mailer.queue();
    return { html: l.length ? h`<b>מיילים שמחכים לשליחה:</b>${list(l.map(function (q) { return h`${App.clientName(q.clientId)} · ${EmailTemplates.TYPES[q.template] || q.template} · ${UI.when(q.sendAt)}`; }))}` : "אין מיילים מתוזמנים.", more: [go("#biz/emails", "למיילים ותזכורות")] };
  }
  function clients() {
    var n = {}; (App.db.clients || []).forEach(function (c) { n[c.status || "active"] = (n[c.status || "active"] || 0) + 1; });
    return { html: h`יש <b>${n.active || 0} לקוחות פעילים</b>, ${n.lead || 0} מתעניינים ו-${n.inactive || 0} לא פעילים.`, more: [go("#biz/clients", "לרשימת הלקוחות")] };
  }
  function loans() {
    var s = C.loansSummary(App.db);
    return { html: s.loans.length ? h`<b>משכנתאות והלוואות:</b> ${money(s.monthlyTotal)} בחודש, ונשארו ${money(s.balanceTotal)} לתשלום.` : "לא נרשמו הלוואות.", more: [go("#family/loans", "למשכנתאות והלוואות")] };
  }
  function prices() {
    var p = C.priceList(App.settings());
    return { html: h`<b>המחירון:</b>${list(["פגישה בודדת: " + p.sessionPrices.map(money).join(" / ")].concat(p.packages.map(function (x) { return (x.name || C.packageName(x.units, x.unitType)) + " · " + money(C.num(x.price)); })))}`, more: [go("#settings", "לעריכה בהגדרות")] };
  }

  // ---------------------------------------------------------------- searching the contents
  function docs(id) {
    var d = App.db, out = [], put = function (kind, r, text, href) { if ((!id || r.clientId === id) && String(text || "").trim()) out.push({ kind: kind, client: r.clientId, date: r.date || r.createdAt || "", text: String(text), href: href }); };
    (d.summaries || []).forEach(function (m) { put(m.kind === "file" || m.kind === "doc" ? "מסמך" : "סיכום", m, [m.title, m.points, m.decisions, m.homework, m.text, m.internalNotes].filter(Boolean).join("\n"), "#biz/client/" + m.clientId + "/summaries"); });
    (d.tasks || []).forEach(function (t) { put("משימה", t, t.text, "#biz/client/" + t.clientId + "/tasks"); });
    (d.messages || []).forEach(function (m) { put("הודעה", m, m.text, "#biz/client/" + m.clientId + "/messages"); });
    (d.sessions || []).forEach(function (s) { put("פגישה", s, s.notes, "#biz/client/" + s.clientId + "/sessions"); });
    (d.payments || []).forEach(function (p) { put("תשלום", p, p.notes, "#biz/client/" + p.clientId + "/finance"); });
    (d.charges || []).forEach(function (p) { put("חיוב", p, p.reason, "#biz/client/" + p.clientId + "/finance"); });
    (d.clients || []).forEach(function (c) { put("פרטי לקוח", { clientId: c.id }, [c.topic, c.processName, c.openingQuestion, c.notes, c.referrer].filter(Boolean).join("\n"), "#biz/client/" + c.id + "/details"); });
    if (!id) {
      (d.expenses || []).forEach(function (e) { put("הוצאה בעסק", { date: e.date }, [e.category, e.notes, money(C.num(e.amount))].filter(Boolean).join(" · "), "#biz/pnl"); });
      (d.family_tx || []).forEach(function (t) { put("תנועה משפחתית", { date: t.date }, [t.description, t.notes, t.category, money(C.num(t.amount))].filter(Boolean).join(" · "), "#family/month"); });
    }
    return out;
  }
  function mark(line, words) {
    return line.split(/(\s+)/).map(function (w) { var n = split(w); return n.length && words.some(function (q) { return n.some(function (x) { return alike(q, x); }); }) ? h`<mark>${w}</mark>` : w; });
  }
  function search(words, c) {
    words = words.filter(function (w, i) { return w.length > 1 && !STOP[w] && !forms(w).some(function (f) { return STOP[f]; }) && words.indexOf(w) === i; });
    if (!words.length) return null;
    var need = words.length < 3 ? words.length : Math.ceil(words.length * 0.6);
    var hits = docs(c && c.id).map(function (d) {
      var got = {}, ls = lines(d.text).map(function (l) { var w = split(l), n = 0; words.forEach(function (q) { if (w.some(function (x) { return alike(q, x); })) { got[q] = true; n++; } }); return { l: l, n: n }; });
      d.n = Object.keys(got).length;
      d.best = ls.filter(function (x) { return x.n; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 2);
      return d;
    }).filter(function (d) { return d.n >= need; }).sort(function (a, b) { return b.n - a.n || !!b.client - !!a.client || String(b.date).localeCompare(String(a.date)); });
    if (!hits.length) return null;
    return { html: h`<b>${hits.length === 1 ? "מצאתי מקום אחד" : "מצאתי " + hits.length + " מקומות"}${c ? " אצל " + c.name : ""}:</b>${list(hits.map(function (d) {
      return h`<a href="${d.href}">${d.kind}${!c && d.client ? " · " + App.clientName(d.client) : ""}${d.date ? " · " + C.fmtDate(d.date) : ""}</a>${d.best.map(function (x) { var t = x.l; return h`<div class="ch-quote">${mark(t.length > 220 ? t.slice(0, 220) + "..." : t, words)}</div>`; })}`; }), 5)}` };
  }

  // ---------------------------------------------------------------- how to use the system: words, answer, link
  var HELP = [
    ["הקלטה להקליט מקליטים הקלטות", "במסך \"היום\", בפגישה של היום, לוחצים \"התחלת הקלטה\". בסיום שומרים, וההקלטה נכנסת לתיק הלקוח ולמחברת שלו בנוטבוק.", "#biz/today", "למסך היום"],
    ["לצרף לשלוח ללקוח הקלטה קישור להקלטה מצרפים שולחים", "בחלון של מייל הסיכום, מתחת לתצוגה, מסמנים \"לצרף קישור להקלטה\" ושולחים. ההקלטה נפתחת רק לכתובת של הלקוח."],
    ["נוטבוק מחברת לסכם סיכום מסכמים", "ליד ההקלטה לוחצים \"לסיכום בנוטבוק\": בוחרים סגנון, מעתיקים את הבקשה ופותחים את המחברת. שם מסמנים \"כל המקורות\", שולחים, ומדביקים את התשובה חזרה במערכת.", "#biz/today", "למסך היום"],
    ["לערוך עריכה עורכים לתקן סיכום בדיבור", "בכרטיס הלקוח, בלשונית הסיכומים, לוחצים \"עריכה עם " + "העוזר\". אפשר לשנות ביד, או להגיד למשל \"תדגיש את שורה 3\".", "#biz/clients", "ללקוחות"],
    ["לשלוח שולחים סיכום מייל ללקוח שליחה", "בכרטיס הלקוח יש כפתורי מייל: סיכום פגישה, זימון, מצב חשבון, תזכורת לתשלום ועוד. לפני השליחה רואים תצוגה של המייל.", "#biz/clients", "ללקוחות"],
    ["לתזמן תזמון מתזמנים מתוזמן מייל מיילים", "בחלון של כל מייל יש \"תזמון\": בוחרים יום ושעה, והמייל יוצא לבד. לא בשבת ובחג. שם רואים גם את המיילים שמחכים, ואפשר לבטל או לשנות מועד.", "#biz/emails", "למיילים ותזכורות"],
    ["תזכורת תזכורות לפגישה אוטומטית להפעיל", "בהגדרות, בכרטיס של התזכורות, מסמנים את השליחה 24 שעות לפני כל פגישה. כדאי קודם ללחוץ \"לשלוח דוגמה אליי\".", "#settings", "להגדרות"],
    ["שיעורי בית לאשר אישור עשיתי", "אחרי שמירת סיכום עם שיעורי בית נפתח חלון אישור. אפשר גם ללחוץ \"לאישור\" ברשימת \"מחכה לך\". הלקוח מקבל מייל אחד עם כפתור \"עשיתי\".", "#biz/today", "למסך היום"],
    ["להסתיר הסתרה שורה מחכה להעלים", "ברשימת \"מחכה לך\" לוחצים \"הסתרה\" ליד השורה. כדי להחזיר אותה לוחצים \"מוסתרות\".", "#biz/today", "למסך היום"],
    ["לסיים סיום תהליך לקוח לא פעיל", "ברשימת \"מחכה לך\" לוחצים \"סיים תהליך\", או משנים את הסטטוס ל\"לא פעיל\" בעריכת פרטי הלקוח. כל ההיסטוריה נשמרת.", "#biz/clients", "ללקוחות"],
    ["להוסיף מוסיפים לקוח חדש", "במסך הלקוחות יש כפתור להוספת לקוח.", "#biz/clients", "ללקוחות"],
    ["להוסיף לקבוע קובעים פגישה חדשה יומן", "במסך \"היום\" או ביומן הפגישות לוחצים \"+ פגישה\". פגישות מיומן גוגל נכנסות לבד לפי שם הלקוח בכותרת.", "#biz/sessions", "ליומן הפגישות"],
    ["סנכרון לסנכרן יומן גוגל", "היומן מסתנכרן לבד כל 15 דקות. לסנכרון מיידי: בהגדרות, בכרטיס \"יומן Google\", לוחצים \"סנכרון עכשיו\".", "#settings", "להגדרות"],
    ["לשייך אירוע לא זוהה יומן", "ביומן הפגישות, תחת \"אירועי יומן שלא זוהו\", בוחרים את הלקוח מהרשימה.", "#biz/sessions", "ליומן הפגישות"],
    ["לרשום להוסיף תשלום רושמים שילם", "בכרטיס הלקוח, בלשונית \"פיננסים ותשלומים\", לוחצים \"+ תשלום\".", "#biz/payments", "לתשלומים"],
    ["סל חדש חבילה להוסיף", "בכרטיס הלקוח, בלשונית \"פיננסים ותשלומים\", לוחצים \"+ סל חדש\". פגישות שהתקיימו יורדות מהסל לבד.", "#biz/clients", "ללקוחות"],
    ["מחירון מחירים לשנות מחיר", "בהגדרות יש כרטיס של מחירי הפגישות והסלים.", "#settings", "להגדרות"],
    ["לקוח כפול למזג מיזוג פעמיים", "בכרטיס הלקוח, בלשונית הפרטים, יש חלק \"לקוח כפול / מחיקה\".", "#biz/clients", "ללקוחות"],
    ["אזור אישי סיסמה לקוח קישור", "בכרטיס הלקוח לוחצים \"הזמנה לאזור האישי\", והלקוח מקבל מייל עם קישור.", "#biz/clients", "ללקוחות"],
    ["הוצאה הוצאות עסק להוסיף לרשום", "במסך \"רווח והפסד\" בוחרים חודש ומוסיפים הוצאה.", "#biz/pnl", "לרווח והפסד"],
    ["ייבוא לייבא דוח בנק אשראי קובץ", "בכלכלת המשפחה, במסך \"ייבוא דוחות\", מעלים את הקובץ מהבנק או מחברת האשראי.", "#family/import", "לייבוא דוחות"],
    ["תקציב קטגוריה קטגוריות משפחה", "במסך \"תקציב וקטגוריות\" קובעים סכום לכל קטגוריה.", "#family/budget", "לתקציב"],
    ["סיווג חוק חוקי לסווג אוטומטי", "במסך \"חוקי סיווג\" קובעים לאיזו קטגוריה שייך כל בית עסק.", "#family/rules", "לחוקי הסיווג"],
    ["יעד יעדים לשנות", "בהגדרות, בכרטיס \"יעדים חודשיים\".", "#settings", "להגדרות"],
    ["סגנון סגנונות נוסח בקשה סיכום לשנות", "בהגדרות, בכרטיס \"חיבור לנוטבוק\", פותחים את \"סגנונות הסיכום\".", "#settings", "להגדרות"],
    ["גיבוי לגבות ייצוא נתונים", "יש גיבוי מלא כל יום. לגיבוי מיידי: בהגדרות, בכרטיס \"Google Drive וגיבוי\".", "#settings", "להגדרות"],
    ["סיסמה להחליף לשנות כניסה אבטחה", "במסך \"אבטחה ויומן פעולות\".", "#settings/security", "לאבטחה"],
    ["ניוזלטר נרשמים תפוצה רשימת", "במסך הניוזלטר רואים את הנרשמים, ואפשר להעתיק את הכתובות.", "#newsletter", "לניוזלטר"],
    ["שם עוזר צפוני לשנות", "בהגדרות, ב\"פרטים כלליים ומיילים\", יש שדה \"שם העוזר האישי\".", "#settings", "להגדרות"],
    ["התראה התראות במחשב להפעיל מפעילים כשמסיים", "בהגדרות, בכרטיס \"התראות במחשב\", לוחצים \"הפעלה\". כשפעולה מסתיימת ואתה בחלון אחר, תקפוץ התראה.", "#settings", "להגדרות"],
    ["פרטיות שומר נשלח מידע צאט", "אני עונה רק מתוך מה שכבר פתוח אצלך בדפדפן. השאלות והתשובות לא נשלחות ולא נשמרות. רק הדיבור עובר דרך הדפדפן (בכרום: דרך גוגל).", "", ""]
  ];
  function help(words, min) {
    var best = null, top = 0;
    words = words.filter(function (w) { return !/^(איך|איפה|אפשר|צריך|את|של|אני|עושים|מה|על|עם|כיצד|היכן)$/.test(w); });
    HELP.forEach(function (x) { var k = split(x[0]), n = words.filter(function (w) { return k.some(function (y) { return alike(w, y); }); }).length; if (n > top) { top = n; best = x; } });
    return best && top >= (min || 1) ? { html: best[1], more: best[2] ? [go(best[2], best[3])] : [] } : null;
  }
  var SCREENS = [[/לקוחות/, "#biz/clients"], [/יומן|פגישות/, "#biz/sessions"], [/תשלומים/, "#biz/payments"], [/רווח/, "#biz/pnl"], [/מיילים|תזכורות/, "#biz/emails"], [/הודעות|בקשות/, "#biz/inbox"], [/היום/, "#biz/today"], [/דשבורד/, "#biz/dashboard"],
    [/הגדרות/, "#settings"], [/ייבוא/, "#family/import"], [/תקציב/, "#family/budget"], [/הלוואות|משכנת/, "#family/loans"], [/משפחה/, "#family/overview"], [/ניוזלטר/, "#newsletter"]];

  // ---------------------------------------------------------------- choosing the answer
  function start() {
    return { html: h`אפשר לשאול אותי על לקוחות, פגישות, סיכומים, כספים, המשפחה, ואיך עושים דברים במערכת.`,
      more: [say("אילו פגישות יש לי היום?"), say("מי חייב לי?"), say("מה מחכה לי?"), say("כמה נכנס החודש?"), say("איך מתזמנים מייל?")] };
  }
  function answer(q, forced) {
    var t = " " + String(q).replace(/[?!,;:"״׳']/g, " ").replace(/\s+/g, " ").trim() + " ", words = split(q), has = function (re) { return re.test(t); };
    if (has(/^ (היי|הי|שלום|בוקר טוב|ערב טוב|צהריים טובים|מה נשמע|מה שלומך)( צפוני)? $/)) return Object.assign(start(), { html: "שלום! במה אפשר לעזור? אפשר לשאול על כל מה ששמור במערכת." });
    if (has(/^ (תודה|תודה רבה|יופי|מעולה|מצוין|אחלה|תותח)( צפוני)? $/)) return { html: "בשמחה!" };
    if (has(/מה אתה (יודע|יכול)|מה אפשר לשאול|^ עזרה $/)) return start();

    var found = forced ? [{ c: forced, words: C.nameTokens(forced.name).map(norm) }] : findClients(words), c = null;
    var how = has(/^ (איך|כיצד|איפה|היכן|אפשר) /);
    if (how && (!found.length || has(/ (איך|כיצד) (אני )?(שולח|מתזמ|רוש|עור|מוסי|מסכ|מקלי|קובע|מסתיר|מסיי|משנ)/))) { var hp = help(words); if (hp) return hp; }
    if (found.length > 1) return { html: "על מי מהם השאלה?", more: found.slice(0, 10).map(function (x) { return { pick: x.c.id, q: q, text: x.c.name }; }) };
    if (found.length) c = found[0].c;
    var everyone = has(/ (מי|כולם|כל הלקוחות|לקוחות|אילו|איזה|אצל מי|עם מי) /);
    if (!c && me.client && App.client(me.client) && !everyone && (has(/ ו?(שלו|אליו|איתו|לו|עליו|ממנו|אצלו|הוא|הלקוח) /) || (has(/ (הפגישה|הסל|הטלפון|הבאה|שיעורי ה?בית|המשימות|היתרה) /) && !range(t) && words.length < 6))) c = App.client(me.client);
    if (c) me.client = c.id;
    var rest = words.filter(function (w) { return !found.length || !found[0].words.some(function (n) { return w === n || forms(w).indexOf(n) !== -1; }); });
    // "what did we say about X" is a question for the contents, whatever X is
    var about = has(/ (על|לגבי|בנוגע ל|בעניין) | (הוזכר|הזכיר|אמר|אמרנו|אמרתי|דיבר|דיברנו|דיברתי|תחפש|חפש|תמצא|מצא|כתוב|כתבנו|כתבתי) /) && !has(/ (על מי|ספר לי על|תספר לי על|מידע על|פרטים על) /);

    if (c) return Object.assign({ client: c }, aboutClient(c, t, has, rest, about, q));
    return aboutAll(t, has, words, about) || { html: "לא מצאתי תשובה לזה במה ששמור במערכת. אפשר לנסח במילים אחרות, או להוסיף שם של לקוח.", more: start().more };
  }
  function aboutClient(c, t, has, rest, about, q) {
    var r = about && search(rest, c), full = function (x) { x.more = (x.more || []).filter(Boolean).concat(follow(c)); return x; };
    if (r) { r.more = [notebook(c, q)]; return full(r); }
    if (has(/חייב|חוב|יתר[הת]|שיל[םמ]|תשלו[םמ]|כמה כסף/)) return full(balance(c));
    if (has(/שיעורי|משימ|צריך לעשות|היה צריך/)) return full(homework(c));
    if (has(/הו?חלט/)) return full(lastTalk(c, "decisions"));
    if (has(/טלפון|מספר של|כתובת|להתקשר|המייל של|מה המייל/)) return full(contact(c));
    if (has(/מייל|נשלח|שלחתי/)) return full(mails(c));
    if (has(/ סל | הסל |נשאר|נותר/)) return full(pkg(c));
    if (has(/כמה (פגישות|שעות|פעמים)/)) return full(count(c));
    if (has(/פגיש\S* הבא|מתי .*(הבא|נפגש|קבוע|פגישה עם)|מתי הפגישה/) && !has(/אחרונ|קודמ/)) return full(next(c));
    if (has(/סיכום|פגיש\S* ה?(אחרונ|קודמ)|דיברנו|מה היה|מה עלה|על מה|נקודות/)) return full(lastTalk(c));
    if (has(/מתי/) && has(/אחרונ|היה/)) return full(count(c));
    if (has(/מתי/)) return full(next(c));
    r = search(rest, c);
    if (r) { r.more = [notebook(c, q)]; return full(r); }
    r = overview(c);
    if (rest.some(function (w) { return !STOP[w] && w.length > 2; }) && !has(/ספר|מידע|פרטים|מצב/)) {
      r.html = h`לא מצאתי על זה משהו כתוב אצל ${c.name}. ${c.notebookId ? "ההקלטות נמצאות במחברת שלו, ושם אפשר לשאול בחופשיות." : ""}<br>מה שאני כן יודע:<br>${r.html}`;
      r.more = [notebook(c, q)];
    }
    return full(r);
  }
  function aboutAll(t, has, words, about) {
    var m;
    if (has(/^ (תפתח|פתח|תעבור|עבור|קח אותי) /)) { m = SCREENS.filter(function (s) { return s[0].test(t); })[0]; if (m) { location.hash = m[1]; return { html: "פתחתי את המסך." }; } }
    if (about) { m = search(words); if (m) return m; }
    if (has(/חייב|חובות|לא שיל|פתוח(ה|ות) לתשלום/)) return owes();
    if (has(/בלי סיכום|אין .*סיכום|חסר.*סיכום|לא סיכמתי/)) return noSummary();
    if (has(/מתוזמנ|מיילים .*(מחכ|לצאת)/)) return scheduled();
    if (has(/לא (היה|היו|הגיע|הגיעו|קבע|קבעו)|נעלמ|זמן רב|להתקשר/)) return lost();
    if (has(/מחכ|לטפל|טיפול|דחוף|הודעות|בקשות/)) return waiting();
    if (has(/משימות|שיעורי/)) return openTasks();
    if (has(/משכנת|הלווא/)) return loans();
    if (has(/מחירון|מחירים|כמה עול|מחיר (של )?פגישה/)) return prices();
    if (has(/כמה לקוחות|מספר הלקוחות/)) return clients();
    if (has(/משפח|הבית/) || (has(/הוצא|כמה .*על/) && category(words))) return family(t, words);
    if (has(/הכנס|הרווח|רווח|נכנס|גביתי|נגבה|הוצא|יעד|עשיתי החודש/)) return business(t);
    if (!range(t) && !has(/יומן/) && (m = search(words))) return m;
    if (has(/פגיש|יומן|מי (בא|מגיע)|לו"?ז/) || (range(t) && words.length < 5)) return meetings(t);
    return search(words) || help(words, 2);
  }

  // ---------------------------------------------------------------- the window
  function chips(more) {
    more = (more || []).filter(Boolean); if (!more.length) return "";
    return h`<div class="ch-chips">${more.map(function (m) {
      if (m.href) return h`<a class="chip" href="${m.href}">${m.text} ←</a>`;
      if (m.nb) return h`<a class="chip nb" data-chat-nb="${m.q}" href="${Notebook.href(m.nb)}" target="_blank" rel="noopener">📓 ${m.text}</a>`;
      return h`<button type="button" class="chip" data-act="chatAsk" data-q="${m.q}" data-pick="${m.pick || ""}">${m.text}</button>`;
    })}</div>`;
  }
  function bubble(x) { return x.me ? h`<div class="ch-msg mine">${x.me}</div>` : h`<div class="ch-msg"><div>${x.html}</div>${chips(x.more)}</div>`; }
  function box() {
    var el = UI.$("#chat");
    if (el) return el;
    el = document.createElement("div"); el.id = "chat";
    UI.setHtml(el, h`<section class="ch-panel" id="chPanel" role="dialog" aria-label="שיחה עם ${name()}" hidden>
        <header>${robot(42)}<div><b>${name()}</b><div class="small">עונה מתוך מה ששמור במערכת</div></div>
          <button type="button" data-act="chatClear" title="שיחה חדשה" aria-label="שיחה חדשה">↺</button><button type="button" data-act="chatToggle" title="סגירה" aria-label="סגירה">✕</button></header>
        <div class="ch-log" id="chLog" role="log" aria-live="polite"></div>
        <form id="chForm"><button type="button" class="se-mic" id="chMic" aria-label="דיבור" aria-pressed="false">🎙</button><input type="text" id="chIn" autocomplete="off" maxlength="400" placeholder="מה לשאול?" aria-label="שאלה ל${name()}"><button class="btn btn-primary btn-sm">שליחה</button></form></section>
      <button type="button" class="ch-open" data-act="chatToggle" aria-label="שיחה עם ${name()}" aria-expanded="false">${robot(54)}<span>${name()}</span></button>`);
    UI.$("#app").appendChild(el);
    UI.$("#chForm").addEventListener("submit", function (e) { e.preventDefault(); var i = UI.$("#chIn"), q = i.value.trim(); i.value = ""; if (q) ask(q); });
    UI.$("#chMic").addEventListener("click", mic);
    el.addEventListener("keydown", function (e) { if (e.key === "Escape" && me.open) A.chatToggle(); });
    el.addEventListener("click", function (e) {
      var nb = e.target.closest("[data-chat-nb]"), a = e.target.closest("a[href^='#']");
      if (nb) navigator.clipboard.writeText(nb.dataset.chatNb).then(function () { UI.toast('השאלה הועתקה. במחברת: לסמן "כל המקורות" ולהדביק.'); }, function () { UI.toast("ההעתקה לא הצליחה. אפשר להקליד את השאלה במחברת.", true); });
      if (a && window.innerWidth < 700 && me.open) A.chatToggle();     // on a phone the window covers the screen it leads to
    });
    return el;
  }
  function add(x) {
    me.log.push(x);
    var l = UI.$("#chLog"), d = document.createElement("div");
    UI.setHtml(d, bubble(x)); var node = d.firstElementChild; l.appendChild(node);
    // a long answer is read from its beginning
    l.scrollTop = x.me ? l.scrollHeight : Math.max(0, node.offsetTop - 60);
  }
  function ask(q, pick) {
    if (!App.db) return;
    add({ me: pick ? pick.name : q });
    var r;
    try { r = answer(q, pick); } catch (e) { console.error(e); r = { html: "משהו השתבש בשאלה הזאת. אפשר לנסות לנסח אחרת." }; }
    add(r);
  }
  function mic() {
    var btn = UI.$("#chMic"), SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (me.rec) { me.rec.stop(); return; }
    if (!SR) { UI.toast("הדפדפן הזה לא תומך בדיבור. אפשר להקליד, או לפתוח את המערכת בכרום.", true); return; }
    var x = me.rec = new SR(), input = UI.$("#chIn");
    x.lang = "he-IL"; x.interimResults = true;
    x.onresult = function (e) {
      var r = e.results[e.results.length - 1], t = r[0].transcript;
      if (!me.open) return;
      if (r.isFinal) { input.value = ""; ask(t); } else input.value = t;
    };
    x.onerror = function (e) { if (e.error !== "no-speech" && e.error !== "aborted") UI.toast(/not-allowed|service/.test(e.error) ? "המיקרופון חסום. צריך לאשר אותו ליד כתובת האתר." : "הדיבור לא נקלט. אפשר לנסות שוב או להקליד.", true); };
    x.onend = function () { me.rec = null; btn.classList.remove("live"); btn.setAttribute("aria-pressed", "false"); };
    btn.classList.add("live"); btn.setAttribute("aria-pressed", "true");
    try { x.start(); } catch (e) { x.onend(); }
  }
  function clear() { me.log = []; me.client = null; var l = UI.$("#chLog"); if (l) l.innerHTML = ""; }
  A.chatToggle = function () {
    me.open = !me.open;
    UI.$("#chPanel").hidden = !me.open;
    UI.$("#chat").classList.toggle("open", me.open);
    UI.$(".ch-open").setAttribute("aria-expanded", String(me.open));
    if (!me.open) { if (me.rec) me.rec.abort(); UI.$(".ch-open").focus(); return; }
    if (!me.log.length) add(start());
    UI.$("#chIn").focus();
  };
  A.chatClear = function () { clear(); add(start()); };
  A.chatAsk = function (t) { ask(t.dataset.q, t.dataset.pick && App.client(t.dataset.pick)); };

  // called after entering, and on leaving: nothing of the conversation stays behind the login screen
  function mount() { box(); }
  function reset() { if (me.rec) me.rec.abort(); var el = UI.$("#chat"); if (el) el.remove(); me = { open: false, log: [], client: null, rec: null }; seen = {}; seenN = 0; }
  return { mount: mount, reset: reset, answer: answer };
})();
