// sendPrompt: AgentAdapter contract method for the server's task
// dispatcher. Wraps oneShotPrompt with the contract's input/output shape.

import type {
  AdapterSendPromptInput,
  AdapterSendPromptResult,
} from "@occa/runtime-core";
import { parseConfig } from "./types";
import { oneShotPrompt } from "./acp-client";

export async function sendHermesPrompt(
  input: AdapterSendPromptInput,
): Promise<AdapterSendPromptResult> {
  const config = parseConfig(input.adapterConfig);
  if (!config) {
    return {
      ok: false,
      error: "config_invalid",
      reason: "sshHost, sshUser, sshKeyPath are required",
    };
  }

  const result = await oneShotPrompt({
    config,
    sessionKey: input.sessionKey,
    message: input.message,
    onChunk: input.onEvent
      ? (text) => input.onEvent!("chunk", { text })
      : undefined,
    timeoutMs: input.waitTimeoutMs,
  });

  if (!result.ok) {
    return { ok: false, error: result.error, reason: result.reason };
  }
  return { ok: true, reply: result.reply };
}
