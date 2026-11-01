// Keeps the card preview next to the form in step with what you type.
(function () {
  "use strict";
  var form = document.querySelector("form[data-preview-form]");
  var box = document.querySelector("[data-preview]");
  if (!form || !box) return;
  var kind = form.dataset.previewForm;
  var title = box.querySelector(".card-title a");
  var meta = box.querySelector(".card-meta");
  var text = box.querySelector(".card-text");
  var chips = box.querySelector(".chips");
  var initials = box.querySelector(".art-initials");
  function val(n) { var el = form.elements[n]; return el ? el.value : ""; }
  function clip(s, n) { s = s.replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "..." : s; }
  function ini(name) {
    var w = name.split(/\s+/).map(function (x) { return x.replace(/[^A-Za-z0-9]/g, ""); }).filter(Boolean);
    return ((w.length > 1 ? w[0][0] + w[1][0] : (w[0] || "?").slice(0, 2))).toUpperCase();
  }
  function update() {
    var name = val("name") || (kind === "artist" ? "Your name" : "Your space");
    if (title) title.textContent = name;
    if (initials) initials.textContent = ini(name);
    var place = val("place") || "Your town";
    if (meta) {
      if (kind === "venue") {
        var sel = form.elements.type;
        meta.textContent = (sel ? sel.options[sel.selectedIndex].text : "Space") + " in " + place;
      } else meta.textContent = place;
    }
    var desc = kind === "artist" ? val("bio") : val("description");
    if (text) text.textContent = clip(desc || "A few words about you show up here.", 110);
    if (chips && kind === "artist") {
      var picked = Array.prototype.slice.call(form.querySelectorAll('input[name="genres"]:checked')).slice(0, 2);
      chips.textContent = "";
      picked.forEach(function (c) {
        var li = document.createElement("li");
        li.className = "chip chip-artist";
        li.textContent = c.value;
        chips.appendChild(li);
      });
    }
  }
  form.addEventListener("input", update);
  form.addEventListener("change", update);
})();
