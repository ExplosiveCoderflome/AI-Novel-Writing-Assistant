declare module "electron" {
  type MessageBoxType = "none" | "info" | "error" | "question" | "warning";
  type TitleBarStyle = "default" | "hidden" | "hiddenInset" | "customButtonsOnHover";

  interface Rectangle {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  interface Display {
    workArea: Rectangle;
  }

  interface BrowserWindowOptions {
    width?: number;
    height?: number;
    x?: number;
    y?: number;
    minWidth?: number;
    minHeight?: number;
    show?: boolean;
    backgroundColor?: string;
    resizable?: boolean;
    minimizable?: boolean;
    maximizable?: boolean;
    fullscreenable?: boolean;
    frame?: boolean;
    transparent?: boolean;
    alwaysOnTop?: boolean;
    skipTaskbar?: boolean;
    icon?: string;
    title?: string;
    titleBarStyle?: TitleBarStyle;
    autoHideMenuBar?: boolean;
    webPreferences?: {
      preload?: string;
      contextIsolation?: boolean;
      nodeIntegration?: boolean;
      sandbox?: boolean;
    };
  }

  interface WebContents {
    session: {
      webRequest: {
        onBeforeSendHeaders(filter: { urls: string[] }, listener: (details: { requestHeaders: Record<string, string> }, callback: (response: { requestHeaders: Record<string, string> }) => void) => void): void;
      };
    };
    send(channel: string, ...args: unknown[]): void;
    once(event: "did-finish-load", listener: () => void): this;
    on(event: "did-finish-load", listener: () => void): this;
    on(event: "preload-error", listener: (_event: unknown, preloadPath: string, error: Error) => void): this;
    on(
      event: "did-fail-load",
      listener: (_event: unknown, errorCode: number, errorDescription: string, validatedURL: string, isMainFrame: boolean) => void,
    ): this;
    on(
      event: "render-process-gone",
      listener: (_event: unknown, details: { reason: string; exitCode: number }) => void,
    ): this;
  }

  interface BrowserWindow {
    webContents: WebContents;
    loadURL(url: string): Promise<void>;
    loadFile(filePath: string): Promise<void>;
    show(): void;
    hide(): void;
    close(): void;
    destroy(): void;
    focus(): void;
    restore(): void;
    maximize?(): void;
    isDestroyed(): boolean;
    isMinimized(): boolean;
    isVisible(): boolean;
    isMaximized?(): boolean;
    getBounds?(): Rectangle;
    getNormalBounds?(): Rectangle;
    once(event: "ready-to-show", listener: () => void): this;
    on(event: "closed" | "close" | "resize" | "move" | "maximize" | "unmaximize", listener: () => void): this;
  }

  interface BrowserWindowConstructor {
    new (options?: BrowserWindowOptions): BrowserWindow;
  }

  interface App {
    readonly runningUnderARM64Translation: boolean;
    isPackaged: boolean;
    quit(): void;
    exit(code?: number): void;
    relaunch(options?: { args?: string[]; execPath?: string }): void;
    setPath(name: string, value: string): void;
    setAppUserModelId(id: string): void;
    requestSingleInstanceLock(): boolean;
    getVersion(): string;
    whenReady(): Promise<void>;
    on(event: "window-all-closed" | "before-quit" | "second-instance", listener: () => void): this;
  }

  interface MessageBoxOptions {
    type?: MessageBoxType;
    title?: string;
    message: string;
    detail?: string;
    buttons?: string[];
    defaultId?: number;
    cancelId?: number;
    noLink?: boolean;
  }

  interface MessageBoxReturnValue {
    response: number;
  }

  interface FileFilter {
    name: string;
    extensions: string[];
  }

  interface OpenDialogOptions {
    title?: string;
    defaultPath?: string;
    buttonLabel?: string;
    properties?: Array<"openFile" | "openDirectory" | "multiSelections" | "showHiddenFiles" | "createDirectory">;
    filters?: FileFilter[];
  }

  interface OpenDialogReturnValue {
    canceled: boolean;
    filePaths: string[];
  }

  interface Dialog {
    showMessageBox(options: MessageBoxOptions): Promise<MessageBoxReturnValue>;
    showOpenDialog(options: OpenDialogOptions): Promise<OpenDialogReturnValue>;
  }

  interface Shell {
    openPath(path: string): Promise<string>;
    openExternal(url: string): Promise<void>;
  }

  interface Clipboard {
    writeText(text: string): void;
  }

  interface UtilityProcessOptions {
    env?: NodeJS.ProcessEnv;
    execArgv?: string[];
    cwd?: string;
    stdio?: "pipe" | "ignore" | "inherit";
    serviceName?: string;
  }

  interface UtilityProcessError {
    type: string;
    location: string;
    report: string;
  }

  interface UtilityProcess {
    pid?: number;
    stdout: NodeJS.ReadableStream | null;
    stderr: NodeJS.ReadableStream | null;
    kill(): boolean;
    once(event: "exit", listener: (code: number) => void): this;
    on(event: "spawn", listener: () => void): this;
    on(event: "exit", listener: (code: number) => void): this;
    on(event: "error", listener: (error: UtilityProcessError) => void): this;
  }

  interface UtilityProcessModule {
    fork(modulePath: string, args?: string[], options?: UtilityProcessOptions): UtilityProcess;
  }

  interface ContextBridge {
    exposeInMainWorld(apiKey: string, api: unknown): void;
  }

  interface IpcMain {
    handle(channel: string, listener: (...args: unknown[]) => unknown): void;
    on(channel: string, listener: (...args: unknown[]) => void): this;
  }

  interface IpcRenderer {
    sendSync(channel: string, ...args: unknown[]): unknown;
    invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T>;
    send(channel: string, ...args: unknown[]): void;
    on(channel: string, listener: (_event: unknown, ...args: unknown[]) => void): this;
    removeListener(channel: string, listener: (_event: unknown, ...args: unknown[]) => void): this;
  }

  interface NativeTheme {
    shouldUseDarkColors: boolean;
  }

  interface Screen {
    getAllDisplays(): Display[];
  }

  export const app: App;
  export const BrowserWindow: BrowserWindowConstructor;
  export const clipboard: Clipboard;
  export const contextBridge: ContextBridge;
  export const dialog: Dialog;
  export const ipcMain: IpcMain;
  export const ipcRenderer: IpcRenderer;
  export const nativeTheme: NativeTheme | undefined;
  export const screen: Screen | undefined;
  export const shell: Shell;
  export const utilityProcess: UtilityProcessModule;
}
