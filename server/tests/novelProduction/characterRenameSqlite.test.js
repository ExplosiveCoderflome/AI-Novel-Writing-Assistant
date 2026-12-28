const test = require("node:test");
const assert = require("node:assert/strict");
const {mkdtempSync} = require("node:fs");
const {tmpdir} = require("node:os");
const path = require("node:path");
const {initializeTemporarySqliteDatabase} = require("../testInfrastructure/tempSqliteDatabase.cjs");

test("character rename preserves identity, author selections, source versions and recovery boundaries", async t => {
  process.env.DATABASE_URL = initializeTemporarySqliteDatabase(mkdtempSync(path.join(tmpdir(), "character-rename-")), "fixture.db", { autoCleanup: true });
  process.env.RAG_ENABLED = "false";
  const {prisma} = require("../../dist/db/prisma");
  const {previewRename} = require("../../dist/modules/novel/characters/renaming/application/preview");
  const {executeRename} = require("../../dist/modules/novel/characters/renaming/application/apply");
  const {readRename} = require("../../dist/modules/novel/characters/renaming/application/read");
  const {assertNoCharacterRename} = require("../../dist/modules/novel/characters/renaming");
  const {canonicalStateService} = require("../../dist/services/novel/state/CanonicalStateService");
  const {buildChapterArtifactContentHash, CHAPTER_ARTIFACT_BOUNDARY_TYPE} = require("../../dist/services/novel/runtime/artifactSync");
  const {readRenamedOutline} = require("../../dist/modules/novel/characters/renaming");
  const {saveCharacterProfile} = require("../../dist/app/director/revisions/characterProfile/profile");
  const {createCharacterNameIndex} = await import("@ai-novel/shared/characters");
  const empty = () => ({excludedCategories: [], excludedChapterIds: [], excludedItemIds: [], includedAmbiguousIds: []});
  let sequence = 0;
  async function fixture(label) {
    const novelId = `book-${label}`, characterId = `person-${label}`;
    await prisma.novel.create({data: {id: novelId, title: "便利店", description: "林默记账。", directorVersion: "v2"}});
    await prisma.character.create({data: {id: characterId, novelId, name: "林默", role: "主角", background: "独居"}});
    return {novelId, characterId};
  }
  const scan = (f, extra = {}) => previewRename(prisma, f.novelId, f.characterId, {requestId: `request-${++sequence}`, newName: "林一", mode: "setting", ambiguousName: false, ...extra});
  const apply = (f, id, selection = empty()) => executeRename(prisma, f.novelId, f.characterId, id, false, selection);
  const revert = (f, id) => executeRename(prisma, f.novelId, f.characterId, id, true);
  const read = (f, id) => readRename(prisma, f.novelId, f.characterId, id);
  const character = f => prisma.character.findUniqueOrThrow({where: {id: f.characterId}});
  async function finishOutbox(f) {await prisma.novelSideEffectJob.updateMany({where: {novelId: f.novelId}, data: {status: "succeeded"}});}
  const conflict = error => error.statusCode === 409;
  try {
    await t.test("saved display metadata survives rereads without changing source text, warnings or replacement coordinates", async () => {
      const f = await fixture("presentation");
      const title = '{"kind":"character_rename_ui_v1","text":"作者自定义标题"}';
      await prisma.character.create({data: {novelId: f.novelId, name: "林一然", role: "配角"}});
      await prisma.chapter.create({data: {id: "presentation-chapter", novelId: f.novelId, title, order: 1, content: "林默见林一。"}});
      const id = await scan(f);
      const page = await read(f, id);
      assert.deepEqual(page.operation.warningUiMessages.map(message => message.key),
        ["characterRename:warningNameOverlap", "characterRename:warningExistingText"]);
      assert.equal(page.operation.warningUiMessages[0].params.name, "林一然");
      const item = page.items.find(item => item.field === "content");
      assert.equal(item.title, `第 1 章 · ${title}`);
      assert.deepEqual(item.titleUiMessage, {key: "characterRename:chapterResourceTitle", params: {order: 1, title}});
      const raw = await prisma.characterRenameItem.findUniqueOrThrow({where: {id: item.id}});
      assert.equal(raw.title, item.title);
      assert.equal(raw.beforeText, "林默见林一。");
      assert.deepEqual(JSON.parse(raw.occurrencesJson), item.occurrences);
      assert.deepEqual(JSON.parse((await prisma.characterRenameOperation.findUniqueOrThrow({where: {id}})).warningsJson), page.operation.warnings);
      // Historical and damaged optional metadata preserve the saved fallback text.
      await prisma.characterRenameOperation.update({where: {id}, data: {warningUiMessagesJson: null, error: "历史中文诊断", errorUiMessageJson: "{bad-json"}});
      await prisma.characterRenameItem.update({where: {id: item.id}, data: {titleUiMessageJson: null, error: "作者自定义诊断", errorUiMessageJson: '{"key":42}'}});
      const historical = await read(f, id);
      assert.equal(historical.operation.warningUiMessages, undefined);
      assert.equal(historical.operation.error, "历史中文诊断");
      assert.equal(historical.operation.errorUiMessage, undefined);
      assert.equal(historical.items.find(row => row.id === item.id).title, raw.title);
      assert.equal(historical.items.find(row => row.id === item.id).error, "作者自定义诊断");
      assert.equal(historical.items.find(row => row.id === item.id).errorUiMessage, undefined);
    });
    await t.test("full scan exceeds the former chapter and candidate limits, updates participants and other people, and retains evidence", async () => {
      const f = await fixture("all");
      await prisma.character.create({data: {id: "other", novelId: f.novelId, name: "老张", role: "配角", background: "林默的邻居"}});
      await prisma.chapter.createMany({data: Array.from({length: 25}, (_, i) => ({id: `c-${i}`, novelId: f.novelId, title: `第${i + 1}夜`, order: i + 1, content: "林默关门，林默回头。"}))});
      const plan = await prisma.storyPlan.create({data: {novelId: f.novelId, chapterId: "c-24", level: "chapter", title: "关门", objective: "林默核对账目", participantsJson: '["林默"]',
        rawPlanJson: JSON.stringify({characterId: "林默-stable-id", title: "林默见老张", evidence: "林默原文"})}});
      await prisma.storyMacroPlan.create({data: {novelId: f.novelId, storyInput: "林默寻找明天。", expansionJson: '{"premise":"林默值夜"}'}});
      await prisma.chapterSummary.create({data: {novelId: f.novelId, chapterId: "c-24", summary: "林默离店。"}});
      const ledger = await prisma.characterResourceLedgerItem.create({data: {novelId: f.novelId, resourceKey: "receipt", name: "收据", summary: "林默的凭证", resourceType: "item", narrativeFunction: "线索",
        ownerType: "character", ownerCharacterId: f.characterId, ownerName: "林默", holderCharacterName: "林默", status: "active", evidenceJson: '{"quote":"林默拿走收据"}'}});
      const id = await scan(f);
      const preview = await read(f, id);
      assert.equal(preview.items.filter(item => item.field === "content").length, 25);
      await apply(f, id);
      assert.equal((await character(f)).name, "林一");
      assert.deepEqual(JSON.parse((await character(f)).aliasesJson), ["林默"]);
      assert.equal((await prisma.chapter.findUniqueOrThrow({where: {id: "c-24"}})).content, "林一关门，林一回头。");
      assert.equal((await prisma.character.findUniqueOrThrow({where: {id: "other"}})).background, "林一的邻居");
      const updated = await prisma.storyPlan.findUniqueOrThrow({where: {id: plan.id}});
      assert.deepEqual(JSON.parse(updated.participantsJson), ["林一"]);
      assert.equal((await prisma.storyMacroPlan.findUniqueOrThrow({where: {novelId: f.novelId}})).storyInput, "林一寻找明天。");
      assert.deepEqual(JSON.parse(updated.rawPlanJson), {characterId: "林默-stable-id", title: "林一见老张", evidence: "林默原文"});
      const resource = await prisma.characterResourceLedgerItem.findUniqueOrThrow({where: {id: ledger.id}});
      assert.equal(resource.holderCharacterName, "林一");
      assert.equal(resource.ownerCharacterId, f.characterId);
      assert.equal(resource.evidenceJson, '{"quote":"林默拿走收据"}');
      assert.equal(createCharacterNameIndex([await character(f)]).get("林默").id, f.characterId);
      assert.equal((await read(f, id)).operation.status, "completed");
      assert.equal((await read(f, id)).operation.counts.remaining, 0);
      await apply(f, id); // Request retry cannot apply a second time.
      await revert(f, id);
      assert.equal((await character(f)).name, "林默");
      assert.equal((await prisma.storyPlan.findUniqueOrThrow({where: {id: plan.id}})).participantsJson, '["林默"]');
      assert.equal((await read(f, id)).operation.status, "reverted");
    });
    await t.test("ambiguous names are excluded unless confirmed, including escaped JSON values", async () => {
      const f = await fixture("ambiguous");
      await prisma.character.create({data: {novelId: f.novelId, name: "林默然", role: "配角"}});
      await prisma.chapter.create({data: {id: "ambiguous-chapter", novelId: f.novelId, title: "来客", order: 1, content: "林默见林默然。"}});
      await prisma.storyPlan.create({data: {novelId: f.novelId, level: "chapter", title: "来客", objective: "会面", participantsJson: '["林默"]'}});
      const id = await scan(f, {newName: '林"一'});
      await apply(f, id);
      assert.equal((await prisma.chapter.findUniqueOrThrow({where: {id: "ambiguous-chapter"}})).content, '林"一见林默然。');
      assert.deepEqual(JSON.parse((await prisma.storyPlan.findFirstOrThrow({where: {novelId: f.novelId}})).participantsJson), ['林"一']);
      assert.ok((await read(f, id)).operation.counts.remaining > 0);
      await revert(f, id);
      await finishOutbox(f);
      const id2 = await scan(f, {ambiguousName: true});
      const preview = await read(f, id2);
      const item = preview.items.find(item => item.field === "content");
      const selection = empty();
      selection.includedAmbiguousIds = [`${item.id}:${item.occurrences[0].id}`];
      await apply(f, id2, selection);
      assert.equal((await prisma.chapter.findUniqueOrThrow({where: {id: "ambiguous-chapter"}})).content, "林一见林默然。");
    });
    await t.test("changed prose is skipped; rollback preserves later author edits and name identity", async () => {
      const f = await fixture("conflicts");
      await prisma.chapter.createMany({data: [1, 2].map(order => ({id: `conflict-${order}`, novelId: f.novelId, title: "夜班", order, content: "林默记账。"}))});
      const id = await scan(f);
      await prisma.chapter.update({where: {id: "conflict-2"}, data: {content: "林默重新核账。"}});
      await apply(f, id);
      assert.equal((await read(f, id)).operation.status, "completed_with_conflicts");
      const skipped = (await read(f, id)).items.find(item => item.chapterId === "conflict-2" && item.field === "content");
      assert.equal(skipped.errorUiMessage.key, "characterRename:proseChanged");
      assert.equal(skipped.error, "本章正文或版本已有变化，已跳过。");
      assert.equal((await prisma.characterRenameItem.findUniqueOrThrow({where: {id: skipped.id}})).error, skipped.error);
      await prisma.chapter.update({where: {id: "conflict-1"}, data: {content: "林一出门。"}});
      await revert(f, id);
      assert.equal((await prisma.chapter.findUniqueOrThrow({where: {id: "conflict-1"}})).content, "林一出门。");
      assert.equal((await character(f)).name, "林默");
      assert.ok(JSON.parse((await character(f)).aliasesJson).includes("林一"));
      assert.equal((await read(f, id)).operation.status, "reverted_with_conflicts");
    });
    await t.test("new source material invalidates a scan and interrupted operations keep the book occupied until rollback", async () => {
      const f = await fixture("changed");
      const id = await scan(f);
      await prisma.chapter.create({data: {novelId: f.novelId, title: "新章", order: 1, content: "林默来访。"}});
      await assert.rejects(apply(f, id), conflict);
      assert.equal((await read(f, id)).operation.status, "partial");
      await assert.rejects(assertNoCharacterRename(prisma, f.novelId), conflict);
      await assert.rejects(scan(f), conflict);
      const {PrismaRunRepository} = require("../../dist/modules/director/infrastructure");
      const {contract} = require("../directorNext/fixtures");
      await assert.rejects(new PrismaRunRepository(prisma).open(contract({runId: "blocked-run", novelId: f.novelId})), conflict);
      const {NovelCoreCharacterService} = require("../../dist/services/novel/novelCoreCharacterService");
      await assert.rejects(new NovelCoreCharacterService().updateCharacter(f.novelId, f.characterId, {background: "会覆盖的文字"}), conflict);
      await revert(f, id);
      await assertNoCharacterRename(prisma, f.novelId);
      assert.equal((await character(f)).name, "林默");
    });
    await t.test("an interrupted chapter batch resumes from durable item results and keeps its original selection", async () => {
      const f = await fixture("resume");
      await prisma.chapter.createMany({data: [1, 2, 3].map(order => ({id: `resume-${order}`, novelId: f.novelId, order, title: "夜班", content: "林默值夜。"}))});
      const id = await scan(f);
      let calls = 0;
      const interrupted = {characterRenameOperation: prisma.characterRenameOperation, characterRenameItem: prisma.characterRenameItem,
        $transaction: (...args) => {if (++calls === 4) throw new Error("simulated process interruption"); return prisma.$transaction(...args);}};
      await assert.rejects(executeRename(interrupted, f.novelId, f.characterId, id, false, empty()), /simulated/);
      assert.equal((await read(f, id)).operation.status, "partial");
      assert.equal((await character(f)).name, "林一");
      assert.equal((await read(f, id)).operation.errorUiMessage.key, "characterRename:interrupted");
      assert.equal(await prisma.chapter.count({where: {novelId: f.novelId, content: "林一值夜。"}}), 1);
      await assert.rejects(assertNoCharacterRename(prisma, f.novelId), conflict);
      await apply(f, id, {...empty(), excludedCategories: ["prose"]});
      assert.equal((await read(f, id)).operation.status, "completed");
      assert.equal((await read(f, id)).operation.error, null);
      assert.equal((await read(f, id)).operation.errorUiMessage, undefined);
      assert.equal(await prisma.chapter.count({where: {novelId: f.novelId, content: "林一值夜。"}}), 3);
    });
    await t.test("catalog and result pagination have no book-size truncation", async () => {
      const f = await fixture("pages");
      await prisma.storyPlan.createMany({data: Array.from({length: 205}, (_, i) => ({id: `page-plan-${i}`, novelId: f.novelId, level: "chapter", title: "夜班", objective: "林默核账"}))});
      const id = await scan(f);
      let page = await read(f, id), items = [...page.items];
      while (page.nextCursor) {page = await readRename(prisma, f.novelId, f.characterId, id, page.nextCursor); items.push(...page.items);}
      assert.equal(items.filter(item => item.field === "objective").length, 205);
      assert.equal(page.operation.counts.occurrences, 206);
      await apply(f, id);
      assert.equal(await prisma.storyPlan.count({where: {novelId: f.novelId, objective: "林一核账"}}), 205);
    });
    await t.test("story rename resolves the name at each chapter while retaining earlier prose and supports rollback", async () => {
      const f = await fixture("story");
      await prisma.chapter.createMany({data: [{id: "story-one", novelId: f.novelId, title: "开门", order: 1, content: "林默开门。", generationState: "approved"}, {id: "story-two", novelId: f.novelId, title: "改名", order: 2}]});
      await prisma.chapterArtifactSyncCheckpoint.create({data: {novelId: f.novelId, chapterId: "story-one", contentHash: buildChapterArtifactContentHash("林默开门。"),
        artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE, syncMode: "director_v2", metadataJson: '{"outcome":"completed"}'}});
      await assert.rejects(scan(f, {mode: "story", effectiveFromChapterOrder: 1}), conflict);
      const id = await scan(f, {mode: "story", effectiveFromChapterOrder: 2});
      await apply(f, id);
      const at = async chapterOrder => (await canonicalStateService.getSnapshot(f.novelId, {chapterOrder})).characters.find(item => item.characterId === f.characterId).name;
      assert.equal(await at(1), "林默");
      assert.equal(await at(2), "林一");
      assert.equal((await prisma.chapter.findUniqueOrThrow({where: {id: "story-one"}})).content, "林默开门。");
      await revert(f, id);
      assert.equal(await at(2), "林默");
      assert.equal(await prisma.characterForwardAdjustment.count({where: {characterId: f.characterId}}), 2, "rollback appends history");
    });
    await t.test("ordinary profile saves cannot bypass the dedicated rename flow", async () => {
      const f = await fixture("guard");
      await assert.rejects(saveCharacterProfile(f.novelId, f.characterId, {changes: [{field: "name", before: "林默", after: "林一"}]}), conflict);
      await prisma.character.create({data: {novelId: f.novelId, name: "老张", aliasesJson: '["林一"]', role: "配角"}});
      await assert.rejects(scan(f), conflict);
    });
    await t.test("a manuscript workspace cannot be silently renamed through the base-chapter flow", async () => {
      const f = await fixture("manuscript-boundary");
      const id = await scan(f);
      await prisma.manuscriptProject.create({data: {novelId: f.novelId}});
      await assert.rejects(scan(f), error => conflict(error) && /修订副本/.test(error.message));
      await assert.rejects(apply(f, id), conflict);
      assert.equal((await character(f)).name, "林默");
      assert.equal((await read(f, id)).operation.status, "preview");
    });
    await t.test("completed prose replacements queue retrieval rebuilds after chapter writes", async () => {
      const {ragConfig} = require("../../dist/config/rag");
      const enabled = ragConfig.enabled;
      ragConfig.enabled = true;
      try {
        const f = await fixture("indexes");
        await prisma.chapter.create({data: {id: "indexed-chapter", novelId: f.novelId, title: "账目", order: 1, content: "林默记账。"}});
        await apply(f, await scan(f));
        assert.equal(await prisma.ragIndexJob.count({where: {ownerType: "chapter", ownerId: "indexed-chapter", jobType: "upsert"}}), 1);
        assert.equal(await prisma.ragIndexJob.count({where: {ownerType: "character", ownerId: f.characterId, jobType: "upsert"}}), 1);
        assert.equal(await prisma.ragIndexJob.count({where: {ownerType: "novel", ownerId: f.novelId, jobType: "upsert"}}), 1);
        await revert(f, (await prisma.characterRenameOperation.findFirstOrThrow({where: {novelId: f.novelId}})).id);
        assert.equal(await prisma.ragIndexJob.count({where: {ownerType: "character", ownerId: f.characterId, jobType: "upsert"}}), 2,
          "revert queues a second rebuild once, without duplicating the apply batch");
      } finally {ragConfig.enabled = enabled;}
    });
    await t.test("corrupt selection can still be reverted; corrupt aliases release the novel lock", async () => {
      const f = await fixture("corrupt-json");
      await prisma.chapter.create({data: {id: "corrupt-chapter", novelId: f.novelId, title: "夜班", order: 1, content: "林默记账。"}});
      const id = await scan(f);
      // Leave preview so claim cannot rewrite selectionJson from the apply request payload.
      await prisma.characterRenameOperation.update({where: {id}, data: {status: "partial", selectionJson: "{not-json"}});
      await assert.rejects(apply(f, id), error => conflict(error) && /确认选择已损坏/.test(error.message));
      const afterApply = await prisma.characterRenameOperation.findUniqueOrThrow({where: {id}});
      assert.equal(afterApply.status, "partial");
      assert.equal(afterApply.activeNovelId, f.novelId, "corrupt selection keeps occupancy so the author can revert");
      assert.equal(afterApply.errorUiMessageJson && JSON.parse(afterApply.errorUiMessageJson).key, "characterRename:selectionCorrupt");
      await assert.rejects(assertNoCharacterRename(prisma, f.novelId), conflict);
      await revert(f, id);
      assert.equal((await prisma.characterRenameOperation.findUniqueOrThrow({where: {id}})).status, "reverted");
      assert.equal((await character(f)).name, "林默");
      await assertNoCharacterRename(prisma, f.novelId);

      const blocked = await scan(f);
      await apply(f, blocked);
      await prisma.characterRenameOperation.update({where: {id: blocked}, data: {
        oldAliasesJson: "{bad-aliases", activeNovelId: f.novelId,
        status: "rolling_back", leaseOwner: null, leaseExpiresAt: null,
      }});
      await assert.rejects(revert(f, blocked), error => conflict(error) && /曾用名快照已损坏/.test(error.message));
      const afterCorruptAliases = await prisma.characterRenameOperation.findUniqueOrThrow({where: {id: blocked}});
      assert.equal(afterCorruptAliases.status, "rolling_back");
      assert.equal(afterCorruptAliases.errorUiMessageJson && JSON.parse(afterCorruptAliases.errorUiMessageJson).key, "characterRename:aliasSnapshotCorrupt");
      assert.equal(afterCorruptAliases.activeNovelId, null, "corrupt aliases that block revert release the book lock");
      await assertNoCharacterRename(prisma, f.novelId);
    });
    await t.test("chapter exclusions are shared by live planning rows and the new version", async () => {
      const f = await fixture("exclusions");
      await prisma.chapter.createMany({data: [1, 2].map(order => ({id: `excluded-${order}`, novelId: f.novelId, order, title: "夜班", content: "林默值守。"}))});
      const volume = await prisma.volumePlan.create({data: {novelId: f.novelId, sortOrder: 1, title: "值守"}});
      const chapters = [];
      for (const chapterOrder of [1, 2]) chapters.push(await prisma.volumeChapterPlan.create({data: {volumeId: volume.id, chapterOrder, chapterId: `excluded-${chapterOrder}`, title: "夜班", summary: "林默值守"}}));
      await prisma.volumePlanVersion.create({data: {novelId: f.novelId, version: 1, status: "active", contentJson: JSON.stringify({volumes: [{id: volume.id, title: volume.title, chapters}], activeVersionId: null})}});
      await apply(f, await scan(f), {...empty(), excludedChapterIds: ["excluded-1"]});
      const version = await prisma.volumePlanVersion.findFirstOrThrow({where: {novelId: f.novelId, status: "active"}});
      const projected = JSON.parse(version.contentJson).volumes[0].chapters;
      assert.equal(projected[0].summary, "林默值守");
      assert.equal(projected[1].summary, "林一值守");
      assert.equal((await prisma.volumePlan.findUniqueOrThrow({where: {id: volume.id}})).sourceVersionId, version.id);
      assert.equal((await prisma.chapter.findUniqueOrThrow({where: {id: "excluded-1"}})).content, "林默值守。");
      assert.equal((await prisma.chapter.findUniqueOrThrow({where: {id: "excluded-2"}})).content, "林一值守。");
    });
    await t.test("subsequent renames must be rolled back in reverse order", async () => {
      const f = await fixture("ordered");
      const first = await scan(f, {mode: "story"});
      await apply(f, first);
      const second = await scan(f, {mode: "story", newName: "张成"});
      await apply(f, second);
      await assert.rejects(revert(f, first), conflict);
      await revert(f, second);
      assert.equal((await character(f)).name, "林一");
      await revert(f, first);
      assert.equal((await character(f)).name, "林默");
    });
    await t.test("versioned planning and adopted outline keep immutable source identity", async () => {
      const f = await fixture("versions");
      const volume = await prisma.volumePlan.create({data: {novelId: f.novelId, sortOrder: 1, title: "林默的夜班", summary: "林默独自值守"}});
      const doc = {novelId: f.novelId, workspaceVersion: "v2", volumes: [{id: volume.id, novelId: f.novelId, sortOrder: 1, title: volume.title, summary: volume.summary, chapters: []}], activeVersionId: "version-original", derivedOutline: "林默的故事"};
      await prisma.volumePlanVersion.create({data: {id: "version-original", novelId: f.novelId, version: 1, status: "active", contentJson: JSON.stringify(doc)}});
      await prisma.volumePlan.update({where: {id: volume.id}, data: {sourceVersionId: "version-original"}});
      const project = await prisma.outlineProject.create({data: {id: "outline-project", title: "故事", boundNovelId: f.novelId}});
      const {createEmptyOutlineDocument} = await import("@ai-novel/shared/types/outline");
      const {outlineHash} = require("../../dist/modules/planning/outline/openBook/domain/mapping");
      const source = createEmptyOutlineDocument("林默的故事");
      source.story.premise = "林默值夜。";
      source.characters = [{nodeId: "hero", name: "林默", arcDirection: "守住店铺", appearanceNodeIds: []}];
      const sourceHash = outlineHash(source);
      const revision = await prisma.outlineRevision.create({data: {id: "outline-revision", projectId: project.id, version: 1, documentJson: JSON.stringify(source), sourceType: "author"}});
      await prisma.outlineProject.update({where: {id: project.id}, data: {currentVersion: 1, currentRevisionId: revision.id}});
      const binding = await prisma.outlineBookBinding.create({data: {id: "outline-binding", novelId: f.novelId, projectId: project.id, revisionId: revision.id, revisionVersion: 1, sourceDocumentHash: sourceHash, requestKey: "bind-request", requestHash: "request-hash", mappingJson: '{"chapters":[],"volumes":[],"characters":[],"payoffs":[]}', policyJson: '{"rules":[{"nodeId":"hero","field":"name","mode":"preserve","value":"林默"}]}', postCreateStateJson: "{}"}});
      const id = await scan(f);
      await apply(f, id);
      const active = await prisma.volumePlanVersion.findFirstOrThrow({where: {novelId: f.novelId, status: "active"}});
      assert.equal(JSON.parse(active.contentJson).volumes[0].title, "林一的夜班");
      assert.equal(JSON.parse(active.contentJson).activeVersionId, active.id);
      assert.equal((await prisma.volumePlan.findUniqueOrThrow({where: {id: volume.id}})).sourceVersionId, active.id);
      assert.equal((await prisma.outlineRevision.findUniqueOrThrow({where: {id: revision.id}})).documentJson, revision.documentJson);
      assert.equal((await prisma.outlineBookBinding.findUniqueOrThrow({where: {id: binding.id}} )).sourceDocumentHash, sourceHash);
      assert.match(await readRenamedOutline(prisma, binding.id, revision.documentJson), /林一/);
      const {assertOutlineReference, readOutlinePlanningState} = require("../../dist/modules/planning/outline/constraints");
      await assertOutlineReference(prisma, f.novelId, {bindingId: binding.id, revisionId: revision.id, sourceDocumentHash: sourceHash, policyVersion: 1});
      assert.equal((await readOutlinePlanningState(prisma, f.novelId)).document.characters[0].name, "林一");
      assert.equal(JSON.parse((await prisma.outlineBookBinding.findUniqueOrThrow({where: {id: binding.id}})).policyJson).rules[0].value, "林一");
      await revert(f, id);
      assert.equal(await readRenamedOutline(prisma, binding.id, revision.documentJson), revision.documentJson);
      assert.equal(JSON.parse((await prisma.volumePlanVersion.findFirstOrThrow({where: {novelId: f.novelId, status: "active"}})).contentJson).volumes[0].title, volume.title);
      assert.equal(await prisma.volumePlanVersion.count({where: {novelId: f.novelId}}), 3);
    });
  } finally {await prisma.$disconnect();}
});
