// Phase 1a smoke test: verify MCP tool consumption works through the
// adapter's ACP transport. Hermes is configured with mcp-server-fetch
// on the VPS side; the adapter sends a prompt that forces a fetch call.
// If the reply mentions the literal <title> "Example Domain", we know
// the tool actually ran (LLM can't fabricate that).

import { homedir } from "node:os";
import { join } from "node:path";
import { hermesAdapter } from "../src/index";

async function main() {
  const config = {
    sshHost: "hermes.occa.team",
    sshUser: "ubuntu",
    sshKeyPath: join(homedir(), ".ssh/occa-hermes-aws.pem"),
    model: "deepseek/deepseek-v4-flash:free",
    provider: "nous",
  };

  console.log("Sending MCP fetch prompt via ACP…");
  const t0 = Date.now();
  const result = await hermesAdapter.sendPrompt({
    adapterConfig: config,
    externalAgentId: "test-agent",
    sessionKey: "/tmp",
    message:
      "Use the fetch tool to fetch https://example.com and report the exact <title> tag content. One short sentence.",
    waitTimeoutMs: 240_000,
  });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

  console.log(`\n--- elapsed ${elapsed}s ---`);
  if (result.ok) {
    console.log("reply:", result.reply);
    const hit = /Example Domain/i.test(result.reply);
    console.log(`\nTool-was-called check: ${hit ? "PASS (literal title found)" : "INCONCLUSIVE"}`);
    process.exit(hit ? 0 : 1);
  } else {
    console.log("FAILED:", result);
    process.exit(2);
  }
}

main().catch((err) => {
  console.error("test crashed:", err);
  process.exit(3);
});
