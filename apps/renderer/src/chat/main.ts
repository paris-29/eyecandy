// The chat in its own window (chat mode with "chat window"): she sits on top of it.
// It shows the assistant's messages itself and passes what needs her (nods, Talk,
// continuing a session) to the avatar window as `chat-hook` events.
import '../ui/avatar.css';
import './chat.css';
import { emit } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { onAgent, sendToAgent } from '../agent/client';
import { inTauri } from '../bridge';
import { findCharacter, listCharacters } from '../shared/characters';
import { getSettings, onSettingsChanged, updateSettings, type Settings } from '../shared/settings';
import { createHolo } from '../ui/holo';
import { invoke } from '@tauri-apps/api/core';
import { applyTheme } from '../shared/theme';
import { settingsCommand } from '../shared/chatCommands';

const hook = (kind: string, data: Record<string, unknown> = {}) => void (inTauri ? emit('chat-hook', { kind, ...data }) : undefined);

async function main() {
  let settings: Settings = await getSettings();
  let character = findCharacter(await listCharacters(), settings.character);
  const holo = createHolo(document.body, {
    send: (text) => {
      sendToAgent({ type: 'user', text }).catch((e) => holo.note(String(e)));
      hook('sent');
    },
    interrupt: () => {
      sendToAgent({ type: 'interrupt' }).catch(() => {});
      hook('hush');
    },
    reset: () => {
      void updateSettings({ agentSession: null });
      sendToAgent({ type: 'reset' }).catch((e) => holo.note(String(e)));
    },
    // In coding mode this window is the popped-out panel: closing it brings the panel back.
    close: () => {
      if (settings.codingMode) {
        hook('closed');
        if (inTauri) void invoke('close_chat');
      } else void updateSettings({ chatMode: false });
    },
    answer: (id, decision) => void sendToAgent({ type: 'permission-reply', id, decision }).catch(() => {}),
    talk: () => hook('talk'),
    mute: (m) => void updateSettings({ micMuted: m }),
    collapsed: () => {},
    typing: () => hook('typing'),
    sessions: () => void sendToAgent({ type: 'sessions' }).catch((e) => holo.note(String(e))),
    resume: (item) => hook('resume', { item }),
    files: (query) => void sendToAgent({ type: 'files', query, cwd: settings.agentCwd }).catch(() => {}),
    command: (name, arg) => {
      const r = settingsCommand(name, arg, settings);
      if (r !== null) return r;
      if (name === 'talk') return void hook('talk');
      if (name === 'max') return void toggleMax();
      if (name === 'popout') return 'This is already its own window.';
      return false;
    },
  });
  let maximized = false;
  const toggleMax = async () => {
    maximized = inTauri ? await invoke<boolean>('chat_maximize', { on: !maximized }) : !maximized;
    holo.setWindowControls({ maximize: true, maximized });
  };
  holo.setWindowControls({ maximize: true });
  applyTheme(settings.theme);
  holo.setSession(settings.agentModel, settings.agentCwd);
  const show = () => holo.show(character.name, settings.agentCwd || '~', character.couchColor, true);
  show();
  holo.setVoice(true, false);
  holo.setMuted(settings.micMuted, settings.voiceEnabled);

  onAgent((m) => {
    if (m.type === 'sessions') holo.showSessions(m.items);
    else if (m.type === 'history') {
      if (m.sessionId === settings.agentSession) holo.history(m.items);
    } else if (m.type === 'heard') holo.heard(m.text);
    else if (m.type === 'files') holo.showFiles(m.query, m.items);
    else if (m.type === 'voice-state') holo.setVoice(true, m.state === 'listening' || m.state === 'hearing', m.mic);
    else holo.handle(m);
  });
  onSettingsChanged(async (next) => {
    const switched = next.character !== settings.character || next.agentCwd !== settings.agentCwd;
    settings = next;
    holo.setMuted(next.micMuted, next.voiceEnabled);
    applyTheme(next.theme);
    holo.setSession(next.agentModel, next.agentCwd);
    if (switched) {
      character = findCharacter(await listCharacters(), settings.character);
      show();
    }
  });
  // The agent may have started (or be waiting on a permission) before this window opened.
  sendToAgent({ type: 'status-query' }).catch(() => {});
  // What was said before, or the sessions to pick up.
  if (settings.agentSession) sendToAgent({ type: 'history', sessionId: settings.agentSession }).catch(() => {});
  else sendToAgent({ type: 'sessions' }).catch(() => {});
  // Closing the window ends chat mode.
  if (inTauri) {
    void getCurrentWindow().onCloseRequested(async () => {
      if (settings.codingMode) hook('closed');
      else await updateSettings({ chatMode: false });
    });
  }
}
void main();
