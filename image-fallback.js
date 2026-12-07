(function () {
  var fallback = document.currentScript?.dataset.fallbackSrc || "/assets/home-hero-vicinal-v90.jpg?v=90";
  function applyFallback(img) {
    if (!img || img.dataset.imageHealthFallback === "1") return;
    var src = img.currentSrc || img.getAttribute("src") || "";
    if (!src || src.indexOf("data:") === 0 || src.indexOf("tile.openstreetmap.org") !== -1) return;
    img.dataset.imageHealthFallback = "1";
    img.classList.add("image-fallback-applied");
    img.src = fallback;
  }
  document.addEventListener("error", function (event) {
    if (event.target && event.target.tagName === "IMG") applyFallback(event.target);
  }, true);
})();
