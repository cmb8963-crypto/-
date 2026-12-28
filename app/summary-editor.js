/* summary-editor.js - going over a meeting summary line by line, by hand or with the assistant (spoken or typed).
 * The assistant follows clear commands with fixed rules in the browser; the summary text itself is sent nowhere.
 * Speech uses the browser's own recognition (in Chrome the voice passes through Google) and only while the button is on.
 * Lines keep the format the e-mail, PDF and client area already read: "- " item, **bold**, a whole bold line = heading. */
var SummaryEditor = (function () {
  "use strict";
  var C = Core, h = UI.h, raw = UI.raw, plain = EmailTemplates.plain;
  var SECTIONS = [["points", "הנקודות שעלו"], ["decisions", "החלטות שהתקבלו"], ["homework", "שיעורי בית"]];
  var HINT = "אפשר להגיד: תדגיש, תמחק, תעביר, תוסיף, תחליף או תבטל.";
  var BULLET = /^(?:[-•·–]|\*(?!\*))\s*/, NUMBER = /^\d+[.)]\s+/;
  var ed = null;

  // ---------------------------------------------------------------- text <-> lines
  function sectionOf(bare) {
    if (/^ה?נקודות שעלו( בפגישה)?$/.test(bare)) return "points";
    if (/^(ה?החלטות( (שהתקבלו|והמלצות|עקרוניות( שהתקבלו)?))?|מה הוחלט)$/.test(bare)) return "decisions";
    if (/^(שיעורי[ -]ה?בית|משימות( (להמשך|לביצוע))?( עד הפגישה הבאה)?( והמשך הדרך)?)$/.test(bare)) return "homework";
    return "";
  }
  // `only`: the text comes from that field, so its headings do not move lines to another part
  function parse(text, only) {
    var lines = String(text || "").split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) { return plain(l).trim() && !/^[-_*]{3,}$/.test(l); });
    var sec = only || "points", out = [];
    lines.forEach(function (l, i) {
      var item = BULLET.test(l), bare = plain(l.replace(/^#{1,6}\s+/, "")).replace(/\s*:\s*$/, "").trim(), name = bare.replace(NUMBER, "");
      var marked = !item && (/^#{1,6}\s/.test(l) || /^\*\*[^*]+\*\*:?$/.test(l));
      var head = !item && bare.length <= 60 && (marked || (i + 1 < lines.length && BULLET.test(lines[i + 1]) && !/[.,;!]$/.test(bare)));
      if (!only && !item) {
        var to = sectionOf(name);
        if (to) { sec = to; return; }
        if (head && (sec === "decisions" || marked)) sec = "points";     // the next subject after the decisions
      }
      var numbered = !item && !head && NUMBER.test(l);
      out.push({ sec: sec, kind: head ? "h" : item || numbered ? "li" : "p", text: head ? name : l.replace(/^#{1,6}\s+/, "").replace(item ? BULLET : NUMBER, "") });
    });
    return out;
  }
  function textOf(rows, sec) {
    return rows.filter(function (r) { return r.sec === sec && plain(r.text).trim(); }).map(function (r) {
      return r.kind === "h" ? "**" + plain(r.text) + "**" : (r.kind === "li" ? "- " : "") + r.text;
    }).join("\n");
  }
  function fields(rows) { return { points: textOf(rows, "points"), decisions: textOf(rows, "decisions"), homework: textOf(rows, "homework") }; }
  function split(text) { return fields(parse(text)); }
  // Text copied from a web page keeps its headings, lists and bold words.
  function fromHtml(html) {
    var doc = new DOMParser().parseFromString(html, "text/html"), out = "";
    if (!doc.body.querySelector("li,p,h1,h2,h3,h4,h5,h6")) return "";
    (function walk(n, bold) {
      n.childNodes.forEach(function (c) {
        if (c.nodeType === 3) { var t = c.nodeValue.replace(/\s+/g, " "); out += bold && t.trim() ? t.replace(/^(\s*)(.*?)(\s*)$/, "$1**$2**$3") : t; return; }
        if (c.nodeType !== 1 || /^(SCRIPT|STYLE|BUTTON|SUP|SVG)$/i.test(c.nodeName)) return;
        var tag = c.nodeName, head = /^H[1-6]$/.test(tag), block = head || /^(P|DIV|LI|UL|OL|TR|BLOCKQUOTE|SECTION|ARTICLE)$/.test(tag);
        if (tag === "BR") { out += "\n"; return; }
        if (block && !/(\n|\n- )$/.test(out)) out += "\n";
        if (tag === "LI") out += "- "; else if (head) out += "# ";
        walk(c, !head && (bold || /^(B|STRONG)$/.test(tag) || +(c.style && c.style.fontWeight) >= 600));
        if (block) out += "\n";
      });
    })(doc.body, false);
    return out.replace(/\*\*\*\*/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
  }
  function pasteInto(area, e) {
    var html = e.clipboardData && e.clipboardData.getData("text/html"), t = html && fromHtml(html);
    if (!t) return;
    e.preventDefault();
    area.setRangeText(t, area.selectionStart, area.selectionEnd, "end");
  }

  // ---------------------------------------------------------------- the window
  function open(id) {
    var sm = C.byId(App.db.summaries, id);
    if (!sm || ed) return;
    var own = sm.points || sm.decisions || sm.homework, next = 1;
    var rows = own ? SECTIONS.reduce(function (all, s) { return all.concat(parse(sm[s[0]], s[0])); }, []) : parse(sm.text);
    rows.forEach(function (r) { r.id = next++; });
    var me = ed = { sm: sm, own: !!own, rows: rows, hist: [], sel: 0, next: next, busy: false, rec: null, saved: JSON.stringify(fields(rows)) };
    var s = C.byId(App.db.sessions, sm.sessionId) || {};
    me.m = UI.modal({
      title: "עריכת סיכום - " + App.clientName(sm.clientId) + " · " + C.fmtDate(s.date || sm.date), wide: true, noFocus: true,
      body: h`<div class="se" id="seDoc"></div>`,
      foot: h`<div class="se-bar"><div class="se-who">${UI.mascot(36)}<span id="seSay" role="status">מה לשנות בסיכום? אפשר לדבר או להקליד.</span></div>
        <form class="se-cmd" id="seCmd"><button type="button" class="se-mic" id="seMic" aria-label="דיבור" aria-pressed="false">🎙</button>
          <input type="text" id="seIn" autocomplete="off" aria-label="בקשה לעוזר" placeholder="למשל: תדגיש את שורה 3"><button class="btn btn-outline">בצע</button></form>
        <div class="row"><button class="btn btn-primary" id="seSave">שמירה</button><button class="btn btn-outline" id="seUndo">↶ ביטול שינוי</button>
          <span class="small muted grow">הדיבור עובר דרך הדפדפן (בכרום: דרך גוגל). שמות ופרטים רגישים עדיף להקליד.</span></div></div>`,
      onClose: function () { closed(me); }
    });
    bind(me); draw();
  }
  function changed(e) { return JSON.stringify(fields(e.rows)) !== e.saved; }
  async function closed(e) {
    commit();
    if (e.rec) e.rec.abort();
    ed = null;
    if (!e.done && changed(e) && await UI.confirm("השינויים עוד לא נשמרו", "לשמור את השינויים בסיכום?", "שמירה")) save(e);
  }
  function save(e) {
    // text that was split into the three parts is not kept a second time: a line removed here must not stay in the client's copy
    var row = Object.assign({ id: e.sm.id }, fields(e.rows), e.own ? {} : { text: "" });
    return App.save("summaries", [row], { msg: "הסיכום נשמר" });
  }

  function byOrder() { return SECTIONS.reduce(function (all, s) { return all.concat(ed.rows.filter(function (r) { return r.sec === s[0]; })); }, []); }
  function get(id) { return ed.rows.filter(function (r) { return r.id === +id; })[0]; }
  function add(sec, text, after) {
    var r = { id: ed.next++, sec: sec, kind: "li", text: text };
    if (after) ed.rows.splice(ed.rows.indexOf(after) + 1, 0, r); else ed.rows.push(r);
    ed.sel = r.id;
    return r;
  }
  function snap() { ed.hist.push(JSON.stringify(ed.rows)); if (ed.hist.length > 100) ed.hist.shift(); }
  function readLine(el) {
    var out = "";
    (function walk(n, bold) {
      n.childNodes.forEach(function (c) {
        if (c.nodeType === 3) { var t = c.nodeValue.replace(/\s+/g, " "); out += bold && t.trim() ? "**" + t + "**" : t; }
        else walk(c, bold || /^(B|STRONG)$/.test(c.nodeName) || (c.style && +c.style.fontWeight >= 600));
      });
    })(el, false);
    return out.replace(/\*\*\*\*/g, "").trim();
  }
  // what was typed on the page -> the lines
  function commit() {
    if (!ed || ed.busy) return;
    var first = true;
    ed.rows.forEach(function (r) {
      var el = ed.m.$('[data-line="' + r.id + '"]'); if (!el) return;
      var t = readLine(el); if (r.kind === "h") t = plain(t);
      if (t === r.text) return;
      if (first) { snap(); first = false; }
      r.text = t;
    });
    ed.m.$("#seUndo").disabled = !ed.hist.length;
  }
  function draw(flash, focus) {
    ed.rows = byOrder();
    var n = 0;
    ed.busy = true;      // replacing the lines blurs the focused one; that must not read the old text back
    UI.setHtml(ed.m.$("#seDoc"), h`${SECTIONS.map(function (s) {
      return h`<section><h4>${s[1]}</h4>${ed.rows.filter(function (r) { return r.sec === s[0]; }).map(function (r) {
        n++;
        return h`<div class="se-line ${r.kind === "h" ? "head" : ""} ${ed.sel === r.id ? "on" : ""} ${flash === r.id ? "flash" : ""}" data-row="${r.id}"><span class="se-no">${n}</span>
          <div class="se-text" contenteditable="true" role="textbox" aria-label="שורה ${n}" data-line="${r.id}">${raw(EmailTemplates.rich(r.text))}</div>
          <div class="se-tools"><button type="button" data-do="bold" title="הדגשה" aria-label="הדגשה"><b>ב</b></button><button type="button" data-do="up" title="למעלה" aria-label="למעלה">↑</button><button type="button" data-do="down" title="למטה" aria-label="למטה">↓</button>
            <select aria-label="העברה לחלק אחר">${UI.options(SECTIONS, r.sec)}</select><button type="button" data-do="del" class="del" title="מחיקה" aria-label="מחיקה">✕</button></div></div>`;
      })}<button type="button" class="se-add" data-add="${s[0]}">+ שורה</button></section>`;
    })}`);
    ed.busy = false;
    ed.m.$("#seUndo").disabled = !ed.hist.length;
    var el = flash && ed.m.$('[data-row="' + flash + '"]'), f = focus && ed.m.$('[data-line="' + focus + '"]');
    if (el) el.scrollIntoView({ block: "center" });
    if (f) f.focus();
  }
  function say(t, bad) { var el = ed.m.$("#seSay"); el.textContent = t; el.classList.toggle("bad", !!bad); }
  function shift(r, d) {
    var part = ed.rows.filter(function (x) { return x.sec === r.sec; }), other = part[part.indexOf(r) + d];
    if (!other) return false;
    var a = ed.rows.indexOf(r), b = ed.rows.indexOf(other);
    ed.rows[a] = other; ed.rows[b] = r;
    return true;
  }
  function drop(r) { ed.rows.splice(ed.rows.indexOf(r), 1); }
  function toSection(r, sec) { drop(r); r.sec = sec; if (r.kind === "h") r.kind = "li"; ed.rows.push(r); }
  function undo() {
    commit();
    if (!ed.hist.length) { say("אין מה לבטל", true); return; }
    ed.rows = JSON.parse(ed.hist.pop()); draw(); say("ביטלתי את השינוי האחרון");
  }

  // ---------------------------------------------------------------- commands
  var NUM = { "אחת": 1, "אחד": 1, "ראשונה": 1, "שתיים": 2, "שתים": 2, "שניים": 2, "שנייה": 2, "שניה": 2, "שלוש": 3, "שלישית": 3, "ארבע": 4, "רביעית": 4, "חמש": 5, "חמישית": 5,
    "שש": 6, "שישית": 6, "שבע": 7, "שביעית": 7, "שמונה": 8, "שמינית": 8, "תשע": 9, "תשיעית": 9, "עשר": 10, "עשירית": 10, "עשרים": 20 };
  var PART = "(שיעורי ה?בית|משימות|החלטות|נקודות)";
  function lineNo(s) {
    var m = /ה?(?:שורה|סעיף)\s+(?:מספר\s+)?(\S+)(?:\s+(עשרה|ו\S+))?/.exec(s); if (!m) return 0;
    var n = +m[1] || NUM[m[1]] || NUM[m[1].replace(/^ה/, "")] || 0;
    return !n || !m[2] ? n : m[2] === "עשרה" ? n + 10 : n === 20 ? n + (NUM[m[2].slice(1)] || 0) : n;
  }
  function words(s) {
    return plain(s).replace(/[^\u0590-\u05FFA-Za-z0-9 ]/g, " ").split(/\s+/).filter(function (w) { return w.length > 1 && !/^(את|של|על|זה|עם|המילים|המילה|המשפט|הזה|הזאת|הזו|הקטע)$/.test(w); });
  }
  function bareWord(w) { return w.length > 3 ? w.replace(/^[והבלמשכ]/, "") : w; }
  // "המחירון" = "מחירון" = "במחירון"
  function same(a, b) { return a === b || bareWord(a) === b || a === bareWord(b) || bareWord(a) === bareWord(b); }
  // a line by its number, by its words, or (with neither) the one in use. Two equal matches = not clear, so no guess.
  function target(s) {
    if (/ה?(שורה|סעיף)\s+\S/.test(s) && !/(שורה|סעיף) (הזה|הזאת|הזו)/.test(s)) return byOrder()[lineNo(s) - 1] || null;
    var q = words(s.replace(/ה?(שורה|סעיף)/g, "")); if (!q.length) return get(ed.sel) || null;
    var best = null, top = 0, tie = false;
    ed.rows.forEach(function (r) {
      var w = words(r.text), hit = q.filter(function (x) { return w.some(function (y) { return same(x, y); }); }).length / q.length;
      if (hit > top) { top = hit; best = r; tie = false; } else if (hit && hit === top) tie = true;
    });
    return top >= 0.5 && !tie ? best : null;
  }
  function partOf(s) { return /בית|משימ/.test(s) ? "homework" : /החלט/.test(s) ? "decisions" : /נקודות/.test(s) ? "points" : ""; }
  function done(r, msg) { ed.sel = r.id; draw(r.id); say(msg); }
  function run(input) {
    if (!ed) return;
    commit();
    var s = String(input).trim().replace(/[.!?]+$/, "").replace(/^(היי |הי )?צפוני,?\s*/, "").replace(/^בבקשה,?\s*/, ""), m, r, t;
    if (!s) return;
    var no = function (x) { return byOrder().indexOf(x) + 1; };
    var miss = function () { say('לא ברור לי באיזו שורה. אפשר להגיד את המספר שלה, למשל "שורה 3".', true); };
    if (/^(תבטל|בטל|תחזיר|ביטול)( את)?( זה| השינוי.*)?$/.test(s)) return undo();

    if ((m = /^במקום (.+?) (?:תכתוב|תרשום|כתוב) (.+)$/.exec(s)) || (m = /^(?:תחליף|החלף|תשנה|שנה) (?:את )?(ה?(?:שורה|סעיף) \S+) ל-?\s*(.+)$/.exec(s)) || (m = /^(?:תחליף|החלף|תשנה|שנה) (?:את )?(.+?) (?:ל-?|ב-?)(.+)$/.exec(s))) {
      if (lineNo(m[1])) { r = byOrder()[lineNo(m[1]) - 1]; if (!r) return miss(); snap(); r.text = m[2].trim(); return done(r, "שיניתי את שורה " + no(r)); }
      var found = ed.rows.filter(function (x) { return plain(x.text).indexOf(m[1]) !== -1; });
      r = found.length === 1 ? found[0] : found.filter(function (x) { return x.id === ed.sel; })[0];
      if (!r) return found.length ? miss() : say('לא מצאתי בסיכום את "' + m[1] + '"', true);
      snap(); r.text = (r.text.indexOf(m[1]) !== -1 ? r.text : plain(r.text)).split(m[1]).join(m[2]);
      return done(r, 'כתבתי "' + m[2] + '" במקום "' + m[1] + '"');
    }
    if ((m = /^(?:תוריד|תבטל|הורד|תסיר) (?:את )?ההדגשה(?: (?:של|על))?\s*(.*)$/.exec(s))) {
      r = target(m[1].replace(/^מה?(?=שורה|סעיף)/, "")); if (!r) return miss();
      snap(); r.text = plain(r.text); return done(r, "הורדתי את ההדגשה משורה " + no(r));
    }
    if ((m = /^(?:תדגיש|הדגש|להדגיש|תבליט)(?: את)?(?: (.+))?$/.exec(s))) {
      t = m[1] || ""; r = target(t); if (!r) return miss();
      snap();
      if (t && !lineNo(t) && plain(r.text).indexOf(t) !== -1) r.text = plain(r.text).replace(t, function () { return "**" + t + "**"; });
      else r.text = "**" + plain(r.text) + "**";
      return done(r, "הדגשתי בשורה " + no(r));
    }
    if ((m = /^(?:תוסיף|הוסף|להוסיף)\s+(.+)$/.exec(s))) {
      t = m[1]; var sec = (get(ed.sel) || {}).sec || "points", k;
      if ((k = new RegExp("^(?:עוד )?[לב]" + PART + "[:,]?\\s+(.+)$").exec(t))) { sec = partOf(k[1]); t = k[2]; }
      else if ((k = new RegExp("^(.+?)\\s+[לב]" + PART + "$").exec(t))) { sec = partOf(k[2]); t = k[1]; }
      snap(); r = add(sec, t.replace(/^את /, ""));
      return done(r, "הוספתי שורה: " + SECTIONS.filter(function (x) { return x[0] === sec; })[0][1]);
    }
    if ((m = /^(?:תעביר|העבר|תזיז|הזז|תשים|להעביר)(?: את)?\s*(.+)$/.exec(s))) {
      var to = new RegExp("\\s*(למעלה|למטה|להתחלה|לסוף|ל" + PART + ")$").exec(m[1]);
      if (!to) return say("לאן להעביר? למשל: למעלה, למטה, לשיעורי בית", true);
      r = target(m[1].slice(0, to.index)); if (!r) return miss();
      snap();
      if (to[2]) toSection(r, partOf(to[2]));
      else if (to[1] === "למעלה" || to[1] === "למטה") { if (!shift(r, to[1] === "למעלה" ? -1 : 1)) { ed.hist.pop(); return say("השורה כבר בקצה", true); } }
      else { drop(r); if (to[1] === "לסוף") ed.rows.push(r); else ed.rows.unshift(r); }
      return done(r, "העברתי " + to[1]);
    }
    if ((m = /^(?:תמחק|מחק|תוריד|הורד|תסיר|הסר|למחוק)(?: את)?\s*(.*)$/.exec(s))) {
      r = target(m[1]); if (!r) return miss();
      var was = no(r); snap(); drop(r); ed.sel = 0; draw();
      return say("מחקתי את שורה " + was + ': "' + plain(r.text).slice(0, 40) + '". אפשר להגיד "תבטל".');
    }
    say("לא הבנתי. " + HINT, true);
  }

  // ---------------------------------------------------------------- speech
  function mic(me) {
    var btn = me.m.$("#seMic"), SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (me.rec) { me.rec.stop(); return; }
    if (!SR) { say("הדפדפן הזה לא תומך בדיבור. אפשר להקליד, או לפתוח את המערכת בכרום.", true); return; }
    var x = me.rec = new SR(), input = me.m.$("#seIn");
    x.lang = "he-IL"; x.interimResults = true; x.continuous = true;
    x.onresult = function (e) {
      if (ed !== me) return;
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var t = e.results[i][0].transcript;
        if (e.results[i].isFinal) { input.value = ""; run(t); } else input.value = t;
      }
    };
    x.onerror = function (e) {
      if (ed !== me || e.error === "no-speech" || e.error === "aborted") return;
      say(/not-allowed|service/.test(e.error) ? "המיקרופון חסום. צריך לאשר אותו ליד כתובת האתר, או להקליד." : "הדיבור לא נקלט. אפשר לנסות שוב או להקליד.", true);
    };
    x.onend = function () { me.rec = null; btn.classList.remove("live"); btn.setAttribute("aria-pressed", "false"); };
    btn.classList.add("live"); btn.setAttribute("aria-pressed", "true"); say("אני מקשיב...");
    try { x.start(); } catch (e) { x.onend(); }
  }

  // ---------------------------------------------------------------- hands
  function bind(me) {
    var doc = me.m.$("#seDoc");
    doc.addEventListener("focusin", function (e) {
      var l = e.target.closest("[data-row]"); if (!l) return;
      me.sel = +l.dataset.row;
      UI.$$(".se-line.on", doc).forEach(function (x) { x.classList.remove("on"); });
      l.classList.add("on");
    });
    doc.addEventListener("focusout", function (e) { if (ed === me && e.target.dataset.line) commit(); });
    doc.addEventListener("mousedown", function (e) { if (e.target.closest("[data-do]")) e.preventDefault(); });   // keep the marked words
    doc.addEventListener("paste", function (e) { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain").replace(/\s*\n\s*/g, " ")); });
    doc.addEventListener("click", function (e) {
      var plus = e.target.closest("[data-add]"), b = e.target.closest("[data-do]");
      if (plus) { commit(); snap(); var nw = add(plus.dataset.add, ""); draw(0, nw.id); return; }
      if (!b) return;
      var line = b.closest("[data-row]"), g = window.getSelection(), op = b.dataset.do;
      if (op === "bold" && g && !g.isCollapsed && line.contains(g.anchorNode)) { document.execCommand("bold"); commit(); return; }
      commit(); snap();
      var r = get(line.dataset.row); me.sel = r.id;
      if (op === "bold") r.text = /^\*\*[^*]+\*\*$/.test(r.text) ? plain(r.text) : "**" + plain(r.text) + "**";
      if ((op === "up" && !shift(r, -1)) || (op === "down" && !shift(r, 1))) me.hist.pop();
      if (op === "del") { drop(r); me.sel = 0; }
      draw();
    });
    doc.addEventListener("change", function (e) {
      if (e.target.nodeName !== "SELECT") return;
      commit(); snap(); var r = get(e.target.closest("[data-row]").dataset.row); toSection(r, e.target.value); draw(r.id);
    });
    doc.addEventListener("keydown", function (e) {
      var r = e.target.dataset.line && get(e.target.dataset.line); if (!r) return;
      if (e.key === "Enter") { e.preventDefault(); commit(); snap(); var nw = add(r.sec, "", r); draw(0, nw.id); }
      if (e.key === "Backspace" && !e.target.textContent.trim() && me.rows.length > 1) {
        e.preventDefault(); snap();
        var i = me.rows.indexOf(r); drop(r); var p = me.rows[Math.max(0, i - 1)]; me.sel = p.id; draw(0, p.id);
      }
    });
    me.m.$("#seCmd").addEventListener("submit", function (e) { e.preventDefault(); var i = me.m.$("#seIn"), t = i.value; i.value = ""; run(t); });
    me.m.$("#seMic").addEventListener("click", function () { mic(me); });
    me.m.$("#seUndo").addEventListener("click", undo);
    me.m.$("#seSave").addEventListener("click", async function () {
      commit(); this.disabled = true;
      var ok = await save(me); this.disabled = false;
      if (ok) { me.done = true; me.m.close(); Mailer.homework(me.sm.id); }
    });
  }

  var A = window.Actions = window.Actions || {};
  A.sumEdit = function (t) { open(t.dataset.id); };
  return { open: open, split: split, fromHtml: fromHtml, pasteInto: pasteInto };
})();
