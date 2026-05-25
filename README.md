# @occa/adapter-hermes

OCCA runtime adapter for [Hermes Agent](https://github.com/NousResearch/hermes-agent) by Nous Research.

Drives a remote `hermes acp` subprocess over SSH and pipes the Agent Client Protocol (ACP) through stdio, so an OCCA-managed agent identity executes turns inside a self-hosted Hermes instance while OCCA keeps ownership of context, memory, and orchestration.

This is the second adapter in OCCA's BYORT (Bring Your Own Runtime) line, alongside [`@occa/adapter-openclaw`](../adapter-openclaw/README.md). It closes the runtime side of whitepaper §14.1's "two live adapters before Phase 2" gate.

## Architecture

```
OCCA dispatcher (server or worker)
  -> adapter.sendPrompt / executeTrace
       -> ssh -i KEY user@hermes-host -- hermes acp
            -> Hermes ACP server (stdio JSON-RPC, protocol v1)
                 -> Hermes conversation loop
                      -> Nous Portal inference API (or any provider)
                      -> MCP servers (including OCCA's own, if configured)
                 -> sessionUpdate notifications streamed back
       <- AdapterTraceResult / AdapterSendPromptResult
```

Hermes-specific concepts (ACP, SSH-pipe transport, Nous Portal OAuth, HERMES_HOME profiles, the no-op memory plugin) are confined to this package. OCCA's server and worker call the adapter only through the `AgentAdapter` contract from [`@occa/runtime-core`](../runtime-core).

## Install

```sh
pnpm add @occa/adapter-hermes
```

Workspace-internal in the OCCA monorepo:

```jsonc
// package.json
{
  "dependencies": {
    "@occa/adapter-hermes": "workspace:*",
  },
}
```

## Quick start

```ts
import { hermesAdapter } from "@occa/adapter-hermes";

const config = {
  sshHost: "hermes.example.com",
  sshUser: "ubuntu",
  sshKeyPath: "/home/operator/.ssh/hermes-aws.pem",
  model: "deepseek/deepseek-v4-flash:free",
  provider: "nous",
  mcpServers: [
    {
      type: "http" as const,
      name: "occa",
      url: "https://api.occaai.com/mcp/agents/agent-123",
      headers: [{ name: "Authorization", value: "Bearer <per-trace-key>" }],
    },
  ],
};

const result = await hermesAdapter.sendPrompt({
  adapterConfig: config,
  externalAgentId: "agent-123",
  sessionKey: "agent:123:trace:abc",
  message: "List my open tasks and pick the highest-priority one.",
});

if (result.ok) console.log(result.reply);
```

## Configuration shape

```ts
interface HermesAdapterConfig {
  sshHost: string; // hostname or IP of the Hermes VPS
  sshUser: string; // SSH user (typically "ubuntu")
  sshKeyPath: string; // absolute path to SSH private key on the OCCA host
  hermesPath?: string; // path to hermes binary on the VPS (default: ~/.local/bin/hermes)
  model?: string; // LLM model id (default: read from VPS-side config.yaml)
  provider?: string; // Hermes inference provider (default: "nous")
  mcpServers?: Array<{
    // optional per-session MCP server bindings
    type: "http";
    name: string;
    url: string;
    headers?: Array<{ name: string; value: string }>;
  }>;
}
```

## AgentAdapter methods

| Method               | Status      | Notes                                                                                                                                                                                                                                                                                     |
| -------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `probeConnection`    | implemented | `ssh hermes --version` round-trip. Returns latency + version info.                                                                                                                                                                                                                        |
| `prepareCredentials` | minimal     | Returns empty patch. Per-agent key minting via Nous Portal lands in a later phase.                                                                                                                                                                                                        |
| `provision`          | minimal     | Returns the requested externalAgentId verbatim. Per-agent HERMES_HOME isolation is a later phase.                                                                                                                                                                                         |
| `deprovision`        | no-op       | Phase-0: a single shared VPS profile.                                                                                                                                                                                                                                                     |
| `seedWorkspace`      | implemented | Writes files under `~/.hermes` via SSH stdin to `bash` (mkdir + cat-from-heredoc). Byte-perfect (sha256 round-trip verified). Supports any subpath: `skills/`, `plugins/`, etc.                                                                                                           |
| `sendPrompt`         | implemented | One ACP session per call. Spawns `ssh ... hermes acp`, drives via `@agentclientprotocol/sdk` `ClientSideConnection`. Streams `agent_message_chunk` content into a reply buffer.                                                                                                           |
| `executeTrace`       | minimal     | Same one-shot ACP turn as sendPrompt, returns the `AdapterTraceResult` shape. Wake text is rendered by the dispatcher and passed via `sessionParams.wakeText`. Action-block parsing (`[[OCCA:DELEGATE]]` etc.), continuations, and AbortSignal-to-SSH wiring are scoped to a later phase. |
| `resetSession`       | no-op       | Phase-0 sessions live inside a single Hermes process.                                                                                                                                                                                                                                     |

## Memory neutralization

OCCA renders the full system prompt + relevant history on every wake. Hermes' built-in SQLite memory would either duplicate that or, worse, leak stale recall into a fresh OCCA turn.

This package ships a tiny Python plugin (`remote-assets/plugins/occa-memory/`) that registers a `MemoryProvider` whose every method is a no-op. Install with:

```sh
pnpm tsx packages/adapter-hermes/scripts/install-memory-plugin.ts
```

The script pushes the plugin files via `seedWorkspace` and runs `hermes config set memory.provider occa-memory` on the VPS. Verify by checking the Hermes log for:

```
[INFO] agent.memory_manager: Memory provider 'occa-memory' registered (0 tools)
[INFO] run_agent: Memory provider 'occa-memory' activated
```

## Tools via MCP

Hermes consumes MCP servers per-session via the `mcpServers` field on `HermesAdapterConfig`. OCCA's `apps/server` ships an MCP server at `POST /mcp/agents/:agentId` that wraps the tools catalog plus built-in OCCA tools (`occa_list_tasks`, more landing as agent loops need them).

Pass the OCCA MCP URL to the adapter and Hermes calls back into OCCA the moment the LLM decides a tool is needed. No Hermes-side config.yaml edits required.

## VPS requirements

Tested against:

- Ubuntu 24.04 LTS on AWS EC2 `c7i-flex.large` in `ap-southeast-1`
- Hermes Agent v0.14.0
- ACP protocol v1
- Python 3.11 (auto-installed by the Hermes installer)
- Reverse DNS friendly (e.g. `hermes.example.com` -> Elastic IP)

Install Hermes on the VPS via the official one-liner:

```sh
curl -fsSL https://raw.githubusercontent.com/NousResearch/hermes-agent/main/scripts/install.sh | bash
```

Then either `hermes auth add nous --type oauth --no-browser --manual-paste` for the free Nous Portal tier, or supply your own provider key in `~/.hermes/.env`.

## License

MIT
