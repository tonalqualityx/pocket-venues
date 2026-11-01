// Click-to-load embeds. Nothing from Spotify, SoundCloud, YouTube or Bandcamp loads until you press play.
(function () {
  "use strict";
  var ALLOWED = ["https://open.spotify.com/embed/", "https://w.soundcloud.com/player/", "https://www.youtube-nocookie.com/embed/", "https://bandcamp.com/EmbeddedPlayer/"];
  document.querySelectorAll("figure.embed[data-embed]").forEach(function (fig) {
    var poster = fig.querySelector(".embed-poster");
    if (!poster) return;
    poster.addEventListener("click", function (e) {
      var src = fig.dataset.embed || "";
      if (!ALLOWED.some(function (p) { return src.indexOf(p) === 0; })) return; // let the link open normally
      e.preventDefault();
      var f = document.createElement("iframe");
      f.src = src;
      f.title = "Player";
      f.loading = "lazy";
      f.setAttribute("allow", "autoplay; encrypted-media");
      f.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      f.className = "embed-frame embed-" + (fig.dataset.kind || "x");
      f.height = fig.dataset.height || "200";
      fig.textContent = "";
      fig.appendChild(f);
      f.focus();
    });
  });
})();
