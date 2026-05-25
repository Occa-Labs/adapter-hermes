// @occa/adapter-hermes — Hermes Agent runtime adapter
//
// Drives a remote `hermes acp` subprocess over SSH and pipes ACP
// JSON-RPC through stdio. Hermes/Nous Portal-specific terms (ACP, SSH
// transport, Nous OAuth) stay in this package — they must not leak
// into apps/server, apps/worker, or packages/shared.

import type {
  AgentAdapter,
  AdapterDeprovisionInput,
  AdapterProvisionInput,
  AdapterProvisionResult,
  AdapterResetSessionInput,
  AdapterResetSessionResult,
  AdapterSeedInput,
  AdapterSeedResult,
  AdapterSendPromptInput,
  AdapterSendPromptResult,
  AdapterTraceResult,
  AdapterExecutionContext,
  PrepareCredentialsResult,
  ProbeResult,
} from "@occa/runtime-core";

import { probeHermes } from "./probe";
import { sendHermesPrompt } from "./chat";
import { seedHermesWorkspace } from "./seed-workspace";
import { executeHermesTrace } from "./execute";

export type { HermesAdapterConfig } from "./types";
export { oneShotPrompt } from "./acp-client";
export { probeHermes } from "./probe";
export { seedHermesWorkspace } from "./seed-workspace";
export { executeHermesTrace } from "./execute";

export const hermesAdapter: AgentAdapter = {
  type: "hermes",

  async probeConnection(config): Promise<ProbeResult> {
    const c = config as Record<string, unknown>;
    if (
      typeof c.sshHost !== "string" ||
      typeof c.sshUser !== "string" ||
      typeof c.sshKeyPath !== "string"
    ) {
      return { ok: false, latencyMs: 0, error: "config_invalid" };
    }
    return probeHermes({
      sshHost: c.sshHost,
      sshUser: c.sshUser,
      sshKeyPath: c.sshKeyPath,
      hermesPath: typeof c.hermesPath === "string" ? c.hermesPath : undefined,
    });
  },

  async prepareCredentials(): Promise<PrepareCredentialsResult> {
    // Phase 0: Nous OAuth is driven manually via `hermes auth add nous`
    // on the VPS. Per-agent credential minting (e.g. minting agent keys
    // via Nous Portal) lands in Phase 4.
    return { ok: true, configPatch: {} };
  },

  async provision(input: AdapterProvisionInput): Promise<AdapterProvisionResult> {
    // Phase 0: a single VPS hosts one Hermes profile, no per-agent
    // HERMES_HOME yet. We treat the desired id as the externalAgentId.
    return {
      ok: true,
      externalAgentId: input.desiredExternalId,
      workspacePath: input.workspacePath,
      configPatch: {},
    };
  },

  async deprovision(_input: AdapterDeprovisionInput): Promise<void> {
    // Phase 0: nothing to delete on the remote side.
  },

  async seedWorkspace(input: AdapterSeedInput): Promise<AdapterSeedResult> {
    return seedHermesWorkspace(input);
  },

  async sendPrompt(
    input: AdapterSendPromptInput,
  ): Promise<AdapterSendPromptResult> {
    return sendHermesPrompt(input);
  },

  async executeTrace(ctx: AdapterExecutionContext): Promise<AdapterTraceResult> {
    return executeHermesTrace(ctx);
  },

  async resetSession(
    _input: AdapterResetSessionInput,
  ): Promise<AdapterResetSessionResult> {
    // Phase 0: session state lives in Hermes' SQLite per profile. We
    // don't expose a clean reset hook yet; treat as no-op.
    return { ok: true };
  },
};
