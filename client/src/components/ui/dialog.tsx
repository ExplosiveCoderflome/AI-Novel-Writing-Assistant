import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => { useUiTranslation("uiControls"); return ((
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn("app-dialog-overlay fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]", className)}
    {...props}
  />
)); });
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, ...props }, ref) => { useUiTranslation("uiControls"); return ((
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        "app-dialog-content fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 rounded-xl border border-border/80 bg-background p-6 shadow-xl",
        className,
      )}
      {...props}
    >
      {children}
      <DialogClose className="absolute right-3.5 top-3.5 rounded-md p-1 opacity-70 transition-all duration-150 hover:bg-muted hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring">
        <X className="h-4 w-4" />
        <span className="sr-only">{uiI18n.t("closeDialog", {ns: "uiControls"})}</span>
      </DialogClose>
    </DialogPrimitive.Content>
  </DialogPortal>
)); });
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => { useUiTranslation("uiControls"); return ((
  <div className={cn("flex flex-col space-y-1.5 text-center sm:text-left", className)} {...props} />
)); };

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => { useUiTranslation("uiControls"); return ((
  <div className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)} {...props} />
)); };

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => { useUiTranslation("uiControls"); return ((
  <DialogPrimitive.Title ref={ref} className={cn("text-lg font-semibold leading-none tracking-tight", className)} {...props} />
)); });
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => { useUiTranslation("uiControls"); return ((
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-muted-foreground", className)} {...props} />
)); });
DialogDescription.displayName = DialogPrimitive.Description.displayName;

type AppDialogContentProps = React.ComponentPropsWithoutRef<typeof DialogContent> & {
  title: React.ReactNode;
  description?: React.ReactNode;
  bodyClassName?: string;
  footer?: React.ReactNode;
  footerClassName?: string;
  headerClassName?: string;
};

const AppDialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  AppDialogContentProps
>(({
  title,
  description,
  bodyClassName,
  children,
  className,
  footer,
  footerClassName,
  headerClassName,
  ...props
}, ref) => { useUiTranslation("uiControls"); return ((
  <DialogContent
    ref={ref}
    className={cn(
      "flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-1.5rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0",
      className,
    )}
    {...props}
  >
    <DialogHeader className={cn("shrink-0 border-b px-6 py-4 pr-12", headerClassName)}>
      <DialogTitle>{title}</DialogTitle>
      {description ? <DialogDescription>{description}</DialogDescription> : null}
    </DialogHeader>
    <div className={cn("min-h-0 flex-1 overflow-y-auto px-6 py-4", bodyClassName)}>
      {children}
    </div>
    {footer ? (
      <DialogFooter className={cn("shrink-0 border-t px-6 py-4", footerClassName)}>
        {footer}
      </DialogFooter>
    ) : null}
  </DialogContent>
)); });
AppDialogContent.displayName = "AppDialogContent";

export {
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogClose,
  DialogOverlay,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  AppDialogContent,
};
