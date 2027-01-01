import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { getQuickSetupStatus } from "@/api/onboarding";
import { queryKeys } from "@/api/queryKeys";
import { useSettingsModal } from "@/pages/settings/settingsModalState";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { useDemoModel } from "@/components/layout/demo/useDemoModelConnection";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n } from "@/i18n";
import QuickSetupDialog from "./QuickSetupDialog";
import {
  shouldOpenAutomaticSetupPrompt,
  shouldOpenSetupPromptForRoute,
} from "./creationSetupState";

const DISMISSED_STORAGE_KEY = "ai-novel.quick-setup.dismissed.v1";

interface CreationSetupContextValue {
  readyForCreation: boolean;
  loading: boolean;
  statusError: boolean;
  openModelSettings: () => void;
  openQuickSetup: () => void;
  requireCreationSetup: () => boolean;
}

const CreationSetupContext = createContext<CreationSetupContextValue>({
  readyForCreation: true,
  loading: true,
  statusError: false,
  openModelSettings: () => undefined,
  openQuickSetup: () => undefined,
  requireCreationSetup: () => true,
});

export function useCreationSetup(): CreationSetupContextValue {
  return useContext(CreationSetupContext);
}

export function CreationSetupProvider({ children }: { children: ReactNode }) {
  const demoSession = useDemoSession();
  const demoModel = useDemoModel();
  if (demoSession && !demoModel) {
    const notifyShowcaseOnly = () => {
      toast.info(uiI18n.t("showcaseAiDisabledNotice", { ns: "demo" }), {
        id: "demo-showcase:ai-disabled",
        duration: 6000,
        closeButton: true,
      });
    };
    return (
      <CreationSetupContext.Provider value={{
        readyForCreation: false,
        loading: false,
        statusError: false,
        openModelSettings: notifyShowcaseOnly,
        openQuickSetup: notifyShowcaseOnly,
        requireCreationSetup: () => {
          notifyShowcaseOnly();
          return false;
        },
      }}>{children}</CreationSetupContext.Provider>
    );
  }
  if (!demoModel) return <RegularCreationSetupProvider>{children}</RegularCreationSetupProvider>;
  const readyForCreation = demoModel.phase === "ready";
  return (
    <CreationSetupContext.Provider value={{
      readyForCreation,
      loading: demoModel.phase === "loading",
      statusError: demoModel.phase === "error",
      openModelSettings: demoModel.openSettings,
      openQuickSetup: demoModel.openSettings,
      requireCreationSetup: () => {
        if (!readyForCreation) demoModel.openSettings();
        return readyForCreation;
      },
    }}>{children}</CreationSetupContext.Provider>
  );
}

function RegularCreationSetupProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { open: settingsModalOpen, openSettings, closeSettings } = useSettingsModal();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [forceConfiguration, setForceConfiguration] = useState(false);
  const [automaticPromptChecked, setAutomaticPromptChecked] = useState(false);
  const statusQuery = useQuery({
    queryKey: queryKeys.settings.quickSetup,
    queryFn: getQuickSetupStatus,
    staleTime: 60_000,
    retry: 1,
  });
  const readyForCreation = statusQuery.data?.data?.readyForCreation === true;

  const openModelSettings = useCallback(() => {
    setDialogOpen(false);
    setForceConfiguration(false);
    openSettings({ tab: "providers" });
  }, [openSettings]);

  const openQuickSetup = useCallback(() => {
    closeSettings();
    setForceConfiguration(readyForCreation);
    setDialogOpen(true);
  }, [closeSettings, readyForCreation]);

  const requireCreationSetup = useCallback(() => {
    if (readyForCreation) {
      return true;
    }
    closeSettings();
    setForceConfiguration(false);
    setDialogOpen(true);
    return false;
  }, [closeSettings, readyForCreation]);

  useEffect(() => {
    if (automaticPromptChecked || !statusQuery.isSuccess || settingsModalOpen) {
      return;
    }
    setAutomaticPromptChecked(true);
    if (readyForCreation) {
      window.localStorage.removeItem(DISMISSED_STORAGE_KEY);
      return;
    }
    if (shouldOpenAutomaticSetupPrompt({
      statusResolved: statusQuery.isSuccess,
      readyForCreation,
      dismissed: window.localStorage.getItem(DISMISSED_STORAGE_KEY) === "true",
      modelSettingsOpen: settingsModalOpen,
    })) {
      setForceConfiguration(false);
      setDialogOpen(true);
    }
  }, [automaticPromptChecked, settingsModalOpen, readyForCreation, statusQuery.isSuccess]);

  useEffect(() => {
    if (shouldOpenSetupPromptForRoute({
      statusResolved: statusQuery.isSuccess,
      readyForCreation,
      pathname: location.pathname,
      modelSettingsOpen: settingsModalOpen,
    })) {
      setForceConfiguration(false);
      setDialogOpen(true);
    }
  }, [location.pathname, settingsModalOpen, readyForCreation, statusQuery.isSuccess]);

  const handleOpenChange = (open: boolean) => {
    setDialogOpen(open);
    if (!open && !readyForCreation) {
      window.localStorage.setItem(DISMISSED_STORAGE_KEY, "true");
    }
    if (!open) {
      setForceConfiguration(false);
    }
  };

  const value = useMemo<CreationSetupContextValue>(() => ({
    readyForCreation,
    loading: statusQuery.isPending,
    statusError: statusQuery.isError,
    openModelSettings,
    openQuickSetup,
    requireCreationSetup,
  }), [
    openModelSettings,
    openQuickSetup,
    readyForCreation,
    requireCreationSetup,
    statusQuery.isError,
    statusQuery.isPending,
  ]);

  return (
    <CreationSetupContext.Provider value={value}>
      {children}
      {dialogOpen && <QuickSetupDialog
        open={dialogOpen}
        onOpenChange={handleOpenChange}
        status={statusQuery.data?.data ?? null}
        loading={statusQuery.isPending}
        error={statusQuery.isError}
        onRetry={() => void statusQuery.refetch()}
        forceConfiguration={forceConfiguration}
      />}
    </CreationSetupContext.Provider>
  );
}
