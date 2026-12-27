/// <reference types="vite/client" />
/// <reference types="vite-plugin-pages/client-react" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_API_TIMEOUT_MS?: string;
  readonly VITE_APP_VERSION?: string;
  readonly VITE_APP_BUILD_CHANNEL?: string;
  readonly VITE_APP_BUILD_SHA?: string;
  readonly VITE_WORLD_WIZARD_ENABLED?: string;
  readonly VITE_WORLD_VIS_ENABLED?: string;
  readonly VITE_MANUSCRIPT_REVISION_ENABLED?: string;
  readonly VITE_OUTLINE_FEEDBACK_ENABLED?: string;
  readonly VITE_CREATION_STUDIO_ENABLED?: string;
}

interface Window {
  __AI_NOVEL_RUNTIME__?: {
    accessToken?: string;
    mode?: "web" | "desktop";
    apiBaseUrl?: string;
    apiTimeoutMs?: number | string;
    isPackaged?: boolean;
    appVersion?: string;
    buildChannel?: string;
    buildSha?: string;
    isPortable?: boolean;
    updateChannel?: string;
    uiLocale?: import("./i18n/locale").UiLocale;
    uiFontSize?: import("./components/theme/uiFontSize").UiFontSize;
  };
  __AI_NOVEL_DESKTOP__?: {
    getDismissedOnboardingTips?: () => Promise<string[]>;
    dismissOnboardingTip?: (storageKey: string) => Promise<string[]>;
    setUiLocale?: (locale: import("./i18n/locale").UiLocale) => Promise<boolean>;
    setUiFontSize?: (size: import("./components/theme/uiFontSize").UiFontSize) => Promise<boolean>;
    getBootstrapSnapshot?: () => Promise<{
      state: "launching" | "starting-server" | "loading-ui" | "ready" | "error";
      stage: string;
      title: string;
      detail: string;
      logDir: string;
      logFile: string;
      updatedAt: string;
      canRetry: boolean;
    }>;
    getDataImportSnapshot?: () => Promise<{
      currentDatabasePath: string;
      currentDatabaseLikelyFresh: boolean;
      suggestedSourcePath: string | null;
      suggestedSourceLabel: string | null;
      backupDirectory: string;
    }>;
    subscribeBootstrapState?: (
      listener: (snapshot: {
        state: "launching" | "starting-server" | "loading-ui" | "ready" | "error";
        stage: string;
        title: string;
        detail: string;
        logDir: string;
        logFile: string;
        updatedAt: string;
        canRetry: boolean;
      }) => void,
    ) => (() => void) | void;
    notifyRendererReady?: () => void;
    notifyAppShellReady?: () => void;
    getUpdaterSnapshot?: () => Promise<{
      status: "disabled" | "idle" | "checking" | "update-available" | "downloading" | "downloaded" | "not-available" | "error";
      message: string;
      currentVersion: string;
      availableVersion: string | null;
      progressPercent: number | null;
      bytesPerSecond: number | null;
      channel: string;
      isPortable: boolean;
      isPackaged: boolean;
      isSupported: boolean;
      canInstall: boolean;
      errorCode?: "manifest-missing" | "network" | "unknown" | null;
      releaseUrl?: string | null;
      updatedAt: string;
      lastCheckedAt: string | null;
    }>;
    getLanAccessSnapshot?: () => Promise<{
      supported: boolean;
      enabled: boolean;
      running: boolean;
      restartRequired: boolean;
      url: string | null;
      accessToken: string | null;
    }>;
    setLanAccessEnabled?: (enabled: boolean) => Promise<{
      supported: boolean;
      enabled: boolean;
      running: boolean;
      restartRequired: boolean;
      url: string | null;
      accessToken: string | null;
    }>;
    getDiagnosticsSnapshot?: () => Promise<{
      enabled: boolean;
      sentryConfigured: boolean;
      active: boolean;
      release: string;
      platform: string;
    }>;
    setDiagnosticsEnabled?: (enabled: boolean) => Promise<{
      enabled: boolean;
      sentryConfigured: boolean;
      active: boolean;
      release: string;
      platform: string;
    }>;
    openExternalUrl?: (url: string) => Promise<{ opened: boolean }>;
    subscribeUpdaterStatus?: (
      listener: (snapshot: {
        status: "disabled" | "idle" | "checking" | "update-available" | "downloading" | "downloaded" | "not-available" | "error";
        message: string;
        currentVersion: string;
        availableVersion: string | null;
        progressPercent: number | null;
        bytesPerSecond: number | null;
        channel: string;
        isPortable: boolean;
        isPackaged: boolean;
        isSupported: boolean;
        canInstall: boolean;
        errorCode?: "manifest-missing" | "network" | "unknown" | null;
        releaseUrl?: string | null;
        updatedAt: string;
        lastCheckedAt: string | null;
      }) => void,
    ) => (() => void) | void;
    checkForUpdates?: (approvedVersion?: string | null) => Promise<unknown>;
    openReleasesPage?: () => Promise<string | void>;
    quitAndInstall?: () => Promise<unknown>;
    openLogsDirectory?: () => Promise<unknown>;
    copyLogPath?: () => Promise<string | undefined>;
    bundleLogs?: () => Promise<string | null>;
    restartApp?: () => Promise<unknown>;
    importLegacyDatabase?: (options?: { preferSuggested?: boolean }) => Promise<{
      scheduled: boolean;
      cancelled: boolean;
      sourcePath?: string;
    } | null>;
    getDataBackupSnapshot?: () => Promise<{
      appDataDir: string;
      databasePath: string;
      databaseExists: boolean;
      databaseBytes: number;
      novelCount: number;
      outlineCount: number;
      imageFileCount: number;
      imageBytes: number;
      dataStorageFileCount: number;
      backupDirectory: string;
    }>;
    saveExportFile?: (input: { content: Uint8Array; fileName: string }) => Promise<{ cancelled: boolean }>;
    exportDataBackup?: () => Promise<{
      cancelled: boolean;
      filePath?: string;
      archiveBytes?: number;
      exportedAt?: string;
      novelCount?: number;
      outlineCount?: number;
      imageFileCount?: number;
      dataStorageFileCount?: number;
    }>;
    importDataBackup?: () => Promise<{
      scheduled: boolean;
      cancelled: boolean;
      sourcePath?: string;
    }>;
    openDataBackupDirectory?: () => Promise<unknown>;
  };
}
