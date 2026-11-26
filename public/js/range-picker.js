// Dates step: a month calendar over each stop's From and To inputs. The first click sets the start, the second the end, and the chosen
// days draw as one pill. The date inputs stay in the form as the stored values (and as the fallback without JavaScript).
(function () {
  "use strict";
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var uid = 0;

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function parse(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
    if (!m) return null;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null;
  }
  function iso(y, m, d) { return y + "-" + pad(m + 1) + "-" + pad(d); }
  function days(a, b) { var p = parse(a), q = parse(b); return Math.round((Date.UTC(q.y, q.m, q.d) - Date.UTC(p.y, p.m, p.d)) / 86400000); }
  function short(p, year) { return MONTHS[p.m].slice(0, 3) + " " + p.d + (year ? ", " + p.y : ""); }

  /** "Nov 14 to 16", "Nov 30 to Dec 2", "Dec 30, 2026 to Jan 2, 2027", a single day "Nov 14". */
  function words(a, b) {
    var p = parse(a), q = parse(b || a);
    if (!p) return "";
    if (!q || a === b || !b) return short(p, false);
    if (p.y !== q.y) return short(p, true) + " to " + short(q, true);
    if (p.m === q.m) return short(p, false) + " to " + q.d;
    return short(p, false) + " to " + short(q, false);
  }

  function setup(fs) {
    var from = fs.querySelector('input[type="date"][name$="_from"]');
    var to = fs.querySelector('input[type="date"][name$="_to"]');
    var inputs = fs.querySelector("[data-range-inputs]");
    if (!from || !to || !inputs) return;
    var today = fs.getAttribute("data-today");
    var latest = fs.getAttribute("data-latest");
    var maxDays = +fs.getAttribute("data-maxdays") || 14;
    var id = "rp" + (++uid);
    var start = parse(from.value) ? from.value : "";
    var end = start && parse(to.value) ? to.value : start;
    var shown = parse(start) || parse(today);
    var view = { y: shown.y, m: shown.m };
    var first = parse(today);
    var last = parse(latest);

    var block = document.createElement("div");
    block.className = "range";
    var text = document.createElement("p");
    text.className = "range-text";
    var open = document.createElement("button");
    open.type = "button";
    open.className = "btn btn-ghost";
    open.setAttribute("aria-expanded", "false");
    open.setAttribute("aria-controls", id);
    var panel = document.createElement("div");
    panel.className = "range-panel";
    panel.id = id;
    panel.hidden = true;
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", "Pick dates for this stop");

    var head = document.createElement("div");
    head.className = "range-head";
    var prev = document.createElement("button");
    prev.type = "button"; prev.className = "btn btn-quiet range-nav"; prev.textContent = "Previous"; prev.setAttribute("aria-label", "Previous month");
    var next = document.createElement("button");
    next.type = "button"; next.className = "btn btn-quiet range-nav"; next.textContent = "Next"; next.setAttribute("aria-label", "Next month");
    var month = document.createElement("p");
    month.className = "range-month";
    month.setAttribute("aria-live", "polite");
    head.appendChild(prev); head.appendChild(month); head.appendChild(next);

    var week = document.createElement("div");
    week.className = "range-week";
    week.setAttribute("aria-hidden", "true");
    DAYS.forEach(function (n) { var s = document.createElement("span"); s.textContent = n.charAt(0); week.appendChild(s); });
    var grid = document.createElement("div");
    grid.className = "range-days";
    var hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = "Pick the first day, then the last day. A stop can last up to " + maxDays + " days.";
    var foot = document.createElement("div");
    foot.className = "range-foot";
    var set = document.createElement("button");
    set.type = "button"; set.className = "btn btn-primary";
    var clear = document.createElement("button");
    clear.type = "button"; clear.className = "btn btn-ghost"; clear.textContent = "Clear";
    foot.appendChild(set); foot.appendChild(clear);
    panel.appendChild(head); panel.appendChild(week); panel.appendChild(grid); panel.appendChild(hint); panel.appendChild(foot);

    // keep the field errors visible: the inputs are about to be hidden
    inputs.querySelectorAll(".error").forEach(function (e) {
      var c = e.cloneNode(true);
      c.removeAttribute("id");
      block.appendChild(c);
    });
    block.insertBefore(open, block.firstChild);
    block.insertBefore(text, block.firstChild);
    block.appendChild(panel);
    inputs.parentNode.insertBefore(block, inputs);
    inputs.hidden = true;

    function summary() {
      var shownFrom = from.value, shownTo = to.value || from.value;
      if (parse(shownFrom)) { text.textContent = words(shownFrom, shownTo); open.textContent = "Change dates"; }
      else { text.textContent = shownFrom ? "That date does not look right." : "No dates yet"; open.textContent = "Choose dates"; }
    }

    // pending is true after the first click of a new range: only the end is still to pick, and it can be at most maxDays after the start
    var pending = false;
    function disabled(d) {
      if (d < today || d > latest) return true;
      return !!start && pending && d > start && days(start, d) > maxDays;
    }

    function render(focusDate) {
      month.textContent = MONTHS[view.m] + " " + view.y;
      prev.disabled = view.y === first.y && view.m <= first.m;
      next.disabled = view.y === last.y && view.m >= last.m;
      grid.textContent = "";
      var lead = new Date(Date.UTC(view.y, view.m, 1)).getUTCDay();
      for (var b = 0; b < lead; b++) grid.appendChild(document.createElement("span"));
      var total = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate();
      for (var d = 1; d <= total; d++) {
        var key = iso(view.y, view.m, d);
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "range-day";
        btn.textContent = String(d);
        btn.setAttribute("data-date", key);
        var dow = new Date(Date.UTC(view.y, view.m, d)).getUTCDay();
        btn.setAttribute("aria-label", DAYS[dow] + ", " + MONTHS[view.m] + " " + d + ", " + view.y);
        var inRange = !!start && key >= start && key <= end;
        btn.setAttribute("aria-pressed", inRange ? "true" : "false");
        if (inRange) {
          btn.classList.add("is-in");
          if (key === start) btn.classList.add("is-start");
          if (key === end) btn.classList.add("is-end");
        }
        if (disabled(key)) btn.disabled = true;
        btn.addEventListener("click", pick);
        grid.appendChild(btn);
      }
      if (start) set.textContent = "Set " + words(start, end);
      else set.textContent = "Set dates";
      set.disabled = !start;
      clear.disabled = !start;
      if (focusDate) {
        var t = grid.querySelector('[data-date="' + focusDate + '"]');
        if (t && !t.disabled) t.focus();
      }
    }

    function pick(e) {
      var key = e.currentTarget.getAttribute("data-date");
      if (!start || !pending || key < start) { start = key; end = key; pending = true; }
      else { end = key; pending = false; }
      render(key);
    }

    function show(on) {
      panel.hidden = !on;
      open.setAttribute("aria-expanded", on ? "true" : "false");
      if (on) {
        var s = parse(start) || parse(today);
        view = { y: s.y, m: s.m };
        render(null);
        var f = grid.querySelector(".range-day.is-start:not(:disabled)") || grid.querySelector(".range-day:not(:disabled)");
        if (f) f.focus();
      }
    }

    open.addEventListener("click", function () { show(panel.hidden); });
    prev.addEventListener("click", function () { view = view.m === 0 ? { y: view.y - 1, m: 11 } : { y: view.y, m: view.m - 1 }; render(null); });
    next.addEventListener("click", function () { view = view.m === 11 ? { y: view.y + 1, m: 0 } : { y: view.y, m: view.m + 1 }; render(null); });
    clear.addEventListener("click", function () { start = ""; end = ""; pending = false; render(null); });
    set.addEventListener("click", function () {
      if (!start) return;
      from.value = start;
      to.value = end || start;
      pending = false;
      summary();
      show(false);
      open.focus();
    });
    panel.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { show(false); open.focus(); }
    });
    summary();
  }

  document.querySelectorAll("[data-range]").forEach(setup);
})();
