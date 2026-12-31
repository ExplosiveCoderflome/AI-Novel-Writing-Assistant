import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join, sep } from "node:path";
import type { LocalAgentId } from "@ai-novel/shared/types/localAgents";
import { agentError, requireLocalAgents } from "./boundary";
import { applyOpenCodeProxy } from "./opencodeProxy";

const windows = process.platform === "win32";
function directories() {
  const home = homedir();
  return [...new Set([
    ...(process.env.PATH ?? "").split(delimiter),
    join(home, ".local", "bin"), join(home, ".opencode", "bin"), join(home, ".bun", "bin"),
    join(home, ".volta", "bin"), join(home, ".npm-global", "bin"),
    ...(windows ? [join(process.env.APPDATA ?? "", "npm"), join(home, "scoop", "shims")]
      : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]),
  ].filter(dir => isAbsolute(dir) && dir !== process.cwd() && !dir.split(sep).includes("node_modules")))];
}

async function executable(file: string) {
  try {
    await access(file, constants.X_OK);
    return (await stat(file)).isFile();
  } catch (error) {
    if (["ENOENT", "EACCES", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
    throw error;
  }
}

const commands = {
  "local-codex": { names: ["codex"], script: "@openai/codex/bin/codex.js" },
  "local-opencode": { names: ["opencode"], script: "opencode-ai/bin/opencode" },
  "local-workbuddy": { names: ["codebuddy", "codebuddy-code"], script: "@tencent-ai/codebuddy-code/bin/codebuddy" },
} satisfies Record<LocalAgentId, { names: string[]; script: string }>;

// Never execute shell wrappers with model IDs or user input interpolated into a command.
async function resolveCommand(provider: LocalAgentId) {
  const command = commands[provider];
  const dirs = directories();
  if (provider === "local-workbuddy") dirs.push(join(homedir(), ".codebuddy", "bin"));
  for (const dir of dirs) {
    for (const name of command.names) {
      const file = join(dir, name + (windows ? ".exe" : ""));
      if (await executable(file)) return { file, prefix: [] as string[] };
    }
    if (windows) {
      const script = join(dir, "node_modules", command.script);
      if (await executable(script)) {
        for (const nodeDir of dirs) {
          const node = join(nodeDir, "node.exe");
          if (await executable(node)) return { file: node, prefix: [script] };
        }
      }
    }
  }
  if (provider === "local-codex" && process.platform === "darwin") {
    const file = "/Applications/Codex.app/Contents/Resources/codex";
    if (await executable(file)) return { file, prefix: [] as string[] };
  }
  return null;
}

function environment(provider: LocalAgentId) {
  const env: NodeJS.ProcessEnv = { PATH: directories().join(delimiter) };
  for (const key of ["HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TEMP", "TMP",
    "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "PATHEXT", "ComSpec", "XDG_CONFIG_HOME",
    "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "CODEX_HOME", "HTTP_PROXY", "HTTPS_PROXY",
    "NO_PROXY", "ALL_PROXY", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (provider === "local-workbuddy") {
    const config = process.env.CODEBUDDY_CONFIG_DIR;
    if (config && isAbsolute(config)) env.CODEBUDDY_CONFIG_DIR = config;
    env.DISABLE_AUTOUPDATER = "1";
    env.DISABLE_TELEMETRY = "1";
    env.CODEBUDDY_DISABLE_CRON = "1";
    env.CODEBUDDY_CODE_DISABLE_BACKGROUND_TASKS = "1";
    env.CODEBUDDY_DISABLE_AUTO_MEMORY = "1";
    env.CODEBUDDY_SESSION_HISTORY_CLEANUP = "0";
    env.CODEBUDDY_DISABLE_WORKFLOWS = "1";
    env.CODEBUDDY_DISABLE_PLUGIN_INSTALLS = "1";
    env.CODEBUDDY_MAIN_AGENT_ENABLED = "0";
    env.CODEBUDDY_PROMPT_SUGGESTION_DISABLED = "1";
  }
  if (provider === "local-opencode") {
    env.OPENCODE_DISABLE_AUTOUPDATE = "true";
    env.OPENCODE_DISABLE_CLAUDE_CODE = "true";
    env.OPENCODE_DISABLE_PROJECT_CONFIG = "true";
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
      share: "disabled", permission: { "*": "deny" },
      agent: {
        title: { disable: true },
        "novel-text": { mode: "primary", permission: { "*": "deny" }, tools: { "*": false } },
      },
    });
  }
  return env;
}

export interface CliRequest {
  provider: LocalAgentId;
  args: string[];
  input?: string;
  interactive?: boolean;
  signal: AbortSignal;
  onDiagnostic?: (prefix: string) => void;
}

const outputLimit = 32 * 1024 * 1024;

export async function* cli(request: CliRequest, bufferOutput = false) {
  requireLocalAgents();
  const { provider, signal } = request;
  const command = await resolveCommand(provider);
  if (!command) throw agentError("missing");
  signal.throwIfAborted();
  const env = environment(provider);
  if (provider === "local-opencode" && request.args[0] === "run") await applyOpenCodeProxy(env, signal);
  const cwd = await mkdtemp(join(tmpdir(), "novel-text-"));
  try {
    signal.throwIfAborted();
    const child = spawn(command.file, [...command.prefix, ...request.args], {
      cwd, env, stdio: "pipe", windowsHide: true, detached: !windows,
    });
    const done = new Promise<number | null>(resolve => {
      child.once("error", () => resolve(null));
      child.once("close", code => resolve(code));
    });
    let stopped = false;
    function stop() {
      if (stopped || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
      stopped = true;
      if (windows) {
        const killer = spawn(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"),
          ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
        killer.once("error", () => child.kill());
        killer.once("exit", code => { if (code !== 0) child.kill(); });
      } else {
        try { process.kill(-child.pid, "SIGKILL"); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") child.kill("SIGKILL"); }
      }
    }
    const onDiagnostic = request.onDiagnostic;
    if (onDiagnostic) {
      // Keep only the prefix of each diagnostic line, even for multi-chunk payloads.
      let prefix = "";
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
        const lines = chunk.split("\n");
        for (let i = 0; i < lines.length; i++) {
          prefix += lines[i].slice(0, 2048 - prefix.length);
          if (i < lines.length - 1) {
            onDiagnostic(prefix);
            prefix = "";
          }
        }
      });
      child.stderr.once("end", () => { if (prefix) onDiagnostic(prefix); });
    } else {
      child.stderr.resume();
    }
    child.stdin.on("error", stop);
    signal.addEventListener("abort", stop, { once: true });
    try {
      signal.throwIfAborted();
      if (request.interactive) child.stdin.write(request.input ?? "");
      else child.stdin.end(request.input);
      const send = (packet: object) => child.stdin.write(JSON.stringify(packet) + "\n");
      // CLI catalogues can exit before a backpressured pipe has flushed. Drain
      // continuously, without pausing once per line or writing metadata to disk.
      if (bufferOutput) {
        const chunks: Buffer[] = [];
        let bytes = 0;
        let readError = false;
        child.stdout.once("error", () => { readError = true; stop(); });
        child.stdout.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > outputLimit) stop();
          else chunks.push(chunk);
        });
        const code = await done;
        signal.throwIfAborted();
        if (code !== 0 || readError || bytes > outputLimit) throw agentError("failed");
        yield { line: Buffer.concat(chunks).toString("utf8").trimEnd(), send, cwd };
        return;
      }
      child.stdout.setEncoding("utf8");
      let pending = "";
      let size = 0;
      for await (const chunk of child.stdout) {
        signal.throwIfAborted();
        size += chunk.length;
        if (size > outputLimit) throw agentError("failed");
        const lines = (pending + chunk).split("\n");
        pending = lines.pop()!;
        for (const line of lines) {
          signal.throwIfAborted();
          if (line.trim()) yield { line: line.trimEnd(), send, cwd };
        }
      }
      signal.throwIfAborted();
      if (pending.trim()) yield { line: pending, send, cwd };
      const code = await done;
      signal.throwIfAborted();
      if (code !== 0) throw agentError("failed");
    } catch (error) {
      // Killing a rejected invocation can also close stdout with a pipe error.
      signal.throwIfAborted();
      throw error;
    } finally {
      signal.removeEventListener("abort", stop);
      stop();
      await done;
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export async function collect(request: CliRequest) {
  for await (const { line } of cli(request, true)) return line;
  throw agentError("failed");
}
