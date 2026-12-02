import { lazy, Suspense } from "react";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { DemoModelForm } from "@/components/layout/demo/DemoModelForm";
import { useDemoModel } from "@/components/layout/demo/useDemoModelConnection";

const ModelProviderSettings = lazy(() => import("../SettingsPage"));

export function ModelSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const demoModel = useDemoModel();
  if (demoModel) return <Dialog open={open} onOpenChange={onOpenChange}>
    <AppDialogContent title="体验空间的模型设置" description="为当前标签页选择写作模型和授权密钥。" className="max-w-lg">
      {open ? <DemoModelForm onSaved={() => onOpenChange(false)} /> : null}
    </AppDialogContent>
  </Dialog>;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        title="模型与厂商"
        description="管理创作使用的模型厂商、连接信息和可用模型。"
        className="max-w-5xl"
        bodyClassName="min-h-[min(32rem,65dvh)] p-4 sm:p-6"
      >
        <Suspense fallback={<div role="status" className="py-8 text-sm text-muted-foreground">正在加载模型配置…</div>}>
          {open ? <ModelProviderSettings embedded /> : null}
        </Suspense>
      </AppDialogContent>
    </Dialog>
  );
}
