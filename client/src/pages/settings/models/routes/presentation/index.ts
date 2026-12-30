import {i18n as uiI18n,localizeMessage} from "../../../../../i18n/index.ts";
import type {ModelRouteConnectivityStatus} from "../../../../../api/settings.ts";
import {formatConnectivityStatus as rawFormat,defaultConnectivityCopy} from "../connectivity.ts";
export function formatConnectivityStatus(status?:ModelRouteConnectivityStatus|null):string {
 return rawFormat(status,{
  ...defaultConnectivityCopy,
  structuredNotRun:uiI18n.t("routesStructuredCheckNotRun",{ns:"settingsPages"}),unknownError:uiI18n.t("routesUnknownError",{ns:"settingsPages"}),notChecked:uiI18n.t("routesTheActiveRouteHasNotBeenChecked",{ns:"settingsPages"}),thinkingOff:uiI18n.t("routesThinkingWillBeDisabled",{ns:"settingsPages"}),
  structuredSuccess:(protocol,strategy,thinking)=>uiI18n.t("routesStructuredCheckPassed",{ns:"settingsPages",protocol,strategy,thinking}),
  structuredFailure:(category,error)=>uiI18n.t("routesStructuredCheckFailed",{ns:"settingsPages",category,error}),
  plainSuccess:latency=>uiI18n.t("routesChatConnectionPassed",{ns:"settingsPages",latency}),plainFailure:error=>uiI18n.t("routesChatConnectionFailed",{ns:"settingsPages",error}),
  latency:latency=>uiI18n.t("routesMs",{ns:"settingsPages",latency}),
  localizeError:(uiMessage,fallback)=>localizeMessage(uiMessage??undefined,fallback??uiI18n.t("routesUnknownError",{ns:"settingsPages"})),
 });
}
export {
 formatPreflightProtocolLabel,
 formatPreflightAuthModeLabel,
 localizePreflightItems,
 resolveRouteMissingConfigHints,
} from "./preflightPresentation.ts";
