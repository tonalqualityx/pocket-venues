// Route step: the towns become chips in route order. The form rows (hidden inputs named s0_place, s0_from ...) stay the single source
// of truth and are renumbered after every change. Without JavaScript the rows are plain town inputs and "Add another town" posts the form.
(function () {
  "use strict";
  var wrap = document.querySelector("[data-stops]");
  var box = document.querySelector("[data-route-js]");
  var list = document.querySelector("[data-chips]");
  var input = document.querySelector("[data-add-input]");
  var addBtn = document.querySelector("[data-add-town]");
  var count = document.querySelector("[data-nstops]");
  var status = document.querySelector("[data-chips-status]");
  var noJsAdd = document.querySelector("[data-no-js-add]");
  if (!wrap || !box || !list || !input || !addBtn || !count) return;
  var MAX = 30;

  function rowPlace(row) {
    if (row.hasAttribute("data-past")) return row.getAttribute("data-label") || "";
    var el = row.querySelector('[name$="_place"]');
    return el ? el.value.trim() : "";
  }
  function rows() { return Array.prototype.slice.call(wrap.querySelectorAll("[data-stop]")); }
  function say(msg) { if (status) status.textContent = msg; }

  function renumber() {
    rows().forEach(function (row, i) {
      row.querySelectorAll("[name]").forEach(function (el) {
        el.name = el.name.replace(/^s\d+_/, "s" + i + "_");
      });
    });
    count.value = rows().length;
  }

  function button(text, label, onClick, disabled) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-quiet chip-btn";
    b.textContent = text;
    b.setAttribute("aria-label", label);
    if (disabled) b.disabled = true;
    b.addEventListener("click", onClick);
    return b;
  }

  function draw(focus) {
    var all = rows();
    list.textContent = "";
    all.forEach(function (row, i) {
      var town = rowPlace(row);
      var past = row.hasAttribute("data-past");
      var li = document.createElement("li");
      li.className = "stop-chip" + (past ? " is-past" : "");
      var n = document.createElement("span");
      n.className = "stop-chip-n";
      n.textContent = String(i + 1);
      var name = document.createElement("span");
      name.className = "stop-chip-name";
      name.textContent = town;
      li.appendChild(n);
      li.appendChild(name);
      if (past) {
        var tag = document.createElement("span");
        tag.className = "stop-chip-tag";
        tag.textContent = "Past stop";
        li.appendChild(tag);
      } else {
        var prev = all[i - 1];
        var next = all[i + 1];
        var up = button("Move up", "Move up " + town, function () { move(i, -1, "up"); }, !prev || prev.hasAttribute("data-past"));
        var down = button("Move down", "Move down " + town, function () { move(i, 1, "down"); }, !next || next.hasAttribute("data-past"));
        var chg = button("Change town", "Change town " + town, function () { edit(i); }, false);
        chg.setAttribute("data-act", "change");
        var rm = button("Remove", "Remove " + town, function () { remove(i); }, false);
        up.setAttribute("data-act", "up");
        down.setAttribute("data-act", "down");
        var acts = document.createElement("div");
        acts.className = "stop-chip-actions";
        acts.appendChild(up);
        acts.appendChild(down);
        acts.appendChild(chg);
        acts.appendChild(rm);
        li.appendChild(acts);
      }
      list.appendChild(li);
    });
    addBtn.disabled = all.length >= MAX;
    if (focus) {
      var target = list.children[focus.index] && list.children[focus.index].querySelector('[data-act="' + focus.act + '"]:not(:disabled)');
      if (!target && list.children[focus.index]) target = list.children[focus.index].querySelector("button:not(:disabled)");
      (target || input).focus();
    }
  }

  // Change a town in place: the row keeps its id, dates and flexible flag, only the town value changes.
  function edit(i) {
    var row = rows()[i];
    var li = list.children[i];
    var old = rowPlace(row);
    var name = li.querySelector(".stop-chip-name");
    var acts = li.querySelector(".stop-chip-actions");
    var field = document.createElement("input");
    field.type = "text";
    field.className = "input";
    field.value = old;
    field.setAttribute("list", "place-options");
    field.setAttribute("autocomplete", "off");
    field.setAttribute("data-place-input", "");
    field.setAttribute("aria-label", "Town for stop " + (i + 1));
    name.textContent = "";
    name.appendChild(field);
    acts.textContent = "";
    function finish(save) {
      var v = field.value.trim();
      if (save && v.length >= 2) {
        row.querySelector('[name$="_place"]').value = v;
        say("Stop " + (i + 1) + " is now " + v);
      }
      draw({ index: i, act: "change" });
    }
    acts.appendChild(button("Save", "Save town for stop " + (i + 1), function () { finish(true); }, false));
    acts.appendChild(button("Cancel", "Cancel changing stop " + (i + 1), function () { finish(false); }, false));
    field.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    field.focus();
    field.select();
  }

  function move(i, dir, act) {
    var all = rows();
    var row = all[i];
    var other = all[i + dir];
    if (!other || other.hasAttribute("data-past")) return;
    if (dir < 0) wrap.insertBefore(row, other); else wrap.insertBefore(other, row);
    renumber();
    draw({ index: i + dir, act: act });
    say(rowPlace(row) + " is now stop " + (i + dir + 1));
  }

  function remove(i) {
    var row = rows()[i];
    var town = rowPlace(row);
    row.remove();
    renumber();
    draw(null);
    input.focus();
    say("Removed " + town);
  }

  function addTown() {
    var value = input.value.trim();
    if (value.length < 2) { say("Type a town first."); input.focus(); return; }
    if (rows().length >= MAX) { say("A tour can have up to " + MAX + " stops."); return; }
    var row = document.createElement("div");
    row.setAttribute("data-stop", "");
    ["place", "from", "to"].forEach(function (k) {
      var h = document.createElement("input");
      h.type = "hidden";
      h.name = "s0_" + k;
      h.value = k === "place" ? value : "";
      row.appendChild(h);
    });
    wrap.appendChild(row);
    renumber();
    draw(null);
    input.value = "";
    input.focus();
    say("Added " + value + " as stop " + rows().length);
  }

  // Start: rows with nothing in them go, the town inputs are replaced by chips.
  rows().forEach(function (row) {
    if (!row.hasAttribute("data-past") && !rowPlace(row) && !row.querySelector('[name$="_id"]')) {
      var hasDate = Array.prototype.some.call(row.querySelectorAll('[name$="_from"],[name$="_to"]'), function (e) { return e.value; });
      if (!hasDate) row.remove();
    }
  });
  rows().forEach(function (row) {
    row.querySelectorAll('input[type="text"]').forEach(function (t) { t.type = "hidden"; });
    row.querySelectorAll("label, .hint, .error").forEach(function (e) { e.hidden = true; });
  });
  input.removeAttribute("name"); // only a way to type a town: it is never part of the posted tour
  wrap.hidden = true;
  if (noJsAdd) noJsAdd.hidden = true;
  box.hidden = false;
  renumber();
  draw(null);
  addBtn.addEventListener("click", addTown);
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); addTown(); }
  });
})();
