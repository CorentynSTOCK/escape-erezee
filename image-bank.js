(function () {
  var fallback = "/assets/seo/blog-ardenne-v158.svg?v=158";
  document.addEventListener("error", function (event) {
    var img = event.target;
    if (!img || img.tagName !== "IMG" || img.dataset.imageBankFallback === "1") return;
    var src = img.currentSrc || img.getAttribute("src") || "";
    if (!src || src.indexOf("data:") === 0 || src.indexOf("tile.openstreetmap.org") !== -1) return;
    if (src.indexOf("assets/") === -1) return;
    img.dataset.imageBankFallback = "1";
    img.classList.add("image-bank-fallback");
    img.src = fallback;
  }, true);
})();
