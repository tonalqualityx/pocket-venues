// Adds another stop row without a page reload. Without JS, "Save and add more stops" does the same.
(function () {
  "use strict";
  var wrap = document.querySelector("[data-stops]");
  var btn = document.querySelector("[data-add-stop]");
  var count = document.querySelector("[data-nstops]");
  if (!wrap || !btn || !count) return;
  var seq = 0;
  btn.textContent = "";
  btn.insertAdjacentHTML("beforeend", '<svg class="icon" aria-hidden="true" focusable="false"><use href="#i-plus"/></svg>Add another stop');
  btn.removeAttribute("name");
  btn.removeAttribute("value");
  btn.setAttribute("type", "button");
  btn.addEventListener("click", function () {
    var rows = wrap.querySelectorAll("[data-stop]");
    var n = rows.length;
    if (n >= 30) return;
    var clone = rows[n - 1].cloneNode(true);
    clone.querySelectorAll('input[type="hidden"]').forEach(function (h) { h.remove(); });
    clone.querySelector("legend").textContent = "Stop " + (n + 1);
    clone.querySelectorAll("[name]").forEach(function (el) {
      el.name = el.name.replace(/^s\d+_/, "s" + n + "_");
      if (el.type === "checkbox") el.checked = false;
      else el.value = "";
      el.removeAttribute("aria-invalid");
      if (el.id) {
        var old = el.id;
        var fresh = "x" + (++seq) + "-" + Date.now();
        el.id = fresh;
        var lab = clone.querySelector('label[for="' + old + '"]');
        if (lab) lab.setAttribute("for", fresh);
      }
    });
    clone.querySelectorAll(".error, .hint, .has-error").forEach(function (e) {
      if (e.classList.contains("has-error")) e.classList.remove("has-error");
      else e.remove();
    });
    clone.querySelectorAll("[aria-describedby]").forEach(function (e) { e.removeAttribute("aria-describedby"); });
    wrap.appendChild(clone);
    count.value = n + 1;
    clone.querySelector("input:not([type=hidden])").focus();
  });
})();
