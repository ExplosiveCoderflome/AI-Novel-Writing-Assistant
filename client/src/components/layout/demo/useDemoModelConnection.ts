import type { UiFeedback } from "@/i18n";
import { demoModelError } from "@/lib/demo/presentation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/api/queryKeys";
import { scopedBrowserKey } from "@/lib/demoSession";
import {
  authorizePendingCalls, clearModelProfile, defaultDemoModel, DemoModelError, getRegisteredModel,
  normalizeDemoProfile, profileChanged, putModelProfile, readTabModel, resolveTabKey, restoreModelProfile,
  requiresModelCorrection, storeTabModel, testDemoModelProfile, type DemoModelFeedback, type DemoModelProfile,
} from "@/lib/demo";
import { useLLMStore } from "@/store/llmStore";

const modelQueries = [queryKeys.settings.apiKeys, queryKeys.settings.llmSelection, queryKeys.settings.modelRoutes,
  queryKeys.settings.quickSetup, queryKeys.onboarding.firstNovel];
function waitForNetwork(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) { resolve(); return; }
    const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, 2500);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export function useDemoModelConnection(visitorId: string) {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<"loading" | "setup" | "ready" | "error">("loading");
  const [profile, setProfile] = useState<DemoModelProfile>(defaultDemoModel);
  const [notice, setNotice] = useState<UiFeedback>("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [canReuseKey, setCanReuseKey] = useState(false);
  const [feedback, setFeedback] = useState<DemoModelFeedback | null>(null);
  const active = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    let changes: BroadcastChannel;
    try { changes = new BroadcastChannel(scopedBrowserKey("model-settings")); }
    catch { return; }
    channel.current = changes;
    changes.onmessage = event => {
      if (event.data !== "cleared" && event.data !== "saved") return;
      active.current?.abort();
      if (event.data === "cleared") storeTabModel(visitorId, null);
      setAttempt(n => n + 1);
    };
    return () => { changes.close(); channel.current = null; };
  }, [visitorId]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    async function connect() {
      const tab = readTabModel(visitorId);
      const setup = await restoreModelProfile(visitorId, tab, signal);
      if (signal.aborted) return;
      let registration = setup.remote;
      setProfile(registration?.profile ?? tab?.profile ?? defaultDemoModel);
      setNotice(setup.messageUiMessage ?? setup.message);
      setCanReuseKey(false);
      setFeedback(registration?.feedback ?? null);
      if (!setup.ready || !tab || !registration || requiresModelCorrection(registration.feedback ?? null)) {
        useLLMStore.getState().setSelection({ provider: "", model: "" });
        setPhase("setup");
        return;
      }
      useLLMStore.getState().setSelection({ provider: "openai", model: registration.profile.model });
      setCanReuseKey(true);
      setPhase("ready");
      for (const key of modelQueries) void queryClient.invalidateQueries({ queryKey: key });
      while (!signal.aborted) {
        try {
          const status = await authorizePendingCalls(visitorId, tab, registration, signal, value => {
            if (!signal.aborted) setFeedback(value);
          });
          if (signal.aborted) return;
          if (status === "rejected") {
            setCanReuseKey(false);
            setPhase("setup");
            useLLMStore.getState().setSelection({ provider: "", model: "" });
            for (const key of modelQueries) void queryClient.invalidateQueries({ queryKey: key });
            return;
          }
          if (status === "changed") {
            setCanReuseKey(false);
            setNotice({key: "demo:profileChanged", fallback: profileChanged});
            setPhase("setup");
            useLLMStore.getState().setSelection({ provider: "", model: "" });
            const remote = await getRegisteredModel(visitorId, signal).catch(() => null);
            if (remote && !signal.aborted) setProfile(remote.profile);
            return;
          }
          if (status === "missing") registration = await putModelProfile(visitorId, tab.profile, signal);
          if (!signal.aborted) setNotice("");
        } catch (error) {
          if (signal.aborted) return;
          if (error instanceof DemoModelError && error.status === 401) {
            window.dispatchEvent(new Event("ai-novel:access-required"));
            return;
          }
          setNotice({key: "demo:reconnecting"});
          await waitForNetwork(signal);
        }
      }
    }
    void connect().catch(error => {
      if (signal.aborted) return;
      if (error instanceof DemoModelError && error.status === 401) {
        window.dispatchEvent(new Event("ai-novel:access-required"));
        return;
      }
      setCanReuseKey(false);
      setPhase("error");
      setNotice(error instanceof Error ? error : {key: "demo:settingsUnreadable"});
    });
    return () => controller.abort();
  }, [attempt, queryClient, visitorId]);

  useEffect(() => () => mutation.current?.abort(), [visitorId]);

  async function update(profileInput: DemoModelProfile | null, enteredKey = "") {
    if (mutation.current) throw demoModelError("正在保存模型设置，请稍候。", "savingSettings");
    const profile = profileInput && normalizeDemoProfile(profileInput);
    const apiKey = profile ? resolveTabKey(profile, enteredKey, canReuseKey ? readTabModel(visitorId) : null) : "";
    active.current?.abort();
    const controller = new AbortController();
    mutation.current = controller;
    setSaving(true);
    try {
      if (profile && apiKey) {
        const remote = await putModelProfile(visitorId, profile, controller.signal);
        controller.signal.throwIfAborted();
        storeTabModel(visitorId, { profile: remote.profile, apiKey });
        channel.current?.postMessage("saved");
      } else {
        await clearModelProfile(visitorId, controller.signal);
        controller.signal.throwIfAborted();
        storeTabModel(visitorId, null);
        setCanReuseKey(false);
        setPhase("setup");
        channel.current?.postMessage("cleared");
      }
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) {
        setSaving(false);
        setAttempt(n => n + 1);
      }
    }
  }

  async function testConnection(profileInput: DemoModelProfile, enteredKey = "") {
    const nextProfile = normalizeDemoProfile(profileInput);
    const apiKey = resolveTabKey(nextProfile, enteredKey, canReuseKey ? readTabModel(visitorId) : null);
    const controller = new AbortController();
    return testDemoModelProfile(visitorId, nextProfile, apiKey, controller.signal);
  }

  return {
    phase, profile, notice, canReuseKey, feedback, saving, update, testConnection,
    retry: () => setAttempt(n => n + 1),
  };
}

export type DemoModelConnection = ReturnType<typeof useDemoModelConnection> & { openSettings: () => void };
export const DemoModelContext = createContext<DemoModelConnection | null>(null);
export const useDemoModel = () => useContext(DemoModelContext);
