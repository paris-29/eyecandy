// The UI side of the agent protocol: messages go to the shell (`agent_send`),
// which starts the sidecar on first use; replies arrive as `agent` events.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { ToAgent, ToUi } from '@eyecandy/protocol';
import { inTauri } from '../bridge';

export async function sendToAgent(msg: ToAgent): Promise<void> {
  if (!inTauri) throw new Error('The assistant runs inside the Eyecandy app (not in a plain browser).');
  await invoke('agent_send', { msg });
}

export function onAgent(cb: (msg: ToUi) => void): void {
  if (inTauri) void listen<ToUi>('agent', (e) => cb(e.payload));
}
