import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getModelProxySettings, saveModelProxySettings } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ModelProxySection() {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const queryKey = queryKeys.settings.modelProxy;
  const settings = useQuery({ queryKey, queryFn: getModelProxySettings });
  const saved = settings.data?.data?.proxyUrl ?? "";
  const proxyUrl = draft ?? saved;
  const save = useMutation({
    mutationFn: saveModelProxySettings,
    onSuccess: (response) => {
      queryClient.setQueryData(queryKey, response);
      setDraft(null);
    },
  });

  return (
    <section className="space-y-3 py-4" aria-labelledby="model-proxy-title">
      <div className="space-y-1">
        <h2 id="model-proxy-title" className="text-base font-medium">模型网络代理</h2>
        <p className="text-sm text-muted-foreground">
          可让远程模型请求经过本机代理。留空使用默认网络，Ollama 等本机地址直接连接。
        </p>
      </div>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        if (proxyUrl.trim() !== saved) save.mutate(proxyUrl);
      }}>
        <div className="max-w-lg space-y-2">
          <label htmlFor="model-proxy-url" className="text-sm font-medium">代理地址</label>
          <Input id="model-proxy-url" value={proxyUrl} maxLength={512}
            placeholder="http://127.0.0.1:7897"
            autoComplete="off" spellCheck={false} aria-describedby="model-proxy-hint"
            disabled={!settings.isSuccess || save.isPending} onChange={(event) => {
              save.reset();
              setDraft(event.target.value);
            }}
          />
          <p id="model-proxy-hint" className="text-xs text-muted-foreground">
            支持 HTTP、HTTPS 和 SOCKS5 地址，例如 socks5://127.0.0.1:1080。厂商里的 API 地址照常填写。
          </p>
        </div>
        <Button type="submit" disabled={!settings.isSuccess || save.isPending || proxyUrl.trim() === saved}>
          {save.isPending ? "保存中…" : "保存代理设置"}
        </Button>
      </form>
      {settings.isError && <p role="alert" className="text-sm text-destructive">
        无法读取代理设置。<Button variant="ghost" size="sm" onClick={() => void settings.refetch()}>重试</Button>
      </p>}
      {save.isError && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
      {save.isSuccess && <p role="status" className="text-sm text-muted-foreground">
        代理设置已保存。可在模型厂商卡片上测试连接。
      </p>}
    </section>
  );
}
