import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import MarkdownViewer from "./MarkdownViewer";

interface StreamOutputProps {
  isStreaming: boolean;
  content: string;
  onAbort?: () => void;
  title?: string;
  emptyText?: string;
  error?: string | null;
}

export default function StreamOutput({ isStreaming, content, onAbort, title = "AI 输出", emptyText = "等待流式输出...", error }: StreamOutputProps) {
  useUiTranslation("commonControls");
  const wordCount = content.trim().length;

  return (
    <motion.div
      className="min-w-0 w-full max-w-full overflow-hidden rounded-md border bg-card p-4"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{title}</span>
        <div className="flex items-center gap-2">
          {isStreaming ? (
            <span className="text-xs text-muted-foreground">{uiI18n.t("generating", {ns: "commonControls"})}</span>
          ) : (
            <span className="text-xs text-muted-foreground"><UiText namespace="commonControls" messageKey="characterCount" values={{wordCount: (wordCount)}} /></span>
          )}
          {isStreaming && onAbort ? (
            <Button size="sm" variant="secondary" onClick={onAbort}>{uiI18n.t("stopGeneration", {ns: "commonControls"})}</Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div role="alert" className="mb-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs leading-6 text-destructive">
          {error}
        </div>
      ) : null}

      {content || !error ? <MarkdownViewer content={content || emptyText} /> : null}
    </motion.div>
  );
}
