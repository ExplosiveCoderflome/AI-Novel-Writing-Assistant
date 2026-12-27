const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {loadConfig} = require('../src/config.cjs');

async function buildDemo() {
  const config=loadConfig();
  const pnpm=process.platform==='win32'?'pnpm.cmd':'pnpm';
  const commit=process.env.DEMO_BUILD_COMMIT?.trim()||spawnSync('git',['rev-parse','HEAD'],{cwd:config.rootDir,encoding:'utf8'}).stdout?.trim();
  if(!/^[a-f0-9]{40,64}$/.test(commit||''))throw new Error('Set DEMO_BUILD_COMMIT to the source commit when building outside a Git checkout.');
  const env={
    ...process.env,
    NODE_OPTIONS:process.env.NODE_OPTIONS||'--max-old-space-size=4096',
    AI_NOVEL_DATABASE_MODE:'sqlite',
    DATABASE_URL:'file:./demo-build-unused.db',
    VITE_API_BASE_URL:'/api',
    AI_NOVEL_CLIENT_BASE:'absolute',
    AI_NOVEL_BUILD_CHANNEL:process.env.AI_NOVEL_BUILD_CHANNEL||'demo',
    AI_NOVEL_BUILD_SHA:commit,
  };
  for(const args of [
    ['--filter','@ai-novel/shared','build'],
    ['--filter','@ai-novel/server','prisma:generate'],
    ['--filter','@ai-novel/server','build'],
    ['--filter','@ai-novel/client','build'],
  ]) {
    const result=spawnSync(pnpm,args,{cwd:config.rootDir,env,stdio:'inherit',shell:process.platform==='win32'});
    if(result.error || result.status!==0) throw new Error(`Demo build failed: ${args.join(' ')} (${result.error?.message||result.status})`);
  }
  const {buildTemplate}=require('../src/build/template.cjs');
  const result=await buildTemplate({...config,appCommit:commit});
  fs.mkdirSync(path.dirname(config.templateManifestPath),{recursive:true});
  fs.writeFileSync(path.join(path.dirname(config.templateManifestPath),'build.json'),JSON.stringify({
    appCommit:commit,templatePath:result.templatePath,templateManifestPath:result.templateManifestPath,
    builtAt:new Date().toISOString(),databaseMode:'sqlite',
  },null,2));
  console.log('[demo] Build complete. Template:',result.templatePath);
  if(result.templatePath!==config.templatePath) console.log('[demo] Set DEMO_TEMPLATE_PATH and DEMO_TEMPLATE_MANIFEST to the reported versioned template paths.');
}
if(require.main===module) buildDemo().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={buildDemo};
