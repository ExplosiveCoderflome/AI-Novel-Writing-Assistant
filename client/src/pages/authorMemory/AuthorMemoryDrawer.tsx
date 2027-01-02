import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowUpRight, Sparkles, X } from "lucide-react";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { Link } from "react-router-dom";
import { useTranslation } from "@/i18n";
import { AuthorMemoryStream } from "./AuthorMemoryStream";

export interface AuthorMemoryDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AuthorMemoryDrawer({ open, onOpenChange }: AuthorMemoryDrawerProps) {
  const { t } = useTranslation(["settingsPages", "uiControls"]);

  return (
    <DialogPrimitive.Root open={open} modal={false} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby="author-memory-drawer-desc"
          onInteractOutside={(event) => event.preventDefault()}
          className="pointer-events-none fixed inset-0 z-50 focus:outline-none"
        >
          <WorkspaceColumns
            layoutId="author-memory-drawer"
            gap={0}
            minCenter={192}
            right={{ label: t("authorMemory.resizeDrawer"), initial: "448px", min: 352 }}
            className="grid h-full sm:workspace-split [&>[data-column-divider]]:pointer-events-auto"
          >
            <div className="hidden sm:block" aria-hidden="true" />
            <div className="pointer-events-auto flex min-h-0 flex-col border-l border-border/70 bg-background shadow-xl">
              <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border/50 px-5 py-4">
                <div className="min-w-0 space-y-1">
                  <DialogPrimitive.Title className="flex items-center gap-2 text-base font-semibold text-foreground">
                    <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span>{t("authorMemory.drawerTitle")}</span>
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description id="author-memory-drawer-desc" className="text-xs leading-5 text-muted-foreground">
                    {t("authorMemory.drawerSubtitle")}
                  </DialogPrimitive.Description>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <Link
                    to="/author-memory"
                    onClick={() => onOpenChange(false)}
                    className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <span>{t("authorMemory.openFullPage")}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  <DialogPrimitive.Close
                    aria-label={t("closeDialog", { ns: "uiControls" })}
                    className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </DialogPrimitive.Close>
                </div>
              </header>

              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                <AuthorMemoryStream compact onNavigate={() => onOpenChange(false)} />
              </div>
            </div>
          </WorkspaceColumns>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
