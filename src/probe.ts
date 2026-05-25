// probeConnection: cheap liveness check that the SSH path works and the
// hermes binary on the remote responds. We do NOT spin up the ACP server
// here — that's heavier and only worth doing for actual prompts.

import { spawn } from "node:child_process";
import type { ProbeResult } from "@occa/runtime-core";
import type { HermesAdapterConfig } from "./types";

const DEFAULT_HERMES_PATH = "/home/ubuntu/.local/bin/hermes";

export async function probeHermes(config: HermesAdapterConfig): Promise<ProbeResult> {
  const start = Date.now();
  const hermesBin = config.hermesPath ?? DEFAULT_HERMES_PATH;

  return new Promise<ProbeResult>((resolve) => {
    const proc = spawn(
      "ssh",
      [
        "-i",
        config.sshKeyPath,
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "ConnectTimeout=10",
        `${config.sshUser}@${config.sshHost}`,
        "--",
        hermesBin,
        "--version",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    let stdout = "";
    let stderr = "";
    proc.stdout?.on("data", (b) => {
      stdout += b.toString();
    });
    proc.stderr?.on("data", (b) => {
      stderr += b.toString();
    });

    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      resolve({
        ok: false,
        latencyMs: Date.now() - start,
        error: "probe_timeout",
      });
    }, 15_000);

    proc.on("close", (code) => {
      clearTimeout(timer);
      const latencyMs = Date.now() - start;
      if (code === 0) {
        const versionLine = stdout.split("\n").find((l) => l.startsWith("Hermes Agent"));
        resolve({
          ok: true,
          latencyMs,
          info: { version: versionLine ?? stdout.trim() },
        });
      } else {
        resolve({
          ok: false,
          latencyMs,
          error: "probe_failed",
          info: { exitCode: code, stderr: stderr.trim().slice(0, 500) },
        });
      }
    });

    proc.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        latencyMs: Date.now() - start,
        error: "ssh_spawn_failed",
        info: { message: err.message },
      });
    });
  });
}
