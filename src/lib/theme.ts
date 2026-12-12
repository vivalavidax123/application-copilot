export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "app-copilot-theme";
export const THEME_CHANGE_EVENT = "app-copilot-theme-change";

/** Accepts only the two known values; anything else (including corrupted data) is ignored. */
export function parseStoredTheme(value: unknown): Theme | null {
  return value === "light" || value === "dark" ? value : null;
}

/**
 * Runs before first paint (inlined in the root layout) so the correct theme is
 * applied without a flash. Only "light" and "dark" are accepted from storage;
 * anything else falls back to the operating-system preference.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(
  THEME_STORAGE_KEY,
)};var s=null;try{s=window.localStorage.getItem(k);}catch(e){}var t=s==="light"||s==="dark"?s:(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");var r=document.documentElement;r.classList.toggle("dark",t==="dark");r.style.colorScheme=t;}catch(e){}})();`;
