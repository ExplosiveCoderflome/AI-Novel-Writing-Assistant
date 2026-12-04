import "dotenv/config";
import { prisma } from "./prisma";
import { seedDemoSampleNovels } from "./demoSampleNovels";
import {
  ensureSystemResourceStarterData,
  hasSystemResourceBootstrapChanges,
} from "../services/bootstrap/SystemResourceBootstrapService";

async function main(): Promise<void> {
  const report = await ensureSystemResourceStarterData({ mode: "sync_existing" });

  if (hasSystemResourceBootstrapChanges(report)) {
    console.log("系统内置创作资源同步完成。", report);
  } else {
    console.log("系统内置创作资源已是最新，无需同步。");
  }

  if (process.env.AI_NOVEL_DEMO_SEED_SAMPLES === "1") {
    const sampleReport = await seedDemoSampleNovels();
    console.log("Demo 中英文示例作品预置完成。", sampleReport);
  }
}

main()
  .catch((error) => {
    console.error("种子数据写入失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
