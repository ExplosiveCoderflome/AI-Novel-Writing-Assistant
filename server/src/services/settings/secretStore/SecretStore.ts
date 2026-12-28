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
  /** Stored base URLs equivalent to the expected one, such as an idempotently resolved /v1 address. */
  equivalentBaseURLs?: Array<string | null>;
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
