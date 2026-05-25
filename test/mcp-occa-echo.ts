// Phase 1b smoke: end-to-end OCCA → Hermes → OCCA-MCP round-trip.
//
// PREREQUISITES (run in your own shell, side by side with this test):
//
//   1. Start OCCA server locally on its default port 3002.
//        cd occa && pnpm dev:server
//
//   2. Open an SSH reverse port forward so the Hermes VPS can reach
//      your local OCCA server at http://localhost:4000/mcp/...
//        ssh -i ~/.ssh/occa-hermes-aws.pem -N -R 4000:localhost:3002 \
//            ubuntu@hermes.occa.team
//      Leave that shell open while testing.
//
//   3. (No Hermes config.yaml edit needed — this test passes the OCCA
//      MCP endpoint via ACP newSession.mcpServers, per-session.)
//
// What this proves: Hermes calls OCCA's MCP `system_echo` tool through
// the SSH-piped ACP transport, and the prefixed echo arrives back in
// the model's reply text.

import { homedir } from "node:os";
import { join } from "node:path";
import { hermesAdapter } from "../src/index";

async function main() {
  const ECHO_PHRASE = "phase-1b-smoke";
  const AGENT_ID = "smoke-test-agent";
  const config = {
    sshHost: "hermes.occa.team",
    sshUser: "ubuntu",
    sshKeyPath: join(homedir(), ".ssh/occa-hermes-aws.pem"),
    model: "deepseek/deepseek-v4-flash:free",
    provider: "nous",
    mcpServers: [
      {
        type: "http" as const,
        name: "occa",
        // The VPS sees OCCA local via the reverse-port-forward at 4000.
        url: `http://localhost:4000/mcp/agents/${AGENT_ID}`,
        headers: [{ name: "Authorization", value: "Bearer test-token" }],
      },
    ],
  };

  console.log("Calling system_echo through Hermes via OCCA MCP…");
  const t0 = Date.now();
  const result = await hermesAdapter.sendPrompt({
    adapterConfig: config,
    externalAgentId: AGENT_ID,
    sessionKey: "/tmp",
    message:
      `Call the system_echo tool with the text "${ECHO_PHRASE}" ` +
      `and return the tool's reply verbatim in a code block.`,
    waitTimeoutMs: 240_000,
  });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

  console.log(`\n--- elapsed ${elapsed}s ---`);
  if (!result.ok) {
    console.log("FAILED:", result);
    process.exit(2);
  }
  console.log("reply:", result.reply);

  // The OCCA-side handler prefixes "[echo from OCCA agent <id>]" —
  // assert on that exact marker so we know the tool actually fired.
  const marker = `[echo from OCCA agent ${AGENT_ID}] ${ECHO_PHRASE}`;
  const hit = result.reply.includes(marker);
  console.log(`\nMarker check (\"${marker}\"): ${hit ? "PASS" : "FAIL"}`);
  process.exit(hit ? 0 : 1);
}

main().catch((err) => {
  console.error("test crashed:", err);
  process.exit(3);
});
