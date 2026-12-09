// "/" commands that change settings, shared by the panel (avatar window) and the chat window.
import { shell } from '../bridge';
import { THEMES, type ThemeId } from './theme';
import { updateSettings, type Settings } from './settings';

const MODEL_ALIASES = ['opus', 'sonnet', 'haiku'];

/** Handles /model, /cd, /theme, /routines; null = not one of these. */
export function settingsCommand(name: string, arg: string, s: Settings): string | null {
  switch (name) {
    case 'model': {
      const m = arg.trim();
      if (m && !MODEL_ALIASES.includes(m.toLowerCase()) && !/^[\w.:-]+$/.test(m)) return 'Give a model: opus, sonnet, haiku or a model id.';
      void updateSettings({ agentModel: m && MODEL_ALIASES.includes(m.toLowerCase()) ? m.toLowerCase() : m });
      return m ? `Model: ${m}. Her session restarts with it.` : 'Model: Claude Code’s default. Her session restarts.';
    }
    case 'cd': {
      const dir = arg.trim().replace(/^["']|["']$/g, '');
      if (!dir) return `Working in ${s.agentCwd || '~'}. Give a folder to switch: /cd ~/Documents/project`;
      if (!dir.startsWith('/') && !dir.startsWith('~')) return 'Give a full path (starting with / or ~).';
      void updateSettings({ agentCwd: dir, agentSession: null });
      return `Now working in ${dir} (a new session).`;
    }
    case 'theme': {
      const t = arg.trim().toLowerCase() as ThemeId;
      if (!THEMES.some((x) => x.id === t)) return `Themes: ${THEMES.map((x) => x.id).join(', ')}.`;
      void updateSettings({ theme: t });
      return `Theme: ${THEMES.find((x) => x.id === t)!.label}.`;
    }
    case 'routines':
      void shell.openPlanner('routines');
      return 'Opened Planner › Routines.';
  }
  return null;
}
