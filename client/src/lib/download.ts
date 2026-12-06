export function createDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Allow the browser / Electron download handler to acquire the blob before revoking it.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
