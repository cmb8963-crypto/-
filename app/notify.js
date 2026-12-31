/* notify.js - a notification of the computer itself when something finishes while the owner is busy in another window.
 * It carries the same short message the screen shows, without names and addresses: the corner of the screen
 * can be seen by others (for example while sharing the screen in a meeting). Turned on once for each browser. */
var Notify = (function () {
  "use strict";
  var h = UI.h, KEY = "crm_desktop_note", shown = [];
  var A = window.Actions = window.Actions || {};
  function can() { return "Notification" in window && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent); }
  function wanted() { try { return localStorage.getItem(KEY) === "on"; } catch (e) { return false; } }
  function on() { return can() && wanted() && Notification.permission === "granted"; }
  function name() { return String((App.db && App.settings().assistantName) || "צפוני"); }
  function clean(t) {
    t = String(t).replace(/\s*(אל |ל-?)?[^\s@]+@[^\s@]+\.[A-Za-z.]+/g, "");
    ((App.db && App.db.clients) || []).forEach(function (c) { if (c.name && t.indexOf(c.name) !== -1) t = t.split(c.name).join("הלקוח"); });
    return t.trim();
  }
  function put(title, text) {
    try {
      var n = new Notification(title, { body: text, icon: new URL("../assets/logo-mark.png", location.href).href, lang: "he", dir: "rtl", requireInteraction: true });
      n.onclick = function () { window.focus(); n.close(); };
      shown.push(n);
    } catch (e) { /* the message on the screen itself is still there */ }
  }
  // every message of the system passes here; the small ones and those already seen are left out
  function said(msg, bad) {
    if (!on() || document.hasFocus() || (!bad && /^(נשמר|נמחק|הועתק|.{0,20}הועתק)/.test(msg))) return;
    put(bad ? name() + ": משהו לא הסתיים" : name() + ": סיימתי", clean(msg));
  }
  window.addEventListener("focus", function () { shown.forEach(function (n) { n.close(); }); shown = []; });

  A.noteOn = async function (t) {
    var p = await Notification.requestPermission();
    if (p !== "granted") { UI.toast("הדפדפן חוסם התראות. לוחצים על הסמל שליד כתובת האתר ומאשרים \"התראות\".", true); return; }
    try { localStorage.setItem(KEY, "on"); } catch (e) {}
    if (t.closest(".nb")) t.remove();
    App.render(); UI.toast("ההתראות הופעלו במחשב הזה");
  };
  A.noteOff = function () { try { localStorage.removeItem(KEY); } catch (e) {} App.render(); UI.toast("ההתראות כובו במחשב הזה"); };
  A.noteTry = function () { UI.toast("אפשר לעבור לחלון אחר. ההתראה תופיע בעוד 5 שניות."); setTimeout(function () { put(name() + ": סיימתי", "זו דוגמה. ככה תיראה התראה כשפעולה מסתיימת."); }, 5000); };
  function settingsCard() {
    return h`<div class="card" id="setNotify"><div class="card-title"><h3>התראות במחשב</h3>${on() ? h`<span class="badge good">פועל במחשב הזה</span>` : h`<span class="badge">כבוי</span>`}</div>
      <p class="small muted">כשפעולה מסתיימת ואתה בחלון אחר, תקפוץ התראה של המחשב: מה הסתיים, או מה לא הצליח. בלי שמות לקוחות. צריך להשאיר את המערכת פתוחה ברקע.</p>
      <div class="row" style="margin-top:12px">${!can() ? h`<span class="small">זמין רק בדפדפן במחשב.</span>` : on() ? h`<button class="btn btn-outline" data-act="noteTry">לנסות התראה</button><button class="btn btn-ghost" data-act="noteOff">כיבוי</button>` : h`<button class="btn btn-primary" data-act="noteOn">הפעלה</button>`}</div></div>`;
  }
  return { said: said, on: on, can: can, settingsCard: settingsCard };
})();
