// The English voices of Kokoro v1.0 (speaker ids in kokoro-multi-lang-v1_0), best first.
export interface VoiceOption {
  id: number;
  name: string;
  accent: 'US' | 'UK';
  note?: string;
}

export const VOICES: VoiceOption[] = [
  { id: 3, name: 'Heart', accent: 'US', note: 'warm' },
  { id: 2, name: 'Bella', accent: 'US', note: 'bright' },
  { id: 21, name: 'Emma', accent: 'UK', note: 'calm' },
  { id: 6, name: 'Nicole', accent: 'US', note: 'soft, breathy' },
  { id: 1, name: 'Aoede', accent: 'US' },
  { id: 5, name: 'Kore', accent: 'US' },
  { id: 9, name: 'Sarah', accent: 'US' },
  { id: 7, name: 'Nova', accent: 'US' },
  { id: 10, name: 'Sky', accent: 'US' },
  { id: 0, name: 'Alloy', accent: 'US' },
  { id: 4, name: 'Jessica', accent: 'US' },
  { id: 8, name: 'River', accent: 'US' },
  { id: 22, name: 'Isabella', accent: 'UK' },
  { id: 20, name: 'Alice', accent: 'UK' },
  { id: 23, name: 'Lily', accent: 'UK' },
  { id: 16, name: 'Michael', accent: 'US', note: 'male' },
  { id: 14, name: 'Fenrir', accent: 'US', note: 'male' },
  { id: 18, name: 'Puck', accent: 'US', note: 'male' },
  { id: 15, name: 'Liam', accent: 'US', note: 'male' },
  { id: 12, name: 'Echo', accent: 'US', note: 'male' },
  { id: 13, name: 'Eric', accent: 'US', note: 'male' },
  { id: 17, name: 'Onyx', accent: 'US', note: 'male, deep' },
  { id: 11, name: 'Adam', accent: 'US', note: 'male' },
  { id: 26, name: 'George', accent: 'UK', note: 'male' },
  { id: 25, name: 'Fable', accent: 'UK', note: 'male' },
  { id: 27, name: 'Lewis', accent: 'UK', note: 'male' },
  { id: 24, name: 'Daniel', accent: 'UK', note: 'male' },
];

export const voiceLabel = (v: VoiceOption) => `${v.name} (${v.accent}${v.note ? `, ${v.note}` : ''})`;
