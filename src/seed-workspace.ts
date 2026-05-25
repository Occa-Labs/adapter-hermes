// seedWorkspace: write per-agent files into the Hermes profile on the
// VPS. Phase 2 use case is skill provisioning — OCCA loads SKILL.md
// from occa-skills/ and pushes them so Hermes' skill loader picks them
// up at next ACP session start.
//
// Transport: pipe file content through SSH stdin to `cat > path`. No
// rsync/scp dependency; works with the same SSH key the rest of the
// adapter already uses.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import type {
  AdapterSeedInput,
  AdapterSeedResult,
} from "@occa/runtime-core";
import { parseConfig, type HermesAdapterConfig } from "./types";

/** Where written files land on the VPS. Filenames are interpreted as
 *  paths under the Hermes profile root, e.g. "skills/use-tools/SKILL.md"
 *  → /home/ubuntu/.hermes/skills/use-tools/SKILL.md,
 *    "plugins/occa-memory/__init__.py"
 *  → /home/ubuntu/.hermes/plugins/occa-memory/__init__.py. */
const HERMES_HOME = "/home/ubuntu/.hermes";

export async function seedHermesWorkspace(
  input: AdapterSeedInput,
): Promise<AdapterSeedResult> {
  const config = parseConfig(input.adapterConfig);
  if (!config) {
    return {
      ok: false,
      error: "config_invalid",
      reason: "sshHost, sshUser, sshKeyPath are required",
    };
  }

  // Reject any traversal-y filenames before they reach the remote
  // shell. Filenames are caller-controlled (OCCA worker), but the
  // worker is trusted; the check just prevents accidents.
  for (const f of input.files) {
    if (
      f.filename.length === 0 ||
      f.filename.includes("..") ||
      f.filename.startsWith("/") ||
      /[\x00-\x1f]/.test(f.filename)
    ) {
      return {
        ok: false,
        error: "invalid_filename",
        reason: `rejected: ${JSON.stringify(f.filename)}`,
      };
    }
  }

  let pushed = 0;
  for (const file of input.files) {
    const target = path.posix.join(HERMES_HOME, file.filename);
    const dir = path.posix.dirname(target);
    const res = await writeOneFile(config, target, dir, file.content);
    if (!res.ok) return res;
    pushed++;
  }
  return { ok: true, pushed };
}

function writeOneFile(
  config: HermesAdapterConfig,
  target: string,
  dir: string,
  content: string,
): Promise<AdapterSeedResult> {
  return new Promise((resolve) => {
    // Pipe the whole bash script (mkdir + cat-with-heredoc) into
    // `bash` over stdin. Avoids `bash -c "..."` quoting problems: SSH
    // joins argv with spaces and the remote login shell re-parses the
    // quotes, stripping inner single quotes before bash even sees them.
    // The heredoc marker is a random nonce so file content can contain
    // arbitrary characters (the marker itself is what the marker can't
    // contain — and it's 16 hex chars, collision is implausible).
    const marker = `__OCCA_EOF_${randomBytes(8).toString("hex")}__`;
    // Heredoc captures everything up to (but not including) the marker
    // line. Content must end with a newline so the marker starts at
    // column 0; if it doesn't, we add one (the cost is the file gaining
    // a trailing newline relative to the source, which is benign for
    // text files like SKILL.md and rejected by Hermes' loader anyway
    // if missing).
    const normalized = content.endsWith("\n") ? content : content + "\n";
    const script =
      `set -e\n` +
      `mkdir -p ${shQuote(dir)}\n` +
      `cat > ${shQuote(target)} <<'${marker}'\n` +
      normalized +
      marker +
      "\n";

    const proc = spawn(
      "ssh",
      [
        "-i",
        config.sshKeyPath,
        "-o",
        "StrictHostKeyChecking=accept-new",
        `${config.sshUser}@${config.sshHost}`,
        "--",
        "bash",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );

    let stderr = "";
    proc.stderr?.on("data", (b: Buffer) => {
      stderr += b.toString();
    });

    proc.on("error", (err) => {
      resolve({
        ok: false,
        error: "ssh_spawn_failed",
        reason: err.message,
      });
    });

    proc.on("close", (code) => {
      if (code === 0) resolve({ ok: true, pushed: 1 });
      else
        resolve({
          ok: false,
          error: "ssh_write_failed",
          reason: `exit=${code} stderr=${stderr.trim().slice(0, 300)}`,
        });
    });

    proc.stdin?.write(script);
    proc.stdin?.end();
  });
}

/** Wrap a string in single quotes for bash, escaping embedded `'`. */
function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
