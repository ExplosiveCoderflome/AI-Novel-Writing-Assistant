import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { RagConnectionTestResult } from "@ai-novel/shared/types/ragConnectivity";
import { createUiFeedback, feedbackFromResponse, presentUiFeedback, localizeMessage, useTranslation, formatNumber, type UiFeedback } from "@/i18n";
import { Button } from "@/components/ui/button";

interface ConnectionTestControlProps<T> {
  input: T;
  label: string;
  hint: string;
  disabled: boolean;
  runTest: (input: T, signal: AbortSignal) => Promise<ApiResponse<RagConnectionTestResult>>;
}

export default function ConnectionTestControl<T>({ input, label, hint, disabled, runTest }: ConnectionTestControlProps<T>) {
  const { t } = useTranslation("knowledge");
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState<{
    input: T;
    pending: boolean;
    result?: RagConnectionTestResult;
    error?: UiFeedback;
  }>();
  const current = state?.input === input ? state : undefined;

  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, [input]);

  async function testConnection() {
    if (request.current || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    setState({ input, pending: true });
    try {
      const response = await runTest(input, controller.signal);
      if (controller.signal.aborted) return;
      if (!response.success || !response.data) {
        const fallback = createUiFeedback("knowledge:completion.noResult", "未收到连接测试结果，请重试。");
        setState({ input, pending: false, error: response.error && !response.uiMessage ? response.error : feedbackFromResponse(response, fallback) });
        return;
      }
      setState({ input, pending: false, result: response.data });
    } catch (error) {
      if (!controller.signal.aborted) {
        setState({ input, pending: false, error: error instanceof Error ? error : createUiFeedback("knowledge:completion.testFailed", "连接测试失败，请重试。") });
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => void testConnection()}
          disabled={disabled || current?.pending} aria-label={label} aria-busy={current?.pending ?? false}>
          {current?.pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {t(current?.pending ? "completion.testing" : "completion.testConnection")}
        </Button>
        <p className="text-xs leading-5 text-muted-foreground">{hint}</p>
      </div>
      <div role="status" aria-live="polite" aria-atomic="true" className="min-h-5 text-sm">
        {current?.result ? (
          <p className={current.result.ok ? "text-success" : "text-destructive"}>
            {localizeMessage(current.result.uiMessage, current.result.message)} <span className="text-xs text-muted-foreground">{t("completion.duration", { duration: formatNumber(current.result.durationMs) })}</span>
          </p>
        ) : current?.error ? <p className="text-destructive">{presentUiFeedback(current.error)}</p> : null}
      </div>
    </div>
  );
}
