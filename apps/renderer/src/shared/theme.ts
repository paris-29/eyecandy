// Themes: the look of the chat panel, the chat window, Settings and the Planner.
// Applied as `data-theme` on <html>; the colours live in ui/themes.css (panel, chat) and
// settings/settings.css (Settings, Planner).

export const THEMES = [
  { id: 'holo', label: 'Holo', hint: 'Glowing glass in her colour (default)', swatch: ['#0b141d', '#5fe3ff'] },
  { id: 'terminal', label: 'Terminal', hint: 'Like Claude Code: warm dark, monospace', swatch: ['#1f1e1d', '#d97757'] },
  { id: 'sakura', label: 'Sakura', hint: 'Soft plum and pink', swatch: ['#2a1826', '#ff8fc7'] },
  { id: 'paper', label: 'Paper', hint: 'Light and clean', swatch: ['#f7f4ef', '#7a5cff'] },
  { id: 'midnight', label: 'Midnight', hint: 'Deep blue, neon violet', swatch: ['#0c0b1d', '#a78bfa'] },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

export function applyTheme(id: string | undefined): void {
  // Dev screenshots: `?theme=paper` wins.
  const forced = import.meta.env.DEV ? new URLSearchParams(location.search).get('theme') : null;
  id = forced ?? id;
  const t = THEMES.some((x) => x.id === id) ? (id as ThemeId) : 'holo';
  document.documentElement.dataset.theme = t;
}
