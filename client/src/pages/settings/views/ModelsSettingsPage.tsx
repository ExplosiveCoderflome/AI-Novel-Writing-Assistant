import { InvocationHistorySection } from "../models/InvocationHistorySection";
import { ModelProxySection } from "../models/ModelProxySection";
import { WorldGenerationTimeoutSection } from "../models/WorldGenerationTimeoutSection";
import SettingsPage from "../SettingsPage";
import { SettingsShell } from "../components/SettingsShell";
import { APP_RUNTIME } from "@/lib/constants";

export default function ModelsSettingsPage() {
  return (
    <SettingsShell title="模型与厂商" description="添加并管理创作可用的模型厂商与模型。">
      {APP_RUNTIME === "desktop" && <ModelProxySection />}
      <SettingsPage />
      <WorldGenerationTimeoutSection />
      <InvocationHistorySection />
    </SettingsShell>
  );
}
