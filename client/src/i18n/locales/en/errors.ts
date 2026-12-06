import modelService from "./modelServiceErrors.ts";
export default {
  "providerApiKeyMissing": "The API key for {{provider}} is missing. Configure it in Models & Providers.",
  "providerModelMissing": "The default model for {{provider}} is missing. Configure it in Models & Providers.",
  "providerUrlMissing": "The API URL for {{provider}} is missing. Configure it in Models & Providers.",

  requestTimeout: "The request timed out. Check your network or try again later.",
  volumeStreamInterrupted: "The chapter-planning stream was interrupted. Check the volume workspace before retrying.",
  modelService,
  writingLanguageTaskActive: "Wait for the current writing task to finish before changing the work’s writing language.",
  networkUnavailable: "Unable to connect. Check your network and try again.",
  accessFailed: "Unable to connect. Enter your access token again.",
  serviceUnavailable: "Unable to reach the writing service. Check the address and try again.",
  tokenRequired: "Enter a valid access token.",
  bodyTooLarge: "The request is too large. Shorten the text or upload it in sections.",
  serverError: "Server error. Try again later.",
  validationFailed: "Check the request fields.",
  requestFailed: "The request failed.",
  requestStatus: "The request failed with status {{status}}",
  streamFailed: "The streaming request failed.",
  openSourcePage: "Open writing page",
  upstreamConnection: "Unable to connect to {{target}} ({{code}}). Check the provider connection or choose another model provider.",
  upstreamConnectionUnknown: "Unable to connect to the model service. Check the provider connection or choose another model provider.",
} as const;
