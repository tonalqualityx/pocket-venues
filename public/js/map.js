// The browse map: the Map pill switches between the list and the map on phones without a reload, and a tap on a town circle shows
// its name and count with a link that searches near it. Progressive enhancement only: without this file the pill is a link to
// ?view=map and each circle is a link straight to the search near its town.
(function () {
  "use strict";
  var results = document.querySelector("[data-results]");
  if (!results) return;
  var pill = results.querySelector("[data-map-toggle]");
  var map = results.querySelector("[data-map]");
  var input = document.querySelector("[data-view-input]");

  // ---- the pill
  if (pill && map) {
    var text = pill.querySelector("[data-map-toggle-text]");
    var use = pill.querySelector("use");
    pill.addEventListener("click", function (e) {
      e.preventDefault();
      var toMap = results.getAttribute("data-view") !== "map";
      results.setAttribute("data-view", toMap ? "map" : "list");
      if (text) text.textContent = toMap ? "List" : "Map";
      if (use) use.setAttribute("href", toMap ? "#i-list" : "#i-map");
      if (input) input.disabled = !toMap;
      var url = new URL(window.location.href);
      url.searchParams.delete("page");
      if (toMap) url.searchParams.set("view", "map");
      else url.searchParams.delete("view");
      // The pill's own link always points at the other view.
      var next = new URL(url.href);
      if (toMap) next.searchParams.delete("view");
      else next.searchParams.set("view", "map");
      pill.setAttribute("href", next.pathname + next.search);
      if (window.history && history.replaceState) history.replaceState(null, "", url.pathname + url.search);
      hide();
      window.scrollTo({ top: Math.max(0, results.getBoundingClientRect().top + window.scrollY - 16) });
    });
  }

  // ---- the callout for a tapped circle
  if (!map) return;
  var frame = map.querySelector(".map-frame");
  var box = map.querySelector("[data-map-callout]");
  if (!frame || !box) return;
  var townEl = box.querySelector(".map-callout-town");
  var countEl = box.querySelector(".map-callout-count");
  var link = box.querySelector(".map-callout-link");
  var close = box.querySelector(".map-callout-close");
  var picked = null;

  function hide() {
    if (!box || box.hidden) return;
    box.hidden = true;
    if (picked) picked.classList.remove("is-picked");
    picked = null;
  }
  function show(a) {
    if (picked) picked.classList.remove("is-picked");
    picked = a;
    a.classList.add("is-picked");
    var town = a.getAttribute("data-town");
    townEl.textContent = town;
    countEl.textContent = a.getAttribute("data-count");
    link.textContent = "Search near " + town;
    link.setAttribute("href", a.getAttribute("href"));
    box.hidden = false;
    var f = frame.getBoundingClientRect();
    var c = a.getBoundingClientRect();
    var w = box.offsetWidth;
    var h = box.offsetHeight;
    var left = Math.min(Math.max(8, c.left - f.left + c.width / 2 - w / 2), f.width - w - 8);
    var top = c.bottom - f.top + 8;
    if (top + h > f.height - 8) top = Math.max(8, c.top - f.top - h - 8);
    box.style.left = left + "px";
    box.style.top = top + "px";
  }

  map.addEventListener("click", function (e) {
    var a = e.target.closest ? e.target.closest(".map-town") : null;
    if (!a) return;
    // A keyboard press (detail 0) follows the link, as does a second tap on the town already shown.
    if (e.detail === 0 || a === picked) return;
    e.preventDefault();
    show(a);
  });
  close.addEventListener("click", function () {
    var a = picked;
    hide();
    if (a) a.focus();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !box.hidden) {
      var a = picked;
      hide();
      if (a) a.focus();
    }
  });
  document.addEventListener("click", function (e) {
    if (box.hidden) return;
    if (box.contains(e.target) || (e.target.closest && e.target.closest(".map-town"))) return;
    hide();
  });
})();
