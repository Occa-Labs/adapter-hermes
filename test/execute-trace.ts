// Phase 4 smoke: simulate a worker dispatcher invoking executeTrace.
// We're NOT going through pg-boss or the real worker process — just
// crafting an AdapterExecutionContext locally and asserting on the
// AdapterTraceResult shape. That isolates the adapter contract from
// any worker plumbing changes.

import { homedir } from "node:os";
import { join } from "node:path";
import { hermesAdapter } from "../src/index";
import type { AdapterTraceEvent } from "@occa/runtime-core";

const config = {
  sshHost: "hermes.occa.team",
  sshUser: "ubuntu",
  sshKeyPath: join(homedir(), ".ssh/occa-hermes-aws.pem"),
  model: "deepseek/deepseek-v4-flash:free",
  provider: "nous",
};

async function main() {
  const events: AdapterTraceEvent[] = [];
  const t0 = Date.now();

  const result = await hermesAdapter.executeTrace({
    payload: {
      traceId: "smoke-trace-1",
      agentId: "smoke-agent-1",
      companyId: "smoke-company-1",
      taskId: null,
      issueId: null,
      wakeReason: "phase-4 smoke test",
      wakeCommentId: null,
      approvalId: null,
      approvalStatus: null,
      issueIds: [],
      source: "on_demand",
      continuationAttempt: 0,
    },
    adapterConfig: config,
    runtimeEnv: {
      apiUrl: "http://localhost:3002",
      apiKey: "smoke-key",
      agentId: "smoke-agent-1",
      traceId: "smoke-trace-1",
    },
    signal: new AbortController().signal,
    onEvent: (evt) => {
      events.push(evt);
      if (evt.type === "chunk") {
        process.stdout.write(String(evt.payload?.text ?? ""));
      } else if (evt.type === "status" || evt.type === "error") {
        process.stderr.write(`[evt ${evt.type}] ${evt.message ?? ""}\n`);
      }
    },
    onLivenessHint: (state) => {
      console.log(`[liveness] ${state}`);
    },
    // Dispatcher pre-renders wake text and hands it via sessionParams.
    sessionParams: {
      wakeText:
        "You are running as a smoke test for OCCA's Hermes adapter. " +
        "Reply with: the string 'PHASE-4-OK', followed by today's day of the week. " +
        "Keep the whole reply under 15 words.",
    },
    skills: [],
  });

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n\n--- elapsed ${elapsed}s ---`);
  console.log(
    "result:",
    JSON.stringify(
      {
        outcome: result.outcome,
        livenessState: result.livenessState,
        sessionIdAfter: result.sessionIdAfter,
        error: result.error,
        replyPreview:
          result.resultJson && typeof result.resultJson === "object"
            ? String((result.resultJson as { reply?: string }).reply ?? "").slice(0, 200)
            : null,
      },
      null,
      2,
    ),
  );
  console.log(`events seen: ${events.length} (types: ${events.map((e) => e.type).join(",")})`);

  const reply =
    result.resultJson && typeof result.resultJson === "object"
      ? String((result.resultJson as { reply?: string }).reply ?? "")
      : "";
  const hit = /PHASE-4-OK/.test(reply);
  const ok = result.outcome === "succeeded" && hit;
  console.log(`\nPhase 4 marker check: ${hit ? "PASS" : "FAIL"} (outcome=${result.outcome})`);
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error("test crashed:", err);
  process.exit(2);
});
