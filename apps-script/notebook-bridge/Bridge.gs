/*
 * The bridge between the management system and Gemini Notebook (NotebookLM).
 *
 * It is a separate Apps Script project on purpose: it holds only the notebook permission (no Drive,
 * mail or calendar), and if Google ever stops it, the management system itself keeps working.
 * Every request must carry a short-lived signature that only the management server can make.
 * It can list, create and add. It has no way to delete or share anything.
 *
 * Once: run makeConnectionCode, deploy as a web app, and paste the address + code in the system's settings.
 */
var HOST = "https://notebook.googleapis.com";

function makeConnectionCode() {
  var p = PropertiesService.getScriptProperties(), code = p.getProperty("BRIDGE_SECRET");
  if (!code) {
    code = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
    p.setProperty("BRIDGE_SECRET", code);
  }
  rest("get", "/v1/notebooks?pageSize=1");   // also makes Google ask for the permission now
  Logger.log("קוד החיבור (להדביק רק בהגדרות המערכת, לא לשלוח לאף אחד):\n" + code);
}

function doGet() { return out({ ok: true, service: "notebook-bridge" }); }
function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: "bad_request" }); }
  if (!allowed(req.token)) return out({ ok: false, error: "bridge_auth" });
  if (!Object.prototype.hasOwnProperty.call(OPS, String(req.op))) return out({ ok: false, error: "unknown_action" });
  try { return out(OPS[req.op](req)); }
  catch (err) { return out({ ok: false, error: "notebook", message: String(err && err.message || err).slice(0, 600) }); }
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function allowed(token) {
  var secret = PropertiesService.getScriptProperties().getProperty("BRIDGE_SECRET"), parts = String(token || "").split(".");
  if (!secret || parts.length !== 2) return false;
  var sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(parts[0], secret)).replace(/=+$/, ""), r = sig.length ^ parts[1].length;
  for (var i = 0; i < sig.length; i++) r |= sig.charCodeAt(i) ^ parts[1].charCodeAt(i);
  if (r !== 0) return false;
  try {
    var p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0] + "==".slice(0, (4 - parts[0].length % 4) % 4))).getDataAsString("UTF-8"));
    return p.r === "notebook" && Date.now() < p.exp;
  } catch (e) { return false; }
}

function nbName(v) { if (!/^notebooks\/[A-Za-z0-9_-]+$/.test(String(v))) throw new Error("bad notebook"); return v; }
function srcName(v) { if (!/^notebooks\/[A-Za-z0-9_-]+\/sources\/[A-Za-z0-9_-]+$/.test(String(v))) throw new Error("bad source"); return v; }
function all(path, key) {
  var list = [], page = "";
  for (var i = 0; i < 20; i++) {
    var r = rest("get", path + (page ? "?pageToken=" + encodeURIComponent(page) : ""));
    list = list.concat(r[key] || []);
    page = r.nextPageToken;
    if (!page) break;
  }
  return list;
}
function slimSource(s) { return { name: s.name, title: s.displayName || "", state: s.state || "", error: s.error ? String(s.error.message || "") : "" }; }

var OPS = {
  list: function () { return { ok: true, notebooks: all("/v1/notebooks", "notebooks").map(function (n) { return { name: n.name, title: n.displayName || "" }; }) }; },
  create: function (req) {
    var n = rest("post", "/v1/notebooks", { displayName: String(req.title || "").slice(0, 100) });
    return { ok: true, notebook: { name: n.name, title: n.displayName || req.title } };
  },
  sources: function (req) { return { ok: true, sources: all("/v1/" + nbName(req.notebook) + "/sources", "sources").map(slimSource) }; },
  source: function (req) { return { ok: true, source: slimSource(rest("get", "/v1/" + srcName(req.source))) }; },
  // Google's two-step upload: first the title, then the file as it is.
  upload: function (req) {
    var mime = /^audio\/[a-z0-9.+-]+$/.test(String(req.mimeType)) ? req.mimeType : "application/octet-stream";
    var bytes = Utilities.base64Decode(req.data), size = String(bytes.length);
    var start = send(HOST + "/upload/v1/" + nbName(req.notebook) + "/sources:upload", { method: "post", contentType: "application/json; charset=UTF-8",
      headers: { "X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start", "X-Goog-Upload-Header-Content-Length": size, "X-Goog-Upload-Header-Content-Type": mime },
      payload: JSON.stringify({ source: { displayName: String(req.title || "").slice(0, 150) } }) });
    var h = start.getHeaders(), key = Object.keys(h).filter(function (k) { return k.toLowerCase() === "x-goog-upload-url"; })[0], where = String(h[key] || "");
    if (!/^https:\/\/([a-z0-9-]+\.)*googleapis\.com\//.test(where)) throw new Error("גוגל לא החזירה כתובת להעלאה");
    // the address itself carries the permission, so the token is not sent again
    var done = JSON.parse(send(where, { method: "post", contentType: mime, noToken: true, payload: Utilities.newBlob(bytes, mime),
      headers: { "X-Goog-Upload-Command": "upload, finalize", "X-Goog-Upload-Offset": "0" } }).getContentText());
    return { ok: true, source: slimSource(done.source || done) };
  }
};

function send(url, opts) {
  if (!opts.noToken) opts.headers = Object.assign({ Authorization: "Bearer " + ScriptApp.getOAuthToken() }, opts.headers || {});
  delete opts.noToken;
  opts.muteHttpExceptions = true;
  var r = UrlFetchApp.fetch(url, opts), code = r.getResponseCode();
  if (code >= 300) {
    var msg = r.getContentText();
    try { msg = JSON.parse(msg).error.message; } catch (e) { /* plain text */ }
    throw new Error(code + ": " + String(msg).slice(0, 400));
  }
  return r;
}
function rest(method, path, body) {
  var o = { method: method };
  if (body) { o.contentType = "application/json"; o.payload = JSON.stringify(body); }
  return JSON.parse(send(HOST + path, o).getContentText());
}
