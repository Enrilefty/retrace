"use strict";
// Loaded before first paint so a saved theme never flashes the other one.
// Without a saved choice, CSS follows the system preference on its own.
try {
  const saved = localStorage.getItem("retrace-inspector-theme");
  if (saved === "light" || saved === "dark")
    document.documentElement.dataset.theme = saved;
} catch {
  // Storage can be disabled; the system preference still applies.
}
