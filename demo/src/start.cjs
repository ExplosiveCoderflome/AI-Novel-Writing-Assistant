"use strict";

const fs = require("node:fs");
const { loadConfig } = require("./config.cjs");

async function startDemo(config = loadConfig()) {
  if (!fs.existsSync(config.serverEntry) || !fs.existsSync(config.templatePath)) {
    throw new Error("Demo build is missing. Run pnpm build:demo first.");
  }
  if (!config.adminToken || config.adminToken.length < 32) {
    throw new Error("Set DEMO_ADMIN_TOKEN to a random secret of at least 32 characters.");
  }
  const { Registry, createGateway } = require("./control/index.cjs");
  const { initDemoSentry, closeDemoSentry } = require("./control/diagnostics.cjs");
  const { SandboxManager } = require("./sandboxes/index.cjs");
  initDemoSentry(config);
  const registry = new Registry(config);
  const manager = new SandboxManager({ config, registry });
  await manager.purgeExpired().catch(() => {});
  const server = createGateway({ config, registry, manager });
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, resolve);
    });
  } catch (error) {
    await manager.close();
    registry.close();
    throw error;
  }
  const port = server.address().port;
  let closing;
  const close = () => closing ||= (async () => {
    server.closeIdleConnections();
    const stopped = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await server.waitForProvisions?.();
    await manager.close();
    server.closeAllConnections();
    await stopped;
    registry.close();
    await closeDemoSentry();
  })();
  return { server, registry, manager, url: `http://${config.host}:${port}`, close };
}

if (require.main === module) {
  startDemo().then(runtime => {
    console.log(`[demo] public showcase gateway: ${runtime.url}`);
    console.log("[demo] editable showcase sandbox (AI generation and file exports disabled; nightly wipe UTC+8). Capacity policy: /demo-admin");
    let stopping = false;
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      runtime.close().then(() => { process.exitCode = 0; }, () => { process.exitCode = 1; });
    });
  }).catch(error => {
    console.error(`[demo] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { startDemo };
