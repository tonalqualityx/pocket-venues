// The profile editor's enhancements: the Preview button on phones, the public link that follows the name, and old #alerts style links.
// Every tab is its own page, so none of this is needed to use the editor.
(function () {
  "use strict";
  var form = document.querySelector("form[data-preview-form]");
  if (!form) return;
  document.documentElement.classList.add("ed-js");

  // A link that ends in #<tab name> (an old bookmark such as .../edit#alerts) lands on that tab when it is not the one showing.
  function goToHashTab() {
    var name = decodeURIComponent(location.hash.slice(1));
    if (!name || document.getElementById(name)) return;
    var link = document.querySelector('a.editor-tab[data-tab="' + name.replace(/[^a-z]/g, "") + '"]');
    if (link && link.getAttribute("aria-current") !== "page") location.replace(link.getAttribute("href"));
  }
  goToHashTab();
  window.addEventListener("hashchange", goToHashTab);

  // On a phone the tab row scrolls sideways: bring the open tab into view.
  var cur = document.querySelector(".editor-tabs [aria-current=page]");
  if (cur && cur.scrollIntoView) { var row = cur.closest(".editor-tabs"); row.scrollLeft = Math.max(0, cur.offsetLeft - 16); }

  // Preview button: the preview sits beside the form on desktop and opens under it on a phone.
  var btn = document.querySelector("[data-preview-toggle]");
  var side = document.getElementById("editor-preview");
  if (btn && side) {
    btn.hidden = false;
    btn.addEventListener("click", function () {
      var open = side.classList.toggle("is-open");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        side.scrollIntoView({ block: "start" });
        side.focus({ preventScroll: true });
      }
    });
  }

  // The public link follows the name while a new profile is being filled in (a saved profile keeps its link).
  var src = form.querySelector("[data-slug-source]");
  var out = form.querySelector("[data-slug-out]");
  var fallback = out ? out.textContent : "";
  function slugify(name) {
    var s = String(name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/g, "");
    return s;
  }
  if (src && out) {
    var empty = src.value ? "" : fallback;
    src.addEventListener("input", function () { out.textContent = slugify(src.value) || empty || "profile"; });
  }
  // A saved profile keeps its link when renamed: say so as soon as the typed name would give a different one.
  var saved = form.querySelector("[data-slug-saved]");
  var kept = form.querySelector("[data-slug-kept] > span");
  if (src && saved && kept) {
    var savedSlug = saved.textContent;
    var base = savedSlug.replace(/-\d+$/, ""); // a slug made unique with a number, like juniper-hollow-2
    var checkKept = function () { var s = slugify(src.value); kept.hidden = !s || s === savedSlug || s === base; };
    src.addEventListener("input", checkKept);
  }
})();
