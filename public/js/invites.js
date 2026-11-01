// Copy button for a new invite link. Without JavaScript the link is plain text in a box you can select.
(function () {
  var btn = document.querySelector("[data-copy-invite]");
  var box = document.querySelector("[data-invite-link]");
  if (!btn || !box || !navigator.clipboard) return;
  btn.hidden = false;
  btn.addEventListener("click", function () {
    navigator.clipboard.writeText(box.value).then(
      function () {
        btn.textContent = "Copied";
      },
      function () {
        box.select();
      }
    );
  });
})();
