export interface SyncDesktopDiagnosticsPreferenceParams {
  nextEnabled: boolean;
  previousEnabled: boolean;
  setDesktopMainEnabled: (enabled: boolean) => Promise<unknown>;
  setLocalServerEnabled: (enabled: boolean) => Promise<unknown>;
}

/**
 * Persists the desktop diagnostics preference strictly sequentially so Electron main
 * and the local Node server never race atomic renameSync calls on the same diagnostics.json file.
 * Rolls back the desktop main setting if syncing the local server fails.
 */
export async function syncDesktopDiagnosticsPreference(
  params: SyncDesktopDiagnosticsPreferenceParams,
): Promise<void> {
  await params.setDesktopMainEnabled(params.nextEnabled);
  try {
    await params.setLocalServerEnabled(params.nextEnabled);
  } catch (serverError) {
    try {
      await params.setDesktopMainEnabled(params.previousEnabled);
    } catch {
      // Best-effort rollback; preserve the original server sync error for the caller.
    }
    throw serverError;
  }
}
