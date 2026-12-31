/*
 * Server.js - Google Apps Script backend for the private management system.
 *
 * Runs inside YOUR Google account. All data is stored in a private Google
 * Sheet in your Drive (created by setup()). Nothing personal lives in the
 * public website code.
 *
 * Security model
 *  - Admin password: stored only as a salted, iterated SHA-256 hash in Script
 *    Properties. Login returns a signed (HMAC-SHA256) token that expires.
 *  - Clients: own password (salted hash), signed tokens bound to their id and
 *    to a password "version" - changing the password revokes old links/tokens.
 *  - Brute-force protection: repeated failed logins lock the account for a while.
 *  - Every request is POST with a JSON body (tokens never travel in URLs).
 *  - Clients can only ever read the filtered "portal view" of their own record.
 *  - Secret columns (prefixed "_") are never returned to any browser.
 *  - Every login and every write is recorded in the "audit" sheet.
 */

var TABLES = ["clients", "packages", "sessions", "charges", "payments", "summaries", "tasks", "expenses",
  "settings", "messages", "bookings", "family_tx", "family_categories", "family_rules", "loans", "email_log", "audit", "recordings", "outbox"];
// Tables the admin UI may write through the generic upsert/remove actions.
var WRITABLE = ["clients", "packages", "sessions", "charges", "payments", "summaries", "tasks", "expenses",
  "settings", "messages", "bookings", "family_tx", "family_categories", "family_rules", "loans"];

var ADMIN_TTL_H = 12, CLIENT_TTL_H = 24 * 7, SETUP_TTL_H = 24 * 7, RESET_TTL_H = 1;
var HASH_ROUNDS = 2000;
var MAX_FAILS = 5, LOCK_MIN = 15;
var MAX_UPLOAD_MB = 40;

// ======================================================================= HTTP
function doGet() {
  return json({ ok: true, service: "crm", note: "POST only" });
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, error: "bad_request" }); }
  var action = String(req.action || "");
  try {
    if (PUBLIC_ACTIONS[action]) return json(PUBLIC_ACTIONS[action](req));
    if (CLIENT_ACTIONS[action]) {
      var who = verifyToken(req.token, "client");
      if (!who) return json({ ok: false, error: "auth" });
      return json(CLIENT_ACTIONS[action](req, who));
    }
    if (ADMIN_ACTIONS[action]) {
      if (!verifyToken(req.token, "admin")) return json({ ok: false, error: "auth" });
      return json(ADMIN_ACTIONS[action](req));
    }
    return json({ ok: false, error: "unknown_action" });
  } catch (err) {
    audit("error", action, String(err && err.message || err));
    return json({ ok: false, error: "server", message: String(err && err.message || err) });
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ======================================================================= setup
/**
 * Run once from the Apps Script editor (select "setup" and press Run).
 * Creates the private database sheet, the Drive folders, the signing secret,
 * the calendar-sync trigger, and prints a one-time SETUP CODE to the log.
 */
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty("TOKEN_SECRET")) props.setProperty("TOKEN_SECRET", randomHex(48));
  var root;
  if (props.getProperty("ROOT_FOLDER_ID")) {
    root = DriveApp.getFolderById(props.getProperty("ROOT_FOLDER_ID"));
  } else {
    root = DriveApp.createFolder("מערכת ניהול - קליניקה ומשפחה (פרטי)");
    props.setProperty("ROOT_FOLDER_ID", root.getId());
  }
  if (!props.getProperty("DB_ID")) {
    var ss = SpreadsheetApp.create("מערכת ניהול - מסד נתונים (פרטי)");
    DriveApp.getFileById(ss.getId()).moveTo(root);
    props.setProperty("DB_ID", ss.getId());
  }
  subFolder(root, "לקוחות");
  subFolder(root, "גיבויים");
  var d = db();
  TABLES.forEach(function (t) { sheetOf(t); });
  var first = d.getSheetByName("Sheet1") || d.getSheetByName("גיליון1");
  if (first && d.getSheets().length > 1) d.deleteSheet(first);
  seedDefaults();

  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("syncCalendarJob").timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger("dailyJob").timeBased().everyDays(1).atHour(6).create();
  ScriptApp.newTrigger("sendWeeklyKpiEmail").timeBased().everyDays(1).atHour(9).create();

  var code = props.getProperty("SETUP_CODE");
  if (!props.getProperty("ADMIN_HASH")) {
    code = randomHex(4).toUpperCase();
    props.setProperty("SETUP_CODE", code);
  }
  Logger.log("✔ ההתקנה הושלמה.");
  Logger.log("תיקיית המערכת בדרייב: " + root.getUrl());
  Logger.log("מסד הנתונים: " + d.getUrl());
  if (code) Logger.log("קוד הגדרה חד-פעמי לבחירת סיסמת המנהל באתר: " + code);
}

/** Run from the editor if you forget the admin password: clears it and prints a new setup code. */
function resetAdminPassword() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty("ADMIN_HASH");
  props.deleteProperty("ADMIN_SALT");
  props.setProperty("TOKEN_SECRET", randomHex(48)); // signs out every open session
  var code = randomHex(4).toUpperCase();
  props.setProperty("SETUP_CODE", code);
  Logger.log("קוד הגדרה חדש: " + code);
}

function seedDefaults() {
  var cats = readTable("family_categories");
  if (!cats.length) {
    writeTable("family_categories", Core.DEFAULT_FAMILY_CATEGORIES.map(function (c, i) {
      return { id: "fc" + i, name: c[0], group: c[1], budget: "" };
    }));
  }
  var rules = readTable("family_rules");
  if (!rules.length) {
    writeTable("family_rules", Core.DEFAULT_FAMILY_RULES.map(function (r, i) {
      return { id: "fr" + i, pattern: r[0], category: r[1] };
    }));
  }
}

// ======================================================================= storage
var _dbCache = null, _tableCache = {};
function db() {
  if (_dbCache) return _dbCache;
  var id = PropertiesService.getScriptProperties().getProperty("DB_ID");
  if (!id) throw new Error("המערכת עוד לא הותקנה - יש להריץ setup() בעורך.");
  _dbCache = SpreadsheetApp.openById(id);
  return _dbCache;
}
function sheetOf(name) {
  var s = db().getSheetByName(name);
  if (!s) {
    s = db().insertSheet(name);
    s.getRange(1, 1).setValue("id");
    s.setFrozenRows(1);
  }
  return s;
}
function readTable(name) {
  if (_tableCache[name]) return _tableCache[name];
  var s = sheetOf(name);
  var v = s.getDataRange().getValues();
  var hdr = v[0] || ["id"];
  var rows = [];
  for (var i = 1; i < v.length; i++) {
    if (v[i][0] === "" || v[i][0] === null) continue;
    var o = {};
    for (var j = 0; j < hdr.length; j++) {
      if (!hdr[j]) continue;
      var val = v[i][j];
      if (val instanceof Date) val = Utilities.formatDate(val, Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm").replace("T00:00", "");
      o[hdr[j]] = val === null || val === undefined ? "" : String(val);
    }
    rows.push(o);
  }
  _tableCache[name] = rows;
  return rows;
}
function writeTable(name, rows) {
  var s = sheetOf(name);
  var hdr = ["id"];
  rows.forEach(function (r) { Object.keys(r).forEach(function (k) { if (hdr.indexOf(k) === -1) hdr.push(k); }); });
  var data = [hdr].concat(rows.map(function (r) {
    return hdr.map(function (k) {
      var v = r[k];
      if (v === undefined || v === null) return "";
      if (typeof v === "object") return JSON.stringify(v);
      return String(v);
    });
  }));
  s.clearContents();
  var rng = s.getRange(1, 1, data.length, hdr.length);
  rng.setNumberFormat("@");
  rng.setValues(data);
  _tableCache[name] = rows;
}
function loadDb() {
  var out = {};
  TABLES.forEach(function (t) { if (t !== "audit" && t !== "email_log") out[t] = readTable(t); });
  return out;
}
function publicRow(r) {
  var o = {};
  Object.keys(r).forEach(function (k) { if (k.charAt(0) !== "_") o[k] = r[k]; });
  return o;
}
function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { _tableCache = {}; return fn(); } finally { lock.releaseLock(); }
}
function cleanIncoming(row) {
  var o = {};
  Object.keys(row || {}).forEach(function (k) {
    if (k.charAt(0) === "_") return;          // secret columns can never be set from a browser
    if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) return;
    var v = row[k];
    if (/Url$/.test(k) && v && !/^https?:\/\//i.test(String(v))) v = "";   // links must be http(s)
    o[k] = (v !== null && typeof v === "object") ? JSON.stringify(v) : v;
  });
  return o;
}
function upsertRows(name, incoming) {
  var rows = readTable(name).slice();
  var idx = {};
  rows.forEach(function (r, i) { idx[r.id] = i; });
  var saved = [];
  incoming.forEach(function (raw) {
    var r = cleanIncoming(raw);
    if (!r.id) r.id = Core.uid(name.slice(0, 2));
    if (idx[r.id] !== undefined) {
      var cur = rows[idx[r.id]], merged = {};
      Object.keys(cur).forEach(function (k) { merged[k] = cur[k]; });
      Object.keys(r).forEach(function (k) { merged[k] = r[k]; });
      rows[idx[r.id]] = merged;
      saved.push(merged);
    } else {
      idx[r.id] = rows.length;
      rows.push(r);
      saved.push(r);
    }
  });
  writeTable(name, rows);
  return saved;
}
function removeRows(name, ids) {
  var set = {};
  ids.forEach(function (i) { set[i] = true; });
  writeTable(name, readTable(name).filter(function (r) { return !set[r.id]; }));
}
function audit(who, action, detail) {
  try {
    var s = sheetOf("audit");
    if (s.getLastRow() < 1 || s.getRange(1, 2).getValue() !== "ts") s.getRange(1, 1, 1, 4).setValues([["id", "ts", "who", "action"]]);
    s.appendRow([Core.uid("au"), new Date().toISOString(), who, action + (detail ? " | " + String(detail).slice(0, 300) : "")]);
  } catch (e) { /* never block on logging */ }
}

// ======================================================================= crypto / tokens
function randomHex(bytes) {
  var s = "";
  while (s.length < bytes * 2) s += Utilities.getUuid().replace(/-/g, "");
  return s.slice(0, bytes * 2);
}
function hex(bytes) {
  return bytes.map(function (b) { return ("0" + (b & 0xff).toString(16)).slice(-2); }).join("");
}
function hashPassword(password, salt) {
  var h = salt + "|" + password;
  for (var i = 0; i < HASH_ROUNDS; i++) {
    h = hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + "|" + salt, Utilities.Charset.UTF_8));
  }
  return h;
}
function safeEqual(a, b) {
  a = String(a || ""); b = String(b || "");
  if (a.length !== b.length) return false;
  var r = 0;
  for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function sign(payload, otherSecret) {
  var secret = otherSecret || PropertiesService.getScriptProperties().getProperty("TOKEN_SECRET");
  var body = Utilities.base64EncodeWebSafe(JSON.stringify(payload), Utilities.Charset.UTF_8).replace(/=+$/, "");
  var sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(body, secret)).replace(/=+$/, "");
  return body + "." + sig;
}
function unsign(token) {
  if (!token || String(token).indexOf(".") === -1) return null;
  var parts = String(token).split(".");
  var secret = PropertiesService.getScriptProperties().getProperty("TOKEN_SECRET");
  var sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(parts[0], secret)).replace(/=+$/, "");
  if (!safeEqual(sig, parts[1])) return null;
  try {
    var p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0] + "==".slice(0, (4 - parts[0].length % 4) % 4))).getDataAsString("UTF-8"));
    if (!p.exp || Date.now() > p.exp) return null;
    return p;
  } catch (e) { return null; }
}
function verifyToken(token, role) {
  var p = unsign(token);
  if (!p || p.r !== role) return null;
  if (role === "client") {
    var c = Core.byId(readTable("clients"), p.c);
    if (!c || c.status === "inactive" || String(c._passVer || "0") !== String(p.v)) return null;
    return c;
  }
  return p;
}
function tooManyFails(key) {
  var n = +(CacheService.getScriptCache().get("fail_" + key) || 0);
  return n >= MAX_FAILS;
}
function noteFail(key) {
  var cache = CacheService.getScriptCache();
  var n = +(cache.get("fail_" + key) || 0) + 1;
  cache.put("fail_" + key, String(n), LOCK_MIN * 60);
}
function clearFails(key) { CacheService.getScriptCache().remove("fail_" + key); }

// ======================================================================= public actions
var PUBLIC_ACTIONS = {
  // "Done" in the homework e-mail. The signed link opens this one task and nothing else.
  taskDone: function (req) {
    var p = unsign(req.t);
    if (!p || p.r !== "task") return { ok: false, error: "expired" };
    return withLock(function () {
      var t = Core.byId(readTable("tasks"), p.id);
      if (!t || t.clientId !== p.c) return { ok: false, error: "expired" };
      upsertRows("tasks", [{ id: t.id, done: req.undo ? "false" : "true", doneAt: req.undo ? "" : Core.ymdhm(new Date()) }]);
      return { ok: true, text: t.text };
    });
  },

  status: function () {
    var p = PropertiesService.getScriptProperties();
    return { ok: true, installed: !!p.getProperty("DB_ID"), hasAdmin: !!p.getProperty("ADMIN_HASH") };
  },

  // First-time admin password, protected by the one-time code printed by setup().
  adminInit: function (req) {
    var p = PropertiesService.getScriptProperties();
    if (p.getProperty("ADMIN_HASH")) return { ok: false, error: "already_set" };
    if (tooManyFails("init")) return { ok: false, error: "locked" };
    if (!safeEqual(String(req.code || "").trim().toUpperCase(), p.getProperty("SETUP_CODE") || "~")) {
      noteFail("init"); return { ok: false, error: "bad_code" };
    }
    var err = passwordProblem(req.password, 10);
    if (err) return { ok: false, error: "weak", message: err };
    var salt = randomHex(16);
    p.setProperty("ADMIN_SALT", salt);
    p.setProperty("ADMIN_HASH", hashPassword(req.password, salt));
    p.deleteProperty("SETUP_CODE");
    audit("admin", "adminInit");
    return { ok: true, token: sign({ r: "admin", exp: Date.now() + ADMIN_TTL_H * 3600e3 }) };
  },

  adminLogin: function (req) {
    var p = PropertiesService.getScriptProperties();
    if (tooManyFails("admin")) { audit("admin", "login_locked"); return { ok: false, error: "locked" }; }
    var hash = p.getProperty("ADMIN_HASH");
    if (!hash) return { ok: false, error: "not_initialized" };
    if (!safeEqual(hashPassword(String(req.password || ""), p.getProperty("ADMIN_SALT")), hash)) {
      noteFail("admin"); audit("admin", "login_failed");
      Utilities.sleep(700);
      return { ok: false, error: "bad_password" };
    }
    clearFails("admin");
    audit("admin", "login");
    return { ok: true, token: sign({ r: "admin", exp: Date.now() + ADMIN_TTL_H * 3600e3 }) };
  },

  portalLogin: function (req) {
    var email = String(req.email || "").trim().toLowerCase();
    if (!email) return { ok: false, error: "bad_login" };
    if (tooManyFails("c_" + email)) return { ok: false, error: "locked" };
    var c = readTable("clients").filter(function (x) { return String(x.email || "").trim().toLowerCase() === email && x.status !== "inactive"; })[0];
    if (!c || !c._passHash || !safeEqual(hashPassword(String(req.password || ""), c._salt), c._passHash)) {
      noteFail("c_" + email); Utilities.sleep(700);
      return { ok: false, error: "bad_login" };
    }
    clearFails("c_" + email);
    audit("client:" + c.id, "portal_login");
    return { ok: true, token: sign({ r: "client", c: c.id, v: String(c._passVer || "0"), exp: Date.now() + CLIENT_TTL_H * 3600e3 }) };
  },

  // Uses the signed link from the welcome / password e-mail.
  portalSetPassword: function (req) {
    var p = unsign(req.setupToken);
    if (!p || p.r !== "setup") return { ok: false, error: "link_expired" };
    var err = passwordProblem(req.password, 8);
    if (err) return { ok: false, error: "weak", message: err };
    return withLock(function () {
      var c = Core.byId(readTable("clients"), p.c);
      if (!c || String(c._passVer || "0") !== String(p.v)) return { ok: false, error: "link_expired" };
      var salt = randomHex(16);
      var ver = String((+c._passVer || 0) + 1);
      upsertRowsRaw("clients", [{ id: c.id, _salt: salt, _passHash: hashPassword(req.password, salt), _passVer: ver, portalActive: "true" }]);
      audit("client:" + c.id, "set_password");
      return { ok: true, email: c.email, token: sign({ r: "client", c: c.id, v: ver, exp: Date.now() + CLIENT_TTL_H * 3600e3 }) };
    });
  },

  // Always answers "ok" so it can't be used to discover who is a client.
  portalForgot: function (req) {
    var email = String(req.email || "").trim().toLowerCase();
    if (!email || tooManyFails("forgot_" + email)) return { ok: true };
    noteFail("forgot_" + email);
    var c = readTable("clients").filter(function (x) { return String(x.email || "").trim().toLowerCase() === email && x.status !== "inactive"; })[0];
    if (c) sendTemplate("password", c.id, { ttlHours: RESET_TTL_H, validity: "שעה" });
    return { ok: true };
  }
};

function passwordProblem(pw, min) {
  pw = String(pw || "");
  if (pw.length < min) return "הסיסמה צריכה לכלול לפחות " + min + " תווים";
  if (!/[0-9]/.test(pw) || !/[^0-9]/.test(pw)) return "הסיסמה צריכה לכלול גם ספרות וגם אותיות";
  return "";
}
// Like upsertRows but allows secret "_" columns - server-internal use only.
function upsertRowsRaw(name, incoming) {
  var rows = readTable(name).slice();
  incoming.forEach(function (r) {
    for (var i = 0; i < rows.length; i++) if (rows[i].id === r.id) {
      Object.keys(r).forEach(function (k) { rows[i][k] = r[k]; });
      return;
    }
    rows.push(r);
  });
  writeTable(name, rows);
}

// ======================================================================= client (portal) actions
var CLIENT_ACTIONS = {
  portalView: function (req, c) {
    var d = loadDb();
    var view = Core.portalView(d, c.id, new Date());
    var msgs = (d.messages || []).filter(function (m) { return m.clientId === c.id; }).slice(-30).map(function (m) {
      return { date: m.date, text: m.text, fromClient: Core.bool(m.fromClient), attachmentName: m.attachmentName || "" };
    });
    var reqs = (d.bookings || []).filter(function (b) { return b.clientId === c.id && b.status === "pending"; }).map(function (b) {
      return { start: b.start, location: b.location, status: b.status };
    });
    view.messages = msgs;
    view.pendingBookings = reqs;
    return { ok: true, view: view };
  },

  portalSlots: function (req, c) {
    var st = Core.settingsOf(loadDb());
    var days = Math.min(90, Core.num(st.bookingDaysAhead) || 45);
    var from = new Date();
    var to = new Date(from.getTime() + (days + 1) * 864e5);
    var busy = busyIntervals(from, to);
    return { ok: true, slots: Core.freeSlots(st, busy, from, days) };
  },

  portalBook: function (req, c) {
    var start = String(req.start || "");
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start)) return { ok: false, error: "bad_slot" };
    var note = String(req.note || "").slice(0, 2000);
    return withLock(function () {
      var pending = readTable("bookings").filter(function (b) { return b.clientId === c.id && b.status === "pending"; });
      if (pending.length >= 3) return { ok: false, error: "too_many" };
      var st = Core.settingsOf(loadDb());
      var row = { id: Core.uid("bk"), clientId: c.id, start: start, location: String(req.location || "").slice(0, 60),
        durationMin: Core.num(st.slotMinutes) || 60, note: note, status: "pending", createdAt: Core.ymdhm(new Date()) };
      upsertRows("bookings", [row]);
      audit("client:" + c.id, "booking_request", start);
      notifyAdmin("בקשה לפגישה - " + c.name, c.name + " ביקש/ה פגישה ב-" + Core.fmtDate(start) + " " + Core.fmtTime(start) +
        (row.location ? " (" + row.location + ")" : "") + (note ? "\nהערה: " + note : ""));
      return { ok: true };
    });
  },

  portalMessage: function (req, c) {
    var text = String(req.text || "").slice(0, 5000);
    var kind = req.kind === "details" ? "details" : "message";
    if (!text && !req.file) return { ok: false, error: "empty" };
    return withLock(function () {
      var row = { id: Core.uid("ms"), clientId: c.id, date: Core.ymdhm(new Date()), text: text, kind: kind, fromClient: "true", read: "false" };
      if (req.file && req.file.data) {
        var f = saveUpload(c.id, req.file, "הודעות מהלקוח", false);
        row.attachmentUrl = f.url; row.attachmentId = f.id; row.attachmentName = f.name;
      }
      upsertRows("messages", [row]);
      audit("client:" + c.id, "message", kind);
      notifyAdmin((kind === "details" ? "בקשה לשינוי פרטים - " : "הודעה חדשה - ") + c.name, text || "(קובץ מצורף)");
      return { ok: true };
    });
  },

  portalTaskDone: function (req, c) {
    return withLock(function () {
      var t = Core.byId(readTable("tasks"), req.id);
      if (!t || t.clientId !== c.id || !Core.bool(t.shared)) return { ok: false, error: "not_found" };
      upsertRows("tasks", [{ id: t.id, done: req.done ? "true" : "false" }]);
      return { ok: true };
    });
  }
};

// ======================================================================= admin actions
var ADMIN_ACTIONS = {
  bootstrap: function () {
    var d = loadDb();
    var out = {};
    Object.keys(d).forEach(function (t) { out[t] = d[t].map(publicRow); });
    out.clients = d.clients.map(function (c) {
      var p = publicRow(c);
      p.hasPassword = c._passHash ? "true" : "false";
      return p;
    });
    var log = readTable("email_log");
    out.email_log = log.slice(-300);
    var props = PropertiesService.getScriptProperties();
    out.meta = {
      rootFolderUrl: props.getProperty("ROOT_FOLDER_ID") ? "https://drive.google.com/drive/folders/" + props.getProperty("ROOT_FOLDER_ID") : "",
      dbUrl: props.getProperty("DB_ID") ? "https://docs.google.com/spreadsheets/d/" + props.getProperty("DB_ID") : "",
      account: Session.getEffectiveUser().getEmail(),
      lastSync: props.getProperty("LAST_SYNC") || "",
      notebook: props.getProperty("BRIDGE_URL") ? "true" : "",
      outbox: "true"      // this server can schedule e-mails
    };
    return { ok: true, db: out };
  },

  upsert: function (req) {
    if (WRITABLE.indexOf(req.table) === -1) return { ok: false, error: "table" };
    var rows = Array.isArray(req.rows) ? req.rows : [req.row];
    return withLock(function () {
      var saved = upsertRows(req.table, rows).map(publicRow);
      audit("admin", "upsert " + req.table, rows.length + " rows");
      if (req.table === "sessions") afterSessionsSaved(saved, req);
      if (req.table === "summaries") saved = saved.map(function (s) { return publicRow(archiveSummary(s)); });
      return { ok: true, rows: saved };
    });
  },

  // Old Drive documents -> rows in "summaries". The text is read here, inside the
  // owner's account. The original document is only ever read: its id is kept in
  // sourceDocId (never docId, which archiveSummary() clears and rewrites), and rows
  // are always private. Safe to repeat: the same id updates, it never duplicates.
  importSummaries: function (req) {
    var items = (Array.isArray(req.rows) ? req.rows : []).slice(0, 15), failed = [];
    var rows = [];
    items.forEach(function (x) {
      if (!x || !/^imp_[A-Za-z0-9_-]+$/.test(x.id || "") || !x.clientId) { failed.push({ title: x && x.title, reason: "bad_row" }); return; }
      var text = "";
      if (x.kind !== "file") {
        try { text = DocumentApp.openById(String(x.sourceDocId)).getBody().getText(); }
        catch (e) { failed.push({ title: x.title, reason: String(e.message || e) }); return; }
        text = text.replace(/\n{3,}/g, "\n\n").trim();
        if (text.length > 45000) text = text.slice(0, 45000) + "\n...";   // a sheet cell holds 50,000 characters
      }
      rows.push({ id: x.id, clientId: x.clientId, sessionId: x.sessionId || "", date: x.date || "", title: x.title || "",
        kind: x.kind || "meeting", text: text, sourceDocId: x.sourceDocId || "", sourceUrl: x.sourceUrl || "", imported: "true", shared: "false" });
    });
    return withLock(function () {
      var known = {}; readTable("clients").forEach(function (c) { known[c.id] = true; });
      rows = rows.filter(function (r) { if (known[r.clientId]) return true; failed.push({ title: r.title, reason: "no_client" }); return false; });
      var saved = rows.length ? upsertRows("summaries", rows).map(publicRow) : [];
      audit("admin", "import summaries", saved.length + " rows, " + failed.length + " failed");
      return { ok: true, rows: saved, failed: failed };
    });
  },

  remove: function (req) {
    if (WRITABLE.indexOf(req.table) === -1) return { ok: false, error: "table" };
    var ids = Array.isArray(req.ids) ? req.ids : [req.id];
    return withLock(function () {
      if (req.table === "sessions") {
        readTable("sessions").forEach(function (s) {
          if (ids.indexOf(s.id) !== -1 && s.calendarEventId && req.deleteEvent) {
            try { var ev = findEvent(s.calendarEventId); if (ev) ev.deleteEvent(); } catch (e) {}
          }
        });
      }
      removeRows(req.table, ids);
      audit("admin", "remove " + req.table, ids.join(","));
      return { ok: true };
    });
  },

  syncCalendar: function () {
    return withLock(function () { return syncCalendar(); });
  },

  uploadFile: function (req) {
    var f = saveUpload(req.clientId, req.file, req.folder || "הקלטות וסיכומים", !!req.shareWithClient);
    audit("admin", "upload", f.name);
    return { ok: true, file: f };
  },

  // One part of a meeting recording -> the client's Drive folder + a private row in "recordings".
  // That table is not in WRITABLE and is never part of a client's view or e-mail. The meeting itself
  // is not touched. Safe to repeat: a part that was already saved is returned as it is.
  saveRecording: function (req) {
    var r = req.recording || {};
    if (!/^rec[A-Za-z0-9_-]{4,80}$/.test(String(r.id || ""))) return { ok: false, error: "bad_row" };
    var before = withLock(function () {
      var cur = Core.byId(readTable("recordings"), r.id);
      if (cur) return { row: cur };
      if (!Core.byId(readTable("clients"), r.clientId)) return { error: "no_client" };
      clientFolder(r.clientId);   // creates the folder under the lock, only the first time
      return {};
    });
    if (before.error) return { ok: false, error: before.error, message: "הלקוח לא נמצא" };
    if (before.row) return { ok: true, row: publicRow(before.row) };
    var f = saveUpload(r.clientId, req.file, "הקלטות וסיכומים", false);
    return withLock(function () {
      var row = upsertRows("recordings", [{ id: r.id, clientId: r.clientId, sessionId: r.sessionId || "", part: r.part || 1, parts: r.parts || 1,
        startedAt: r.startedAt || "", durationSec: Core.num(r.durationSec), marks: Array.isArray(r.marks) ? r.marks.map(Core.num) : [],
        fileId: f.id, fileUrl: f.url, name: f.name, createdAt: Core.ymdhm(new Date()) }])[0];
      audit("admin", "recording", f.id);
      return { ok: true, row: publicRow(row) };
    });
  },

  // ---- the client's notebook. The notebook permission itself lives in a separate Apps Script project
  // (apps-script/notebook-bridge). Here we only keep its address and code, and sign short passes for it.
  setNotebookLink: function (req) {
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(req.url || ""))) return { ok: false, error: "bad_url", message: "הכתובת צריכה להתחיל ב-https://script.google.com ולהסתיים ב-/exec" };
    if (!/^[0-9a-f]{64}$/.test(String(req.code || ""))) return { ok: false, error: "bad_code", message: "קוד החיבור לא נראה תקין" };
    PropertiesService.getScriptProperties().setProperties({ BRIDGE_URL: req.url, BRIDGE_SECRET: req.code });
    audit("admin", "notebook_link");
    return { ok: true };
  },
  notebookLink: function () {
    var p = PropertiesService.getScriptProperties(), url = p.getProperty("BRIDGE_URL"), secret = p.getProperty("BRIDGE_SECRET");
    if (!url || !secret) return { ok: false, error: "no_notebook", message: "הנוטבוק עוד לא מחובר (הגדרות)" };
    return { ok: true, url: url, token: sign({ r: "notebook", exp: Date.now() + 10 * 60e3 }, secret) };
  },
  // Only files listed in "recordings" can be read this way. With "from" it returns one piece at a time,
  // because a long recording is too much for a single answer. Pieces divide by 3, so their base64 joins cleanly.
  recordingFile: function (req) {
    var r = Core.byId(readTable("recordings"), req.id);
    if (!r) return { ok: false, error: "not_found", message: "ההקלטה לא נמצאה" };
    var b = DriveApp.getFileById(r.fileId).getBlob(), bytes = b.getBytes();
    if (req.from === undefined) return { ok: true, mimeType: b.getContentType(), data: Utilities.base64Encode(bytes) };
    var PIECE = 3 * 1024 * 1024, from = Number(req.from);
    if (!(from >= 0) || from % 3 !== 0) return { ok: false, error: "bad_request" };
    var next = Math.min(from + PIECE, bytes.length);
    return { ok: true, mimeType: b.getContentType(), size: bytes.length, next: next, data: Utilities.base64Encode(bytes.slice(from, next)) };
  },
  recordingSent: function (req) {
    return withLock(function () {
      if (!Core.byId(readTable("recordings"), req.id)) return { ok: false, error: "not_found", message: "ההקלטה לא נמצאה" };
      return { ok: true, row: publicRow(upsertRows("recordings", [{ id: req.id, notebookSource: String(req.source || ""), notebookState: String(req.state || "") }])[0]) };
    });
  },

  sentEmail: function (req) {
    var html = readEmailBody(req.id);
    return html ? { ok: true, html: html } : { ok: false, error: "not_found" };
  },

  previewEmail: function (req) {
    var r = buildEmail(req.template, req.clientId, req);
    return { ok: true, subject: r.subject, html: r.html, to: r.to, recordings: r.recordings, withRecording: r.withRecording };
  },

  sendEmail: function (req) {
    return withLock(function () { return sendTemplate(req.template, req.clientId, req); });
  },

  // The same e-mail, later. Amounts and meetings are read again when it is sent, so nothing in it is out of date.
  scheduleEmail: function (req) {
    if (!EmailTemplates.TYPES[req.template] || req.template === "homework" || req.template === "meeting") return { ok: false, error: "template" };
    var bad = badSendTime(req.sendAt); if (bad) return bad;
    return withLock(function () {
      var c = Core.byId(readTable("clients"), req.clientId);
      if (!c || !c.email) return { ok: false, error: "no_email" };
      var row = { id: Core.uid("ob"), clientId: c.id, template: req.template, sessionId: req.sessionId || "", sendAt: req.sendAt, status: "scheduled", createdAt: Core.ymdhm(new Date()),
        intro: String(req.intro || "").slice(0, 2000), greeting: String(req.greeting || "").slice(0, 300) };
      if (req.template === "summary") {
        var sm = readTable("summaries").filter(function (s) { return s.sessionId === req.sessionId; })[0];
        if (!sm) return { ok: false, error: "not_found", message: "הסיכום לא נמצא" };
        row.stamp = summaryStamp(sm);
        row.withRecording = req.withRecording === undefined ? "" : String(Core.bool(req.withRecording));
        if (req.pdf) {
          var bytes = Utilities.base64Decode(String(req.pdf));
          if (bytes.length > 15 * 1024 * 1024) throw new Error("קובץ ה-PDF גדול מדי");
          row.pdfFileId = subFolder(rootFolder(), "מיילים מתוזמנים").createFile(Utilities.newBlob(bytes, "application/pdf", row.id + ".pdf")).getId();
        }
      }
      upsertRows("outbox", [row]);
      audit("admin", "schedule " + req.template, c.id + " " + req.sendAt);
      return { ok: true, row: row };
    });
  },
  outboxMove: function (req) {
    var bad = badSendTime(req.sendAt); if (bad) return bad;
    return withLock(function () {
      var q = Core.byId(readTable("outbox"), req.id);
      if (!q || q.status !== "scheduled") return { ok: false, error: "not_waiting", message: "המייל כבר לא ממתין" };
      upsertRows("outbox", [{ id: q.id, sendAt: req.sendAt }]);
      return { ok: true };
    });
  },
  outboxCancel: function (req) {
    return withLock(function () {
      var q = Core.byId(readTable("outbox"), req.id);
      if (!q || q.status !== "scheduled") return { ok: false, error: "not_waiting", message: "המייל כבר לא ממתין" };
      closeQueued(q, "cancelled", "");
      return { ok: true };
    });
  },
  // The homework the owner approved: open tasks in the client's file + one reminder e-mail.
  homeworkApprove: function (req) {
    var items = (Array.isArray(req.items) ? req.items : []).map(function (t) { return String(t || "").trim().slice(0, 500); }).filter(Boolean).slice(0, 30);
    if (!req.skip) { if (!items.length) return { ok: false, error: "empty" }; var bad = badSendTime(req.sendAt); if (bad) return bad; }
    return withLock(function () {
      var sm = Core.byId(readTable("summaries"), req.summaryId);
      if (!sm) return { ok: false, error: "not_found", message: "הסיכום לא נמצא" };
      if (sm.hwState) return { ok: false, error: "done_before", message: "שיעורי הבית האלה כבר טופלו" };
      if (!req.skip) {
        var c = Core.byId(readTable("clients"), sm.clientId);
        if (!c || !c.email) return { ok: false, error: "no_email", message: "ללקוח אין כתובת מייל" };
        var now = Core.ymdhm(new Date());
        var tasks = upsertRows("tasks", items.map(function (t) { return { id: Core.uid("ta"), clientId: c.id, sessionId: sm.sessionId || "", text: t, done: "false", shared: "true", source: "homework", createdAt: now }; }));
        upsertRows("outbox", [{ id: Core.uid("ob"), clientId: c.id, template: "homework", sessionId: sm.sessionId || "", taskIds: tasks.map(function (t) { return t.id; }).join(","), sendAt: req.sendAt, status: "scheduled", createdAt: now }]);
      }
      upsertRows("summaries", [{ id: sm.id, hwState: req.skip ? "skipped" : "approved" }]);
      audit("admin", "homework " + (req.skip ? "skipped" : "approved"), sm.clientId);
      return { ok: true };
    });
  },
  // "Handled" on the today screen
  dismissAlert: function (req) {
    if (!/^(pf|lc)_[A-Za-z0-9_-]+$/.test(String(req.key))) return { ok: false, error: "key" };
    return withLock(function () { upsertRows("outbox", [{ id: "dz_" + req.key, status: "dismissed", createdAt: Core.ymdhm(new Date()) }]); return { ok: true }; });
  },
  // Example of the automatic e-mails, only to the owner, with made-up details.
  sendSample: function () {
    var st = Core.settingsOf(loadDb()), to = Session.getEffectiveUser().getEmail(), d = new Date();
    var date = Core.ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) + "T17:00", client = { name: "ישראלי ישראל" };
    [["meeting", { session: { date: date, location: "פגישה מקוונת" } }], ["homework", { account: { nextSession: { date: date } }, tasks: [{ text: "לקרוא עשרה עמודים מהספר", url: st.siteUrl + "/done/" }, { text: "לרשום שלושה רעיונות", url: st.siteUrl + "/done/" }] }]].forEach(function (x) {
      var r = EmailTemplates.render(x[0], Object.assign({ st: st, client: client }, x[1]));
      MailApp.sendEmail({ to: to, subject: "[דוגמה] " + r.subject, htmlBody: r.html, name: st.coachName || "", body: "לצפייה בהודעה יש לפתוח אותה בתצוגת HTML." });
    });
    return { ok: true, to: to };
  },

  approveBooking: function (req) {
    return withLock(function () {
      var b = Core.byId(readTable("bookings"), req.id);
      if (!b) return { ok: false, error: "not_found" };
      if (req.decline) {
        upsertRows("bookings", [{ id: b.id, status: "declined" }]);
        audit("admin", "booking_declined", b.id);
        return { ok: true };
      }
      var s = { id: Core.uid("se"), clientId: b.clientId, date: req.start || b.start, durationMin: b.durationMin || 60,
        location: b.location, status: "planned", source: "booking", notes: b.note ? "הערת הלקוח: " + b.note : "" };
      upsertRows("sessions", [s]);
      afterSessionsSaved([s], { createEvents: true });
      upsertRows("bookings", [{ id: b.id, status: "approved", sessionId: s.id }]);
      if (req.notify !== false) sendTemplate("invite", b.clientId, { sessionId: s.id });
      audit("admin", "booking_approved", b.id);
      return { ok: true, session: s };
    });
  },

  // Rotate a client's portal access (logs them out everywhere, kills old links).
  revokePortal: function (req) {
    return withLock(function () {
      var c = Core.byId(readTable("clients"), req.clientId);
      if (!c) return { ok: false };
      upsertRowsRaw("clients", [{ id: c.id, _passVer: String((+c._passVer || 0) + 1), _passHash: "", portalActive: "false" }]);
      audit("admin", "revoke_portal", c.id);
      return { ok: true };
    });
  },

  changeAdminPassword: function (req) {
    var p = PropertiesService.getScriptProperties();
    if (!safeEqual(hashPassword(String(req.current || ""), p.getProperty("ADMIN_SALT")), p.getProperty("ADMIN_HASH"))) {
      noteFail("admin"); return { ok: false, error: "bad_password" };
    }
    var err = passwordProblem(req.password, 10);
    if (err) return { ok: false, error: "weak", message: err };
    var salt = randomHex(16);
    p.setProperty("ADMIN_SALT", salt);
    p.setProperty("ADMIN_HASH", hashPassword(req.password, salt));
    p.setProperty("TOKEN_SECRET", randomHex(48)); // sign out all other sessions (and client sessions)
    audit("admin", "change_password");
    return { ok: true, token: sign({ r: "admin", exp: Date.now() + ADMIN_TTL_H * 3600e3 }) };
  },

  importLegacy: function (req) {
    return withLock(function () { return importLegacy(String(req.spreadsheetId || ""), !!req.force); });
  },

  backupNow: function () {
    return { ok: true, url: backup() };
  },

  // Mailing-list subscribers, read live from the sheet the /join page writes to.
  // Uses the sheet set in settings, or finds the Drive file named "רשימת התפוצה".
  newsletter: function (req) {
    var st = Core.settingsOf(loadDb());
    var id = String(st.newsletterSheetId || "").trim();
    if (!id) {
      var it = DriveApp.getFilesByName("רשימת התפוצה");
      while (it.hasNext()) {
        var f = it.next();
        if (f.getMimeType() === MimeType.GOOGLE_SHEETS && !f.isTrashed()) { id = f.getId(); break; }
      }
    }
    if (!id) return { ok: true, configured: false };
    var ss = SpreadsheetApp.openById(id);
    var sh = ss.getSheets()[0];
    var vals = sh.getDataRange().getValues();
    var tz = Session.getScriptTimeZone();
    var rows = vals.map(function (r) {
      return r.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, "yyyy-MM-dd'T'HH:mm") : String(v == null ? "" : v); });
    }).filter(function (r) { return r.join("").trim(); });
    audit("admin", "newsletter_view");
    return { ok: true, configured: true, title: ss.getName(), url: ss.getUrl(), headers: rows[0] || [], rows: rows.slice(1).slice(-10000) };
  },

  auditLog: function () {
    return { ok: true, rows: readTable("audit").slice(-200).reverse() };
  }
};

// ======================================================================= calendar
function calendar() {
  var st = Core.settingsOf(loadDb());
  var id = st.calendarId || "primary";
  var cal = id === "primary" ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(id);
  return cal || CalendarApp.getDefaultCalendar();
}
function eventKey(ev) {
  return ev.isRecurringEvent() ? ev.getId() + "@" + ev.getStartTime().getTime() : ev.getId();
}
function findEvent(key) {
  var cal = calendar();
  var parts = String(key).split("@");
  if (parts.length === 2) {
    var t = new Date(+parts[1]);
    var evs = cal.getEvents(new Date(t.getTime() - 60e3), new Date(t.getTime() + 60e3));
    for (var i = 0; i < evs.length; i++) if (evs[i].getId() === parts[0]) return evs[i];
    return null;
  }
  try { return cal.getEventById(parts[0]); } catch (e) { return null; }
}
function busyIntervals(from, to) {
  var out = [];
  try {
    calendar().getEvents(from, to).forEach(function (ev) {
      if (ev.isAllDayEvent()) return;
      out.push({ start: Core.ymdhm(ev.getStartTime()), end: Core.ymdhm(ev.getEndTime()) });
    });
  } catch (e) {}
  readTable("sessions").forEach(function (s) {
    if (s.status !== "planned" || !s.date) return;
    var d = Core.toDate(s.date);
    out.push({ start: s.date, end: Core.ymdhm(new Date(d.getTime() + (Core.num(s.durationMin) || 60) * 60e3)) });
  });
  readTable("bookings").forEach(function (b) {
    if (b.status !== "pending" || !b.start) return;
    var d = Core.toDate(b.start);
    out.push({ start: b.start, end: Core.ymdhm(new Date(d.getTime() + (Core.num(b.durationMin) || 60) * 60e3)) });
  });
  return out;
}

function syncCalendarJob() {
  var lock = LockService.getScriptLock();
  if (lock.tryLock(5000)) {
    try { _tableCache = {}; syncCalendar(); }
    catch (e) { audit("system", "sync_error", String(e.message || e)); }
    finally { lock.releaseLock(); }
  }
  mailJob();
}

// Google Calendar -> system. (System -> Calendar happens when sessions are saved.)
function syncCalendar() {
  var d = loadDb();
  var st = Core.settingsOf(d);
  var cal = calendar();
  var now = new Date();
  var from = new Date(now.getTime() - 45 * 864e5), to = new Date(now.getTime() + 120 * 864e5);
  var events = cal.getEvents(from, to);
  var sessions = d.sessions.slice();
  var byEvent = {};
  sessions.forEach(function (s) { if (s.calendarEventId) byEvent[s.calendarEventId] = s; });
  var seen = {}, added = 0, updated = 0, cancelled = 0, unmatched = 0;
  var keyword = String(st.calendarKeyword || "").trim();
  var changes = [];

  events.forEach(function (ev) {
    if (ev.isAllDayEvent()) return;
    var title = ev.getTitle() || "";
    var desc = ev.getDescription() || "";
    var key = eventKey(ev);
    var tag = desc.match(/\[crm:([A-Za-z0-9_]+)\]/);
    var s = byEvent[key] || (tag ? Core.byId(sessions, tag[1]) : null);
    if (!s && keyword && title.indexOf(keyword) === -1) return;
    seen[key] = true;
    var start = Core.ymdhm(ev.getStartTime());
    var dur = Math.round((ev.getEndTime().getTime() - ev.getStartTime().getTime()) / 60e3);
    var loc = ev.getLocation() || "";
    if (s) {
      if (s.status === "planned" || s.status === "unassigned") {
        var ch = null;
        if (s.date !== start || String(s.durationMin) !== String(dur) || (loc && s.location !== loc) || s.calendarEventId !== key) {
          ch = { id: s.id, date: start, durationMin: dur, location: loc || s.location, calendarEventId: key, calendarTitle: title };
        }
        // Undo assignments made by the old matcher's bug (part of a word counted as a
        // name, e.g. "לוי" inside "וואלוי"): only when the old rule explains the current
        // client and the new rule finds a different one. Manual choices are never touched.
        if (s.source === "calendar" && !Core.bool(s.clientLocked) && s.clientId) {
          var m = Core.matchClient(d.clients, title), old = oldSubstringMatch(d.clients, title);
          if (m && old && old.id === s.clientId && m.id !== s.clientId) { ch = ch || { id: s.id }; ch.clientId = m.id; ch.status = "planned"; }
        }
        if (ch) { changes.push(ch); updated++; }
      }
      return;
    }
    var c = Core.matchClient(d.clients, title);
    if (!c) unmatched++;
    changes.push({ id: Core.uid("se"), clientId: c ? c.id : "", date: start, durationMin: dur, location: loc,
      status: c ? "planned" : "unassigned", source: "calendar", calendarEventId: key, calendarTitle: title });
    added++;
  });

  // Events removed from the calendar -> future/planned sessions are marked cancelled.
  var fromStr = Core.ymdhm(from), toStr = Core.ymdhm(to);
  sessions.forEach(function (s) {
    if (!s.calendarEventId || seen[s.calendarEventId]) return;
    if (!s.date || s.date < fromStr || s.date > toStr) return;
    if (s.status === "planned") { changes.push({ id: s.id, status: "cancel_ontime", notes: (s.notes ? s.notes + " | " : "") + "האירוע נמחק מהיומן" }); cancelled++; }
    if (s.status === "unassigned") changes.push({ id: s.id, status: "ignored" });
  });

  if (changes.length) upsertRows("sessions", changes);
  PropertiesService.getScriptProperties().setProperty("LAST_SYNC", Core.ymdhm(new Date()));
  return { ok: true, added: added, updated: updated, cancelled: cancelled, unmatched: unmatched };
}

// The matching rule used before November 2026 (substring based). Kept only to recognise
// which existing assignments it produced, so they can be corrected safely.
function oldSubstringMatch(clients, title) {
  var t = String(title || ""), best = null, bestScore = 0;
  (clients || []).forEach(function (c) {
    if (c.status === "inactive") return;
    if (c.calendarKeyword && t.indexOf(c.calendarKeyword) !== -1) { if (100 > bestScore) { best = c; bestScore = 100; } return; }
    var toks = Core.nameTokens(c.name);
    if (!toks.length) return;
    var hits = toks.filter(function (w) { return t.indexOf(w) !== -1; }).length;
    if (hits === toks.length && hits > bestScore) { best = c; bestScore = hits; }
  });
  return best;
}

var STATUS_COLOR = { held: "10", cancel_ontime: "8", cancel_late: "11", planned: "" }; // green, gray, red

// System -> Google Calendar: create events for new sessions, reflect status/date changes.
function afterSessionsSaved(saved, req) {
  var clients = readTable("clients");
  var updates = [];
  saved.forEach(function (s) {
    if (!s.clientId || s.status === "unassigned" || s.status === "ignored") return;
    try {
      var ev = s.calendarEventId ? findEvent(s.calendarEventId) : null;
      var c = Core.byId(clients, s.clientId) || {};
      if (!ev && !s.calendarEventId && (req.createEvents || s.addToCalendar === "true" || s.addToCalendar === true) && s.status === "planned" && s.date) {
        var start = Core.toDate(s.date);
        var end = new Date(start.getTime() + (Core.num(s.durationMin) || 60) * 60e3);
        ev = calendar().createEvent("פגישה - " + c.name, start, end, { location: s.location || "", description: "[crm:" + s.id + "]" });
        updates.push({ id: s.id, calendarEventId: eventKey(ev), addToCalendar: "" });
      } else if (ev) {
        if (s.status === "planned" && s.date) {
          var st2 = Core.toDate(s.date);
          var en2 = new Date(st2.getTime() + (Core.num(s.durationMin) || 60) * 60e3);
          if (ev.getStartTime().getTime() !== st2.getTime() || ev.getEndTime().getTime() !== en2.getTime()) {
            if (!ev.isRecurringEvent()) ev.setTime(st2, en2);
          }
        }
        var color = STATUS_COLOR[s.status];
        if (color) ev.setColor(color);
      }
    } catch (e) { audit("system", "calendar_error", String(e.message || e)); }
  });
  if (updates.length) upsertRows("sessions", updates);
}

// ======================================================================= drive
function rootFolder() {
  return DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty("ROOT_FOLDER_ID"));
}
function subFolder(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
function clientFolder(clientId) {
  var c = Core.byId(readTable("clients"), clientId);
  if (c && c.driveFolderId) { try { return DriveApp.getFolderById(c.driveFolderId); } catch (e) {} }
  var name = c ? (c.code ? c.code + " - " : "") + c.name : "ללא לקוח";
  var f = subFolder(subFolder(rootFolder(), "לקוחות"), name);
  if (c) upsertRows("clients", [{ id: c.id, driveFolderId: f.getId() }]);
  return f;
}
function saveUpload(clientId, file, folderName, shareWithClient) {
  if (!file || !file.data) throw new Error("no file");
  var bytes = Utilities.base64Decode(String(file.data).replace(/^data:[^,]*,/, ""));
  if (bytes.length > MAX_UPLOAD_MB * 1024 * 1024) throw new Error("הקובץ גדול מדי");
  var safeName = String(file.name || "file").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120);
  var blob = Utilities.newBlob(bytes, file.mimeType || "application/octet-stream", safeName);
  var folder = subFolder(clientFolder(clientId), folderName);
  var f = folder.createFile(blob);
  f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  if (shareWithClient) shareWith(f, clientId);
  return { id: f.getId(), url: f.getUrl(), name: safeName };
}
// Share a Drive file only with the client's own e-mail (never "anyone with the link").
function shareWith(file, clientId) {
  var c = Core.byId(readTable("clients"), clientId);
  if (!c || !c.email) return false;
  try { file.addViewer(String(c.email).trim()); return true; } catch (e) { return false; }
}
// Opens the recordings of one meeting to that client's own address, before the e-mail with the links goes out.
// Returns "" when all is well, or the reason why the e-mail must not be sent.
function shareRecordings(clientId, sessionId) {
  var recs = Core.meetingRecordings(loadDb(), clientId, sessionId).list;
  for (var i = 0; i < recs.length; i++) {
    if (!recs[i].fileId) continue;     // a link that was pasted by hand: its sharing is not ours
    var done = false;
    try { done = shareWith(DriveApp.getFileById(recs[i].fileId), clientId); } catch (e) {}
    if (!done) return "גוגל לא אפשר לשתף את ההקלטה עם כתובת המייל של הלקוח";
    if (recs[i].id) upsertRows("recordings", [{ id: recs[i].id, sharedAt: Core.ymdhm(new Date()) }]);
    audit("admin", "share recording", recs[i].fileId);
  }
  return "";
}
// One line of a summary: the words marked **like this** become bold.
function appendMarked(body, line) {
  var parts = String(line).split("**"), p = body.appendParagraph(parts.join("")), t = p.editAsText(), at = 0;
  if (!parts.join("")) return;
  t.setBold(false);
  parts.forEach(function (x, i) {
    if (x && i % 2 === 1 && i < parts.length - 1) t.setBold(at, at + x.length - 1, true);
    at += x.length;
  });
}
// Keep a Google Doc copy of every summary inside the client's Drive folder.
function archiveSummary(s) {
  try {
    var c = Core.byId(readTable("clients"), s.clientId) || { name: "" };
    var sess = Core.byId(readTable("sessions"), s.sessionId);
    var title = "סיכום פגישה - " + c.name + " - " + Core.fmtDate(sess ? sess.date : s.date);
    var doc;
    if (s.docId) { try { doc = DocumentApp.openById(s.docId); } catch (e) { doc = null; } }
    if (!doc) {
      doc = DocumentApp.create(title);
      DriveApp.getFileById(doc.getId()).moveTo(subFolder(clientFolder(s.clientId), "הקלטות וסיכומים"));
    }
    var body = doc.getBody();
    body.clear();
    body.setAttributes({});
    body.appendParagraph(title).setHeading(DocumentApp.ParagraphHeading.HEADING1);
    [["נקודות שעלו בפגישה", s.points], ["סיכום (Notebook)", s.text], ["החלטות שהתקבלו", s.decisions], ["שיעורי בית", s.homework], ["הערות פנימיות", s.internalNotes]]
      .forEach(function (sec) {
        if (!sec[1]) return;
        body.appendParagraph(sec[0]).setHeading(DocumentApp.ParagraphHeading.HEADING2);
        String(sec[1]).split(/\r?\n/).forEach(function (l) { appendMarked(body, l); });
      });
    if (s.recordingUrl) body.appendParagraph("הקלטה: " + s.recordingUrl);
    doc.saveAndClose();
    if (s.recordingFileId && Core.bool(s.shared)) {
      var st = Core.settingsOf(loadDb());
      if (Core.bool(st.shareRecordingsWithClient)) { try { shareWith(DriveApp.getFileById(s.recordingFileId), s.clientId); } catch (e) {} }
    }
    if (s.docId !== doc.getId()) { upsertRows("summaries", [{ id: s.id, docId: doc.getId(), docUrl: doc.getUrl() }]); s.docId = doc.getId(); s.docUrl = doc.getUrl(); }
  } catch (e) { audit("system", "archive_error", String(e.message || e)); }
  return s;
}
function backup() {
  var f = DriveApp.getFileById(PropertiesService.getScriptProperties().getProperty("DB_ID"));
  var copy = f.makeCopy("גיבוי " + Core.ymd(new Date()) + " - " + f.getName(), subFolder(rootFolder(), "גיבויים"));
  // keep the latest 30 backups
  var files = [], it = subFolder(rootFolder(), "גיבויים").getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(30).forEach(function (x) { x.setTrashed(true); });
  return copy.getUrl();
}

// ======================================================================= email
function portalBase() {
  var st = Core.settingsOf(loadDb());
  return String(st.siteUrl || "").replace(/\/$/, "") + "/portal/";
}
function buildEmail(template, clientId, opts) {
  var d = loadDb();
  var st = Core.settingsOf(d);
  var c = Core.byId(d.clients, clientId);
  if (!c) throw new Error("לקוח לא נמצא");
  var acc = Core.clientAccount(d, clientId, new Date());
  var base = portalBase();
  var ctx = { st: st, client: c, account: acc, portalUrl: base, bookingUrl: base + "#book", validity: opts.validity, note: String(opts.note || "").slice(0, 2000), intro: String(opts.intro || "").slice(0, 2000), greeting: String(opts.greeting || "").slice(0, 300) };
  if (template === "welcome" || template === "password") {
    var hours = opts.ttlHours || SETUP_TTL_H;
    ctx.setupUrl = base + "?setup=" + encodeURIComponent(sign({ r: "setup", c: c.id, v: String(c._passVer || "0"), exp: Date.now() + hours * 3600e3 }));
    ctx.validity = opts.validity || (hours >= 48 ? Math.round(hours / 24) + " ימים" : hours + " שעות");
  }
  if (opts.sessionId) ctx.session = Core.byId(d.sessions, opts.sessionId);
  if (template === "homework") {
    ctx.tasks = openHomework(d, opts.taskIds, clientId).map(function (t) {
      return { text: t.text, url: String(st.siteUrl || "").replace(/\/$/, "") + "/done/?t=" + encodeURIComponent(sign({ r: "task", c: clientId, id: t.id, exp: Date.now() + 90 * 864e5 })) };
    });
  }
  if (template === "summary") {
    ctx.summary = (d.summaries || []).filter(function (s) { return s.sessionId === opts.sessionId || s.id === opts.summaryId; })[0] || {};
    if (!ctx.session && ctx.summary.sessionId) ctx.session = Core.byId(d.sessions, ctx.summary.sessionId);
    var recs = Core.meetingRecordings(d, clientId, opts.sessionId || ctx.summary.sessionId);
    if (Core.wantsRecording(opts.withRecording, recs)) ctx.recordings = recs.list;
    ctx.oneThread = canThread();
  }
  var r = EmailTemplates.render(template, ctx);
  r.recordings = recs ? recs.list.length : 0; r.withRecording = !!ctx.recordings;
  r.to = c.email || "";
  return r;
}
function sendTemplate(template, clientId, opts) {
  opts = opts || {};
  var r = buildEmail(template, clientId, opts);
  if (!r.to) return { ok: false, error: "no_email" };
  if (Core.bool(opts.withRecording) && !r.withRecording) return { ok: false, error: "share", message: "לא נמצאה הקלטה של הפגישה" };
  if (r.withRecording) {
    var notShared = shareRecordings(clientId, opts.sessionId);
    if (notShared) return { ok: false, error: "share", message: notShared };
  }
  var st = Core.settingsOf(loadDb());
  var mail = { to: r.to, subject: opts.subject || r.subject, htmlBody: r.html, name: st.coachName || "",
    body: "לצפייה בהודעה יש לפתוח אותה בתצוגת HTML." };
  // the summary on the letterhead, drawn by the admin app
  if (template === "summary" && opts.pdf) {
    var pdf = Utilities.base64Decode(String(opts.pdf));
    if (pdf.length > 15 * 1024 * 1024) throw new Error("קובץ ה-PDF גדול מדי");
    mail.attachments = [Utilities.newBlob(pdf, "application/pdf", r.fileName.replace(/[\\/:*?"<>|]/g, "_") + ".pdf")];
  }
  if (template === "summary" && opts.pdfFileId) mail.attachments = [DriveApp.getFileById(opts.pdfFileId).getBlob().setName(r.fileName.replace(/[\\/:*?"<>|]/g, "_") + ".pdf")];
  var sent = template === "summary" && canThread() ? sendInThread(mail, clientId) : null;
  if (!sent) MailApp.sendEmail(mail);
  var logId = Core.uid("em"), kept = saveEmailBody(logId, r.html);
  upsertRows("email_log", [{ id: logId, clientId: clientId, template: template, to: r.to, subject: r.subject, date: Core.ymdhm(new Date()), note: String(opts.intro || opts.note || "").slice(0, 2000), hasBody: kept ? "true" : "", gmailId: sent ? sent.id : "", threadId: sent ? sent.threadId : "" }]);
  if (template === "summary" && opts.sessionId) {
    var sm = readTable("summaries").filter(function (s) { return s.sessionId === opts.sessionId; })[0];
    if (sm) upsertRows("summaries", [{ id: sm.id, sentAt: Core.ymdhm(new Date()), shared: "true" }]);
  }
  audit("admin", "email " + template, clientId);
  return { ok: true, to: r.to };
}
// ---- all the summaries of one client in one e-mail conversation.
// Needs the "Gmail API" service of the script editor. Without it every summary is sent by itself, as before.
function canThread() { return typeof Gmail !== "undefined"; }
function mimeWords(text) {     // header words in Hebrew, in short pieces as the mail standard asks
  return (String(text).replace(/[\r\n]+/g, " ").match(/[\s\S]{1,20}/g) || []).map(function (p) { return "=?UTF-8?B?" + Utilities.base64Encode(p, Utilities.Charset.UTF_8) + "?="; }).join("\r\n ");
}
function mimeBody(b64) { return b64.replace(/.{76}/g, "$&\r\n"); }
function mimeOf(mail, prev) {
  var line = "sep" + Utilities.getUuid().replace(/-/g, ""), alt = "alt" + line, file = (mail.attachments || [])[0];
  var part = function (type, text) { return "Content-Type: " + type + "; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + mimeBody(Utilities.base64Encode(text, Utilities.Charset.UTF_8)) + "\r\n"; };
  return "From: " + (mail.name ? mimeWords(mail.name) + " " : "") + "<" + Session.getEffectiveUser().getEmail() + ">\r\n" +
    "To: " + String(mail.to).replace(/[\r\n]+/g, "") + "\r\nSubject: " + mimeWords(mail.subject) + "\r\n" +
    (prev ? "In-Reply-To: " + prev.messageId + "\r\nReferences: " + prev.references + "\r\n" : "") +
    "MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"" + line + "\"\r\n\r\n" +
    "--" + line + "\r\nContent-Type: multipart/alternative; boundary=\"" + alt + "\"\r\n\r\n" +
    "--" + alt + "\r\n" + part("text/plain", mail.body) + "--" + alt + "\r\n" + part("text/html", mail.htmlBody) + "--" + alt + "--\r\n" +
    (file ? "--" + line + "\r\nContent-Type: application/pdf\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename*=UTF-8''" + encodeURIComponent(file.getName()) + "\r\n\r\n" + mimeBody(Utilities.base64Encode(file.getBytes())) + "\r\n" : "") +
    "--" + line + "--\r\n";
}
// The last summary that went to this client's present address: { threadId, messageId, references }, or null = a new conversation.
function lastInThread(to, subject, clientId) {
  var row = readTable("email_log").filter(function (l) { return l.clientId === clientId && l.template === "summary" && l.gmailId && l.to === to && l.subject === subject; })
    .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })[0];
  return row ? replyTo(row.gmailId) : null;
}
function replyTo(gmailId) {
  try {
    var m = Gmail.Users.Messages.get("me", gmailId, { format: "metadata", metadataHeaders: ["Message-ID", "References"] }), h = {};
    m.payload.headers.forEach(function (x) { h[x.name.toLowerCase()] = String(x.value).replace(/\s+/g, " ").trim(); });
    if (!h["message-id"]) return null;
    var refs = (h.references ? h.references.split(" ") : []).concat(h["message-id"]);
    return { threadId: m.threadId, messageId: h["message-id"], references: (refs.length > 12 ? [refs[0]].concat(refs.slice(-11)) : refs).join("\r\n ") };
  } catch (e) { return null; }     // that e-mail was deleted for good
}
// Returns null when it did not try to send (too big), so that the usual way is used. An error while sending is thrown: never sent twice.
function sendInThread(mail, clientId) {
  return sendReply(mail, lastInThread(mail.to, mail.subject, clientId));
}
function sendReply(mail, prev) {
  var raw = mimeOf(mail, prev);
  if (raw.length > 6 * 1024 * 1024) return null;
  var msg = { raw: Utilities.base64EncodeWebSafe(raw, Utilities.Charset.UTF_8) };
  if (prev) msg.threadId = prev.threadId;
  var r = Gmail.Users.Messages.send(msg, "me");
  return { id: r.id, threadId: r.threadId };
}
// A copy of every sent e-mail, kept in its own sheet (appended, never loaded with the rest of the data).
function saveEmailBody(id, html) {
  try {
    if (!html || html.length > 49000) return false;     // one sheet cell holds up to 50,000 characters
    var s = sheetOf("email_bodies");
    if (s.getLastColumn() < 2) s.getRange(1, 1, 1, 2).setValues([["id", "html"]]);
    s.appendRow([id, html]);
    return true;
  } catch (e) { return false; }
}
function readEmailBody(id) {
  var s = db().getSheetByName("email_bodies");
  if (!s || !id) return "";
  var cell = s.getRange("A:A").createTextFinder(String(id)).matchEntireCell(true).findNext();
  return cell ? String(s.getRange(cell.getRow(), 2).getValue() || "").replace(/^'/, "") : "";
}

// ======================================================================= scheduled e-mails
function badSendTime(v) {
  var d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(v)) ? Core.toDate(v) : null;
  if (!d || isNaN(d) || d.getTime() < Date.now() || d.getTime() > Date.now() + 366 * 864e5) return { ok: false, error: "time", message: "צריך לבחור מועד עתידי" };
  if (Core.quietTime(d)) return { ok: false, error: "quiet", message: "המועד יוצא בשבת או בחג. צריך לבחור מועד אחר" };
  return null;
}
function summaryStamp(s) {
  return hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify([s.points || "", s.decisions || "", s.homework || "", s.text || ""]), Utilities.Charset.UTF_8));
}
function openHomework(d, ids, clientId) {
  var want = String(ids || "").split(",");
  return (d.tasks || []).filter(function (t) { return want.indexOf(t.id) !== -1 && t.clientId === clientId && !Core.bool(t.done); });
}
function closeQueued(q, status, reason) {
  if (q.pdfFileId) { try { DriveApp.getFileById(q.pdfFileId).setTrashed(true); } catch (e) {} }
  upsertRows("outbox", [{ id: q.id, status: status, error: reason || "", closedAt: Core.ymdhm(new Date()) }]);
}
// Why a waiting e-mail should not go out any more ("" = send it).
function staleReason(q, d, now) {
  var c = Core.byId(d.clients, q.clientId);
  if (!c) return "הלקוח כבר לא במערכת";
  var acc = Core.clientAccount(d, c.id, now), s = q.sessionId ? Core.byId(d.sessions, q.sessionId) : null;
  if (q.template === "payment" && acc.balance <= 0.5) return "היתרה כבר שולמה";
  if (q.template === "reminder" && acc.nextSession) return "כבר נקבעה פגישה הבאה";
  if (q.template === "invite" && (s || q.sessionId) && (!s || s.status !== "planned" || Core.toDate(s.date) < now)) return "הפגישה בוטלה או כבר עברה";
  if (q.template === "homework" && !openHomework(d, q.taskIds, c.id).length) return "כל המשימות בוצעו";
  if (q.template === "summary") {
    var sm = d.summaries.filter(function (x) { return x.sessionId === q.sessionId; })[0];
    if (!sm || summaryStamp(sm) !== q.stamp) return "הסיכום השתנה אחרי התזמון. צריך לתזמן אותו מחדש";
  }
  return "";
}
// Runs every 15 minutes, after the calendar sync. Holds everything on Shabbat and yom tov.
function mailJob() {
  var now = new Date();
  if (Core.quietTime(now)) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    _tableCache = {};
    // stopped in the middle last time: it may have been sent, so it is never sent again by itself
    readTable("outbox").filter(function (q) { return q.status === "sending"; }).forEach(function (q) { closeQueued(q, "failed", "השליחה נקטעה, לא ברור אם המייל יצא"); tellQueued(q, "השליחה נקטעה, ולא ברור אם המייל יצא. כדאי לבדוק ב-Gmail בתיקיית נשלחו."); });
    var nowStr = Core.ymdhm(now);
    readTable("outbox").filter(function (q) { return q.status === "scheduled" && q.sendAt && q.sendAt <= nowStr; }).slice(0, 15).forEach(function (q) {
      if (MailApp.getRemainingDailyQuota() < 2) return;
      var why = staleReason(q, loadDb(), now);
      if (why) { closeQueued(q, "skipped", why); if (q.template !== "homework") tellQueued(q, "המייל לא נשלח: " + why + "."); return; }
      sendOnce(q, { sessionId: q.sessionId, intro: q.intro, greeting: q.greeting, pdfFileId: q.pdfFileId, taskIds: q.taskIds, withRecording: q.withRecording });
    });
    meetingReminders(now);
  } finally { lock.releaseLock(); }
}
// Marked before sending: a crash can lose one e-mail, never send it twice.
function sendOnce(q, opts) {
  upsertRows("outbox", [Object.assign({}, q, { status: "sending" })]);
  SpreadsheetApp.flush();
  try {
    var r = sendTemplate(q.template, q.clientId, opts);
    if (!r.ok) throw new Error(r.error === "no_email" ? "ללקוח אין כתובת מייל" : r.message || r.error);
    closeQueued(q, "sent", "");
  } catch (e) {
    closeQueued(q, "failed", String(e.message || e));
    tellQueued(q, "המייל לא נשלח: " + String(e.message || e));
  }
}
function tellQueued(q, text) {
  var c = Core.byId(readTable("clients"), q.clientId) || {};
  notifyAdmin((EmailTemplates.TYPES[q.template] || "מייל") + " - " + (c.name || ""), text);
}
function meetingReminders(now) {
  var d = loadDb();
  if (!Core.bool(Core.settingsOf(d).autoMeetingReminders)) return;
  var sent = {}; d.outbox.forEach(function (q) { sent[q.id] = true; });
  d.sessions.forEach(function (s) {
    if (s.status !== "planned" || !s.clientId || String(s.date).length < 16) return;
    var start = Core.toDate(s.date), left = start - now;
    if (left < 2 * 36e5 || left > 5 * 864e5 || now < Core.meetingReminderTime(s.date)) return;
    var c = Core.byId(d.clients, s.clientId), id = "mr_" + s.id + "_" + String(s.date).replace(/\D/g, "");
    if (!c || !c.email || c.status === "inactive" || sent[id] || MailApp.getRemainingDailyQuota() < 2) return;
    sendOnce({ id: id, clientId: c.id, template: "meeting", sessionId: s.id, sendAt: Core.ymdhm(now), createdAt: Core.ymdhm(now) }, { sessionId: s.id });
  });
}
// To the owner only: payment requests with no payment, and clients who stopped coming. Once for each case.
function followUpMails(d, st, now, accs) {
  if (Core.quietTime(now)) return;
  var known = {}; d.outbox.forEach(function (q) { known[q.id] = true; });
  var hidden = Array.isArray(st.waitingHidden) ? st.waitingHidden : [];   // hidden by hand on the today screen
  var fresh = function (x) { return !known[x.key] && !known["dz_" + x.key] && hidden.indexOf(x.key) === -1; };
  var app = String(st.siteUrl || "").replace(/\/$/, "") + "/app/", esc = Core.escapeHtml, cell = 'style="padding:7px 10px;border-bottom:1px solid #eee5d6;"';
  var name = function (c) { return '<a href="' + esc(app + "#biz/client/" + c.id) + '" style="color:#9a7432;font-weight:bold;">' + esc(c.name) + '</a>'; };
  var phone = function (c) { return c.phone ? '<a dir="ltr" href="tel:' + esc(String(c.phone).replace(/[^\d+]/g, "")) + '">' + esc(c.phone) + '</a>' : ""; };
  var send = function (list, subject, open, row) {
    if (!list.length) return;
    notifyAdminHtml(subject, "<p>" + open + '</p><table style="border-collapse:collapse;margin:8px 0 14px;">' + list.map(function (x) {
      return "<tr>" + row(x).map(function (v) { return "<td " + cell + ">" + v + "</td>"; }).join("") + "</tr>"; }).join("") + "</table>");
    withLock(function () { upsertRows("outbox", list.map(function (x) { return { id: x.key, clientId: x.client.id, status: "notified", createdAt: Core.ymdhm(now) }; })); });
  };
  var unpaid = Core.unpaidRequests(accs, d.payments, readTable("email_log"), Core.num(st.paymentFollowDays) || 10, now).filter(fresh);
  send(unpaid, unpaid.length === 1 ? unpaid[0].client.name + " עדיין לא שילם" : unpaid.length + " לקוחות עדיין לא שילמו",
    "נשלחה בקשת תשלום, ומאז לא נרשם תשלום במערכת:", function (x) {
      return [name(x.client), "<b>" + Core.fmtMoney(x.balance) + "</b>", "המייל נשלח ב-" + Core.fmtDate(x.sentAt) + " (לפני " + x.days + " ימים)", phone(x.client)]; });
  var lost = Core.lostClients(accs, Core.num(st.lostClientDays) || 21, now).filter(fresh);
  send(lost, lost.length === 1 ? "כדאי להתקשר ל" + lost[0].client.name : lost.length + " לקוחות שלא היו זמן רב",
    "לא הייתה פגישה כבר זמן, ואין פגישה הבאה ביומן. אולי כדאי להתקשר ולשאול מה שלומם:", function (x) {
      return [name(x.client), "פגישה אחרונה: " + Core.fmtDate(x.last) + " (לפני " + x.days + " ימים)", phone(x.client)]; });
}

function notifyAdmin(subject, text) {
  try { MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "[מערכת] " + subject, text); } catch (e) {}
}
function notifyAdminHtml(subject, html) {
  try {
    MailApp.sendEmail({ to: Session.getEffectiveUser().getEmail(), subject: "[מערכת] " + subject, name: "מערכת הניהול",
      htmlBody: '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.7;color:#2b2520;">' + html + '</div>',
      body: "לצפייה בהודעה יש לפתוח אותה בתצוגת HTML." });
  } catch (e) {}
}

/**
 * Monthly admin e-mails (sent by dailyJob):
 *  - last day of the month: the monthly-retainer clients, so the amount for the month can be checked / updated;
 *  - the 4th of the month: the clients who owe money, to send them a payment reminder.
 */
function monthlyAdminMails(d, st, now, accs) {
  var app = String(st.siteUrl || "").replace(/\/$/, "") + "/app/";
  var esc = Core.escapeHtml, link = function (href, text) { return '<a href="' + esc(href) + '" style="color:#9a7432;font-weight:bold;">' + esc(text) + '</a>'; };
  var cell = 'style="padding:6px 10px;border-bottom:1px solid #eee5d6;"';
  var tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (tomorrow.getDate() === 1) {
    var mk = Core.thisMonth(now);
    var monthly = accs.filter(function (a) { return a.model === "monthly" && a.client.status !== "inactive"; });
    if (monthly.length) {
      var rows = monthly.map(function (a) {
        var line = a.chargeLines.filter(function (l) { return l.kind === "monthly" && l.month === mk; })[0];
        return "<tr><td " + cell + ">" + link(app + "#biz/client/" + a.client.id + "/finance", a.client.name) + "</td><td " + cell + ">" +
          (line ? "נקבע: " + Core.fmtMoney(line.amount) : '<b style="color:#b5651d;">עדיין לא נקבע</b> (המחיר הרגיל: ' + Core.fmtMoney(Core.num(a.client.monthlyFee)) + ")") + "</td></tr>";
      }).join("");
      notifyAdminHtml("סוף חודש " + Core.monthLabel(mk) + " - לקוחות בליווי חודשי",
        "<p>היום החודש מסתיים. אלה הלקוחות בליווי חודשי - כדאי לקבוע לכל אחד כמה עליו לשלם על " + esc(Core.monthLabel(mk)) + ":</p>" +
        '<table style="border-collapse:collapse;margin:8px 0 14px;">' + rows + "</table>" +
        "<p>לוחצים על שם הלקוח, ובכרטסת לוחצים \"קביעת סכום\" ליד שורת החודש. חודש שלא נקבע לו סכום יחויב מחר במחיר הרגיל.</p>");
    }
  }
  if (now.getDate() === 4) {
    var log = readTable("email_log");
    var debts = accs.filter(function (a) { return a.balance > 0.5 && a.client.status !== "inactive"; })
      .sort(function (a, b) { return b.balance - a.balance; });
    if (debts.length) {
      var total = 0;
      var rows2 = debts.map(function (a) {
        total += a.balance;
        var last = log.filter(function (l) { return l.clientId === a.client.id && (l.template === "payment" || l.template === "account"); })
          .sort(function (p, q) { return String(q.date).localeCompare(String(p.date)); })[0];
        return "<tr><td " + cell + ">" + link(app + "#biz/client/" + a.client.id, a.client.name) + "</td><td " + cell + "><b>" + Core.fmtMoney(a.balance) + "</b></td><td " + cell + ' style="color:#8a7d6b;">' +
          (last ? "נשלח לאחרונה " + Core.fmtDate(last.date) : "עוד לא נשלחה תזכורת") + "</td></tr>";
      }).join("");
      notifyAdminHtml("תזכורת חודשית - לקוחות עם יתרת חוב",
        "<p>הגיע הזמן לשלוח תזכורות לתשלום. אלה הלקוחות עם יתרה פתוחה (סה\"כ " + Core.fmtMoney(total) + "):</p>" +
        '<table style="border-collapse:collapse;margin:8px 0 14px;">' + rows2 + "</table>" +
        "<p>" + link(app + "#biz/emails", "למסך שליחת התזכורות") + " - שם רואים גם למי כבר נשלח.</p>");
    }
  }
}

// ======================================================================= daily job
function dailyJob() {
  _tableCache = {};
  try { backup(); } catch (e) { audit("system", "backup_error", String(e.message || e)); }
  var d = loadDb();
  var st = Core.settingsOf(d);
  var now = new Date();
  var digest = [];
  var accs = Core.allAccounts(d, now);
  var awaiting = 0;
  accs.forEach(function (a) { awaiting += a.awaiting.length; });
  if (awaiting) digest.push("• " + awaiting + " פגישות ממתינות לאישור סטטוס");
  try { followUpMails(d, st, now, accs); } catch (e) { audit("system", "follow_up_error", String(e.message || e)); }
  try { monthlyAdminMails(d, st, now, accs); } catch (e) { audit("system", "monthly_mail_error", String(e.message || e)); }
  // Automatic "let's book the next session" reminders (off by default).
  if (Core.bool(st.autoReminders)) {
    var days = Core.num(st.reminderAfterDays) || 10;
    var log = readTable("email_log");
    accs.forEach(function (a) {
      if (a.client.status === "inactive" || !a.client.email || a.nextSession || !a.lastHeld) return;
      var since = (now - Core.toDate(a.lastHeld.date)) / 864e5;
      if (since < days || since > 60) return;
      var already = log.some(function (l) { return l.clientId === a.client.id && l.template === "reminder" && l.date > a.lastHeld.date; });
      if (!already) { try { sendTemplate("reminder", a.client.id, {}); digest.push("• נשלחה תזכורת ל-" + a.client.name); } catch (e) {} }
    });
  }
  if (digest.length) notifyAdmin("סיכום יומי", digest.join("\n") + "\n\n" + st.siteUrl + "/app/");
}

// ======================================================================= weekly KPI e-mail
/**
 * Run once from the Apps Script editor (select "installWeeklyKpiEmailTrigger"
 * and press Run) to start the 9:00 daily e-mail. Safe to run again - it only
 * adds the trigger if it isn't already installed.
 */
function installWeeklyKpiEmailTrigger() {
  var already = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === "sendWeeklyKpiEmail"; });
  if (already) { Logger.log("הטריגר כבר מותקן."); return; }
  ScriptApp.newTrigger("sendWeeklyKpiEmail").timeBased().everyDays(1).atHour(9).create();
  Logger.log("✔ הותקן - יישלח מייל יומי בשעה 9:00.");
  sendWeeklyKpiEmail();
}

function sendWeeklyKpiEmail() {
  _tableCache = {};
  var d = loadDb();
  var now = new Date();
  var k = Core.kpi(d, now);
  var PACE = {
    done: { label: "הושלם", color: "#2e7d32" },
    good: { label: "בקצב טוב", color: "#2e7d32" },
    warn: { label: "קרוב לקצב", color: "#e08a00" },
    behind: { label: "מאחורי הקצב", color: "#c0392b" }
  };
  var pace = PACE[k.weeklyPace] || PACE.behind;
  var pct = Math.round(Math.min(1, k.weeklyPct) * 100);
  var html = "" +
    '<div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;max-width:360px;margin:0 auto;background:#fff">' +
    '<div style="background:#fbf7f1;border:1px solid #e7ddd0;border-radius:14px;padding:18px 20px">' +
    '<div style="font-size:18px;font-weight:bold;color:#2b2520">ניהול העסק</div>' +
    '<div style="font-size:13px;color:#8a7e6f;margin:2px 0 14px">' + Core.monthLabel(k.month) + ' · נותרו ' + k.daysLeft + ' ימים בחודש</div>' +
    '<div style="font-size:14px;color:#5c5346;margin-bottom:10px">פגישות שנקבעו השבוע</div>' +
    '<div style="font-size:30px;font-weight:bold;color:#2b2520">' + k.weekScheduled + ' <span style="font-size:18px;color:#a79a86;font-weight:normal">/ ' + k.weeklyTarget + '</span>' +
    '<span style="float:left;font-size:15px;color:#a79a86;font-weight:normal">' + pct + '%</span></div>' +
    '<div style="clear:both;margin:10px 0 12px"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:' + pace.color + ';margin-left:6px"></span>' +
    '<span style="font-size:13px;color:' + pace.color + ';font-weight:bold">' + pace.label + '</span></div>' +
    '<div style="font-size:13px;color:#5c5346">התקיימו: ' + k.weekHeld + ' &nbsp;·&nbsp; בוטלו בחיוב: ' + k.weekCancelLate + ' &nbsp;·&nbsp; עתידיות: ' + k.weekPlanned + '</div>' +
    '<div style="font-size:13px;color:#a79a86;margin-top:4px">נותרו ליעד: ' + k.weekLeft + '</div>' +
    '</div></div>';
  var st = Core.settingsOf(d);
  MailApp.sendEmail({ to: Session.getEffectiveUser().getEmail(), subject: "ניהול העסק - " + k.weekScheduled + "/" + k.weeklyTarget + " פגישות השבוע",
    htmlBody: html, body: "פגישות שנקבעו השבוע: " + k.weekScheduled + " מתוך " + k.weeklyTarget + " (התקיימו " + k.weekHeld + ", בוטלו בחיוב " + k.weekCancelLate + ", עתידיות " + k.weekPlanned + ").\n" + (st.siteUrl ? st.siteUrl + "/app/" : "") });
}

// ======================================================================= legacy import
/*
 * Imports the existing "ניהול יומן" workbook (clients, sessions log, payments
 * log and the monthly expense table). Tables are found by their header text,
 * so tab names and order don't matter. Runs server-side: the data never
 * leaves your Google account.
 */
function importLegacy(spreadsheetId, force) {
  if (!spreadsheetId) return { ok: false, error: "missing_id" };
  var st = Core.settingsOf(loadDb());
  if (Core.bool(st.legacyImported) && !force) return { ok: false, error: "already_imported" };
  var ss = SpreadsheetApp.openById(spreadsheetId);
  var clients = [], sessions = [], payments = [], charges = [], expenses = [];
  var codeToId = {}, nameToId = {};

  function n(v) { return Core.num(String(v).replace(/(\d)[Oo]/g, "$10").replace(/[^\d.\-]/g, "")); }
  var owedByName = {};
  function parseDmy(v) {
    var m = String(v || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return "";
    var a = +m[1], b = +m[2];
    var day = a, mon = b;
    if (b > 12 && a <= 12) { day = b; mon = a; } // US-style m/d/yyyy rows
    return m[3] + "-" + Core.pad(mon) + "-" + Core.pad(day);
  }
  var methodMap = { "מזומן": "cash", "העברה": "transfer", "אשראי": "credit", "צ'ק": "check", "ביט": "bit" };

  ss.getSheets().forEach(function (sh) {
    var v = sh.getDataRange().getDisplayValues();
    for (var r = 0; r < v.length; r++) {
      var row = v[r].map(function (x) { return String(x).trim(); });
      var joined = row.join("|");
      // --- clients table
      if (row.indexOf("מספר קוד לקוח") !== -1 && joined.indexOf("גורם מפנה") !== -1) {
        var ci = row.indexOf("מספר קוד לקוח");
        for (var i = r + 1; i < v.length; i++) {
          var x = v[i];
          var code = String(x[ci]).trim(), name = String(x[ci + 1] || "").trim();
          if (!code || !name) continue;
          var id = "cl" + code;
          codeToId[code] = id; nameToId[name] = id;
          var notes = [x[ci + 5], x[ci + 6]].map(function (s) { return String(s || "").trim(); }).filter(Boolean).join(" | ");
          clients.push({ id: id, code: code, name: name, referrer: String(x[ci + 2] || "").trim(), pricingModel: "single",
            unitType: "hour", rate: n(x[ci + 4]) || "", status: "active", notes: notes, source: "legacy", createdAt: Core.ymd(new Date()) });
          var once = n(x[ci + 3]);
          if (once) charges.push({ id: "chl" + code, clientId: id, date: "", amount: once,
            reason: once < 0 ? "הנחה / פגישת מתנה (מהגיליון הקודם)" : "תשלום חד-פעמי (מהגיליון הקודם)" });
        }
      }
      // --- the workbook's own summary: "הסכום שהיה אמור לשלם" per client (agreed prices live here)
      if (row.indexOf("הסכום שהיה אמור לשלם") !== -1 && row.indexOf("שם לקוח") !== -1) {
        var ni = row.indexOf("שם לקוח"), oi = row.indexOf("הסכום שהיה אמור לשלם");
        var di = row.findIndex(function (h) { return /נשאר חוב|סכום החוב/.test(h); });
        for (var q = r + 1; q < v.length; q++) {
          var nm = String(v[q][ni] || "").trim(), ov = String(v[q][oi] || "").trim();
          if (!nm || !ov || /#REF/.test(ov) || owedByName[nm] !== undefined) continue;
          var dv = di >= 0 ? String(v[q][di] || "").trim() : "";
          var flag = di >= 0 ? String(v[q][di + 1] || "").trim() : "";   // "לכתוב" / "לא"
          // debt as the workbook states it: explicit debt cell, or "לא" (nothing owed) => 0
          owedByName[nm] = { owed: n(ov), debt: dv !== "" && !/#REF/.test(dv) ? n(dv) : (flag === "לא" ? 0 : null) };
        }
      }
      // --- sessions log + payments log (side by side)
      if (row.indexOf("משך פגישה") !== -1 && row.indexOf("מספר לקוח") !== -1) {
        var si = row.indexOf("מספר לקוח");
        var pi = row.indexOf("מספר לקוח", si + 1);
        for (var k = r + 1; k < v.length; k++) {
          var y = v[k];
          var sc = String(y[si]).trim();
          if (sc && n(y[si + 3])) {
            var units = n(y[si + 3]);
            sessions.push({ id: "sel" + k + "_" + sh.getIndex(), clientCode: sc, clientName: String(y[si + 1]).trim(), date: parseDmy(y[si + 2]),
              units: units, durationMin: Math.round(Math.min(units, 3) * 60), status: "held", source: "legacy" });
          }
          if (pi !== -1) {
            var pc = String(y[pi]).trim();
            if (pc && n(y[pi + 2])) {
              var method = String(y[pi + 4] || "").trim();
              payments.push({ id: "pal" + k + "_" + sh.getIndex(), clientCode: pc, clientName: String(y[pi + 1]).trim(), amount: n(y[pi + 2]),
                date: parseDmy(y[pi + 3]), method: methodMap[method] || (method ? "other" : "cash"), methodNote: methodMap[method] ? "" : method, source: "legacy" });
            }
          }
        }
      }
      // --- monthly business expenses
      if (row.indexOf("קליניקה") !== -1 && (row.indexOf("זילברטסט") !== -1 || row.indexOf("קורס עסקי") !== -1)) {
        var catCols = {};
        var catMap = { "קליניקה": "שכירות חדר / קליניקה", "קורס עסקי": "קורסים והכשרות", "זילברטסט": "מבדקים (זילבר וכד')",
          "נטסטיק": "אינטרנט / שרת / אתר", "פגישות עם מנטור": "מנטורינג" };
        row.forEach(function (h, idx) { if (catMap[h]) catCols[idx] = catMap[h]; });
        var cur = Core.thisMonth(new Date());
        for (var m2 = r + 1; m2 < v.length; m2++) {
          var z = v[m2];
          for (var col = 0; col < 4; col++) {
            var mm = String(z[col]).trim().match(/^(\d{2})\/(\d{4})$/);
            if (!mm) continue;
            var mk = mm[2] + "-" + mm[1];
            if (mk > cur) break;
            Object.keys(catCols).forEach(function (cc) {
              var amt = n(z[cc]);
              if (amt) expenses.push({ id: "exl" + mk + "_" + cc, date: mk + "-01", category: catCols[cc], amount: amt, recurring: "none", notes: "מהגיליון הקודם" });
            });
            break;
          }
        }
      }
    }
  });

  function resolve(list) {
    return list.map(function (x) {
      x.clientId = codeToId[x.clientCode] || nameToId[x.clientName] || "";
      delete x.clientCode; delete x.clientName;
      return x;
    }).filter(function (x) { return x.clientId; });
  }
  sessions = resolve(sessions);
  payments = resolve(payments);

  // Agreed prices (packages, monthly deals) are not structured in the workbook; its summary
  // tab holds the amount each client was supposed to pay. Where our per-session calculation
  // differs, add one visible adjustment charge so balances match the workbook exactly.
  var tmpDb = { clients: clients, sessions: sessions, payments: payments, charges: charges, packages: [], settings: [] };
  var adjusted = [];
  clients.forEach(function (c) {
    var w = owedByName[String(c.name).trim()];
    if (!w) return;
    var acc = Core.clientAccount(tmpDb, c.id, new Date());
    // target total charges: what was paid (per the payments log) + the debt the workbook states
    var target = w.debt !== null ? acc.totalPaid + w.debt : w.owed;
    var diff = Core.round2(target - acc.totalCharges);
    if (Math.abs(diff) < 1) return;
    charges.push({ id: "chadj" + c.code, clientId: c.id, date: "", amount: diff,
      reason: "התאמה למחיר המוסכם / ליתרה בגיליון הקודם", source: "legacy" });
    adjusted.push(c.name);
  });

  if (force) {
    ["clients", "sessions", "payments", "charges", "expenses", "packages"].forEach(function (t) {
      writeTable(t, readTable(t).filter(function (r) { return r.source !== "legacy" && !/^(chl|chadj|exl|pkl)/.test(r.id); }));
    });
  }
  upsertRows("clients", clients);
  upsertRows("sessions", sessions);
  upsertRows("payments", payments);
  upsertRows("charges", charges);
  upsertRows("expenses", expenses);
  upsertRows("settings", [{ id: "legacyImported", value: "true" }, { id: "legacySheetId", value: spreadsheetId }]);
  audit("admin", "import_legacy", clients.length + "/" + sessions.length + "/" + payments.length);
  return { ok: true, clients: clients.length, sessions: sessions.length, payments: payments.length, charges: charges.length, expenses: expenses.length, adjusted: adjusted };
}

// Last in the file, so that it is last in the editor's list. Run by hand once, after adding the "Gmail API" service:
// asks for the permission and sends the owner two samples that should arrive as one conversation. Touches no client and no data.
function checkGmail() {
  if (!canThread()) throw new Error("צריך להוסיף קודם את השירות Gmail API");
  var me = Session.getEffectiveUser().getEmail(), mail = function (n) {
    return { to: me, name: "בדיקת המערכת", subject: "[דוגמה] סיכומי הפגישות שלנו", body: "דוגמה " + n, htmlBody: '<div dir="rtl">דוגמה ' + n + " מתוך 2. שתי הדוגמאות צריכות להופיע בשרשור אחד.</div>" };
  };
  var first = sendReply(mail(1), null), prev = replyTo(first.id);
  if (!prev) throw new Error("הדוגמה הראשונה נשלחה, אבל לא הצלחתי לקרוא אותה כדי להמשיך את השרשור");
  var second = sendReply(mail(2), prev);
  Logger.log(second.threadId === first.threadId ? "הכול תקין: שתי דוגמאות נשלחו אליך בשרשור אחד" : "הדוגמאות נשלחו, אבל לא באותו שרשור");
}
