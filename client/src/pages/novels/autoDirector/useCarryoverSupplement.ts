import { useCallback, useEffect, useRef, useState } from "react";
import type { BookAnalysisSectionKey } from "@ai-novel/shared/types/bookAnalysis";
import { getBookAnalysis, supplementBookAnalysisSections } from "@/api/bookAnalysis";
import { i18n as uiI18n } from "@/i18n";

const POLL_INTERVAL_MS = 2_500;
const MAX_POLL_ATTEMPTS = 120;

export interface CarryoverSupplementState {
  isSupplementing: boolean;
  progress: number;
  currentLabel: string | null;
  error: string | null;
  startSupplement: (bookAnalysisId: string, sectionKeys: BookAnalysisSectionKey[]) => Promise<void>;
}

export function useCarryoverSupplement(
  bookAnalysisId: string,
  onCompleted: () => void,
): CarryoverSupplementState {
  const [isSupplementing, setIsSupplementing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentLabel, setCurrentLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCompletedRef = useRef(onCompleted);
  onCompletedRef.current = onCompleted;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    runIdRef.current += 1;
    clearTimer();
    setIsSupplementing(false);
    setProgress(0);
    setCurrentLabel(null);
    setError(null);
    return () => {
      runIdRef.current += 1;
      clearTimer();
    };
  }, [bookAnalysisId, clearTimer]);

  const startSupplement = useCallback(async (
    targetAnalysisId: string,
    sectionKeys: BookAnalysisSectionKey[],
  ) => {
    if (!targetAnalysisId || sectionKeys.length === 0) {
      return;
    }
    const runId = ++runIdRef.current;
    clearTimer();
    setIsSupplementing(true);
    setProgress(0);
    setCurrentLabel(null);
    setError(null);

    const isActive = () => runIdRef.current === runId;

    const poll = async (attempt: number) => {
      if (!isActive()) {
        return;
      }
      if (attempt >= MAX_POLL_ATTEMPTS) {
        setIsSupplementing(false);
        setError(uiI18n.t("supplementMissingFailed", { ns: "novelSetup" }));
        return;
      }
      try {
        const res = await getBookAnalysis(targetAnalysisId);
        if (!isActive()) {
          return;
        }
        const detail = res.data;
        if (!detail) {
          throw new Error(res.error || uiI18n.t("supplementMissingFailed", { ns: "novelSetup" }));
        }
        setProgress(Math.round(Math.min(1, Math.max(0, detail.progress ?? 0)) * 100));
        setCurrentLabel(detail.currentItemLabel ?? null);
        if (detail.status === "succeeded") {
          setIsSupplementing(false);
          onCompletedRef.current();
          return;
        }
        if (detail.status === "failed" || detail.status === "cancelled" || detail.status === "archived") {
          setIsSupplementing(false);
          setError(detail.lastError || uiI18n.t("supplementMissingFailed", { ns: "novelSetup" }));
          return;
        }
        timerRef.current = setTimeout(() => {
          void poll(attempt + 1);
        }, POLL_INTERVAL_MS);
      } catch (pollError) {
        if (!isActive()) {
          return;
        }
        setIsSupplementing(false);
        setError(
          pollError instanceof Error && pollError.message
            ? pollError.message
            : uiI18n.t("supplementMissingFailed", { ns: "novelSetup" }),
        );
      }
    };

    try {
      const response = await supplementBookAnalysisSections(targetAnalysisId, sectionKeys);
      if (!isActive()) {
        return;
      }
      const detail = response.data;
      if (detail?.status === "succeeded") {
        setIsSupplementing(false);
        setProgress(100);
        onCompletedRef.current();
        return;
      }
      setProgress(Math.round(Math.min(1, Math.max(0, detail?.progress ?? 0)) * 100));
      setCurrentLabel(detail?.currentItemLabel ?? null);
      timerRef.current = setTimeout(() => {
        void poll(1);
      }, POLL_INTERVAL_MS);
    } catch (submitError) {
      if (!isActive()) {
        return;
      }
      setIsSupplementing(false);
      setError(
        submitError instanceof Error && submitError.message
          ? submitError.message
          : uiI18n.t("supplementMissingFailed", { ns: "novelSetup" }),
      );
    }
  }, [clearTimer]);

  return {
    isSupplementing,
    progress,
    currentLabel,
    error,
    startSupplement,
  };
}
