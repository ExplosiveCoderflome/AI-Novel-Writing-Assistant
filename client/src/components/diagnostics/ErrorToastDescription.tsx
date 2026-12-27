import { ErrorDiagnosticsGuidance } from "./ErrorDiagnosticsGuidance";

export function ErrorToastDescription({
  description,
  source,
  status,
  errorCode,
}: {
  description?: string;
  source: string;
  status?: number;
  errorCode?: string;
}) {
  return (
    <div className="space-y-1">
      {description ? <p className="break-words [overflow-wrap:anywhere]">{description}</p> : null}
      <ErrorDiagnosticsGuidance
        compact
        showCopy={false}
        source={source}
        resetKey={description ?? ""}
        context={{
          ...(typeof status === "number" ? { httpStatus: status } : {}),
          ...(errorCode ? { errorCode } : {}),
        }}
      />
    </div>
  );
}
