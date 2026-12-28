/* done.js - the "done" button of the homework e-mail. The signed link marks one task and shows only its text. */
(function () {
  "use strict";
  var token = new URLSearchParams(location.search).get("t") || "", $ = function (id) { return document.getElementById(id); }, undo = false;
  function show(title, text, again) { $("title").textContent = title; $("text").textContent = text; $("again").hidden = !again; $("again").textContent = again || ""; }
  async function mark() {
    if (!token) { show("זו רק דוגמה", "במייל אמיתי, הלחיצה מסמנת שהמשימה בוצעה."); return; }
    show("רגע, מסמנים...", "");
    try {
      var res = await fetch(window.CRM_CONFIG.apiUrl, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, credentials: "omit", redirect: "follow", body: JSON.stringify({ action: "taskDone", t: token, undo: undo }) });
      var r = await res.json();
      if (r.ok) show(undo ? "הסימון בוטל" : "כל הכבוד!", (undo ? "עדיין פתוח: " : "סימנו שבוצע: ") + r.text, undo ? "לסמן שבוצע" : "סימנתי בטעות");
      else if (r.error === "expired") show("הקישור כבר לא פעיל", "אפשר פשוט להשיב למייל.");
      else show("משהו לא הסתדר", "אפשר לנסות שוב, או להשיב למייל.", "לנסות שוב");
      if (r.ok) $("again").onclick = function () { undo = !undo; mark(); }; else $("again").onclick = mark;
    } catch (e) { show("אין חיבור כרגע", "אפשר לנסות שוב בעוד רגע.", "לנסות שוב"); $("again").onclick = mark; }
  }
  mark();
})();
