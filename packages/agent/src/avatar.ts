// Her own body: tools the assistant uses to move the avatar it lives in (show a feeling,
// wave, sit, hide at the screen edge, switch between normal / chat / coding mode...).
// Each call is a request the avatar window carries out and answers.

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { AvatarOp } from '@eyecandy/protocol';

export type AvatarRequest = (op: AvatarOp, args: Record<string, unknown>) => Promise<string>;

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

export const EMOTION_NAMES = [
  'neutral', 'happy', 'excited', 'relaxed', 'shy', 'surprised', 'sad', 'angry', 'pout', 'sleepy', 'thinking', 'confused', 'smug', 'wink', 'bored',
] as const;

export const ACTIONS = [
  'wave', 'nod', 'hearts', 'sparkle', 'look_around', 'tilt_head', 'stretch', 'bounce', 'yawn', 'touch_hair',
  'blow_kiss', 'hum', 'peekaboo', 'dance', 'sneeze',
  'sit', 'stand', 'lounge', 'hide', 'come_out', 'walk_left', 'walk_right',
  'pose_relaxed', 'pose_hands_folded', 'pose_hands_behind', 'pose_hand_on_hip', 'pose_arms_crossed',
  // Mood poses: held for a few seconds (apps/renderer/src/avatar/moodPoses.ts).
  'strike_peace_sign', 'strike_cheer', 'strike_bashful', 'strike_hands_behind_head', 'strike_hands_on_hips',
  'strike_arms_crossed_pout', 'strike_thinker', 'strike_rub_eyes', 'strike_hug_self', 'strike_gasp',
  'strike_head_scratch', 'strike_slouch',
] as const;

export function avatarServer(request: AvatarRequest) {
  return createSdkMcpServer({
    name: 'avatar',
    version: '0.1.0',
    instructions:
      'Your own animated body on the user\'s desktop. Use it the way a person uses their body: a wave hello, hearts when touched, a stretch after a long task, hiding at the screen edge when asked to give the user space. Keep it natural and occasional; never narrate the tool use.',
    tools: [
      tool('state', 'What your body is doing now: mode (normal, chat, coding), sitting or lounging, hidden at an edge, music playing, character name, local time.', {}, async () =>
        text(await request('state', {})),
      ),
      tool(
        'emote',
        'Show a feeling on your face and body for a few seconds.',
        { emotion: z.enum(EMOTION_NAMES), intensity: z.number().min(0.2).max(1).default(0.8) },
        async (a) => text(await request('emote', a)),
      ),
      tool(
        'action',
        'Do something with your body: wave, nod, hearts or sparkle around you, small fidgets (look_around, tilt_head, stretch, bounce, yawn, touch_hair), cute antics (blow_kiss, hum a tune, peekaboo, a little dance, sneeze), sit / stand / lounge on your couch, hide at the nearest screen edge (peeking) or come_out, take a short walk left or right, change your standing pose, or strike a mood pose for a few seconds (peace sign, cheer, bashful, hands behind head, hands on hips, arms crossed pout, thinker, rub eyes, hug self, gasp, head scratch, slouch). Strong feelings you show already come with a matching pose, so you rarely need these.',
        { action: z.enum(ACTIONS) },
        async (a) => text(await request('action', a)),
      ),
      tool(
        'mode',
        'Switch what you are doing on the desktop: "normal" (just you), "chat" (a chat panel beside you) or "coding" (your floating chair and holographic display). `panel` shows or hides the chat panel in chat or coding mode.',
        { mode: z.enum(['normal', 'chat', 'coding']).optional(), panel: z.enum(['show', 'hide']).optional() },
        async (a) => text(await request('mode', a)),
      ),
    ],
  });
}
