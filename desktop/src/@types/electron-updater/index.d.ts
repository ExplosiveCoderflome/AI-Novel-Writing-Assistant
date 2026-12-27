declare module "electron-updater" {
  export interface UpdateInfo {
    version: string;
    stagingPercentage?: number;
    releaseName?: string | null;
    releaseNotes?: string | null;
  }

  export interface ProgressInfo {
    bytesPerSecond: number;
    percent: number;
    total: number;
    transferred: number;
  }

  export interface GithubFeedOptions {
    provider: "github";
    owner: string;
    repo: string;
    releaseType?: "draft" | "prerelease" | "release";
  }

  export interface GenericFeedOptions {
    provider: "generic";
    url: string;
    channel?: string;
    useMultipleRangeRequest?: boolean;
  }

  export type UpdateFeedOptions = GithubFeedOptions | GenericFeedOptions | string;

  interface AppUpdater {
    autoDownload: boolean;
    autoInstallOnAppQuit: boolean;
    allowDowngrade: boolean;
    allowPrerelease: boolean;
    isUserWithinRollout: (info: UpdateInfo) => boolean | Promise<boolean>;
    setFeedURL(options: UpdateFeedOptions): void;
    on(event: "checking-for-update", listener: () => void): this;
    on(event: "update-available", listener: (info: UpdateInfo) => void): this;
    on(event: "update-not-available", listener: () => void): this;
    on(event: "download-progress", listener: (progress: ProgressInfo) => void): this;
    on(event: "update-downloaded", listener: (info: UpdateInfo) => void): this;
    on(event: "error", listener: (error: Error) => void): this;
    downloadUpdate(): Promise<string[]>;
    checkForUpdates(): Promise<unknown>;
    quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  }

  export const autoUpdater: AppUpdater;
}
