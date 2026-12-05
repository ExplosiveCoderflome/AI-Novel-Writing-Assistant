/** Public connection facts retained alongside the shared provider explanation. */
export function findConnectionCause(error: unknown, depth = 0): {
  code?: string; host?: string; port?: number | string;
} | null {
  if (!error || depth > 6 || typeof error !== "object") return null;
  const record = error as {code?: unknown; host?: unknown; port?: unknown; cause?: unknown};
  if (typeof record.code === "string" && record.code.trim() || typeof record.host === "string" && record.host.trim()) {
    return {
      code: typeof record.code === "string" ? record.code : undefined,
      host: typeof record.host === "string" ? record.host : undefined,
      port: typeof record.port === "number" || typeof record.port === "string" ? record.port : undefined,
    };
  }
  return findConnectionCause(record.cause, depth + 1);
}
