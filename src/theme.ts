// Colour themes. The look is pure CSS (variables per theme); this only stores and applies the choice.

export const THEMES = [
  { id: "paper", name: "Paper", bar: "#faf8f3" },
  { id: "clean", name: "Clean", bar: "#ffffff" },
  { id: "dark", name: "Dark", bar: "#1f2023" },
] as const;
export type ThemeId = (typeof THEMES)[number]["id"];

const KEY = "mindmap:settings:theme";

export function getTheme(): ThemeId {
  const t = localStorage.getItem(KEY);
  return THEMES.some((x) => x.id === t) ? (t as ThemeId) : "paper";
}

export function applyTheme(id: ThemeId = getTheme()): void {
  document.documentElement.dataset.theme = id;
  const bar = THEMES.find((t) => t.id === id)!.bar;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bar);
}

/** Switches to the next theme and returns it. */
export function cycleTheme(): ThemeId {
  const i = THEMES.findIndex((t) => t.id === getTheme());
  const next = THEMES[(i + 1) % THEMES.length].id;
  localStorage.setItem(KEY, next);
  applyTheme(next);
  return next;
}

export function themeName(id: ThemeId = getTheme()): string {
  return THEMES.find((t) => t.id === id)!.name;
}
