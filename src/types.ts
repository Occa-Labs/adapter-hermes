// Hermes-specific adapter config. Lives only in this package — must not
// leak into apps/server or apps/worker.

/** ACP newSession `mcpServers` entry. Streamable HTTP transport only
 *  for Phase 1b — stdio MCP servers belong in Hermes' own config.yaml
 *  because they spawn subprocesses on the remote. */
export interface HermesMcpServerSpec {
  type: "http";
  name: string;
  url: string;
  headers?: Array<{ name: string; value: string }>;
}

export interface HermesAdapterConfig {
  /** Hostname or IP of the Hermes VPS, e.g. "hermes.occa.team". */
  sshHost: string;
  /** SSH user, default "ubuntu". */
  sshUser: string;
  /** Absolute path to the SSH private key file on the OCCA host. */
  sshKeyPath: string;
  /** Absolute path to the hermes binary on the VPS. Default: ~/.local/bin/hermes. */
  hermesPath?: string;
  /** LLM model id passed to hermes acp. Phase 0 default: "deepseek/deepseek-v4-flash:free". */
  model?: string;
  /** Hermes provider id. Default: "nous". */
  provider?: string;
  /** MCP servers to attach to this session. Forwarded to ACP newSession.
   *  HTTP-transport only — the URL must be reachable from the VPS. */
  mcpServers?: HermesMcpServerSpec[];
}

export function parseConfig(raw: Record<string, unknown>): HermesAdapterConfig | null {
  const host = raw.sshHost;
  const user = raw.sshUser;
  const key = raw.sshKeyPath;
  if (typeof host !== "string" || typeof user !== "string" || typeof key !== "string") {
    return null;
  }
  const mcpServers = Array.isArray(raw.mcpServers)
    ? (raw.mcpServers as HermesMcpServerSpec[])
    : undefined;
  return {
    sshHost: host,
    sshUser: user,
    sshKeyPath: key,
    hermesPath: typeof raw.hermesPath === "string" ? raw.hermesPath : undefined,
    model: typeof raw.model === "string" ? raw.model : undefined,
    provider: typeof raw.provider === "string" ? raw.provider : undefined,
    mcpServers,
  };
}
