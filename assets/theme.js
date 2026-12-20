// Runs before the first paint so the page never flashes the wrong theme or shows hidden amounts.
(() => {
  const root = document.documentElement;
  let theme = "system";
  try {
    theme = localStorage.getItem("plutus.theme") || "system";
    if (localStorage.getItem("plutus.private") === "1") root.dataset.private = "";
  } catch {}
  const dark =
    theme === "dark" ||
    (theme === "system" && !matchMedia("(prefers-color-scheme: light)").matches);
  root.classList.toggle("dark", dark);

  // The installed app's title bar and the phone's status bar follow the theme, also when it changes.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const paint = () =>
    meta.setAttribute("content", root.classList.contains("dark") ? "#0a0e0d" : "#f8faf9");
  paint();
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ["class"] });
})();
