import { useEffect, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  getAPIKeySettings,
  getLLMSelectionSetting,
  getModelRoutes,
  saveLLMSelectionSetting,
} from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { resolvePreferredLLMSelection } from "@/lib/llmSelection";
import { useLLMStore } from "@/store/llmStore";
import { useDemoSession } from "./demo/DemoRuntime";
import { useDemoModel } from "./demo/useDemoModelConnection";

export default function LLMSelectionBootstrap() {
  const demoSession = useDemoSession();
  const demo = useDemoModel();
  return demoSession || demo ? null : <StandardLLMSelectionBootstrap />;
}

function StandardLLMSelectionBootstrap() {
  const store = useLLMStore();
  const queryClient = useQueryClient();

  const selectionQuery = useQuery({
    queryKey: queryKeys.settings.llmSelection,
    queryFn: getLLMSelectionSetting,
    staleTime: 5 * 60 * 1000,
  });
  const apiKeySettingsQuery = useQuery({
    queryKey: queryKeys.settings.apiKeys,
    queryFn: getAPIKeySettings,
    staleTime: 5 * 60 * 1000,
  });
  const modelRoutesQuery = useQuery({
    queryKey: queryKeys.settings.modelRoutes,
    queryFn: getModelRoutes,
    staleTime: 5 * 60 * 1000,
  });

  const saveSelectionMutation = useMutation({
    mutationFn: saveLLMSelectionSetting,
    onSuccess: (response) => {
      queryClient.setQueryData(queryKeys.settings.llmSelection, response);
    },
  });

  const primaryRouteSelection = useMemo(() => {
    const routes = modelRoutesQuery.data?.data?.routes ?? [];
    if (routes.length === 0) return null;
    const byTask = new Map(routes.map((row) => [row.taskType, row]));
    const primary = byTask.get("writer") ?? byTask.get("planner") ?? routes[0];
    if (!primary?.provider?.trim() || !primary?.model?.trim()) return null;
    return {
      provider: primary.provider.trim() as LLMProvider,
      model: primary.model.trim(),
      temperature: primary.temperature,
      ...(typeof primary.maxTokens === "number" && primary.maxTokens >= 256 ? { maxTokens: primary.maxTokens } : {}),
    };
  }, [modelRoutesQuery.data?.data?.routes]);

  const resolvedSelection = useMemo(() => {
    if (store.hasHydratedSelection) {
      return null;
    }
    if (primaryRouteSelection) {
      return primaryRouteSelection;
    }
    if (!selectionQuery.isSuccess && !selectionQuery.isError) {
      return null;
    }
    const savedSelection = selectionQuery.data?.data ?? null;
    if (!apiKeySettingsQuery.isSuccess && !apiKeySettingsQuery.isError) {
      return null;
    }
    if (savedSelection && apiKeySettingsQuery.isError) {
      return savedSelection;
    }
    return resolvePreferredLLMSelection(
      savedSelection,
      apiKeySettingsQuery.data?.data ?? [],
      {
        temperature: store.temperature,
        maxTokens: store.maxTokens,
      },
    );
  }, [
    apiKeySettingsQuery.data?.data,
    apiKeySettingsQuery.isError,
    apiKeySettingsQuery.isSuccess,
    primaryRouteSelection,
    selectionQuery.data?.data,
    selectionQuery.isError,
    selectionQuery.isSuccess,
    store.hasHydratedSelection,
    store.maxTokens,
    store.temperature,
  ]);

  useEffect(() => {
    if (store.hasHydratedSelection || !resolvedSelection) {
      return;
    }
    store.setSelection(resolvedSelection);
    const savedSelection = selectionQuery.data?.data ?? null;
    if (
      !savedSelection
      || savedSelection.provider !== resolvedSelection.provider
      || savedSelection.model !== resolvedSelection.model
      || savedSelection.temperature !== resolvedSelection.temperature
      || savedSelection.maxTokens !== resolvedSelection.maxTokens
    ) {
      saveSelectionMutation.mutate(resolvedSelection);
    }
  }, [resolvedSelection, saveSelectionMutation, selectionQuery.data?.data, store]);

  // Keep llmStore synchronized whenever the author updates primary model routes in System Settings.
  useEffect(() => {
    if (!store.hasHydratedSelection || !primaryRouteSelection) {
      return;
    }
    if (
      store.provider !== primaryRouteSelection.provider
      || store.model !== primaryRouteSelection.model
    ) {
      store.setSelection(primaryRouteSelection);
    }
  }, [primaryRouteSelection, store]);

  return null;
}
