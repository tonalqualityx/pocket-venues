// Progressive enhancement only. Everything core works without this file.
(function () {
  "use strict";
  var wide = window.matchMedia("(min-width: 900px)");

  // Move focus to an error summary so screen readers hear it.
  var summary = document.querySelector("[data-focus-me]");
  if (summary) summary.focus({ preventScroll: false });

  // Filters: open on desktop, collapsed behind a button on phones.
  var filters = document.querySelector("details[data-filters]");
  function syncFilters() {
    if (!filters) return;
    if (wide.matches) filters.setAttribute("open", "");
    else if (!filters.dataset.touched) filters.removeAttribute("open");
  }
  if (filters) {
    filters.addEventListener("toggle", function () { filters.dataset.touched = "1"; });
    syncFilters();
    wide.addEventListener("change", syncFilters);
  }

  // Auto-apply filters on desktop; phones use the Show results button.
  document.querySelectorAll("form[data-autosubmit]").forEach(function (form) {
    var t;
    form.addEventListener("change", function (e) {
      if (!wide.matches) return;
      if (e.target.matches("[data-place-input]")) return;
      clearTimeout(t);
      t = setTimeout(function () { form.requestSubmit(); }, 250);
    });
  });

  // Close the phone menu when a link is chosen or the screen grows.
  var menu = document.querySelector("details[data-menu]");
  if (menu) {
    menu.addEventListener("click", function (e) { if (e.target.closest("a")) menu.removeAttribute("open"); });
    wide.addEventListener("change", function () { menu.removeAttribute("open"); });
  }

  // Me menus: close on an outside click, on Escape (focus returns to the button) or when a link is chosen.
  var meMenus = document.querySelectorAll("details[data-me]");
  meMenus.forEach(function (m) {
    m.addEventListener("click", function (e) { if (e.target.closest("a")) m.removeAttribute("open"); });
    m.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && m.hasAttribute("open")) { m.removeAttribute("open"); var s = m.querySelector("summary"); if (s) s.focus(); }
    });
  });
  document.addEventListener("click", function (e) {
    meMenus.forEach(function (m) { if (m.hasAttribute("open") && !m.contains(e.target)) m.removeAttribute("open"); });
  });
  wide.addEventListener("change", function () { meMenus.forEach(function (m) { m.removeAttribute("open"); }); });

  // Hearts: save or remove in place. Without this the button is a normal form post that redirects back (src/routes/saved.js).
  // If anything goes wrong we fall back to that normal post, so a heart never silently does nothing.
  function paintHeart(btn, on) {
    var name = btn.getAttribute("data-name") || "";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.setAttribute("aria-label", on ? "Remove " + name + " from saved" : "Save " + name);
    btn.setAttribute("name", on ? "remove" : "save");
    var use = btn.querySelector("use");
    if (use) use.setAttribute("href", on ? "#i-heart-fill" : "#i-heart");
    var word = btn.querySelector(".heart-word");
    if (word) word.textContent = on ? "Saved" : "Save";
  }
  document.addEventListener("click", function (e) {
    var btn = e.target.closest ? e.target.closest("button[data-heart]") : null;
    var form = document.getElementById("save-form");
    if (!btn || !form || !window.fetch || btn.disabled) return;
    e.preventDefault();
    var key = btn.getAttribute("data-heart");
    var body = new URLSearchParams(new FormData(form));
    body.set(btn.getAttribute("name"), key);
    btn.disabled = true;
    fetch(form.action, { method: "POST", body: body, headers: { Accept: "application/json" }, credentials: "same-origin" })
      .then(function (r) { if (!r.ok) throw new Error("save " + r.status); return r.json(); })
      .then(function (d) {
        document.querySelectorAll("button[data-heart]").forEach(function (b) { if (b.getAttribute("data-heart") === key) paintHeart(b, !!d.saved); });
        btn.disabled = false;
        // On the Saved page a removed profile leaves the list; reload to show the list as it now is.
        if (!d.saved && document.querySelector(".saved")) window.location.reload();
      })
      .catch(function () { btn.disabled = false; form.requestSubmit ? form.requestSubmit(btn) : form.submit(); });
  });

  // Word and character counters.
  function words(s) { return (s.trim().match(/\S+/g) || []).length; }
  document.querySelectorAll("textarea[data-max-words], textarea[data-max-chars]").forEach(function (ta) {
    var out = document.querySelector('[data-count-for="' + ta.id + '"]');
    if (!out) return;
    var maxW = parseInt(ta.dataset.maxWords || "0", 10);
    var maxC = parseInt(ta.dataset.maxChars || "0", 10);
    function update() {
      var over;
      if (maxW) { var n = words(ta.value); over = n > maxW; out.textContent = n + " of " + maxW + " words"; }
      else { var c = ta.value.length; over = c > maxC; out.textContent = c + " of " + maxC + " characters"; }
      out.classList.toggle("is-over", over);
    }
    ta.addEventListener("input", update);
    update();
  });
})();
