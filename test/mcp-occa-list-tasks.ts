// Phase 1c smoke: Hermes calls OCCA's `occa_list_tasks` MCP tool, which
// wraps the real `listTasksByCompany` repository against the local
// Postgres DB. Validates that an external runtime can read live OCCA
// state through the MCP server.
//
// Prereqs same as Phase 1b (mcp-occa-echo.ts):
//   1. OCCA server running locally on :3002
//   2. SSH reverse port forward 4000:localhost:3002 to hermes.occa.team

import { homedir } from "node:os";
import { join } from "node:path";
import { hermesAdapter } from "../src/index";

// Crypoch in local DB — has actual "News Cycle" tasks we can grep for.
const COMPANY_ID = "6b3855cb-d0a9-45fc-8e18-8fada01272f3";
const AGENT_ID = "smoke-test-agent";

async function main() {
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
        url: `http://localhost:4000/mcp/agents/${AGENT_ID}`,
        headers: [{ name: "Authorization", value: "Bearer test-token" }],
      },
    ],
  };

  console.log("Calling occa_list_tasks through Hermes via OCCA MCP…");
  const t0 = Date.now();
  const result = await hermesAdapter.sendPrompt({
    adapterConfig: config,
    externalAgentId: AGENT_ID,
    sessionKey: "/tmp",
    message:
      `Use the occa_list_tasks tool with companyId="${COMPANY_ID}" and limit=3. ` +
      `Then summarize: how many tasks total, what are their titles, what status are they in. ` +
      `Keep the summary under 80 words.`,
    waitTimeoutMs: 240_000,
  });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

  console.log(`\n--- elapsed ${elapsed}s ---`);
  if (!result.ok) {
    console.log("FAILED:", result);
    process.exit(2);
  }
  console.log("reply:\n", result.reply);

  // The real task titles are all "News Cycle" — if the model fetched
  // real data via the tool, that string must appear. If it doesn't,
  // the tool either wasn't called or returned empty/different data.
  const hit = /News Cycle/i.test(result.reply);
  console.log(`\nReal-data check ("News Cycle" appears): ${hit ? "PASS" : "FAIL"}`);
  process.exit(hit ? 0 : 1);
}

main().catch((err) => {
  console.error("test crashed:", err);
  process.exit(3);
});
