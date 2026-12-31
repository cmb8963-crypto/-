/* doc-editor.js - editing a meeting summary as a page with a toolbar (like a word processor), inside the e-mail window.
 * It shows the summary the way it is sent and keeps the same stored format ("- " item, **bold**, a whole bold line = heading),
 * so the e-mail, the PDF, the client area and the line-by-line editor keep reading it. */
var DocEditor = (function () {
  "use strict";
  var C = Core, h = UI.h, raw = UI.raw;
  var HW = /^שיעורי[ -]בית$/, DEC = /^מה הוחלט$/;

  // ---------------------------------------------------------------- summary -> page
  function inline(runs) {
    return runs.map(function (r) { var t = C.escapeHtml(r.text); return r.bold ? "<b>" + t + "</b>" : t; }).join("");
  }
  function toHtml(doc) {
    var out = doc.title ? "<h1>" + C.escapeHtml(doc.title) + "</h1>" : "", inList = false;
    var all = doc.main.concat(doc.homework.length ? [{ type: "h", runs: [{ text: "שיעורי בית" }] }].concat(doc.homework) : []);
    all.forEach(function (b) {
      if ((b.type === "li") !== inList) { out += inList ? "</ul>" : "<ul>"; inList = !inList; }
      var tag = b.type === "h" ? "h3" : b.type === "li" ? "li" : "p";
      out += "<" + tag + ">" + inline(b.runs) + "</" + tag + ">";
    });
    return out + (inList ? "</ul>" : "") || "<p><br></p>";
  }

  // ---------------------------------------------------------------- page -> summary
  function lines(root) {
    var out = [], segs = [], type = "p", num = 0;
    function flush() {
      var text = "";
      segs.forEach(function (s) {
        var t = s.text.replace(/\s+/g, " ");
        text += s.bold && t.trim() ? t.replace(/^( *)(.*?)( *)$/, "$1**$2**$3") : t;
      });
      segs = [];
      text = text.replace(/\*\*\*\*/g, "").replace(/\s+/g, " ").trim();
      if (EmailTemplates.plain(text).trim()) out.push({ type: type, text: text, num: num });
    }
    (function walk(n, bold, kind, no) {
      n.childNodes.forEach(function (c) {
        if (c.nodeType === 3) {
          if (!segs.length) { type = kind; num = no; }
          var last = segs[segs.length - 1];
          if (last && last.bold === bold) last.text += c.nodeValue; else segs.push({ text: c.nodeValue, bold: bold });
          return;
        }
        if (c.nodeType !== 1) return;
        var tag = c.nodeName;
        if (tag === "BR") { flush(); return; }
        if (tag === "UL" || tag === "OL") {
          flush();
          var i = 0;
          c.childNodes.forEach(function (x) {
            if (x.nodeName === "LI") { flush(); walk(x, bold, tag === "OL" ? "num" : "li", ++i); flush(); }
            else if (x.nodeType === 1) walk({ childNodes: [x] }, bold, kind, no);
          });
          return;
        }
        var head = /^H[1-6]$/.test(tag), block = head || /^(P|DIV|BLOCKQUOTE|LI)$/.test(tag), w = c.style.fontWeight;
        var b = head ? false : w ? w === "bold" || +w >= 600 : bold || /^(B|STRONG)$/.test(tag);
        if (block) flush();
        walk(c, b, head ? "h" : kind, no);
        if (block) flush();
      });
    })(root, false, "p", 0);
    flush();
    return out;
  }
  // the two fixed headings open their own part, as they do in the e-mail
  function fields(root) {
    var parts = { points: [], decisions: [], homework: [] }, sec = "points";
    lines(root).forEach(function (l) {
      var bare = EmailTemplates.plain(l.text).replace(/\s*:$/, "").trim();
      if (HW.test(bare)) { sec = "homework"; return; }
      if (l.type === "h" && DEC.test(bare)) { sec = "decisions"; return; }
      var t = l.text;
      if (l.type === "h") { var p = EmailTemplates.plain(t); t = p.length <= 60 ? "**" + p + "**" : "# " + p; }
      else if (l.type === "li") t = "- " + t;
      else if (l.type === "num") t = l.num + ". " + t;
      parts[sec].push(t);
    });
    return { points: parts.points.join("\n"), decisions: parts.decisions.join("\n"), homework: parts.homework.join("\n") };
  }

  // ---------------------------------------------------------------- the editor
  var TOOLS = [["undo", "↶", "ביטול"], ["redo", "↷", "שחזור"], [],
    ["bold", "<b>ב</b>", "הדגשה (Ctrl+B)"], ["heading", "כותרת", "כותרת"], ["text", "רגיל", "טקסט רגיל"], [],
    ["insertUnorderedList", "• רשימה", "רשימת תבליטים"], ["insertOrderedList", "1. מספור", "רשימה ממוספרת"], [],
    ["removeFormat", "נקה עיצוב", "ניקוי עיצוב מהטקסט המסומן"]];

  function blockName() { return String(document.queryCommandValue("formatBlock") || "").toLowerCase(); }
  function command(op) {
    var ex = function (c, v) { document.execCommand(c, false, v); };
    var listOff = function () {
      ["insertUnorderedList", "insertOrderedList"].forEach(function (c) { if (document.queryCommandState(c)) ex(c); });
    };
    if (op === "heading") { listOff(); ex("formatBlock", "<h3>"); }
    else if (op === "text") { listOff(); ex("formatBlock", "<p>"); }
    else {
      if (/^insert/.test(op) && /^h\d$/.test(blockName())) ex("formatBlock", "<p>");
      ex(op);
    }
  }

  // mount(element, summary, client name, date line) -> { changed(), values() }
  function mount(el, sm, clientName, dateLine) {
    UI.setHtml(el, h`<div class="de-tools" role="toolbar" aria-label="כלי עריכה">${TOOLS.map(function (t) {
      return t.length ? h`<button type="button" data-cmd="${t[0]}" title="${t[2]}" aria-label="${t[2]}">${raw(t[1])}</button>` : h`<span class="de-sep"></span>`;
    })}</div>
      <div class="de-scroll"><div class="de-page">${dateLine ? h`<div class="de-date">${dateLine}</div>` : ""}
        <div class="de-doc" contenteditable="true" role="textbox" aria-multiline="true" aria-label="תוכן הסיכום">${raw(toHtml(EmailTemplates.summaryDoc(sm, clientName)))}</div></div></div>`);
    var doc = el.querySelector(".de-doc"), bar = el.querySelector(".de-tools");
    var start = JSON.stringify(fields(doc));
    function mark() {
      if (!doc.contains(window.getSelection().anchorNode)) return;
      UI.$$("[data-cmd]", bar).forEach(function (b) {
        var c = b.dataset.cmd, on = c === "heading" ? /^h\d$/.test(blockName()) : /^(bold|insert)/.test(c) && document.queryCommandState(c);
        b.classList.toggle("on", !!on);
      });
    }
    doc.addEventListener("focus", function () {
      document.execCommand("defaultParagraphSeparator", false, "p");
      document.execCommand("styleWithCSS", false, false);
    });
    doc.addEventListener("keyup", mark);
    doc.addEventListener("mouseup", mark);
    doc.addEventListener("paste", function (e) { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); });
    doc.addEventListener("drop", function (e) { e.preventDefault(); });
    bar.addEventListener("mousedown", function (e) { e.preventDefault(); });   // keep the marked words
    bar.addEventListener("click", function (e) {
      var b = e.target.closest("[data-cmd]"); if (!b) return;
      if (!doc.contains(window.getSelection().anchorNode)) doc.focus();
      command(b.dataset.cmd); mark();
    });
    doc.focus({ preventScroll: true });
    return {
      changed: function () { return JSON.stringify(fields(doc)) !== start; },
      // text that was split into the parts is not kept a second time: a line removed here must not stay in the client's copy
      values: function () { return Object.assign({ id: sm.id }, fields(doc), sm.points ? {} : { text: "" }); }
    };
  }
  return { mount: mount, fields: fields, toHtml: toHtml };
})();
