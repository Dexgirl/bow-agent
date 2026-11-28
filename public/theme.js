// Picks light or dark before the page paints, so it never flashes the wrong one.
// Follows the device's setting unless the visitor has chosen one with the toggle.
(() => {
  let t = null;
  try { t = localStorage.getItem("bow-theme"); } catch { /* storage blocked: follow the device */ }
  if (t !== "light" && t !== "dark") t = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.dataset.theme = t;
})();
