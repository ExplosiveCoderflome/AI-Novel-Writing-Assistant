const { prisma } = require("../../dist/db/prisma");
const { buildVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { persistActiveVolumeWorkspace } = require("../../dist/services/novel/volume/volumeWorkspacePersistence");

async function seedBookWithVolumes(tag) {
  const novel = await prisma.novel.create({
    data: {
      title: `阶段1测试作品-${tag}`,
      outline: "原始作品大纲",
      structuredOutline: "原始结构化大纲",
      storyWorldSliceJson: JSON.stringify({ title: "青云坊市切片", summary: "坊市灵植交易边界" }),
    },
  });

  const c1 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 1,
      title: "第一章 原名",
      content: "程秩低声说：“这批灵谷不能现在出手。”\n窗外雨声渐密。",
      expectation: "第一章摘要",
    },
  });
  const c2 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 2,
      title: "第二章 原名",
      content: "",
      expectation: "第二章原摘要",
    },
  });
  const c3 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 3,
      title: "第三章 原名",
      content: "第三章保持不变的正文。",
      expectation: "第三章原摘要",
    },
  });

  const volumeId = `vol-${tag}`;
  const doc = buildVolumeWorkspaceDocument({
    novelId: novel.id,
    volumes: [
      {
        id: volumeId,
        novelId: novel.id,
        sortOrder: 1,
        title: "第一卷 坊市起势",
        summary: "第一卷原简介",
        openPayoffs: [],
        status: "active",
        chapters: [
          {
            id: `plan-${tag}-1`,
            volumeId,
            chapterId: c1.id,
            chapterOrder: 1,
            title: c1.title,
            summary: "第一章摘要",
            payoffRefs: [],
          },
          {
            id: `plan-${tag}-2`,
            volumeId,
            chapterId: c2.id,
            chapterOrder: 2,
            title: c2.title,
            summary: "第二章原摘要",
            payoffRefs: [],
          },
          {
            id: `plan-${tag}-3`,
            volumeId,
            chapterId: c3.id,
            chapterOrder: 3,
            title: c3.title,
            summary: "第三章原摘要",
            payoffRefs: [],
          },
        ],
      },
    ],
  });

  const version = await prisma.volumePlanVersion.create({
    data: {
      novelId: novel.id,
      version: 1,
      status: "active",
      contentJson: JSON.stringify(doc),
    },
  });
  const syncedDoc = { ...doc, activeVersionId: version.id };
  await prisma.volumePlanVersion.update({
    where: { id: version.id },
    data: { contentJson: JSON.stringify(syncedDoc) },
  });
  await prisma.$transaction(async (tx) => {
    await persistActiveVolumeWorkspace(tx, novel.id, syncedDoc, version.id);
  });

  return { novel, chapters: [c1, c2, c3], volumeId, version };
}

module.exports = { seedBookWithVolumes };
