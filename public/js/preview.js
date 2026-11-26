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
  // A tab only has some of the form's fields. Whatever is not on this tab keeps what the server drew from the saved profile.
  function has(n) { return !!form.elements[n]; }
  function val(n) { var el = form.elements[n]; return el && el.value != null ? el.value : ""; }
  function clip(s, n) { s = s.replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "..." : s; }
  function ini(name) {
    var w = name.split(/\s+/).map(function (x) { return x.replace(/[^A-Za-z0-9]/g, ""); }).filter(Boolean);
    return ((w.length > 1 ? w[0][0] + w[1][0] : (w[0] || "?").slice(0, 2))).toUpperCase();
  }
  function checkedLabel(name) {
    var el = form.querySelector('input[name="' + name + '"]:checked');
    var span = el && el.parentNode && el.parentNode.querySelector("span");
    return span ? span.textContent : "";
  }
  var foot = box.querySelector(".card-foot");
  var venueChips = kind === "venue" ? box.querySelectorAll(".chips .chip") : [];
  function update() {
    if (has("name")) {
      var name = val("name") || (kind === "artist" ? "Your name" : "Your space");
      if (title) title.textContent = name;
      if (initials) initials.textContent = ini(name);
    }
    if (meta && has("place") && kind === "artist") meta.textContent = val("place") || "Your town";
    if (meta && kind === "venue" && (has("place") || has("type"))) {
      var parts = meta.textContent.split(" in ");
      var sel = form.elements.type;
      var typeText = sel && sel.options ? sel.options[sel.selectedIndex].text : parts[0];
      var town = has("place") ? val("place") || "Your town" : parts.slice(1).join(" in ");
      meta.textContent = typeText + " in " + town;
    }
    if (text && (has("bio") || has("description"))) {
      var desc = kind === "artist" ? val("bio") : val("description");
      text.textContent = clip(desc || "A few words about you show up here.", 110);
    }
    if (chips && kind === "artist" && has("genres")) {
      var picked = Array.prototype.slice.call(form.querySelectorAll('input[name="genres"]:checked')).slice(0, 2);
      chips.textContent = "";
      picked.forEach(function (c) {
        var li = document.createElement("li");
        li.className = "chip chip-artist";
        li.textContent = c.value;
        chips.appendChild(li);
      });
    }
    if (foot && kind === "artist" && has("lineup")) {
      var l = checkedLabel("lineup");
      if (l) foot.textContent = l;
    }
    if (kind === "venue" && venueChips.length) {
      if (has("capacity")) {
        var c = checkedLabel("capacity");
        if (c) venueChips[0].textContent = "Seats about " + c.toLowerCase();
      }
    }
    if (kind === "venue" && has("all_ages") && chips) {
      var ages = Array.prototype.slice.call(chips.children).filter(function (li) { return li.textContent === "All ages"; })[0];
      var on = form.elements.all_ages.checked;
      if (on && !ages) {
        var li2 = document.createElement("li");
        li2.className = "chip chip-venue";
        li2.textContent = "All ages";
        chips.appendChild(li2);
      } else if (!on && ages) ages.remove();
    }
  }
  form.addEventListener("input", update);
  form.addEventListener("change", update);
})();
