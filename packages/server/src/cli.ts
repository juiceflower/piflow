#!/usr/bin/env node
import { spawn } from "node:child_process";
import path from "node:path";
import { PIFLOW_VERSION, PiflowRuntime } from "@piflow/runtime";
import { createPiflowServer } from "./app.js";

function openUrlInBrowser(url: string): void {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    // Non-fatal if browser open is unavailable
  }
}

function printHelp(): void {
  console.log(`
Piflow v${PIFLOW_VERSION} — Transparent TypeScript AI Agent Harness

Usage:
  piflow ui [options]       Launch Piflow Harness web workbench (default)

Options:
  -w, --workspace <dir>     Workspace root directory (default: current directory)
  -p, --port <number>       Port to bind on 127.0.0.1 (default: 8765, 0 for random)
  --host <host>             Loopback host only (default: 127.0.0.1)
  --no-open                 Do not auto-open the browser
  --token <secret>          Explicit session token (default: random 256-bit)
  --dev-origin <url>        Extra allowed CORS origin for Vite HMR dev server
  -h, --help                Show this help
`);
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const args = [...argv];
  if (args.includes("-h") || args.includes("--help")) {
    printHelp();
    return;
  }

  if (args[0] === "ui") {
    args.shift();
  }

  let workspace = process.cwd();
  let port = 8765;
  let host = "127.0.0.1";
  let openBrowser = true;
  let token: string | undefined;
  let devOrigin: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === "-w" || a === "--workspace") && args[i + 1]) {
      workspace = path.resolve(args[++i]);
    } else if ((a === "-p" || a === "--port") && args[i + 1]) {
      port = Number(args[++i]);
    } else if (a === "--host" && args[i + 1]) {
      host = args[++i];
    } else if (a === "--no-open") {
      openBrowser = false;
    } else if (a === "--token" && args[i + 1]) {
      token = args[++i];
    } else if (a === "--dev-origin" && args[i + 1]) {
      devOrigin = args[++i];
    }
  }

  const runtime = new PiflowRuntime({ workspace });
  await runtime.init();

  const handle = createPiflowServer({
    runtime,
    token,
    allowedOrigins: devOrigin ? [devOrigin] : [],
  });

  let bound: { host: string; port: number; url: string };
  try {
    bound = await handle.listen(host, port);
  } catch (err) {
    if (port !== 0) {
      bound = await handle.listen(host, 0);
    } else {
      throw err;
    }
  }

  console.log(`\n=== Piflow Harness v${PIFLOW_VERSION} ===`);
  console.log(`  Workspace : ${runtime.workspace}`);
  console.log(`  URL       : ${bound.url}`);
  if (devOrigin) console.log(`  Dev Origin: ${devOrigin}`);
  console.log("  Press Ctrl+C to stop.\n");

  if (openBrowser) {
    setTimeout(() => openUrlInBrowser(bound.url), 400);
  }

  const shutdown = async () => {
    await handle.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

const isDirectEntry =
  process.argv[1] &&
  (process.argv[1].endsWith("cli.js") || process.argv[1].endsWith("cli.ts"));

if (isDirectEntry) {
  void runCli().catch((err) => {
    console.error(`[Piflow] Fatal error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
