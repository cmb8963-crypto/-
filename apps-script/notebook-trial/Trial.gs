/*
 * A small, separate trial: can Apps Script use Gemini Notebook (NotebookLM) by itself?
 * It runs in its own Apps Script project, uses made-up text only, and never touches the management system.
 * Run: testNotebook
 */
var HOST = "https://notebook.googleapis.com";

function testNotebook() {
  var step = "פתיחת מחברת";
  try {
    var nb = rest("post", "/v1/notebooks", { displayName: "ניסיון חיבור - אפשר למחוק" });
    Logger.log("1. נפתחה מחברת");

    step = "העלאת קובץ";
    var up = uploadFile(nb.name, "פגישה בדויה.txt", "text/plain", Utilities.newBlob(
      "סיכום גולמי של פגישה בדויה. ישראל סיפר שקשה לו לסיים משימות בזמן. " +
      "הוחלט לעבוד שעה אחת בכל בוקר בלי טלפון. עד הפגישה הבאה ישראל יכתוב שלוש משימות לכל יום.").getBytes());
    Logger.log("2. הקובץ הועלה");

    step = "עיבוד הקובץ";
    var src = up.source, tries = 0;
    while (src.state !== "ACTIVE") {
      if (src.state === "FAILED") throw new Error("הנוטבוק לא הצליח לקרוא את הקובץ: " + JSON.stringify(src.error || {}));
      if (++tries > 40) throw new Error("הקובץ עוד בעיבוד אחרי יותר משלוש דקות");
      Utilities.sleep(5000);
      src = rest("get", "/v1/" + src.name);
    }
    Logger.log("3. הנוטבוק קרא את הקובץ");

    step = "בקשת סיכום";
    var ans = tool("ask_notebook", { name: nb.name, sources: [src.name],
      query: "כתוב בעברית סיכום פגישה קצר, עם הכותרות: על מה דיברנו, מה הוחלט, שיעורי בית." });
    if (!ans.answer) throw new Error("לא התקבלה תשובה: " + (ans.noAnswerReason || JSON.stringify(ans)));
    Logger.log("4. הסיכום שהתקבל:\n\n" + ans.answer);
    Logger.log("הניסיון הצליח!");
  } catch (e) {
    Logger.log("הניסיון נעצר בשלב: " + step + "\n" + (e.message || e));
  }
}

function send(url, opts) {
  opts.headers = Object.assign({ Authorization: "Bearer " + ScriptApp.getOAuthToken() }, opts.headers || {});
  opts.muteHttpExceptions = true;
  var r = UrlFetchApp.fetch(url, opts), code = r.getResponseCode(), text = r.getContentText();
  if (code >= 300) throw new Error("שגיאה " + code + ": " + text.slice(0, 1500));
  return text;
}
function rest(method, path, body) {
  var o = { method: method };
  if (body) { o.contentType = "application/json"; o.payload = JSON.stringify(body); }
  return JSON.parse(send(HOST + path, o));
}
function uploadFile(notebook, name, mime, bytes) {
  var b = "trial" + Utilities.getUuid().replace(/-/g, "");
  var head = "--" + b + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify({ source: { displayName: name } }) +
    "\r\n--" + b + "\r\nContent-Type: " + mime + "\r\n\r\n";
  var payload = Utilities.newBlob(head).getBytes().concat(bytes, Utilities.newBlob("\r\n--" + b + "--\r\n").getBytes());
  return JSON.parse(send(HOST + "/upload/v1/" + notebook + "/sources:upload?uploadType=multipart",
    { method: "post", contentType: "multipart/related; boundary=" + b, payload: payload }));
}
// Asking a question exists only in Google's MCP address, not yet in the regular one.
function tool(name, args) {
  var text = send(HOST + "/mcp", { method: "post", contentType: "application/json", headers: { Accept: "application/json, text/event-stream" },
    payload: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: name, arguments: args } }) });
  if (!/^\s*\{/.test(text)) text = text.split(/\r?\n/).filter(function (l) { return l.indexOf("data:") === 0; }).pop().slice(5);
  var m = JSON.parse(text);
  if (m.error) throw new Error(JSON.stringify(m.error));
  var res = m.result || {}, first = ((res.content || [])[0] || {}).text || "";
  if (res.isError) throw new Error(first || JSON.stringify(res));
  return res.structuredContent || JSON.parse(first);
}
