// Messages between the agent sidecar (packages/agent) and the avatar UI
// (apps/renderer). The Rust shell relays them: UI -> `agent_send` command ->
// sidecar stdin (one JSON object per line); sidecar stdout -> `agent` event.

/** How risky a tool call is; drives the colour and wording of the permission card. */
export type Risk = 'low' | 'medium' | 'high';

export type AgentState = 'starting' | 'idle' | 'thinking' | 'working' | 'waiting' | 'error' | 'stopped';

/** Sidecar -> UI. */
export type ToUi =
  | { type: 'ready'; sdkVersion: string }
  | { type: 'status'; state: AgentState; detail?: string }
  /** A piece of the reply being written (emotion tags not yet stripped). */
  | { type: 'text'; turn: string; delta: string }
  /** A finished reply paragraph, tags stripped; `emotion` is its tag if it had one. */
  | { type: 'reply'; turn: string; text: string; emotion?: string }
  | { type: 'tool'; id: string; name: string; title: string; phase: 'start' | 'end'; ok?: boolean; detail?: string }
  | { type: 'permission'; id: string; tool: string; title: string; detail: string; risk: Risk }
  | { type: 'emote'; tag: string; intensity?: number }
  | { type: 'result'; ok: boolean; costUsd?: number; durationMs?: number; error?: string }
  | { type: 'session'; sessionId: string }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string }
  /** The assistant reads or changes the planner (to-dos, reminders); the UI answers. */
  | { type: 'planner-request'; reqId: string; op: PlannerOp; args: Record<string, unknown> };

export type PlannerOp = 'list' | 'add_todo' | 'complete_todo' | 'add_reminder';

export interface AgentConfig {
  /** Working folder for files and commands. */
  cwd: string;
  /** Character name and persona (markdown). */
  name: string;
  persona: string;
  /** Model id; empty = Claude Code's default. */
  model: string;
  /** Desktop input tools (click, type, keys) may be used (each still asks). */
  desktopControl: boolean;
  /** Claude Code session to continue, if any. */
  resume?: string;
}

/** UI -> sidecar. */
export type ToAgent =
  | { type: 'config'; config: AgentConfig }
  | { type: 'user'; text: string }
  | { type: 'interrupt' }
  | { type: 'permission-reply'; id: string; decision: 'once' | 'session' | 'deny' }
  /** Forget the conversation and start a new Claude Code session. */
  | { type: 'reset' }
  | { type: 'planner-result'; reqId: string; ok: boolean; result: string };
