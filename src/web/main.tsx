import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { start, watchIdle } from "./lib/data.ts";
import "./styles.css";

const root = createRoot(document.querySelector("#root") as HTMLElement);

start()
  .catch((error: unknown) => console.error(error))
  .finally(() => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    watchIdle();
  });

// Follow the system theme live when no choice was made.
matchMedia("(prefers-color-scheme: light)").addEventListener("change", (event) => {
  let theme: string | null = null;
  try {
    theme = localStorage.getItem("plutus.theme");
  } catch {
    // Storage can be off. System theme then always wins, which is what "system" means anyway.
  }
  if (!theme || theme === "system")
    document.documentElement.classList.toggle("dark", !event.matches);
});
