export interface SecretStoreRecord {
  provider: string;
  displayName: string | null;
  key: string | null;
  model: string | null;
  baseURL: string | null;
  authMode: string;
  isActive: boolean;
  reasoningEnabled: boolean | null;
  reasoningEffort: string | null;
  hiddenModels: string;
  availableModels?: string;
  concurrencyLimit: number | null;
  requestIntervalMs: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SecretStoreWriteInput {
  displayName?: string | null;
  key?: string | null;
  model?: string | null;
  baseURL?: string | null;
  authMode?: string;
  isActive?: boolean;
  reasoningEnabled?: boolean;
  reasoningEffort?: string | null;
  hiddenModels?: string;
  availableModels?: string;
  concurrencyLimit?: number | null;
  requestIntervalMs?: number | null;
}

export interface SecretStoreListOptions {
  onlyActive?: boolean;
  providers?: string[];
}

export interface SecretStoreUpdateGuard {
  key?: string | null;
  model?: string | null;
  baseURL?: string | null;
  authMode?: string;
  displayName?: string | null;
  isActive?: boolean;
  reasoningEnabled?: boolean | null;
  reasoningEffort?: string | null;
  hiddenModels?: string | null;
  concurrencyLimit?: number | null;
  requestIntervalMs?: number | null;
  /** Stored base URLs equivalent to the expected one, such as an idempotently resolved /v1 address. */
  equivalentBaseURLs?: Array<string | null>;
  /**
   * Expected resolved request protocol. When set, the AppSetting row is checked inside the same
   * write transaction as the provider update so a concurrent protocol change cannot slip through.
   */
  requestProtocol?: string;
  /** Persist this protocol in the same transaction after a successful guarded provider update. */
  persistRequestProtocol?: string;
}

export interface SecretStore {
  listProviders(options?: SecretStoreListOptions): Promise<SecretStoreRecord[]>;
  getProvider(provider: string): Promise<SecretStoreRecord | null>;
  hasProvider(provider: string): Promise<boolean>;
  createProvider(provider: string, input: SecretStoreWriteInput): Promise<SecretStoreRecord>;
  updateProvider(
    provider: string,
    input: SecretStoreWriteInput,
    expected?: string | null | SecretStoreUpdateGuard,
  ): Promise<SecretStoreRecord>;
  upsertProvider(provider: string, input: SecretStoreWriteInput): Promise<SecretStoreRecord>;
  deleteProvider(provider: string): Promise<void>;
}
