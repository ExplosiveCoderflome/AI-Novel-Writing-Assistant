const fs = require('node:fs');
const {loadConfig} = require('./config.cjs');

async function startDemo(config = loadConfig()) {
  if (!fs.existsSync(config.serverEntry) || !fs.existsSync(config.templatePath)) {
    throw new Error('Demo build is missing. Run pnpm build:demo first.');
  }
  if (!config.modelApiKey) throw new Error('Configure DEMO_MODEL_API_KEY before starting the public demo.');
  if (!Number.isSafeInteger(config.modelContextWindow) || config.modelContextWindow < 1) throw new Error('Set DEMO_MODEL_CONTEXT_WINDOW to the configured model\'s verified context window.');
  if (!config.adminToken || config.adminToken.length < 32) throw new Error('Set DEMO_ADMIN_TOKEN to a random secret of at least 32 characters.');
  const {Registry,createGateway} = require('./control/index.cjs');
  const {SandboxManager} = require('./sandboxes/index.cjs');
  const {createModelGateway} = require('./models/gateway.cjs');
  const registry = new Registry(config);
  const models = createModelGateway(config,registry);
  config.modelAccess=models.modelAccess;
  config.isModelBusy=models.isBusy;
  const manager=new SandboxManager({config,registry});
  config.assertModelStorage=visitor=>manager.assertStorage(visitor);
  const server=createGateway({config,registry,manager,modelHandler:models.handler});
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(config.port,config.host,resolve);});
  } catch(error) {await manager.close();await models.close();registry.close();throw error;}
  const port=server.address().port;
  models.setAddress(`http://127.0.0.1:${port}`);
  let closing;
  const close=()=>closing ||= (async()=>{
    server.closeIdleConnections();
    const stopped=new Promise(resolve=>server.close(resolve));
    server.closeAllConnections();
    await server.waitForProvisions?.();
    await manager.close();
    server.closeAllConnections();
    await stopped;
    await models.close();registry.close();
  })();
  return {server,registry,manager,url:`http://${config.host}:${port}`,close};
}

if(require.main===module) {
  startDemo().then(runtime=>{
    console.log(`[demo] public visitor gateway: ${runtime.url}`);
    console.log('[demo] Qdrant disabled; visitor data is retained on disk. Capacity policy: /demo-admin');
    let stopping=false;
    for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{
      if(stopping) return;stopping=true;
      runtime.close().then(()=>{process.exitCode=0;},()=>{process.exitCode=1;});
    });
  }).catch(error=>{console.error(`[demo] ${error.message}`);process.exitCode=1;});
}
module.exports={startDemo};
