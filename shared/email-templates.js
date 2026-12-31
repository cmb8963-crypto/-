/*
 * email-templates.js - the designed client e-mails.
 * Used by the admin app (live preview) and by the Apps Script backend (sending).
 * Email-client-safe HTML: tables + inline styles, RTL, no external CSS.
 */
var EmailTemplates = (function () {
  "use strict";

  var C = {
    gold: "#B8935A", goldDeep: "#96723F", goldLight: "#E4C9AE", ink: "#201A14",
    cream: "#FAF7F1", cream2: "#F2E9DA", muted: "#7C6F5D", border: "#E6DCC7", good: "#4C7A5E", warn: "#B85C38"
  };
  var FONT = "Heebo, Arial, 'Segoe UI', sans-serif";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }
  function money(n) { return Core.fmtMoney(n); }
  function dayName(s) { var d = Core.toDate(s); return d ? "יום " + Core.HE_DAYS[d.getDay()] : ""; }
  function when(s) {
    if (!s) return "";
    var t = Core.fmtTime(s);
    return dayName(s) + ", " + Core.fmtDate(s) + (t ? " בשעה " + t : "");
  }
  function firstName(client) {
    var parts = String((client && client.name) || "").replace(/\s*-.*$/, "").trim().split(/\s+/);
    return parts.length > 1 ? parts.slice(1).join(" ") : parts[0] || "";
  }

  function button(label, url) {
    if (!url || !/^https?:\/\//i.test(String(url))) return "";
    return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px auto 6px;"><tr>' +
      '<td align="center" bgcolor="' + C.goldDeep + '" style="border-radius:999px;">' +
      '<a href="' + esc(url) + '" target="_blank" style="display:inline-block;padding:13px 34px;font-family:' + FONT +
      ';font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;background:' + C.goldDeep + ';">' +
      esc(label) + '</a></td></tr></table>';
  }
  function heading(text) {
    return '<h2 style="margin:26px 0 10px;font-family:' + FONT + ';font-size:17px;color:' + C.goldDeep +
      ';border-bottom:1px solid ' + C.border + ';padding-bottom:6px;">' + esc(text) + '</h2>';
  }
  // free text the coach adds before sending (plain text, line breaks kept)
  function note(x) {
    var t = String((x && x.note) || "").trim();
    if (!t) return "";
    return para(t.split(/\r?\n/).map(esc).join("<br>"));
  }
  // the opening paragraph the coach can edit in place in the preview (x.intro overrides the saved text)
  function intro(x, key) {
    var t = String((x && x.intro) || (x && x.st && x.st[key]) || Core.DEFAULT_SETTINGS[key] || "").trim();
    return para(t.split(/\r?\n/).map(esc).join("<br>")).replace("<p ", '<p data-edit="intro" ');
  }
  // the greeting line, editable in place: this e-mail's text, else the one saved for the client, else "שלום <first name>,"
  function greeting(x) {
    var t = String((x && x.greeting) || (x && x.client && x.client.greeting) || ("שלום " + firstName(x && x.client) + ",")).trim();
    return para(t.split(/\r?\n/).map(esc).join("<br>")).replace("<p ", '<p data-edit="greeting" ');
  }
  function para(html) {
    return '<p style="margin:0 0 12px;font-family:' + FONT + ';font-size:15.5px;line-height:1.75;color:' + C.ink + ';">' + html + '</p>';
  }
  function bullets(items) {
    if (!items.length) return "";
    return '<ul style="margin:0 0 12px;padding:0 20px 0 0;font-family:' + FONT + ';font-size:15px;line-height:1.8;color:' + C.ink + ';">' +
      items.map(function (i) { return '<li style="margin-bottom:4px;">' + i + '</li>'; }).join("") + '</ul>';
  }
  // ---- free text -> blocks. Plain lines stay plain; **words** marked by the coach are bold;
  // a short line above a list (or ending with ":", or starting with #) is a sub-heading;
  // lines that start with "-", "*" or "•" are list items.
  function runs(line) {
    var out = [];
    String(line).split(/\*\*/).forEach(function (t, i, all) {
      if (t) out.push({ text: t, bold: i % 2 === 1 && i < all.length - 1 });
    });
    return out;
  }
  function plain(text) { return String(text == null ? "" : text).replace(/\*\*/g, ""); }
  function rich(text) {
    return String(text == null ? "" : text).split(/\r?\n/).map(function (l) {
      return runs(l).map(function (r) { return r.bold ? "<strong>" + esc(r.text) + "</strong>" : esc(r.text); }).join("");
    }).join("\n");
  }
  var BULLET = /^\s*(?:[-•·]|\*(?!\*))\s*/;
  function blocks(text) {
    var lines = String(text || "").split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) { return plain(l).trim(); });
    return lines.map(function (l, i) {
      if (BULLET.test(l)) return { type: "li", runs: runs(l.replace(BULLET, "")) };
      var hash = /^#{1,6}\s+/.test(l), whole = /^\*\*[^*]+\*\*:?$/.test(l);
      var txt = plain(l.replace(/^#{1,6}\s+/, "")).trim();
      var beforeList = i + 1 < lines.length && BULLET.test(lines[i + 1]);
      if (hash || (txt.length <= 60 && (whole || /:$/.test(txt) || (beforeList && !/[.,;!]$/.test(txt)))))
        return { type: "h", runs: [{ text: txt.replace(/^\d+[.)]\s*/, "").replace(/\s*:$/, "") }] };
      return { type: "p", runs: runs(l) };
    });
  }
  // Opening lines that only repeat "meeting summary - client name" / the date are not part of the summary itself.
  function dropOpening(text, clientName) {
    var lines = String(text || "").split(/\r?\n/), names = String(clientName || "").trim().split(/\s+/).filter(function (w) { return w.length > 1; });
    function repeats(l) {
      var t = plain(l).replace(/^#+\s*/, "").trim(), m;
      if (!t) return true;
      if (/^תאריך(\s+הפגישה)?\s*:?\s*[\d./-]+$/.test(t)) return true;
      if (/^פגיש(ה|ות)\s*(מס['׳]?\s*)?\d+(\s*[-–]\s*\d+)?\s*(\|\s*תאריך.{0,45})?$/.test(t)) return true;
      if (!(m = /^סיכום\s+ה?פגישה(\s+שלנו)?(\s*(מס['׳]?\s*)?\d+)?\s*[-–|:]?\s*(.*)$/.exec(t))) return false;
      var rest = m[4].replace(/\d{1,2}[./]\d{1,2}[./]\d{2,4}/g, "").split(/[\s\-–|,]+/).filter(Boolean);
      return rest.every(function (w) { return names.indexOf(w) !== -1; });
    }
    while (lines.length && repeats(lines[0])) lines.shift();
    return lines.join("\n");
  }
  // The one structure behind the e-mail, its preview and the PDF:
  // { title, main: blocks, homework: blocks, homeworkApart: true when it deserves its own page }
  function summaryDoc(sm, clientName) {
    var text = dropOpening(sm.points || sm.text || "", clientName), homework = String(sm.homework || "");
    if (!homework.trim()) {        // a full pasted summary may hold the homework at its end
      var lines = text.split(/\r?\n/), at = -1;
      lines.forEach(function (l, i) { if (i && /^שיעורי[ -]בית$/.test(plain(l).replace(/^[#\d.)\s]+/, "").replace(/:\s*$/, "").trim())) at = i; });
      if (at > 0) { homework = lines.slice(at + 1).join("\n"); text = lines.slice(0, at).join("\n"); }
    }
    var main = blocks(text), title = "";
    var first = main[0] && main[0].runs.map(function (r) { return r.text; }).join("");
    if (main.length > 1 && main[1].type !== "li" && (main[0].type === "h" || (main[0].type === "p" && first.length <= 60 && !/[.,;:!]$/.test(first)))) { title = first; main.shift(); }
    var dec = blocks(sm.decisions);
    if (dec.length) main = main.concat([{ type: "h", runs: [{ text: "מה הוחלט" }] }], dec);
    var hw = blocks(homework);
    var size = hw.reduce(function (n, b) { return n + b.runs.reduce(function (k, r) { return k + r.text.length; }, 0); }, 0);
    return { title: title, main: main, homework: hw, homeworkApart: hw.length > 2 || size > 240 };
  }
  var SFONT = "Assistant, Heebo, Arial, sans-serif";
  function blocksHtml(list) {
    return list.map(function (b) {
      var t = b.runs.map(function (r) { return r.bold ? '<strong style="font-weight:600;color:#14202F;">' + esc(r.text) + '</strong>' : esc(r.text); }).join("");
      if (b.type === "h") return '<div style="margin:20px 0 4px;font-family:' + SFONT + ';font-weight:400;font-size:18.5px;line-height:1.35;color:' + C.goldDeep + ';">' + t + '</div>';
      if (b.type === "li") return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="margin:0 0 7px;"><tr><td valign="top" style="width:18px;font-size:17px;line-height:1.7;color:' + C.gold + ';">&bull;</td>' +
        '<td style="font-family:' + SFONT + ';font-size:16.5px;line-height:1.7;color:#2b2b2b;text-align:right;">' + t + '</td></tr></table>';
      return '<p style="margin:0 0 11px;font-family:' + SFONT + ';font-weight:400;font-size:16.5px;line-height:1.75;color:#2b2b2b;">' + t + '</p>';
    }).join("");
  }
  function structured(text) { return blocksHtml(blocks(text)); }
  // the summary e-mail follows the coach's letterhead: logo, name, clean page, contact line
  function letterLayout(st, preheader, body) {
    var site = String(st.siteUrl || "").replace(/\/$/, ""), host = site.replace(/^https?:\/\//, "");
    var contact = [st.coachPhone, st.coachEmail, host].filter(Boolean).map(function (v) { return '<span dir="ltr">' + esc(v) + '</span>'; }).join(' &nbsp;|&nbsp; ');
    return '<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;600&display=swap" rel="stylesheet"><title>סיכום פגישה</title></head>' +
      '<body style="margin:0;padding:0;background:#eef0f1;direction:rtl;"><div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + esc(preheader) + '</div>' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef0f1;"><tr><td align="center" style="padding:24px 10px;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="max-width:640px;background:#ffffff;">' +
      '<tr><td style="padding:24px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="border-bottom:1px solid #dfe3e4;"><tr>' +
      (site ? '<td width="76" style="padding-bottom:14px;"><img src="' + esc(site) + '/assets/logo-mark.png" width="62" height="62" alt="" style="display:block;border:0;"></td>' : '') +
      '<td style="padding-bottom:14px;text-align:right;font-family:' + SFONT + ';"><div style="font-size:23px;font-weight:600;line-height:1.25;color:#14202F;">' + esc(st.coachName || "") + '</div>' +
      '<div style="font-size:15px;color:#56646b;">' + esc(st.coachTitle || "") + '</div></td></tr></table></td></tr>' +
      '<tr><td style="padding:22px 28px 10px;text-align:right;">' + body + '</td></tr>' +
      '<tr><td style="padding:10px 28px 24px;"><div style="border-top:1px solid #14202F;padding-top:12px;text-align:center;font-family:' + SFONT + ';font-size:14px;line-height:1.7;color:#14202F;">' +
      '<strong style="font-weight:600;">בהירות &bull; מיקוד &bull; התקדמות</strong><br>' + contact + '</div></td></tr>' +
      '</table></td></tr></table></body></html>';
  }
  function box(inner, bg) {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0;"><tr><td style="background:' +
      (bg || C.cream) + ';border:1px solid ' + C.border + ';border-radius:12px;padding:16px 18px;font-family:' + FONT + ';">' + inner + '</td></tr></table>';
  }
  function kvTable(rows) {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:' + FONT + ';font-size:14.5px;">' +
      rows.map(function (r, i) {
        return '<tr><td style="padding:9px 12px;border-bottom:1px solid ' + C.border + ';color:' + C.muted + ';width:45%;' + (i % 2 ? '' : 'background:#fff;') + '">' + esc(r[0]) +
          '</td><td style="padding:9px 12px;border-bottom:1px solid ' + C.border + ';color:' + C.ink + ';font-weight:700;' + (i % 2 ? '' : 'background:#fff;') + (r[2] ? 'color:' + r[2] + ';' : '') + '">' + r[1] + '</td></tr>';
      }).join("") + '</table>';
  }
  function progress(used, total) {
    var pct = total > 0 ? Math.max(0, Math.min(100, Math.round(used / total * 100))) : 0;
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 2px;"><tr>' +
      (pct > 0 ? '<td width="' + pct + '%" style="background:' + C.gold + ';height:10px;border-radius:999px;font-size:0;line-height:0;">&nbsp;</td>' : '') +
      (pct < 100 ? '<td style="background:' + C.cream2 + ';height:10px;border-radius:999px;font-size:0;line-height:0;">&nbsp;</td>' : '') +
      '</tr></table>';
  }

  function layout(st, preheader, title, body) {
    return '<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc(title) + '</title></head><body style="margin:0;padding:0;background:' + C.cream + ';direction:rtl;">' +
      '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + esc(preheader) + '</div>' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + C.cream + ';"><tr><td align="center" style="padding:28px 12px;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1px solid ' + C.border + ';border-radius:18px;overflow:hidden;" dir="rtl">' +
      '<tr><td style="height:5px;background:' + C.gold + ';font-size:0;line-height:0;">&nbsp;</td></tr>' +
      '<tr><td style="padding:26px 30px 6px;text-align:right;font-family:' + FONT + ';">' +
      '<div style="font-size:12.5px;color:' + C.muted + ';letter-spacing:.3px;margin-bottom:4px;">' + esc(st.businessName || st.coachName || "") + '</div>' +
      '<h1 style="margin:0;font-family:\'Frank Ruhl Libre\',Georgia,serif;font-size:25px;line-height:1.35;color:' + C.ink + ';">' + esc(title) + '</h1>' +
      '</td></tr><tr><td style="padding:14px 30px 26px;text-align:right;">' + body + '</td></tr>' +
      '<tr><td style="padding:16px 30px 22px;border-top:1px solid ' + C.border + ';background:' + C.cream + ';font-family:' + FONT + ';font-size:12.5px;color:' + C.muted + ';line-height:1.7;text-align:right;">' +
      'בברכה,<br><strong style="color:' + C.ink + ';">' + esc(st.coachName || "") + '</strong><br>' +
      (st.siteUrl ? '<a href="' + esc(st.siteUrl) + '" style="color:' + C.goldDeep + ';text-decoration:none;">' + esc(String(st.siteUrl).replace(/^https?:\/\//, "")) + '</a><br>' : '') +
      '<span style="font-size:11.5px;">המייל נשלח אליך באופן אישי. המידע בו מיועד לך בלבד.</span>' +
      '</td></tr></table></td></tr></table></body></html>';
  }

  var T = {};

  // 1. Welcome / system opened
  T.welcome = function (x) {
    var body = para("שלום " + esc(firstName(x.client)) + ",") +
      para("שמח לבשר שפתחנו עבורך אזור אישי במערכת - מקום אחד מסודר שבו אפשר לראות בכל רגע:") +
      bullets([
        "<strong>איפה אוחזים בתהליך</strong> - כמה פגישות התקיימו וכמה נותרו",
        "<strong>מתי הפגישה הבאה</strong> - ואפשרות לבקש לקבוע פגישה",
        "<strong>סיכומי הפגישות</strong> - נקודות, החלטות ושיעורי בית",
        "<strong>מצב התשלומים</strong> - מה שולם ומה נשאר",
        "<strong>יצירת קשר</strong> - לכתוב לי ישירות, כולל צילום מסך או קובץ"
      ]) +
      (x.setupUrl ? para("כדי להיכנס בפעם הראשונה יש לבחור סיסמה אישית:") + button("בחירת סיסמה וכניסה", x.setupUrl) +
        '<p style="text-align:center;margin:0 0 14px;font-family:' + FONT + ';font-size:12.5px;color:' + C.muted + ';">הקישור תקף ל-' + esc(x.validity || "7 ימים") + '</p>'
        : button("כניסה לאזור האישי", x.portalUrl)) +
      box('<div style="font-size:14px;color:' + C.muted + ';line-height:1.7;">המערכת חדשה ונמצאת בתהליך למידה ושיפור. אם משהו לא ברור או שחסר לך משהו - אשמח מאוד לשמוע.</div>');
    return { subject: "בסיעתא דשמיא - פתחנו עבורך אזור אישי", html: layout(x.st, "האזור האישי שלך מוכן", "בסיעתא דשמיא, פתחנו את המערכת!", body) };
  };

  // 2. Choose / reset password
  T.password = function (x) {
    var body = para("שלום " + esc(firstName(x.client)) + ",") +
      para("לבחירת סיסמה חדשה לאזור האישי יש ללחוץ על הכפתור:") +
      button("בחירת סיסמה", x.setupUrl) +
      '<p style="text-align:center;margin:0 0 14px;font-family:' + FONT + ';font-size:12.5px;color:' + C.muted + ';">הקישור תקף ל-' + esc(x.validity || "שעה") + ' בלבד.</p>' +
      para('<span style="font-size:13.5px;color:' + C.muted + ';">אם לא ביקשת לבחור סיסמה - אפשר להתעלם מהמייל, דבר לא ישתנה.</span>');
    return { subject: "בחירת סיסמה לאזור האישי", html: layout(x.st, "קישור לבחירת סיסמה", "בחירת סיסמה", body) };
  };

  // 3. Reminder to book the next session
  T.reminder = function (x) {
    var last = x.account && x.account.lastHeld;
    var body = para("שלום " + esc(firstName(x.client)) + ",") +
      para(last ? "מאז הפגישה שלנו ב" + esc(when(last.date).split(" בשעה")[0]) + ", עדיין לא קבענו את הפגישה הבאה." :
        "עדיין לא קבענו את הפגישה הבאה שלנו.") +
      (x.portalUrl ? para("כדי לשמור על הרצף וההתקדמות - אפשר לבחור מועד נוח ישירות מהאזור האישי:") + button("קביעת הפגישה הבאה", x.bookingUrl || x.portalUrl)
        : para("כדי לשמור על הרצף וההתקדמות - אשמח שנקבע מועד. אפשר פשוט להשיב למייל הזה.")) +
      (x.account && x.account.currentPackage ? box('<div style="font-size:14px;color:' + C.ink + ';">נותרו בסל: <strong>' +
        Core.round2(x.account.currentPackage.remaining) + " " + (x.account.currentPackage.unitType === "hour" ? "שעות" : "פגישות") + '</strong></div>') : "");
    return { subject: "נקבע את הפגישה הבאה?", html: layout(x.st, "עדיין לא קבענו את הפגישה הבאה", "נקבע את הפגישה הבאה?", body) };
  };

  // 4. Account / payments status - written so the client understands it at a glance:
  //    the bottom line first, then what was bought, what was paid, and where the package stands.
  T.account = function (x) {
    var a = x.account, c = x.client;
    var bal = a.balance;
    function unitWord(t) { return t === "hour" ? "שעות" : "פגישות"; }
    function n(v) { return String(Core.round2(v)); }
    function table(head, rows, foot) {
      var td = 'padding:9px 10px;border-bottom:1px solid ' + C.border + ';';
      return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:' + FONT + ';font-size:14px;color:' + C.ink + ';">' +
        '<tr>' + head.map(function (hd, i) { return '<td style="' + td + 'color:' + C.muted + ';font-size:12.5px;' + (i ? 'text-align:left;' : '') + '">' + hd + '</td>'; }).join("") + '</tr>' +
        rows.map(function (r) { return '<tr>' + r.map(function (v, i) { return '<td style="' + td + (i ? 'text-align:left;white-space:nowrap;' : '') + '">' + v + '</td>'; }).join("") + '</tr>'; }).join("") +
        (foot ? '<tr>' + foot.map(function (v, i) { return '<td style="padding:10px;font-weight:700;' + (i ? 'text-align:left;white-space:nowrap;' : '') + '">' + v + '</td>'; }).join("") + '</tr>' : "") +
        '</table>';
    }

    // 1. the bottom line
    var summary = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 4px;"><tr>' +
      [["סה\"כ לתשלום", money(a.totalCharges), C.ink], ["שולם", money(a.totalPaid), C.good],
        [bal < 0 ? "יתרת זכות" : "נשאר לתשלום", money(Math.abs(bal)), bal > 0.5 ? C.warn : C.good]].map(function (k) {
        return '<td align="center" style="padding:12px 6px;background:' + C.cream + ';border:1px solid ' + C.border + ';border-radius:12px;font-family:' + FONT + ';">' +
          '<div style="font-size:12.5px;color:' + C.muted + ';">' + k[0] + '</div><div style="font-size:21px;font-weight:700;color:' + k[2] + ';margin-top:2px;">' + k[1] + '</div></td>';
      }).join('<td width="8" style="font-size:0;">&nbsp;</td>') + '</tr></table>';

    // 2. what was bought / charged
    var bought = a.packages.map(function (p) {
      var what = esc(p.name || Core.packageName(p.units, p.unitType));
      var covered = a.sessions.filter(function (s) { return p.sessions.indexOf(s.id) !== -1; });
      var hours = covered.reduce(function (t, s) { return t + Core.num(s.durationMin || 60) / 60; }, 0);
      var detail = p.endDate ? "כל הפגישות מ-" + Core.fmtDate(p.startDate) + " עד " + Core.fmtDate(p.endDate) + " (" + covered.length + " פגישות, " + n(hours) + " שעות)"
        : "נרכש ב-" + Core.fmtDate(p.startDate) + " · " + n(p.units) + " " + unitWord(p.unitType);
      return [what + '<div style="font-size:12.5px;color:' + C.muted + ';">' + esc(detail) + (p.discount > 0 ? " · כולל הנחה " + money(p.discount) : "") + '</div>', money(p.price)];
    });
    var extra = a.chargeLines.filter(function (l) { return l.kind === "session"; });
    if (extra.length) bought.push(["פגישות מחוץ לסל" + '<div style="font-size:12.5px;color:' + C.muted + ';">' + extra.length + " פגישות: " +
      esc(extra.map(function (l) { return Core.fmtDate(l.date); }).join(" · ")) + '</div>', money(extra.reduce(function (s, l) { return s + l.amount; }, 0))]);
    a.chargeLines.filter(function (l) { return l.kind === "monthly" || l.kind === "oneoff"; }).forEach(function (l) {
      bought.push([esc(l.label) + (l.date ? '<div style="font-size:12.5px;color:' + C.muted + ';">' + Core.fmtDate(l.date) + '</div>' : ""), money(l.amount)]);
    });

    // 3. payments
    var pays = a.payments.map(function (p) {
      return [Core.fmtDate(p.date) + (Core.PAY_METHODS[p.method] ? ' <span style="color:' + C.muted + ';font-size:12.5px;">· ' + esc(Core.PAY_METHODS[p.method]) + '</span>' : ""), money(p.amount)];
    });

    // 4. where the current package stands
    var pkg = a.currentPackage, pkgBox = "";
    if (pkg && !pkg.endDate) {
      var u = unitWord(pkg.unitType);
      pkgBox = heading("הסל הנוכחי: " + (pkg.name || Core.packageName(pkg.units, pkg.unitType))) +
        para("נוצלו <strong>" + n(pkg.used) + "</strong> מתוך " + n(pkg.units) + " " + u + " · נשארו לך <strong style=\"color:" + C.good + ";\">" + n(pkg.remaining) + " " + u + "</strong>") +
        progress(pkg.used, pkg.units);
    }

    var body = greeting(x) +
      note(x) +
      intro(x, "accountIntro") +
      summary +
      (bought.length ? heading("מה כולל החשבון") + table(["פירוט", "סכום"], bought, ["סה\"כ", money(a.totalCharges)]) : "") +
      heading("תשלומים שהתקבלו") +
      (pays.length ? table(["תאריך", "סכום"], pays, ["סה\"כ שולם", money(a.totalPaid)]) : para("עדיין לא התקבלו תשלומים.")) +
      pkgBox +
      para('<span style="font-size:14px;">פגישות שהתקיימו עד היום: <strong>' + a.heldCount + '</strong> · הפגישה הבאה: <strong>' +
        (a.nextSession ? esc(when(a.nextSession.date)) : "עדיין לא נקבעה") + '</strong></span>') +
      box('<div style="font-size:14.5px;font-weight:700;color:' + (bal > 0.5 ? C.warn : C.good) + ';">' +
        (bal > 0.5 ? "נשאר לתשלום " + money(bal) + ". אודה להסדר התשלום בהקדם - לכל שאלה אני כאן." : bal < -0.5 ? "יש לזכותך " + money(-bal) + ". תודה!" : "הכל מסודר. תודה!") + '</div>') +
      button("לאזור האישי", x.portalUrl);
    return { subject: "סיכום מצב החשבון", html: layout(x.st, bal > 0.5 ? "נשאר לתשלום " + money(bal) : "מצב החשבון שלך", "מצב החשבון", body) };
  };

  // 4b. Gentle payment reminder: the balance first, then what it is for. What was paid appears
  //     only in a small line at the end; a package is mentioned only if the client has one.
  T.payment = function (x) {
    var a = x.account, c = x.client, bal = Core.round2(a.balance);
    var li = 'padding:7px 4px;border-bottom:1px solid ' + C.border + ';font-family:' + FONT + ';font-size:14px;color:' + C.ink + ';';
    function both(d) { return Core.fmtDate(d) + " · " + Core.hebDate(d); }
    // a collapsible list: "<details>" opens with an arrow in Apple Mail / Outlook app / most phones;
    // mail apps that do not support it (e.g. Gmail) simply show the list open.
    function fold(title, items) {
      if (!items.length) return "";
      return '<details style="margin:14px 0 4px;border:1px solid ' + C.border + ';border-radius:12px;padding:10px 14px;font-family:' + FONT + ';">' +
        '<summary style="cursor:pointer;font-size:15px;font-weight:700;color:' + C.goldDeep + ';">' + esc(title) + '</summary>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin-top:8px;">' +
        items.join("") + '</table></details>';
    }
    var sessions = a.chargeLines.filter(function (l) { return l.kind === "session" && l.date; })
      .sort(function (p, q) { return String(p.date).localeCompare(String(q.date)); })
      .map(function (l) {
        var late = String(l.label || "").indexOf("ביטול") === 0;
        return '<tr><td style="' + li + '">' + esc(both(l.date)) + (late ? ' <span style="color:' + C.muted + ';font-size:12.5px;">(ביטול באיחור)</span>' : "") + '</td></tr>';
      });
    var site = x.st.siteUrl ? '<a href="' + esc(x.st.siteUrl) + '" style="color:' + C.goldDeep + ';font-weight:700;text-decoration:none;">' + esc(String(x.st.siteUrl).replace(/^https?:\/\//, "")) + '</a>' : "";
    var next = a.nextSession ? para("הפגישה הבאה שלנו: <strong>" + esc(when(a.nextSession.date)) + "</strong>")
      : x.st.bookingLink || x.bookingUrl ? button("לקביעת פגישה נוספת", x.bookingUrl || x.st.bookingLink) : "";
    var body = greeting(x) +
      intro(x, "paymentIntro") +
      note(x) +
      // one clear box: the amount and the request, together
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 6px;"><tr><td align="center" style="padding:22px 14px 20px;background:' + C.cream + ';border:1px solid ' + C.border + ';border-radius:14px;font-family:' + FONT + ';">' +
        '<div style="font-size:13px;color:' + C.muted + ';">יתרה לתשלום</div>' +
        '<div style="font-size:34px;font-weight:700;color:' + C.goldDeep + ';margin:2px 0 8px;">' + money(bal) + '</div>' +
        '<div style="font-size:15px;color:' + C.ink + ';">אודה להסדר התשלום בהקדם!</div></td></tr></table>' +
      fold("לצפייה בתאריכי הפגישות", sessions) +
      next +
      '<div style="margin:22px 0 0;font-family:' + FONT + ';font-size:15px;line-height:1.8;color:' + C.ink + ';">' +
        (next ? "לכל שאלה" : "לקביעת פגישה נוספת או לכל שאלה") + " - אפשר פשוט להשיב למייל הזה." +
        (site ? '<br>מוזמן להיכנס להתרשם: ' + site : "") +
        '<br><br>תודה רבה!</div>';
    return { subject: "תזכורת לתשלום - יתרה של " + money(bal), html: layout(x.st, "יתרה לתשלום " + money(bal), "תזכורת לתשלום", body) };
  };

  // 5. Session summary
  T.summary = function (x) {
    var s = x.session || {}, sm = x.summary || {}, d = summaryDoc(sm, x.client && x.client.name);
    function title(t) { return '<h1 style="margin:0 0 12px;font-family:' + SFONT + ';font-size:24px;font-weight:600;line-height:1.3;color:#14202F;">' + esc(t) + '</h1>'; }
    var day = s.date ? Core.fmtDate(s.date) : "", name = "סיכום הפגישה" + (day ? " - " + day : "");
    // all the summaries of a client share one subject (one conversation), so the date must be seen inside
    var dated = x.oneThread && day && String(d.title || "").indexOf(day) === -1;
    var body = (dated ? '<div style="margin:0 0 6px;font-family:' + SFONT + ';font-size:15px;color:' + C.goldDeep + ';">פגישה מתאריך ' + day + '</div>' : "") +
      (d.title ? title(d.title) : "") + blocksHtml(d.main) +
      (!d.homework.length ? "" : d.homeworkApart ? '<div style="width:90px;border-top:2px solid ' + C.gold + ';margin:28px 0 22px;font-size:0;line-height:0;">&nbsp;</div>' + title("שיעורי בית") + blocksHtml(d.homework)
        : blocksHtml([{ type: "h", runs: [{ text: "שיעורי בית" }] }].concat(d.homework))) +
      // only when the owner ticked it for this e-mail
      (x.recordings || []).map(function (r, i, all) { return button("להקלטת הפגישה" + (all.length > 1 ? " - חלק " + (i + 1) : ""), r.url); }).join("");
    return { subject: x.oneThread ? "סיכומי הפגישות שלנו" : name, fileName: name, html: letterLayout(x.st, dated ? name : d.title || "סיכום הפגישה", body) };
  };

  // 6. Session invitation / confirmation
  T.invite = function (x) {
    var s = x.session || (x.account && x.account.nextSession);
    var body = para("שלום " + esc(firstName(x.client)) + ",") +
      (s ? para("נקבעה לנו פגישה:") + box(kvTable([
        ["מועד", esc(when(s.date))],
        ["משך", (Core.num(s.durationMin) || 60) + " דקות"],
        ["מיקום", esc(s.location || "יעודכן")]
      ]), "#fff") : para("עדיין לא נקבע מועד לפגישה הבאה.")) +
      para(x.portalUrl ? "אם יש משהו שכדאי שאדע לפני הפגישה - אפשר לכתוב לי דרך האזור האישי." : "אם יש משהו שכדאי שאדע לפני הפגישה - אפשר פשוט להשיב למייל הזה.") +
      button("לאזור האישי", x.portalUrl);
    return { subject: s ? "זימון לפגישה - " + Core.fmtDate(s.date) : "זימון לפגישה", html: layout(x.st, s ? when(s.date) : "", "זימון לפגישה", body) };
  };

  // 8. Homework, once, some days after the meeting. Every task has its own "done" button.
  T.homework = function (x) {
    var td = 'padding:11px 0;border-bottom:1px solid ' + C.border + ';font-family:' + FONT + ';font-size:15.5px;line-height:1.6;color:' + C.ink + ';';
    var hello = String((x.client && x.client.greeting) || ("שלום " + firstName(x.client) + ", מה שלומך?"));
    var next = x.account && x.account.nextSession;
    var body = para(esc(hello)) + para("תזכורת קטנה ממה שסיכמנו בפגישה:") +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl">' + (x.tasks || []).map(function (t) {
        return '<tr><td style="' + td + '">' + esc(t.text) + '</td><td style="' + td + 'text-align:left;white-space:nowrap;padding-right:12px;">' +
          (t.url ? '<a href="' + esc(t.url) + '" target="_blank" style="display:inline-block;padding:7px 16px;border:1.5px solid ' + C.gold + ';border-radius:999px;color:' + C.goldDeep + ';font-weight:700;font-size:14px;text-decoration:none;">עשיתי &#10003;</a>' : "") + '</td></tr>';
      }).join("") + '</table>' +
      '<div style="height:16px;"></div>' + para(next ? "בהצלחה, ונתראה ב" + esc(dayName(next.date)) + "!" : "בהצלחה!");
    return { subject: "תזכורת קטנה מהפגישה שלנו", html: layout(x.st, "מה שסיכמנו בפגישה", "תזכורת קטנה מהפגישה שלנו", body) };
  };

  // 9. The day before a meeting
  T.meeting = function (x) {
    var s = x.session, d = Core.toDate(s.date), now = x.now || new Date();
    var days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
    var day = days === 0 ? "היום" : days === 1 ? "מחר" : "ב" + dayName(s.date), time = Core.fmtTime(s.date);
    var link = s.meetUrl || (/https?:\/\/\S+/.exec(String(s.location || "")) || [""])[0], place = String(s.location || "").replace(/https?:\/\/\S+/g, "").trim();
    var body = para("שלום " + esc(firstName(x.client)) + ",") + para("תזכורת קטנה, אנחנו נפגשים " + esc(day) + ":") +
      box(kvTable([["מועד", esc(when(s.date))]].concat(place || !link ? [["מיקום", esc(place || "יעודכן")]] : [["מיקום", "פגישה מקוונת"]])), "#fff") +
      button("כניסה לפגישה", link) + para("אם משהו השתנה, אפשר פשוט להשיב למייל הזה.");
    return { subject: "תזכורת: ניפגש " + day + (time ? " בשעה " + time : ""), html: layout(x.st, when(s.date), "ניפגש " + day, body) };
  };

  var TYPES = {
    welcome: "ברוכים הבאים (פתיחת המערכת)",
    password: "בחירת / איפוס סיסמה",
    reminder: "תזכורת לקביעת פגישה",
    account: "סיכום מצב חשבון ותשלומים",
    payment: "תזכורת לתשלום",
    summary: "סיכום פגישה",
    invite: "זימון לפגישה",
    homework: "תזכורת שיעורי בית",
    meeting: "תזכורת לפגישה"
  };

  function render(type, ctx) {
    if (!T[type]) throw new Error("Unknown email template: " + type);
    ctx.st = ctx.st || Core.DEFAULT_SETTINGS;
    // Until the personal area is opened to clients, e-mails carry no link to it
    // (the welcome / password e-mails are the invitation itself, so they keep theirs).
    if (!Core.bool(ctx.st.portalInEmails) && type !== "welcome" && type !== "password") { ctx.portalUrl = ""; ctx.bookingUrl = ""; }
    return T[type](ctx);
  }

  return { TYPES: TYPES, render: render, structured: structured, summaryDoc: summaryDoc, rich: rich, plain: plain };
})();
if (typeof module !== "undefined" && module.exports) module.exports = EmailTemplates;
