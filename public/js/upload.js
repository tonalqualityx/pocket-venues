// Shrinks a chosen photo in the browser to WebP, 1200px at most, under 400 KB, before upload.
(function () {
  "use strict";
  var input = document.querySelector("[data-photo-input]");
  if (!input || !window.HTMLCanvasElement) return;
  var status = document.querySelector("[data-photo-status]");
  var MAX = 400 * 1024;
  function say(t) { if (status) status.textContent = t; }

  function toBlob(canvas, q) {
    return new Promise(function (res) { canvas.toBlob(res, "image/webp", q); });
  }
  async function shrink(file) {
    var bmp = await createImageBitmap(file);
    var scale = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    var w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    var q = 0.85, blob;
    for (var i = 0; i < 6; i++) {
      var canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
      blob = await toBlob(canvas, q);
      if (blob && blob.size <= MAX * 0.95) return blob;
      q -= 0.12; w = Math.round(w * 0.88); h = Math.round(h * 0.88);
    }
    return blob;
  }
  input.addEventListener("change", async function () {
    var file = input.files && input.files[0];
    if (!file) return say("");
    if (!/^image\/(webp|jpeg|png)$/.test(file.type)) return say("That does not look like a WebP, JPEG or PNG photo.");
    if (file.type === "image/webp" && file.size <= MAX) return say(Math.round(file.size / 1024) + " KB, good to go.");
    say("Shrinking your photo...");
    try {
      var blob = await shrink(file);
      if (!blob || blob.size > MAX) return say("That photo is still too big. Try a smaller one.");
      var out = new File([blob], "photo.webp", { type: "image/webp" });
      var dt = new DataTransfer();
      dt.items.add(out);
      input.files = dt.files;
      say("Ready. Shrunk to " + Math.round(blob.size / 1024) + " KB.");
    } catch (e) {
      say("We could not shrink that photo here. Try one under 400 KB.");
    }
  });
})();
