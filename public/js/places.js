// Fills the shared <datalist> with matching towns as you type. Without JS, type "Town, ST".
(function () {
  "use strict";
  var list = document.getElementById("place-options");
  if (!list) return;
  var timer, last = "";
  function fetchPlaces(q) {
    fetch("/api/places?q=" + encodeURIComponent(q), { headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : { places: [] }; })
      .then(function (d) {
        list.textContent = "";
        (d.places || []).forEach(function (p) {
          var o = document.createElement("option");
          o.value = p.label;
          list.appendChild(o);
        });
      })
      .catch(function () {});
  }
  document.addEventListener("input", function (e) {
    var el = e.target;
    if (!el.matches || !el.matches("[data-place-input]")) return;
    var q = el.value.trim();
    if (q.length < 2 || q === last) return;
    last = q;
    clearTimeout(timer);
    timer = setTimeout(function () { fetchPlaces(q); }, 150);
  });
})();
