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
  // Free text -> structured list: plain lines become bold topics, lines that
  // start with "-", "*" or "•" become sub-items under the previous topic.
  function structured(text) {
    var lines = String(text || "").split(/\r?\n/).map(function (l) { return l.replace(/\s+$/, ""); }).filter(function (l) { return l.trim(); });
    if (!lines.length) return "";
    var html = "", open = false;
    lines.forEach(function (l) {
      var sub = /^\s*[-*•·]\s*/.test(l);
      var txt = esc(l.replace(/^\s*[-*•·]\s*/, "").replace(/^\s*\d+[.)]\s*/, ""));
      if (sub) {
        if (!open) { html += '<ul style="margin:2px 0 10px;padding:0 22px 0 0;color:' + C.ink + ';">'; open = true; }
        html += '<li style="margin-bottom:3px;font-size:14.5px;line-height:1.7;">' + txt + '</li>';
      } else {
        if (open) { html += '</ul>'; open = false; }
        html += '<div style="margin:10px 0 4px;font-weight:700;font-size:15.5px;color:' + C.ink + ';">' + txt + '</div>';
      }
    });
    if (open) html += '</ul>';
    return '<div style="font-family:' + FONT + ';">' + html + '</div>';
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
    var s = x.session || {}, sm = x.summary || {}, a = x.account;
    var pkg = a && a.currentPackage;
    var body = para("שלום " + esc(firstName(x.client)) + ",") +
      para("תודה על הפגישה" + (s.date ? " ב" + esc(when(s.date)) : "") + ". הנה הסיכום שלה:") +
      (sm.points ? heading("נקודות שעלו בפגישה") + structured(sm.points) : "") +
      (sm.text && !sm.points ? heading("סיכום") + structured(sm.text) : "") +
      (sm.decisions ? heading("החלטות שהתקבלו") + structured(sm.decisions) : "") +
      (sm.recordingUrl ? button("להקלטת הפגישה", sm.recordingUrl) : "") +
      (sm.homework ? heading("שיעורי בית") + box(structured(sm.homework), "#FFFDF8") : "") +
      (a ? heading("מצב התהליך") + kvTable([
        ["פגישות שהתקיימו", String(a.heldCount)],
        pkg ? ["נשאר זיכוי בסל", Core.round2(pkg.remaining) + " מתוך " + Core.round2(pkg.units) + " " + (pkg.unitType === "hour" ? "שעות" : "פגישות") + " (" + money(pkg.credit) + ")"] : ["הפגישה הבאה", a.nextSession ? esc(when(a.nextSession.date)) : "עדיין לא נקבעה"]
      ]) + (pkg ? progress(pkg.used, pkg.units) : "") : "") +
      (a && a.nextSession ? para('<br>הפגישה הבאה: <strong>' + esc(when(a.nextSession.date)) + '</strong>')
        : x.portalUrl ? button("קביעת הפגישה הבאה", x.bookingUrl || x.portalUrl) : para("לקביעת הפגישה הבאה - אפשר פשוט להשיב למייל הזה."));
    return { subject: "סיכום הפגישה" + (s.date ? " - " + Core.fmtDate(s.date) : ""), html: layout(x.st, "סיכום, החלטות ושיעורי בית", "סיכום הפגישה שלנו", body) };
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

  var TYPES = {
    welcome: "ברוכים הבאים (פתיחת המערכת)",
    password: "בחירת / איפוס סיסמה",
    reminder: "תזכורת לקביעת פגישה",
    account: "סיכום מצב חשבון ותשלומים",
    payment: "תזכורת לתשלום",
    summary: "סיכום פגישה",
    invite: "זימון לפגישה"
  };

  function render(type, ctx) {
    if (!T[type]) throw new Error("Unknown email template: " + type);
    ctx.st = ctx.st || Core.DEFAULT_SETTINGS;
    // Until the personal area is opened to clients, e-mails carry no link to it
    // (the welcome / password e-mails are the invitation itself, so they keep theirs).
    if (!Core.bool(ctx.st.portalInEmails) && type !== "welcome" && type !== "password") { ctx.portalUrl = ""; ctx.bookingUrl = ""; }
    return T[type](ctx);
  }

  return { TYPES: TYPES, render: render, structured: structured };
})();
if (typeof module !== "undefined" && module.exports) module.exports = EmailTemplates;
