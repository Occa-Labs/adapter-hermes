// Spawns `ssh ... hermes acp` as a subprocess and drives it via the
// Agent Client Protocol JSON-RPC over stdio. Phase 0: a single one-shot
// prompt round-trip. Session lifecycle, streaming, and reconnects are
// intentionally simple here; harden in later phases.

import { spawn, type ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";
import {
  ClientSideConnection,
  ndJsonStream,
} from "@agentclientprotocol/sdk";
import type { HermesAdapterConfig } from "./types";

const DEFAULT_HERMES_PATH = "/home/ubuntu/.local/bin/hermes";
const DEFAULT_MODEL = "deepseek/deepseek-v4-flash:free";
const DEFAULT_PROVIDER = "nous";

export interface OneShotPromptInput {
  config: HermesAdapterConfig;
  /** OCCA session key — passed as ACP newSession.cwd for now (Hermes
   *  treats cwd as the agent workspace root). */
  sessionKey: string;
  message: string;
  /** Optional per-chunk callback for streaming. */
  onChunk?: (text: string) => void;
  /** Hard ceiling on the whole call. Default 120s. */
  timeoutMs?: number;
}

export interface OneShotPromptResult {
  ok: true;
  reply: string;
  sessionId: string;
}

export interface OneShotPromptError {
  ok: false;
  error: string;
  reason?: string;
}

export async function oneShotPrompt(
  input: OneShotPromptInput,
): Promise<OneShotPromptResult | OneShotPromptError> {
  const { config, sessionKey, message } = input;
  const timeoutMs = input.timeoutMs ?? 120_000;

  let proc: ChildProcess | null = null;
  let conn: ClientSideConnection | null = null;
  const replyChunks: string[] = [];

  const cleanup = () => {
    try {
      conn = null;
    } catch {
      /* noop */
    }
    if (proc && !proc.killed) {
      proc.kill("SIGTERM");
    }
  };

  try {
    proc = spawnHermes(config);

    proc.on("error", (err) => {
      replyChunks.push(`[spawn error: ${(err as Error).message}]`);
    });

    // Capture remote stderr to surface Hermes-side errors. Phase 0
    // debug aid; trim or log-route in later phases.
    proc.stderr?.on("data", (b: Buffer) => {
      process.stderr.write(`[hermes stderr] ${b.toString()}`);
    });

    proc.on("close", (code, signal) => {
      process.stderr.write(`[hermes acp exited: code=${code} signal=${signal}]\n`);
    });

    if (!proc.stdin || !proc.stdout) {
      throw new Error("subprocess stdio not piped");
    }

    const writable = Writable.toWeb(proc.stdin) as WritableStream<Uint8Array>;
    const readable = Readable.toWeb(proc.stdout) as ReadableStream<Uint8Array>;
    const stream = ndJsonStream(writable, readable);

    conn = new ClientSideConnection(
      // ACP SDK's `Client` type is stricter than the duck-typed surface
      // Hermes actually exercises in Phase 0. Cast through unknown so
      // strict tsconfigs downstream (apps/server, apps/worker) don't
      // trip on Phase-0 simplifications (auto-allow permissions, no FS
      // bridge). Tighten when we surface real permission flow.
      () => buildClient(replyChunks, input.onChunk) as unknown as never,
      stream,
    );

    // Initialize handshake. Protocol version 1 is the current stable.
    await withTimeout(
      conn.initialize({
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
      }),
      timeoutMs,
      "initialize",
    );

    const newSession = await withTimeout(
      conn.newSession({
        cwd: sessionKey,
        // ACP wire shape varies by SDK version; cast for now and tighten
        // once we lock against a specific ACP version.
        mcpServers: (config.mcpServers ?? []) as unknown as never[],
      }),
      timeoutMs,
      "newSession",
    );

    await withTimeout(
      conn.prompt({
        sessionId: newSession.sessionId,
        prompt: [{ type: "text", text: message }],
      }),
      timeoutMs,
      "prompt",
    );

    cleanup();
    return {
      ok: true,
      reply: replyChunks.join(""),
      sessionId: newSession.sessionId,
    };
  } catch (err) {
    cleanup();
    return {
      ok: false,
      error: "acp_call_failed",
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

function spawnHermes(config: HermesAdapterConfig): ChildProcess {
  const hermesBin = config.hermesPath ?? DEFAULT_HERMES_PATH;

  // Direct invocation, no bash wrapper. Model/provider come from the
  // VPS-side config.yaml (set during provision). Wrapping in `bash -lc`
  // caused stdin to close before ACP could read the initialize frame.
  return spawn(
    "ssh",
    [
      "-i",
      config.sshKeyPath,
      "-o",
      "StrictHostKeyChecking=accept-new",
      "-o",
      "ServerAliveInterval=15",
      `${config.sshUser}@${config.sshHost}`,
      "--",
      hermesBin,
      "acp",
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
}

function buildClient(
  replyChunks: string[],
  onChunk: ((text: string) => void) | undefined,
) {
  // Minimal Client implementation. We collect AgentMessageChunk text
  // into the reply buffer and auto-allow any permission request.
  return {
    async sessionUpdate(params: { update: unknown }) {
      const update = params.update as
        | { sessionUpdate?: string; content?: { type?: string; text?: string } }
        | undefined;
      if (!update) return;
      // ACP streams chunks via sessionUpdate kinds like
      // "agent_message_chunk". The content envelope carries text.
      if (
        update.sessionUpdate === "agent_message_chunk" &&
        update.content?.type === "text" &&
        typeof update.content.text === "string"
      ) {
        replyChunks.push(update.content.text);
        onChunk?.(update.content.text);
      }
    },
    async requestPermission() {
      return { outcome: { type: "selected", optionId: "allow" } };
    },
    async writeTextFile() {
      throw new Error("writeTextFile not supported in Phase 0 client");
    },
    async readTextFile() {
      throw new Error("readTextFile not supported in Phase 0 client");
    },
  };
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function shellQuote(s: string): string {
  // Conservative single-quote wrap; the inputs are config-controlled,
  // not user-controlled, so this is enough to survive bash -lc.
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
