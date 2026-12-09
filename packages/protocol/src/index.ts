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
  /** A permission card was answered some other way (her voice): mark it in every window. */
  | { type: 'permission-answered'; id: string; decision: 'once' | 'session' | 'deny' }
  | { type: 'emote'; tag: string; intensity?: number }
  | { type: 'result'; ok: boolean; costUsd?: number; durationMs?: number; error?: string }
  | { type: 'session'; sessionId: string }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string }
  /** The assistant reads or changes the planner (to-dos, reminders); the UI answers. */
  | { type: 'planner-request'; reqId: string; op: PlannerOp; args: Record<string, unknown> }
  /** The assistant moves her (emotion, action, mode); the UI does it and answers. */
  | { type: 'avatar-request'; reqId: string; op: AvatarOp; args: Record<string, unknown> }
  | ToUiVoice
  | { type: 'sessions'; items: SessionItem[] }
  /** The earlier messages of a session, for the panel (oldest first). */
  | { type: 'history'; sessionId: string; items: HistoryItem[] }
  /** A routine (scheduled job) started / finished; `text` is her short report. */
  | { type: 'job-started'; id: string }
  | { type: 'job-result'; id: string; ok: boolean; text: string; durationMs?: number; costUsd?: number }
  /** Files in the project folder matching an @-mention (paths relative to `cwd`). */
  | { type: 'files'; query: string; items: string[] };

export type PlannerOp = 'list' | 'add_todo' | 'complete_todo' | 'add_reminder' | 'list_jobs' | 'add_job' | 'remove_job' | 'run_job';
/** The assistant moving her own body: see packages/agent/src/avatar.ts. */
export type AvatarOp = 'state' | 'emote' | 'action' | 'mode';

// ---- voice ------------------------------------------------------------------------
export type VoiceState =
  | 'off'
  | 'downloading'
  | 'loading'
  /** Mic closed, ready. */
  | 'idle'
  /** Mic open, waiting for the wake word. */
  | 'wake'
  /** Waiting for you to speak (after the wake word, Talk, or her answer in a conversation). */
  | 'listening'
  /** You are speaking right now. */
  | 'hearing'
  | 'transcribing'
  /** Your request is with the assistant; she will answer out loud. */
  | 'replying'
  | 'speaking'
  | 'error';

export interface VoiceConfig {
  enabled: boolean;
  /** Listen all the time for "Hey <name>". */
  wakeWord: boolean;
  /** After she answers, keep listening so you can just reply (and talk over her to interrupt). */
  conversation: boolean;
  /** Also read answers to typed messages aloud. */
  speakReplies: boolean;
  /** Kokoro speaker id. */
  voice: number;
  /** 0.7 .. 1.4 */
  speed: number;
  /** Names that wake her ("Hey Nyx"). */
  names: string[];
  /**
   * Mic switch off: the microphone stays closed (no wake word, no listening after her
   * answers). Only an explicit Talk (button, T key, menu) opens it, for that one request.
   */
  muted?: boolean;
}

// ---- sessions (Continue) ---------------------------------------------------------------
export interface SessionItem {
  id: string;
  title: string;
  /** Project folder. */
  cwd: string;
  /** ms since epoch. */
  updated: number;
  branch?: string;
  /** Started in Eyecandy (others are Claude Code sessions from elsewhere, e.g. a terminal). */
  eyecandy: boolean;
}

export interface HistoryItem {
  role: 'user' | 'assistant' | 'tool';
  text: string;
  /** User messages that were spoken. */
  voice?: boolean;
}

export type ToUiVoice =
  /** `mic`: the microphone is open (the UI must show it). */
  | { type: 'voice-state'; state: VoiceState; mic: boolean; detail?: string; progress?: number }
  /** What she heard you say (and sent to the assistant). */
  | { type: 'heard'; text: string; toAssistant: boolean }
  /** One spoken sentence: 16-bit mono WAV, base64, including the pause after it. */
  | { type: 'speech'; utterance: string; seq: number; wav: string; text: string }
  /** Stop playing at once (you interrupted her). */
  | { type: 'speech-stop' };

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
  /** Her brain: Claude Code login (default), an Anthropic API key, or an Anthropic-compatible endpoint. */
  provider?: 'claude' | 'anthropic' | 'custom';
  /** Endpoint for 'custom' (Ollama: http://localhost:11434, LM Studio: http://localhost:1234). */
  baseUrl?: string;
  /** Added by the shell from secrets.json; never set by a window. */
  apiKey?: string;
  /** The profile's extra instructions. */
  systemPrompt?: string;
  /** Profile name (for her to know which setup she is in). */
  profile?: string;
  /** Gateway headers ("Name: value" per line); added by the shell from secrets.json. */
  headers?: string;
  /** Connectors: extra MCP servers (env / headers added by the shell from secrets.json). */
  mcpServers?: McpServerConfig[];
  /** Built-in tool sets that are on. */
  tools?: { desktop: boolean; planner: boolean; avatar: boolean; memory: boolean; web: boolean };
  /** What she may do without asking. */
  access?: { commands: Policy; edits: Policy; web: Policy; screen: Policy; desktop: Policy };
}

export type Policy = 'ask' | 'allow' | 'never';

export interface McpServerConfig {
  id: string;
  name: string;
  kind: 'stdio' | 'http' | 'sse';
  command: string;
  args: string[];
  url: string;
  policy: Policy;
  env?: Record<string, string>;
  headers?: Record<string, string>;
}

/** UI -> sidecar. */
export type ToAgent =
  | { type: 'config'; config: AgentConfig }
  | { type: 'user'; text: string }
  | { type: 'interrupt' }
  | { type: 'permission-reply'; id: string; decision: 'once' | 'session' | 'deny' }
  /** Forget the conversation and start a new Claude Code session. */
  | { type: 'reset' }
  | { type: 'planner-result'; reqId: string; ok: boolean; result: string }
  | { type: 'avatar-result'; reqId: string; ok: boolean; result: string }
  /** She starts a conversation herself (if she has something worth saying). */
  | { type: 'self' }
  /** What is going on around her (mode, music...), added to each message for the assistant. */
  | { type: 'context'; data: Record<string, string> }
  | { type: 'voice-config'; config: VoiceConfig }
  /** Recent sessions to continue. */
  | { type: 'sessions' }
  /** The messages of a session so far. */
  | { type: 'history'; sessionId: string }
  /** Push-to-talk: listen for what you say. */
  | { type: 'talk' }
  /** Stop talking and end the conversation. */
  | { type: 'stop-speaking' }
  /** Say this (reminders, greetings, voice preview); not sent to the assistant. */
  | { type: 'say'; text: string; voice?: number }
  /** A window that just opened (the chat window) asks for the current status and open permission cards. */
  | { type: 'status-query' }
  /**
   * Run a routine now, in a session of its own (not the conversation). Nobody is there to
   * approve tools: anything that would ask is refused. The shell adds secrets to `config`.
   */
  | { type: 'job'; id: string; name: string; prompt: string; config: AgentConfig }
  /** @-mentions: files in `cwd` whose path matches `query` (answered with `files`). */
  | { type: 'files'; query: string; cwd: string };
