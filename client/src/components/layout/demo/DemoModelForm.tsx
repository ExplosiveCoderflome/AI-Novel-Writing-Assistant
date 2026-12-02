import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { defaultDemoModel } from "@/lib/demo";
import { useDemoModel } from "./useDemoModelConnection";

export function DemoModelForm({ onSaved }: { onSaved?: () => void }) {
  const connection = useDemoModel();
  if (!connection) return null;
  return <ModelFields key={JSON.stringify(connection.profile)} connection={connection} onSaved={onSaved} />;
}

function ModelFields({ connection, onSaved }: {
  connection: NonNullable<ReturnType<typeof useDemoModel>>;
  onSaved?: () => void;
}) {
  const { profile, canReuseKey, saving } = connection;
  const helpId = useId();
  const [baseURL, setBaseURL] = useState(profile.baseURL);
  const [model, setModel] = useState(profile.model);
  const [contextSize, setContextSize] = useState(String(profile.contextWindow));
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState("");
  const reuse = canReuseKey && profile.baseURL === baseURL.trim().replace(/\/+$/, "") && profile.model === model.trim();
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await connection.update({ baseURL, model, contextWindow: Number(contextSize) }, apiKey);
      setApiKey("");
      onSaved?.();
    } catch (error) {
      setError(error instanceof Error ? error.message : "无法保存模型设置，请稍后重试。");
    }
  }
  async function disconnect() {
    setError("");
    try {
      await connection.update(null);
      setApiKey("");
      onSaved?.();
    } catch (error) {
      setError(error instanceof Error ? error.message : "无法断开模型，请稍后重试。");
    }
  }
  return <form onSubmit={submit} className="space-y-6">
    <div className="space-y-2">
      <label className="block space-y-2 text-sm font-medium">
        <span>你的 API Key</span>
        <Input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
          aria-describedby={helpId}
          required={!reuse} value={apiKey} onChange={event => setApiKey(event.target.value)}
          placeholder={reuse ? "留空可沿用此标签页的密钥" : "粘贴模型服务商提供的密钥"} />
      </label>
      <p id={helpId} className="text-sm leading-6 text-muted-foreground">从你使用的模型服务商获取 API Key。密钥仅保存在此标签页，每次调用由服务器临时转发，用完即弃，费用由你的模型账户承担。后台写作期间请保持页面打开。</p>
      <p className="text-sm leading-6 text-muted-foreground">关闭标签页后需重新填写密钥才能使用 AI；保留期内仍可阅读、导出已保存的作品。</p>
    </div>
    <details className="group" open={profile.baseURL !== defaultDemoModel.baseURL || undefined}>
      <summary className="cursor-pointer rounded-sm text-sm font-medium leading-7 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
        接口与模型 <span className="ml-1 break-all font-normal text-muted-foreground">{profile.model}</span>
      </summary>
      <div className="mt-3 space-y-4">
        <p className="text-sm leading-6 text-muted-foreground">默认使用 DeepSeek 接口。使用其他支持 OpenAI 兼容接口的文本模型时，请填写服务商提供的接口地址、模型 ID 和上下文长度。</p>
        <label className="block space-y-2 text-sm font-medium">接口地址
          <Input type="url" required value={baseURL} autoCapitalize="none" spellCheck={false} onChange={event => setBaseURL(event.target.value)} />
        </label>
        <label className="block space-y-2 text-sm font-medium">模型 ID
          <Input required value={model} autoCapitalize="none" spellCheck={false} onChange={event => setModel(event.target.value)} />
        </label>
        <label className="block space-y-2 text-sm font-medium">上下文长度（token）
          <Input type="number" step="1" min="1" required value={contextSize} onChange={event => setContextSize(event.target.value)} />
        </label>
      </div>
    </details>
    {connection.feedback?.lastFailure ? <p role="alert" className="text-sm leading-6 text-destructive">{connection.feedback.lastFailure.message}</p>
      : <p role="status" className="text-sm leading-6 text-muted-foreground">{connection.feedback?.lastSuccessAt
        ? "此配置已收到模型响应。可返回作品页继续创作。"
        : "首次创作时会验证模型连接。连接失败会保留你的想法和任务，修改设置后可从原页面重试。"}</p>}
    {error ? <p role="alert" className="text-sm leading-6 text-destructive">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={saving}>{saving ? "正在更新…" : onSaved ? "保存并返回创作" : "使用此模型开始写作"}</Button>
      {canReuseKey && onSaved ? <Button type="button" variant="ghost" disabled={saving} onClick={() => void disconnect()}>断开模型并清除密钥</Button> : null}
    </div>
  </form>;
}
