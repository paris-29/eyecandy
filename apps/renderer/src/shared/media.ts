// What the desktop's media players are doing (the shell polls MPRIS via playerctl).
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { inTauri } from '../bridge';

export interface Media {
  playing: boolean;
  player: string;
  artist: string;
  title: string;
}

/** Calls `cb` with what is playing now, then on every change. */
export function onMedia(cb: (m: Media) => void): void {
  if (!inTauri) return;
  void listen<Media>('media', (e) => cb(e.payload));
  invoke<Media>('get_media').then(cb, () => {});
}
