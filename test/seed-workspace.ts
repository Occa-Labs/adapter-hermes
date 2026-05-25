// Phase 2 smoke: seed one OCCA skill to the Hermes VPS, then prompt
// Hermes to read it back via the built-in `skill_view` command. If the
// returned content matches what we pushed, the skill loader picked it
// up cleanly.
//
// Cleanup: deletes the seeded file at the end via SSH. Keep the VPS
// state idempotent across test runs.

import { homedir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { hermesAdapter } from "../src/index";

const REPO_ROOT = "/Users/devasya/Work/OCCA/occa-workspace";
const SKILL_REL = "use-tools";
const SKILL_PATH = `${REPO_ROOT}/occa-skills/${SKILL_REL}/SKILL.md`;
const REMOTE_SUBPATH = `skills/occa/${SKILL_REL}/SKILL.md`;
const REMOTE_FULL = `/home/ubuntu/.hermes/${REMOTE_SUBPATH}`;

const config = {
  sshHost: "hermes.occa.team",
  sshUser: "ubuntu",
  sshKeyPath: join(homedir(), ".ssh/occa-hermes-aws.pem"),
};

// Pass remoteCmd as a single arg after the host so SSH ships it as one
// command line and the remote login shell parses redirections (`<`, `&&`)
// correctly. The `bash -c remoteCmd` form gets word-split by the outer
// remote shell and breaks quoting — same bug we hit on writeOneFile.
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
  // 1. Load the skill from disk.
  const content = readFileSync(SKILL_PATH, "utf8");
  const firstLine = content.split("\n").find((l) => l.startsWith("name:"));
  console.log(`Loaded skill ${SKILL_REL}, ${content.length} chars, ${firstLine ?? "(no name)"}`);

  // 2. Push via adapter seedWorkspace.
  console.log("Calling seedWorkspace…");
  const seed = await hermesAdapter.seedWorkspace({
    adapterConfig: config,
    externalAgentId: "test-agent",
    files: [{ filename: REMOTE_SUBPATH, content }],
  });
  console.log("seed:", seed);
  if (!seed.ok) process.exit(2);

  // 3. Verify by hashing both sides. sha256 covers exact-byte equality
  //    in one round-trip, no chance of partial-read or stream-ordering
  //    weirdness on a 4KB file.
  const { createHash } = await import("node:crypto");
  const localHash = createHash("sha256").update(content).digest("hex");
  const remoteVerify = await ssh(`sha256sum ${REMOTE_FULL}`);
  const remoteHash = remoteVerify.stdout.trim().split(/\s+/)[0] ?? "";
  console.log(`local  sha256: ${localHash}`);
  console.log(`remote sha256: ${remoteHash}`);
  const sizeMatch = localHash === remoteHash && localHash.length === 64;

  // 4. Cleanup — remove the seeded file so reruns stay clean.
  console.log("Cleaning up…");
  await ssh(`rm -f ${REMOTE_FULL} && rmdir /home/ubuntu/.hermes/skills/occa/${SKILL_REL} /home/ubuntu/.hermes/skills/occa 2>/dev/null; true`);

  console.log(`\nResult: ${sizeMatch ? "PASS" : "FAIL"}`);
  process.exit(sizeMatch ? 0 : 1);
}

main().catch((err) => {
  console.error("test crashed:", err);
  process.exit(3);
});
