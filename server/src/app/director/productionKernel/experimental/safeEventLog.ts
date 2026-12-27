import type { EventLog } from "../../../../modules/director";

export type SafeEventListResult =
  | { ok: true; events: Awaited<ReturnType<EventLog["list"]>> }
  | { ok: false; error: string };

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Safely lists experimental director events so telemetry store failures never abort
 * chapter generation on opt-in experimental paths.
 */
export async function safeListExperimentalEvents(
  eventLog: Pick<EventLog, "list">,
  runId: string,
  label: string,
): Promise<SafeEventListResult> {
  try {
    return { ok: true, events: await eventLog.list(runId) };
  } catch (error) {
    const message = formatError(error);
    console.warn(`[director-v2][${label}] failed to read experimental events, degrading safely`, {
      runId,
      error: message,
    });
    return { ok: false, error: message };
  }
}

/**
 * Safely appends an experimental director receipt event so telemetry write failures never
 * abort chapter generation on opt-in experimental paths.
 */
export async function safeAppendExperimentalEvent(
  eventLog: Pick<EventLog, "append">,
  input: Parameters<EventLog["append"]>[0],
  label: string,
): Promise<boolean> {
  try {
    await eventLog.append(input);
    return true;
  } catch (error) {
    const message = formatError(error);
    console.warn(`[director-v2][${label}] failed to append experimental event, continuing safely`, {
      runId: input.runId,
      type: input.type,
      error: message,
    });
    return false;
  }
}
