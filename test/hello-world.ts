// Phase 0 hello world: spawn `ssh ... hermes acp` on the EC2 VPS and
// drive it via ACP to get one prompt → reply round-trip.
//
// Run from the adapter-hermes package root:
//   pnpm -F @occa/adapter-hermes exec tsx test/hello-world.ts
// or from repo root:
//   pnpm exec tsx packages/adapter-hermes/test/hello-world.ts

import { homedir } from "node:os";
import { join } from "node:path";
import { hermesAdapter } from "../src/index";

async function main() {
  const config = {
    sshHost: "hermes.occa.team",
    sshUser: "ubuntu",
    sshKeyPath: join(homedir(), ".ssh/occa-hermes-aws.pem"),
    // Phase 0 free model on Nous Portal.
    model: "deepseek/deepseek-v4-flash:free",
    provider: "nous",
  };

  console.log("Probing connection…");
  const probe = await hermesAdapter.probeConnection(config);
  console.log("probe:", probe);
  if (!probe.ok) {
    process.exit(1);
  }

  console.log("Sending prompt…");
  const result = await hermesAdapter.sendPrompt({
    adapterConfig: config,
    externalAgentId: "test-agent",
    sessionKey: "/tmp",
    message: "Say hello in exactly 5 words.",
    onEvent: (stream, data) => {
      if (stream === "chunk") {
        process.stdout.write(String((data as { text?: string }).text ?? ""));
      }
    },
    waitTimeoutMs: 120_000,
  });
  console.log("\n---");
  console.log("result:", result);
}

main().catch((err) => {
  console.error("test failed:", err);
  process.exit(1);
});
