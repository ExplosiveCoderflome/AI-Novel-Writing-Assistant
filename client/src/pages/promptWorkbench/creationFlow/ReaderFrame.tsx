import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useRef, type ReactNode } from "react";
import { BookOpen, Maximize2, Minimize2, X } from "lucide-react";

export interface ReadingControls {
  focused: boolean;
  toggleFocus: () => void;
  backToMap: () => void;
}
export function ReaderFrame({ identity, title, breadcrumb, kind, focused, toggleFocus, backToMap, children }: ReadingControls & {
  identity?:string; title: string; breadcrumb: string; kind: string; children: ReactNode;
}) {
  useUiTranslation("promptWorkbench");
  const heading = useRef<HTMLHeadingElement>(null);
  const focusIdentity=identity ?? title;
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [focusIdentity]);
  return <section className="flow-reader" aria-label={uiI18n.t("flowDetails",{ns:"promptWorkbench",title})}>
    <div className="flow-reader-bar">
      <span className="flow-reader-breadcrumb"><BookOpen size={15} />{breadcrumb}<span>/</span>{kind}</span>
      <button type="button" className="flow-expand" onClick={toggleFocus} aria-pressed={focused}>
        {focused ? <Minimize2 size={15} /> : <Maximize2 size={15} />}{focused ? uiI18n.t("flowReturnToSplitView", {ns: "promptWorkbench"}) : uiI18n.t("flowFocusOnReading", {ns: "promptWorkbench"})}
      </button>
      <button className="reader-close" type="button" aria-label={uiI18n.t("flowCloseDetailsAndReturnToTheFlowchart", {ns: "promptWorkbench"})} title={uiI18n.t("flowCloseDetailsAndReturnToTheFlowchart", {ns: "promptWorkbench"})} onClick={backToMap}><X size={17} /></button>
    </div>
    <div className="reader-scroll" tabIndex={0} aria-label={uiI18n.t("flowReadTheStepAndCompletePrompt", {ns: "promptWorkbench"})}>
      <div className="reader-paper"><h2 tabIndex={-1} ref={heading}>{title}</h2>{children}</div>
    </div>
  </section>;
}
