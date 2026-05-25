// executeTrace: AgentAdapter method for the worker dispatcher's full
// wake/trace cycle (cron, continuation, on-demand wake, etc.). Distinct
// from sendPrompt (single-turn HTTP path) — executeTrace is what the
// background worker calls.
//
// Phase 4 minimal: render wake text → drive one ACP conversation turn
// → return success/failure. Continuations, action-block parsing
// ([[OCCA:DELEGATE]] / [[OCCA:BLOCK]] / [[OCCA:FINISH]]), usage
// reporting, and liveness state classification are deferred to a
// later iteration; the dispatcher treats a single-turn reply as a
// completed trace for now.

import type {
  AdapterExecutionContext,
  AdapterTraceResult,
} from "@occa/runtime-core";
import { parseConfig } from "./types";
import { oneShotPrompt } from "./acp-client";

export async function executeHermesTrace(
  ctx: AdapterExecutionContext,
): Promise<AdapterTraceResult> {
  const config = parseConfig(ctx.adapterConfig);
  if (!config) {
    return failed(
      "config_invalid",
      "sshHost, sshUser, sshKeyPath are required",
    );
  }

  // The dispatcher renders agent-aware wake text (buildWakeText from
  // runtime-core) and passes it via sessionParams.wakeText. Adapter
  // stays agent-agnostic — it just executes whatever text it's given.
  // If the dispatcher omits it (manual smoke tests), fall back to a
  // generic preamble derived from the payload.
  const params = ctx.sessionParams ?? {};
  const wakeText =
    typeof params.wakeText === "string"
      ? params.wakeText
      : buildFallbackWake(ctx);

  // Surface a status event so the dispatcher can timestamp "adapter
  // started". The worker hits this when the trace transitions to
  // in-flight on the gateway side.
  ctx.onEvent({ type: "status", message: "hermes_acp_starting" });

  // OCCA's session key convention so multi-turn continuations later
  // can pick up the same ACP session.
  const sessionKey = `agent:${ctx.payload.agentId}:trace:${ctx.payload.traceId}`;

  const result = await oneShotPrompt({
    config,
    sessionKey,
    message: wakeText,
    onChunk: (text) => {
      ctx.onEvent({
        type: "chunk",
        stream: "stdout",
        payload: { text },
      });
    },
    // The worker-side timeout. Match the AbortSignal lifetime — Phase 4
    // doesn't wire AbortController cancellation into oneShotPrompt yet
    // (the existing SSH subprocess would need to be SIGTERM'd). Track
    // as Phase 4b follow-up.
    timeoutMs: 300_000,
  });

  if (!result.ok) {
    ctx.onEvent({
      type: "error",
      message: result.reason ?? result.error,
    });
    return failed(result.error, result.reason ?? "no detail");
  }

  return {
    outcome: "succeeded",
    livenessState: "normal",
    usage: null, // TODO Phase 4b: surface tokens via ACP UsageUpdate.
    error: null,
    sessionIdAfter: result.sessionId,
    resultJson: { reply: result.reply },
  };
}

function failed(code: string, message: string): AdapterTraceResult {
  return {
    outcome: "failed",
    livenessState: null,
    usage: null,
    error: { code, message },
    sessionIdAfter: null,
    resultJson: null,
  };
}

function buildFallbackWake(ctx: AdapterExecutionContext): string {
  const p = ctx.payload;
  const lines: string[] = [
    `Hello. You have been woken up (source: ${p.source}).`,
  ];
  if (p.wakeReason) lines.push(`Wake reason: ${p.wakeReason}`);
  if (p.taskId) lines.push(`Task id: ${p.taskId}`);
  if (p.continuationAttempt > 0) {
    lines.push(
      `This is continuation attempt ${p.continuationAttempt}. Make a concrete action this turn.`,
    );
  }
  return lines.join("\n");
}
