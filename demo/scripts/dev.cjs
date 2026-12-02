const {spawn} = require('node:child_process');
const {loadConfig}=require('../src/config.cjs');
const config=loadConfig();
const pnpm=process.platform==='win32'?'pnpm.cmd':'pnpm';
// The API runs compiled code so every sandbox uses the same verified schema and core build.
const child=spawn(pnpm,['--filter','@ai-novel/client','dev'],{
  cwd:config.rootDir,stdio:'inherit',shell:process.platform==='win32',
  env:{...process.env,PORT:String(config.port),HOST:'127.0.0.1',VITE_API_BASE_URL:'/api'},
});
const {startDemo}=require('../src/start.cjs');
startDemo(config).then(runtime=>{
  console.log(`[demo] Gateway ${runtime.url}; open the Vite URL for UI development.`);
  let stopping=false;
  const stop=()=>{if(stopping)return;stopping=true;child.kill();void runtime.close();};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);child.on('exit',stop);
}).catch(error=>{console.error(error.message);child.kill();process.exitCode=1;});
