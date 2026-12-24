/* letterhead.js - draws a meeting summary on the coach's letterhead (A4) and packs it as a PDF.
 * The background (assets/letterhead.jpg) holds the logo only; phone and e-mail come from the settings. */
var Letterhead = (function () {
  "use strict";
  var W = 1654, H = 2339, MM = W / 210;                     // A4 at 200 dpi
  var RIGHT = W - 14 * MM, LEFT = 14 * MM, TOP = 47 * MM, BOTTOM = 266 * MM;
  var PT = 200 / 72;
  var STYLE = {
    title: { size: 21, line: 1.3, color: "#14202F", weight: 600, before: 0, after: 4 },
    h: { size: 15.5, line: 1.35, color: "#96723F", weight: 400, before: 4.5, after: 1 },
    p: { size: 13.2, line: 1.7, color: "#2b2b2b", weight: 400, before: 0, after: 2.6 },
    li: { size: 13.2, line: 1.6, color: "#2b2b2b", weight: 400, before: 0, after: 2.2, indent: 7 }
  };
  var bg = null;

  function loadBg() {
    if (bg) return Promise.resolve(bg);
    return new Promise(function (ok, fail) {
      var im = new Image();
      im.onload = function () { bg = im; ok(im); };
      im.onerror = function () { fail(new Error("letterhead image")); };
      im.src = "../assets/letterhead.jpg";
    });
  }
  function font(st, bold) { return (bold ? 600 : st.weight) + " " + st.size * PT + "px Assistant, Heebo, Arial, sans-serif"; }

  // words -> lines; every line is a list of same-weight segments
  function wrap(g, runs, st, width) {
    var lines = [], line = [], used = 0;
    function measure(t, b) { g.font = font(st, b); return g.measureText(t).width; }
    function push() { if (line.length) lines.push(line); line = []; used = 0; }
    runs.forEach(function (r) {
      (r.text.match(/\s+|[^\s]+/g) || []).forEach(function (w) {
        var space = /^\s/.test(w), size = measure(space ? " " : w, r.bold);
        if (space) { if (!line.length) return; w = " "; }
        else if (used + size > width && line.length) push();
        // a single word wider than the page (a long link) is cut
        while (!space && size > width) {
          var n = w.length; while (n > 1 && measure(w.slice(0, n), r.bold) > width) n--;
          line.push({ text: w.slice(0, n), bold: r.bold }); push(); w = w.slice(n); size = measure(w, r.bold);
        }
        var last = line[line.length - 1];
        if (last && last.bold === r.bold) last.text += w; else line.push({ text: w, bold: r.bold });
        used += size;
      });
    });
    push();
    return lines;
  }

  function draw(doc, settings, im) {
    var pages = [], cv, g, y;
    function newPage() {
      cv = document.createElement("canvas"); cv.width = W; cv.height = H;
      g = cv.getContext("2d"); g.drawImage(im, 0, 0, W, H);
      g.textBaseline = "alphabetic";
      contact(); g.direction = "rtl"; g.textAlign = "right"; y = TOP; pages.push(cv);
    }
    function contact() {
      var host = String(settings.siteUrl || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
      var items = [host, settings.coachEmail, settings.coachPhone].filter(Boolean);
      g.direction = "ltr"; g.textAlign = "center"; g.fillStyle = "#14202F"; g.font = "400 " + 10.5 * PT + "px Assistant, Arial, sans-serif";
      var full = RIGHT - LEFT, w = full / (items.length || 1);
      items.forEach(function (t, i) {
        g.fillText(String(t), RIGHT - w * (i + 0.5), 288 * MM);
        if (i) { g.fillStyle = "#cfd5d7"; g.fillRect(RIGHT - w * i, 284.5 * MM, 2, 5 * MM); g.fillStyle = "#14202F"; }
      });
    }
    function block(type, runs, next) {
      var st = STYLE[type], ind = (st.indent || 0) * MM, lh = st.size * st.line * PT;
      var lines = wrap(g, runs.map(function (r) { return { text: r.text, bold: !!r.bold }; }), st, RIGHT - LEFT - ind);
      if (y > TOP) y += st.before * MM;
      // a heading never stays alone at the bottom of a page
      if (y > TOP && y + lh * (type === "h" && next ? 3 : 1) > BOTTOM) newPage();
      lines.forEach(function (line, i) {
        if (y + lh > BOTTOM) newPage();
        var base = y + lh * 0.7, x = RIGHT - ind;
        if (type === "li" && !i) { g.fillStyle = "#B8893F"; g.beginPath(); g.arc(RIGHT - 1.2 * MM, base - st.size * PT * 0.27, 1.05 * MM, 0, 7); g.fill(); }
        line.forEach(function (s) {
          g.font = font(st, s.bold); g.fillStyle = s.bold ? "#14202F" : st.color;
          g.fillText(s.text, x, base); x -= g.measureText(s.text).width;
        });
        y += lh;
      });
      y += st.after * MM;
    }
    function all(list) { list.forEach(function (b, i) { block(b.type, b.runs, list[i + 1]); }); }
    newPage();
    if (doc.title) block("title", [{ text: doc.title }]);
    all(doc.main);
    if (doc.homework.length) {
      if (doc.homeworkApart) { if (y > TOP) newPage(); block("title", [{ text: "שיעורי בית" }]); all(doc.homework); }
      else all([{ type: "h", runs: [{ text: "שיעורי בית" }] }].concat(doc.homework));
    }
    return pages;
  }

  // a minimal PDF: one full-page JPEG per page
  function pack(jpegs) {
    var parts = [], pos = 0, offs = [];
    function put(s) { parts.push(s); pos += s.length; }
    function obj(n, s) { offs[n] = pos; put(n + " 0 obj\n" + s + "\nendobj\n"); }
    put("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    obj(1, "<</Type/Catalog/Pages 2 0 R>>");
    obj(2, "<</Type/Pages/Count " + jpegs.length + "/Kids[" + jpegs.map(function (_, i) { return 3 + i * 3 + " 0 R"; }).join(" ") + "]>>");
    jpegs.forEach(function (j, i) {
      var n = 3 + i * 3, c = "q 595.28 0 0 841.89 0 0 cm /I Do Q";
      obj(n, "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 841.89]/Resources<</XObject<</I " + (n + 2) + " 0 R>>>>/Contents " + (n + 1) + " 0 R>>");
      obj(n + 1, "<</Length " + c.length + ">>\nstream\n" + c + "\nendstream");
      obj(n + 2, "<</Type/XObject/Subtype/Image/Width " + W + "/Height " + H + "/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length " + j.length + ">>\nstream\n" + j + "\nendstream");
    });
    var xref = pos;
    put("xref\n0 " + offs.length + "\n0000000000 65535 f \n");
    for (var k = 1; k < offs.length; k++) put(String(offs[k]).padStart(10, "0") + " 00000 n \n");
    put("trailer\n<</Size " + offs.length + "/Root 1 0 R>>\nstartxref\n" + xref + "\n%%EOF");
    return btoa(parts.join(""));
  }

  // doc = EmailTemplates.summaryDoc(...) -> { pages: [image data URLs], base64: the PDF }
  async function make(doc, settings) {
    var sample = "אבגabc123";
    var got = await Promise.all([loadBg(), document.fonts.load("400 20px Assistant", sample), document.fonts.load("600 20px Assistant", sample)]);
    var urls = draw(doc, settings, got[0]).map(function (c) { return c.toDataURL("image/jpeg", 0.88); });
    return { pages: urls, base64: pack(urls.map(function (u) { return atob(u.split(",")[1]); })) };
  }
  return { make: make };
})();
