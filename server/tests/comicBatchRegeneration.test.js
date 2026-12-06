const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const sharp = require("sharp");

function replace(t, object, name, fn) {
  const original = object[name]; object[name] = fn;
  t.after(() => { object[name] = original; });
}

test("episode regeneration estimates, selection and image preservation", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "comic-regeneration-"));
  process.env.AI_NOVEL_RUNTIME = "desktop";
  process.env.AI_NOVEL_APP_DATA_DIR = directory;
  process.env.DATABASE_URL = `file:${path.join(directory, "test.db")}`;
  const { prisma } = require("../dist/db/prisma.js");
  const { comicBatchOrchestrator: batch } = require("../dist/services/comic/ComicBatchOrchestrator.js");
  const { comicPanelImageService: panels } = require("../dist/services/comic/ComicPanelImageService.js");
  const provider = require("../dist/services/image/provider.js");
  const { createApp } = require("../dist/app.js");
  t.after(async () => { await prisma.$disconnect(); await fs.rm(directory, { recursive:true, force:true }); });

  await t.test("estimate and start use the same target set for missing images and whole-episode regeneration", async t => {
    let rows = ["done", "error", null, "invalid", "null"].map((status, index) => ({ id:String(index),
      imageData:status === "invalid" || status === "null" ? status : status ? JSON.stringify({status}) : null }));
    replace(t, prisma.comicPanel, "findMany", async () => rows);
    replace(t, prisma.comicEpisode, "findUnique", async () => ({projectId:"project",panels:rows}));
    replace(t, prisma.comicBatchJob, "create", async ({data}) => ({...data,id:"job"}));
    let selected;
    replace(t, batch, "_runBatch", async (_id, ids) => { selected = ids; });
    const missing = await batch.estimateCost("episode");
    assert.deepEqual([missing.pendingPanels,missing.targetPanels,missing.estimatedCentsCost], [4,4,16]);
    await batch.startEpisodeBatch("episode");
    assert.deepEqual(selected, ["1","2","3","4"]);
    const all = await batch.estimateCost("episode", "openai", false);
    assert.deepEqual([all.pendingPanels,all.targetPanels,all.estimatedCentsCost], [4,5,20]);
    await batch.startEpisodeBatch("episode", {skipDone:false});
    assert.deepEqual(selected, rows.map(row => row.id));
    rows = [{id:"done",imageData:'{"status":"done"}'}];
    await assert.rejects(batch.startEpisodeBatch("episode"), /skipDone=false/);
    await batch.startEpisodeBatch("episode", {skipDone:false});
    assert.deepEqual(selected, ["done"]);
  });

  await t.test("the estimate endpoint parses false correctly and rejects invalid modes", async t => {
    const selections = [];
    replace(t, batch, "estimateCost", async (_id, _provider, skipDone) => {
      selections.push(skipDone);
      return {totalPanels:2,pendingPanels:0,targetPanels:skipDone?0:2,estimatedCentsCost:skipDone?0:8};
    });
    const server = http.createServer(createApp());
    await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}/api/comic/episodes/id/batch/estimate`;
    assert.equal((await fetch(url)).status,200);
    const all = await fetch(`${url}?skipDone=false`);
    assert.equal(all.status,200); assert.equal((await all.json()).data.targetPanels,2);
    assert.equal((await fetch(`${url}?skipDone=invalid`)).status,400);
    assert.deepEqual(selections,[true,false]);
  });

  await t.test("regeneration archives actual bytes, preserves history after failures and exposes immutable version URLs", async t => {
    let state = {status:"done",version:1,url:"/api/comic/panel-images/panel/panel",prompt:"old"};
    replace(t, prisma.comicPanel, "findUnique", async () => ({ order:1, visualPrompt:"new scene", characterRefs:"[]", imageData:JSON.stringify(state),
      episode:{project:{stylePreset:"{}",characters:[],characterAssets:[],scenes:[]}} }));
    replace(t, prisma.comicPanel, "update", async ({data}) => { state=JSON.parse(data.imageData); return {}; });
    replace(t, provider, "isImageProviderSupported", () => true);
    replace(t, provider, "resolveImageModel", async () => "fixture");
    const red = await sharp({create:{width:10,height:10,channels:3,background:"red"}}).png().toBuffer();
    const blue = await sharp({create:{width:10,height:10,channels:3,background:"blue"}}).png().toBuffer();
    const dir = path.join(directory,"storage","generated-images","comic-panels","panel");
    await fs.mkdir(dir,{recursive:true}); await fs.writeFile(path.join(dir,"panel.png"),red);
    replace(t, provider, "generateImagesByProvider", async () => ({images:[{url:`data:image/png;base64,${blue.toString("base64")}`}]}));
    const done = await panels.generatePanelImage("panel");
    assert.equal(done.version,2); assert.equal(done.history.length,1);
    assert.deepEqual(await fs.readFile(path.join(dir,"panel.v1.png")),red);
    assert.deepEqual(await fs.readFile(path.join(dir,"panel.png")),blue);
    replace(t, provider, "generateImagesByProvider", async () => { throw new Error("fixture failure"); });
    await assert.rejects(panels.generatePanelImage("panel"), /fixture failure/);
    assert.deepEqual(await fs.readFile(path.join(dir,"panel.v2.png")),blue);
    assert.deepEqual(state.history.map(item => item.version),[1,2]);
    const server = http.createServer(createApp());
    await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}/api/comic/panel-images/panel/panel`;
    const response = await fetch(`${base}/v1`);
    assert.equal(response.status,200); assert.match(response.headers.get("cache-control"),/immutable/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),red);
    assert.equal((await fetch(`${base}/v0`)).status,400);
    assert.equal((await fetch(`${base}/v99`)).status,404);
    assert.deepEqual((await panels.getPanelImageFile("panel",2)).buffer,blue);
    // A failed backup must stop before the provider is called or the current image is overwritten.
    state={status:"done",version:3,url:state.url};
    replace(t, fs, "copyFile", async () => { throw new Error("backup failed"); });
    await assert.rejects(panels.generatePanelImage("panel"), /backup failed/);
    assert.deepEqual(await fs.readFile(path.join(dir,"panel.png")),blue);
  });
});
