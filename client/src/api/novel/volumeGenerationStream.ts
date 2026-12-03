import type { ApiResponse, UiMessage } from "@ai-novel/shared/types/api";
import { explainModelError } from "@ai-novel/shared/errors";
import { createUiMessageError } from "../../i18n/messages.ts";
import type { VolumeChapterListProgress } from "@ai-novel/shared/types/volumePlanning";
import type { VolumeGenerationResponse } from "./volumes";

type VolumeGenerationFrame =
  | { type: "progress"; event: { chapterProgress?: VolumeChapterListProgress } }
  | { type: "done"; response: ApiResponse<VolumeGenerationResponse> }
  | { type: "error"; error: string; uiMessage?: UiMessage }
  | { type: "ping" };

export async function consumeVolumeGenerationStream(
  response: Response,
  onProgress: (progress: VolumeChapterListProgress) => void,
): Promise<ApiResponse<VolumeGenerationResponse>> {
  if (!response.ok || !response.body) {
    const failure = await response.json().catch(() => null) as {error?: string; message?: string; uiMessage?: UiMessage} | null;
    const message = failure?.error || failure?.message || `请求失败，状态码 ${response.status}`;
    throw createUiMessageError(failure?.uiMessage ?? explainModelError(message)?.uiMessage
      ?? {key: failure?.error || failure?.message ? "" : "errors:requestStatus", params: {status: response.status}, fallback: message});
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const rawFrame of frames) {
        const data = rawFrame.split("\n").find(line => line.startsWith("data:"));
        if (!data) continue;
        const frame = JSON.parse(data.slice(5)) as VolumeGenerationFrame;
        if (frame.type === "error") throw createUiMessageError(frame.uiMessage ?? explainModelError(frame.error)?.uiMessage ?? {key: "", fallback: frame.error});
        if (frame.type === "progress" && frame.event.chapterProgress) onProgress(frame.event.chapterProgress);
        if (frame.type === "done") return frame.response;
      }
    }
    throw createUiMessageError({key: "errors:volumeStreamInterrupted", fallback: "拆章连接中断，请检查卷工作区后重试。"});
  } finally {
    reader.releaseLock();
  }
}
