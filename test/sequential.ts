// Phase 0 follow-up: two sequential sendPrompt calls. Each opens its
// own SSH + ACP session. Validates no leak between calls + chunk
// assembly under a longer response.

import { homedir } from "node:os";
import { join } from "node:path";
import { hermesAdapter } from "../src/index";

const config = {
  sshHost: "hermes.occa.team",
  sshUser: "ubuntu",
  sshKeyPath: join(homedir(), ".ssh/occa-hermes-aws.pem"),
  model: "deepseek/deepseek-v4-flash:free",
  provider: "nous",
};

async function callOnce(label: string, message: string) {
  console.log(`\n=== ${label} ===`);
  console.log(`prompt: ${message}`);
  const t0 = Date.now();
  const result = await hermesAdapter.sendPrompt({
    adapterConfig: config,
    externalAgentId: "test-agent",
    sessionKey: "/tmp",
    message,
    waitTimeoutMs: 180_000,
  });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  if (result.ok) {
    console.log(`reply (${elapsed}s, ${result.reply.length} chars):`);
    console.log(result.reply);
  } else {
    console.log(`FAILED (${elapsed}s):`, result);
  }
  return result;
}

async function main() {
  const r1 = await callOnce("Call 1 — short prompt", "Say hi in one short sentence.");
  const r2 = await callOnce(
    "Call 2 — longer prompt",
    "Write a 3-paragraph explanation of why TypeScript is preferred over plain JavaScript for large codebases. Use concrete examples.",
  );

  console.log("\n=== Summary ===");
  console.log(`Call 1: ${r1.ok ? "OK" : "FAIL"} ${r1.ok ? `(${r1.reply.length} chars)` : ""}`);
  console.log(`Call 2: ${r2.ok ? "OK" : "FAIL"} ${r2.ok ? `(${r2.reply.length} chars)` : ""}`);
  process.exit(r1.ok && r2.ok ? 0 : 1);
}

main().catch((err) => {
  console.error("test crashed:", err);
  process.exit(2);
});
