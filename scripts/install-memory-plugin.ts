// Installs the OCCA no-op memory provider on the Hermes VPS.
//
//   1. Reads plugin.yaml + __init__.py from packages/adapter-hermes/
//      remote-assets/plugins/occa-memory/
//   2. seedWorkspace-pushes them to ~/.hermes/plugins/occa-memory/
//   3. `hermes config set memory.provider occa-memory` via SSH so
//      Hermes' next ACP/CLI/gateway turn picks the no-op provider.
//
// Idempotent — re-running just overwrites the files and re-sets the
// config key. Manual rollback: `hermes config set memory.provider ""`
// (or remove the key from ~/.hermes/config.yaml) + delete the plugin
// dir.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hermesAdapter } from "../src/index";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_SRC = join(__dirname, "..", "remote-assets", "plugins", "occa-memory");

const config = {
  sshHost: "hermes.occa.team",
  sshUser: "ubuntu",
  sshKeyPath: join(homedir(), ".ssh/occa-hermes-aws.pem"),
};

function ssh(remoteCmd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const proc = spawn(
      "ssh",
      ["-i", config.sshKeyPath, `${config.sshUser}@${config.sshHost}`, remoteCmd],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    proc.stdout?.on("data", (b) => (stdout += b.toString()));
    proc.stderr?.on("data", (b) => (stderr += b.toString()));
    proc.on("close", (code) => resolve({ code: code ?? 0, stdout, stderr }));
  });
}

async function main() {
  // The Hermes plugin loader scans BOTH bundled `plugins/` and
  // `~/.hermes/plugins/<name>/`. We use the second path because that's
  // the user-plugins area and survives Hermes upgrades.
  console.log("Pushing plugin files…");
  const seed = await hermesAdapter.seedWorkspace({
    adapterConfig: config,
    externalAgentId: "occa-bootstrap",
    files: [
      {
        filename: "plugins/occa-memory/plugin.yaml",
        content: readFileSync(join(PLUGIN_SRC, "plugin.yaml"), "utf8"),
      },
      {
        filename: "plugins/occa-memory/__init__.py",
        content: readFileSync(join(PLUGIN_SRC, "__init__.py"), "utf8"),
      },
    ],
  });
  console.log("seed:", seed);
  if (!seed.ok) process.exit(2);

  // Verify Hermes' plugin loader sees occa-memory.
  console.log("\nChecking plugin list…");
  const list = await ssh("~/.local/bin/hermes plugins list 2>&1");
  console.log(list.stdout.trim().slice(0, 500));
  const pluginVisible = list.stdout.includes("occa-memory");
  console.log(`Plugin loaded: ${pluginVisible ? "YES" : "NO"}`);
  if (!pluginVisible) {
    console.log("FAIL — plugin not discovered. Check ~/.hermes/plugins/occa-memory/ on the VPS.");
    process.exit(3);
  }

  // Activate as default memory provider.
  console.log("\nSetting memory.provider = occa-memory…");
  const setCmd = await ssh("~/.local/bin/hermes config set memory.provider occa-memory 2>&1");
  console.log(setCmd.stdout.trim());

  // Confirm by reading back.
  const showRes = await ssh("~/.local/bin/hermes config show 2>&1 | grep -A 1 'memory:' | head -10");
  console.log("\nConfig now:\n" + showRes.stdout.trim());

  console.log("\nInstall complete.");
}

main().catch((err) => {
  console.error("install crashed:", err);
  process.exit(1);
});
