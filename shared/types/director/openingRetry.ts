export type OpeningRetrySource = "original" | "current" | "route";

export interface OpeningRetryModel {
  source: OpeningRetrySource;
  provider: string;
  model: string;
  temperature?: number;
}

export interface OpeningRetryOption extends OpeningRetryModel {
  providerName: string;
  unavailable: "disabled" | "unconfigured" | null;
}

export interface OpeningRetryPreview {
  failedCommandId: string;
  options: OpeningRetryOption[];
}

/** A confirmation of the preview, never a free-form provider override. */
export interface OpeningRetryRequest extends OpeningRetryModel {
  failedCommandId: string;
}
