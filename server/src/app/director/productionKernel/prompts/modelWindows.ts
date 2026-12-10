import { z } from "zod";
import type { LLMProvider } from "@ai-novel/shared/types/llm";

export const kernelModelWindowsSchema=z.array(z.object({provider:z.string().trim().min(1),model:z.string().trim().min(1),
  contextWindow:z.number().int().positive().max(Number.MAX_SAFE_INTEGER)}).strict());

export type KernelModelWindow = z.infer<typeof kernelModelWindowsSchema>[number];

/**
 * Built-in conservative context-window defaults for the providers/models the
 * app ships with, so desktop users can run the V2 kernel with zero env vars.
 * Values are lower bounds (under-estimating only tightens the budget check);
 * PRODUCTION_KERNEL_MODEL_WINDOWS overrides any entry per provider/model.
 */
export const BUILTIN_KERNEL_MODEL_WINDOWS: readonly KernelModelWindow[] = [
  {provider:"deepseek",model:"deepseek-flash",contextWindow:128000},
  {provider:"deepseek",model:"deepseek-pro",contextWindow:128000},
  {provider:"deepseek",model:"deepseek-v4-flash",contextWindow:128000},
  {provider:"deepseek",model:"deepseek-v4-pro",contextWindow:128000},
  {provider:"siliconflow",model:"Qwen/Qwen2.5-7B-Instruct",contextWindow:32768},
  {provider:"siliconflow",model:"Qwen/Qwen2.5-72B-Instruct",contextWindow:32768},
  {provider:"siliconflow",model:"deepseek-ai/DeepSeek-V3",contextWindow:32768},
  {provider:"openai",model:"gpt-5",contextWindow:128000},
  {provider:"openai",model:"gpt-5-mini",contextWindow:128000},
  {provider:"openai",model:"text-embedding-3-small",contextWindow:8191},
  {provider:"openai",model:"text-embedding-3-large",contextWindow:8191},
  {provider:"openai",model:"text-embedding-ada-002",contextWindow:8191},
  {provider:"anthropic",model:"claude-3-5-sonnet-20241022",contextWindow:200000},
  {provider:"anthropic",model:"claude-3-5-haiku-20241022",contextWindow:200000},
  {provider:"grok",model:"grok-4",contextWindow:128000},
  {provider:"grok",model:"grok-4-latest",contextWindow:128000},
  {provider:"grok",model:"grok-4-1-fast-reasoning",contextWindow:128000},
  {provider:"grok",model:"grok-3",contextWindow:128000},
  {provider:"grok",model:"grok-code-fast-1",contextWindow:128000},
  {provider:"kimi",model:"moonshot-v1-8k",contextWindow:8192},
  {provider:"kimi",model:"moonshot-v1-32k",contextWindow:32768},
  {provider:"kimi",model:"moonshot-v1-128k",contextWindow:131072},
  {provider:"kimi",model:"kimi-latest",contextWindow:128000},
  {provider:"minimax",model:"MiniMax-M2.7",contextWindow:128000},
  {provider:"minimax",model:"MiniMax-M2.7-highspeed",contextWindow:128000},
  {provider:"minimax",model:"MiniMax-M2.5",contextWindow:128000},
  {provider:"minimax",model:"MiniMax-M2.5-highspeed",contextWindow:128000},
  {provider:"minimax",model:"MiniMax-M2.1",contextWindow:128000},
  {provider:"minimax",model:"MiniMax-M2.1-highspeed",contextWindow:128000},
  {provider:"minimax",model:"MiniMax-M2",contextWindow:128000},
  {provider:"glm",model:"glm-4.5-air",contextWindow:128000},
  {provider:"glm",model:"glm-4.5",contextWindow:128000},
  {provider:"glm",model:"glm-4.5-flash",contextWindow:128000},
  {provider:"glm",model:"glm-4-flash-250414",contextWindow:128000},
  {provider:"qwen",model:"qwen-plus",contextWindow:128000},
  {provider:"qwen",model:"qwen-max",contextWindow:32768},
  {provider:"qwen",model:"qwen3.5-plus",contextWindow:128000},
  {provider:"qwen",model:"qwen3-max",contextWindow:128000},
  {provider:"gemini",model:"gemini-2.5-flash",contextWindow:1000000},
  {provider:"gemini",model:"gemini-2.5-pro",contextWindow:1000000},
  {provider:"gemini",model:"gemini-3-flash-preview",contextWindow:1000000},
  {provider:"ollama",model:"llama3.2",contextWindow:32768},
  {provider:"ollama",model:"qwen3:8b",contextWindow:32768},
  {provider:"ollama",model:"deepseek-r1:8b",contextWindow:32768},
  {provider:"ollama",model:"gpt-oss:20b",contextWindow:32768},
];

/** Merge built-in defaults with user configuration; user entries win per provider/model. */
export function resolveKernelModelWindows(configured: unknown): KernelModelWindow[] {
  const userEntries=kernelModelWindowsSchema.parse(configured);
  const merged=new Map<string,KernelModelWindow>();
  for(const row of BUILTIN_KERNEL_MODEL_WINDOWS)merged.set(JSON.stringify([row.provider,row.model]),row);
  const seen=new Set<string>();
  for(const row of userEntries){
    const key=JSON.stringify([row.provider,row.model]);
    if(seen.has(key))throw new Error("模型上下文窗口配置重复。");
    seen.add(key);
    merged.set(key,row);
  }
  return [...merged.values()];
}

/** Actionable guidance when neither built-in defaults nor user config cover a model. */
export function kernelModelWindowMissingMessage(provider: string, model: string): string {
  const example=JSON.stringify([{provider,model,contextWindow:128000}]);
  return `模型缺少明确的上下文窗口配置（${provider}/${model}），内置默认未覆盖该模型。`
    + `请通过环境变量 PRODUCTION_KERNEL_MODEL_WINDOWS 声明，例如：PRODUCTION_KERNEL_MODEL_WINDOWS=${example}`
    + `（contextWindow 填该模型实际上下文窗口 token 数），或在模型路由中改用内置支持的模型后重试。`;
}

/** Caller supplies captured provider metadata/configuration. No model-family guesses or output-cap substitution. */
export function createKernelModelWindowReader(snapshot: unknown):(provider:LLMProvider,model:string)=>Promise<number|null> {
  const entries=kernelModelWindowsSchema.parse(snapshot),windows=new Map<string,number>();
  for(const row of entries){
    const key=JSON.stringify([row.provider,row.model]);
    if(windows.has(key))throw new Error("模型上下文窗口配置重复。");
    windows.set(key,row.contextWindow);
  }
  return async(provider,model)=>windows.get(JSON.stringify([provider,model])) ?? null;
}
