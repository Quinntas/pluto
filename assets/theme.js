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
})();
