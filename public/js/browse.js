// Browse pages: the filters become a bottom sheet on phones, the search summary folds away, and the sheet button
// states how many results the filters give. Progressive enhancement only: without this file the form is the same GET form.
(function () {
  "use strict";
  var form = document.querySelector("form[data-browse]");
  if (!form) return;
  var narrow = window.matchMedia("(max-width: 899.98px)");
  var filters = form.querySelector("[data-filters]");
  var body = filters && filters.querySelector(".filters-body");
  var kind = form.getAttribute("data-kind");
  var button = form.querySelector("[data-show-button]");
  var live = form.querySelector("[data-count-live]");
  var sum = form.querySelector("[data-searchsum]");
  var htmlEl = document.documentElement;

  // ---- the search summary: folded to its one line on every screen (kept open when the place was not found); the line opens the editor
  if (sum) {
    if (!sum.hasAttribute("data-keep-open")) sum.removeAttribute("open");
    var folded = true;
    sum.addEventListener("toggle", function () {
      if (folded) { folded = false; if (!sum.open) return; }
      if (sum.open) { var i = sum.querySelector("input[name=near]"); if (i) i.focus(); }
    });
    sum.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && sum.open) { sum.removeAttribute("open"); var s = sum.querySelector("summary"); if (s) s.focus(); }
    });
  }

  if (!filters || !body || !button || typeof HTMLDialogElement === "undefined") return;

  // ---- the result count on the button
  var count = parseInt(button.getAttribute("data-count"), 10);
  var one = button.getAttribute("data-one");
  var many = button.getAttribute("data-many");
  function paint(n) {
    count = n;
    var text;
    if (n === 0) text = "No " + many + " match";
    else text = "Show " + n + " " + (n === 1 ? one : many);
    button.textContent = text;
    button.disabled = n === 0;
    if (live) live.textContent = n === 0 ? "No " + many + " match these filters." : n + " " + (n === 1 ? one : many) + " match.";
  }
  if (!isNaN(count)) paint(count);

  var timer, ctl;
  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (ctl) ctl.abort();
      ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
      var qs = new URLSearchParams(new FormData(form));
      qs.set("kind", kind);
      fetch("/api/count?" + qs.toString(), { headers: { Accept: "application/json" }, signal: ctl ? ctl.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { if (j && typeof j.count === "number") paint(j.count); })
        .catch(function () {});
    }, 200);
  }

  // ---- the sheet: a modal dialog the filters move into on phones
  var dlg = document.createElement("dialog");
  dlg.className = "sheet";
  dlg.setAttribute("aria-labelledby", "sheet-title");
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (k) { n.appendChild(k); });
    return n;
  }
  var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  var use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", "#i-close");
  svg.appendChild(use);
  var title = el("h2", { "class": "h3", id: "sheet-title" });
  title.textContent = "Filters";
  var closeBtn = el("button", { type: "button", "class": "sheet-close", "aria-label": "Close filters" }, [svg]);
  dlg.appendChild(el("div", { "class": "sheet-head" }, [title, closeBtn]));
  dlg.appendChild(el("div", { "class": "sheet-scroll" }));
  form.appendChild(dlg);
  var scroller = dlg.querySelector(".sheet-scroll");
  var opener = null;

  function toSheet() { scroller.appendChild(body); filters.hidden = true; }
  function toPage() {
    if (dlg.open) dlg.close();
    filters.appendChild(body);
    filters.hidden = false;
  }
  function sync() { if (narrow.matches) toSheet(); else toPage(); }

  function openSheet(trigger, targetId) {
    opener = trigger || document.activeElement;
    dlg.showModal();
    htmlEl.classList.add("sheet-lock");
    var target = targetId && document.getElementById(targetId);
    if (target) {
      target.scrollIntoView({ block: "start" });
      var first = target.querySelector("input, select");
      if (first) first.focus({ preventScroll: true });
    }
  }
  dlg.addEventListener("close", function () {
    htmlEl.classList.remove("sheet-lock");
    if (opener && document.contains(opener)) opener.focus();
    opener = null;
  });
  dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });
  closeBtn.addEventListener("click", function () { dlg.close(); });

  // Chips that point at the filters open the sheet on phones; on desktop they focus the group in the side form.
  form.querySelectorAll("[data-open-sheet]").forEach(function (a) {
    a.addEventListener("click", function (e) {
      var id = a.getAttribute("data-open-sheet");
      e.preventDefault();
      if (narrow.matches) { openSheet(a, id); return; }
      var target = id && document.getElementById(id);
      if (!target) return;
      var want = a.getAttribute("data-focus");
      var f = (want && document.getElementById(want)) || target.querySelector("input, select");
      target.scrollIntoView({ block: "nearest" });
      if (f) f.focus();
    });
  });

  // Counts follow the filters while the sheet is open (on desktop the form submits itself).
  form.addEventListener("change", function () { if (dlg.open) refresh(); });
  form.addEventListener("input", function (e) { if (dlg.open && e.target.matches("input[type=date]")) refresh(); });

  sync();
  narrow.addEventListener("change", sync);
})();
