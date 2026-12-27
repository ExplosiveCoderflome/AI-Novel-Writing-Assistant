import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { resolveBuildMetadataFromSources } from "../shared/diagnostics/buildIdentity.ts";
import { createStartupLocaleScript } from "./src/i18n/bootstrap";

interface DesktopPackageJson {
  version?: unknown;
}

function clearStaleOptimizeCache(rootDir: string): void {
  const cacheDir = path.resolve(rootDir, "node_modules/.vite");
  const depsDir = path.join(cacheDir, "deps");
  const metadataPath = path.join(depsDir, "_metadata.json");
  if (!fs.existsSync(metadataPath)) {
    return;
  }

  try {
    const rawMetadata = fs.readFileSync(metadataPath, "utf8");
    const metadata = JSON.parse(rawMetadata) as {
      optimized?: Record<string, { src?: string }>;
    };
    const hasMissingSource = Object.values(metadata.optimized ?? {}).some((entry) => {
      if (!entry?.src) {
        return false;
      }
      const resolvedSource = path.resolve(depsDir, entry.src);
      return !fs.existsSync(resolvedSource);
    });
    if (!hasMissingSource) {
      return;
    }
  } catch {
    // Broken metadata should be treated the same as stale metadata.
  }

  fs.rmSync(cacheDir, { recursive: true, force: true });
  console.info("[vite] Cleared stale optimize cache because cached dependency sources no longer exist.");
}

function resolveDevProxyTarget(): string {
  const configuredHost = process.env.HOST?.trim();
  const port = Number(process.env.PORT ?? 3000);
  const targetHost = configuredHost && !["0.0.0.0", "::"].includes(configuredHost)
    ? configuredHost
    : "127.0.0.1";
  return `http://${targetHost}:${port}`;
}

function resolveDesktopAppVersion(): string {
  const desktopPackagePath = path.resolve(__dirname, "../desktop/package.json");
  const packageJson = JSON.parse(fs.readFileSync(desktopPackagePath, "utf8")) as DesktopPackageJson;
  const version = typeof packageJson.version === "string" ? packageJson.version.trim() : "";
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`desktop/package.json version must be stable semver like 0.3.19, got ${version || "(empty)"}.`);
  }
  return version;
}

function readGitCommand(repoRoot: string, args: string[]): string {
  try {
    return execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
  } catch {
    return "";
  }
}

function readGitBuildMetadata(repoRoot: string): { branch: string; tags: string[]; sha: string } {
  const sha = readGitCommand(repoRoot, ["rev-parse", "--short=8", "HEAD"]);
  const branch = readGitCommand(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const rawTags = readGitCommand(repoRoot, ["tag", "--points-at", "HEAD"]);
  const tags = rawTags ? rawTags.split(/\r?\n/).map((tag) => tag.trim()).filter(Boolean) : [];
  return { branch, tags, sha };
}

clearStaleOptimizeCache(__dirname);

const isDesktopRelativeBaseBuild = process.env.AI_NOVEL_CLIENT_BASE === "relative";
const repoRoot = path.resolve(__dirname, "..");
const appVersion = resolveDesktopAppVersion();
const buildMetadata = resolveBuildMetadataFromSources({
  env: process.env,
  git: readGitBuildMetadata(repoRoot),
  includeViteEnv: true,
});

export default defineConfig({
  base: isDesktopRelativeBaseBuild ? "./" : "/",
  plugins: [react(), {
    name: "localize-startup-html",
    transformIndexHtml() {
      return [{tag: "script", children: createStartupLocaleScript(), injectTo: "body" as const}];
    },
  }],
  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(appVersion),
    "import.meta.env.VITE_APP_BUILD_CHANNEL": JSON.stringify(buildMetadata.channel),
    "import.meta.env.VITE_APP_BUILD_SHA": JSON.stringify(buildMetadata.sha),
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@ai-novel/shared": path.resolve(__dirname, "../shared"),
    },
  },
  build: {
    chunkSizeWarningLimit: 1400,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) {
            return undefined;
          }
          if (id.includes("@assistant-ui") || id.includes("@langchain/langgraph-sdk")) {
            return "assistant-ui";
          }
          if (id.includes("platejs") || id.includes("@platejs")) {
            return "plate-editor";
          }
          if (id.includes("@codemirror") || id.includes("@lezer")) {
            return "chapter-text-view";
          }
          if (
            id.includes("react-markdown")
            || id.includes("rehype-")
            || id.includes("remark-")
            || id.includes("highlight.js")
            || id.includes("lowlight")
            || id.includes("unified")
            || id.includes("micromark")
            || id.includes("mdast-")
            || id.includes("hast-")
          ) {
            return "markdown";
          }
          if (id.includes("recharts") || id.includes("d3-")) {
            return "charts";
          }
          if (id.includes("lucide-react")) {
            return "icons";
          }
          if (
            id.includes("/react/")
            || id.includes("\\react\\")
            || id.includes("/react-dom/")
            || id.includes("\\react-dom\\")
            || id.includes("react-router")
            || id.includes("@tanstack/react-query")
          ) {
            return "react-core";
          }
          return "vendor";
        },
      },
    },
  },
  server: {
    host: true,
    proxy: {
      "/api": {
        target: resolveDevProxyTarget(),
        // Preserve the browser host so LAN traffic cannot look like local development.
        changeOrigin: false,
      },
    },
  },
});
