import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { PromptAsset, PromptContextBlock, PromptExecutionOptions } from "../../../../prompting/core/promptTypes";
import { prepareEffectivePromptExecution } from "../../../../prompting/execution";
import { resolveLLMClientOptions, type ResolvedLLMClientOptions } from "../../../../llm/factory";
import { getStructuredFallbackSettings, type StructuredFallbackSettings } from "../../../../llm/structuredFallbackSettings";
import { buildStructuredCallOptions, resolveStructuredOutputProfile } from "../../../../llm/structuredOutput";
import { toStructuredOutputStrategy } from "../../../../llm/modelRouter";
import {
  buildStructuredAttemptClientOptions,
  buildStructuredFallbackTargetOptions,
  buildStructuredRepairClientOptions,
  computeStructuredAttemptTemperature,
  resolveStructuredTargetStrategyOrder,
} from "../../../../llm/structuredExecutionPlan";
import { withLlmExecutionPolicy } from "../../../../platform/llm/execution";
import type { PhysicalModelRequest } from "../../../../platform/llm/retries";
import {
  checkArtifactPromptContextBudget,
  hashProductionContent,
  ProductionContextBudgetError,
  type ArtifactPromptDescription,
  type ArtifactPromptTargetBudget,
} from "../../../../modules/production";
import { canonicalProductionJson, checkContextBudget } from "../../../../modules/production/common";

export interface KernelPromptPreparerDependencies {
  contextWindowFor(provider: LLMProvider, model: string): Promise<number | null>;
  resolveModel?: typeof resolveLLMClientOptions;
  readFallback?: () => Promise<StructuredFallbackSettings>;
}
const json = (value: unknown) => JSON.parse(JSON.stringify(value ?? null));
const canonical = (value: unknown): string => canonicalProductionJson(json(value));
const digest = (value: unknown): string => hashProductionContent(canonical(value));
/** Whitelist configuration identity. Credentials and raw endpoints never enter persistent descriptions. */
export function configurationKey(value: ResolvedLLMClientOptions): string {
  return digest({provider:value.provider,model:value.model,endpoint:digest(value.baseURL),authMode:value.authMode,
    temperature:value.temperature,maxTokens:value.maxTokens ?? null,timeoutMs:value.timeoutMs ?? null,
    reasoningEnabled:value.reasoningEnabled,reasoningEffort:value.reasoningEffort,reasoningForcedOff:value.reasoningForcedOff,
    modelKwargsHash:digest(value.modelKwargs),includeRawResponse:value.includeRawResponse,requestProtocol:value.requestProtocol,
    // Capability observations may change after a rejected mode; effective request knobs stay frozen.
    executionMode:value.executionMode,structuredStrategy:value.structuredStrategy ?? null,
    taskType:value.taskType ?? null,modelRoute:value.modelRoute ?? null,routeDegraded:value.routeDegraded ?? false});
}

/** Match the old numeric policy only when its full saved configuration hash still matches. */
export function matchSavedKernelBudget(value: ResolvedLLMClientOptions, savedHash: string,
  savedTokens?: number): ResolvedLLMClientOptions {
  const trace = value.budgetTrace;
  if (!trace || configurationKey(value) === savedHash) return value;
  if (savedTokens != null && (trace.routeMaxTokens != null || trace.requestedMaxTokens != null
    || (trace.endpointMaxTokens != null && savedTokens > trace.endpointMaxTokens))) return value;
  const captured = { ...value, maxTokens: savedTokens ?? trace.endpointMaxTokens ?? trace.routeMaxTokens ?? 8_192 };
  return configurationKey(captured) === savedHash ? captured : value;
}
function messages(input: unknown): unknown {
  if(input && typeof input === "object" && "toChatMessages" in input && typeof input.toChatMessages === "function")return messages(input.toChatMessages());
  if(!Array.isArray(input))throw new Error("Kernel model invocation requires complete chat messages");
  return input.map(raw=>{
    const value=raw as {getType?:()=>string;_getType?:()=>string;role?:string;content?:unknown;additional_kwargs?:object;tool_calls?:unknown[]};
    const role=value.getType?.() ?? value._getType?.() ?? value.role;
    if(!role || value.content === undefined)throw new Error("Invalid kernel model message");
    return {role:role === "user" ? "human" : role === "assistant" ? "ai" : role,content:value.content,
      ...(value.additional_kwargs && Object.keys(value.additional_kwargs).length ? {additional:value.additional_kwargs} : {}),
      ...(value.tool_calls?.length ? {tools:value.tool_calls} : {})};
  });
}

/** Resolves every allowed native target/strategy read-only, then fences actual SDK calls against those snapshots. */
export function createKernelPromptPreparer(deps: KernelPromptPreparerDependencies) {
  const resolve=deps.resolveModel ?? resolveLLMClientOptions;
  return {async prepare<I,O,R=O>(request: {asset:PromptAsset<I,O,R>;promptInput:I;contextBlocks?:PromptContextBlock[];options?:PromptExecutionOptions}) {
    const options=request.options;
    if(!options?.provider || !options.model)throw new Error("Kernel Prompt requires an explicit frozen provider/model");
    const prepared=await prepareEffectivePromptExecution(request),initial=messages(prepared.messages);
    const fallback=structuredClone(await (deps.readFallback ?? getStructuredFallbackSettings)());
    const configurations=new Map<string,{configuration:ResolvedLLMClientOptions;window:number}>(),formats:unknown[]=[];
    async function add(configuration: ResolvedLLMClientOptions) {
      if(!Number.isSafeInteger(configuration.maxTokens) || configuration.maxTokens!<1)throw new Error("模型配置缺少可执行的输出额度上限。");
      const window=await deps.contextWindowFor(configuration.provider,configuration.model);
      if(window === null)throw new ProductionContextBudgetError();
      configurations.set(configurationKey(configuration),{configuration,window});
    }
    const primary=await resolve(options.provider,{fallbackProvider:"deepseek",model:options.model,
      temperature:options.temperature ?? (request.asset.mode === "structured" ? 0.3 : undefined),maxTokens:options.maxTokens,
      automaticMaxTokens:options.automaticMaxTokens,
      reasoningEnabled:options.reasoningEnabled,
      ...(request.asset.mode === "text" ? {timeoutMs:options.timeoutMs} : {}),
      taskType:request.asset.taskType,executionMode:"plain"});
    if(request.asset.mode === "text")await add(primary);
    else {
      const targets=[{ resolved: primary, isFallbackTarget: false }];
      if(fallback.enabled && fallback.model.trim() && (fallback.provider !== primary.provider || fallback.model !== primary.model)) {
        const fallbackTargetOptions = buildStructuredFallbackTargetOptions({
          fallback,
          taskType: request.asset.taskType,
          reasoningEnabled: options.reasoningEnabled,
        });
        targets.push({
          resolved: await resolve(fallbackTargetOptions.provider, {
            fallbackProvider: "deepseek",
            model: fallbackTargetOptions.model,
            temperature: fallbackTargetOptions.temperature,
            reasoningEnabled: fallbackTargetOptions.reasoningEnabled,
            maxTokens: fallbackTargetOptions.maxTokens,
            executionMode: "plain",
            taskType: fallbackTargetOptions.taskType,
            requestProtocol: fallbackTargetOptions.requestProtocol,
            structuredStrategy: fallbackTargetOptions.structuredStrategy,
            reasoningEffort: fallbackTargetOptions.reasoningEffort,
          }),
          isFallbackTarget: true,
        });
      }
      for(const { resolved: target, isFallbackTarget } of targets){
        const profile=resolveStructuredOutputProfile({provider:target.provider,model:target.model,baseURL:target.baseURL,requestProtocol:target.requestProtocol,executionMode:"structured"});
        const preferred=isFallbackTarget ? toStructuredOutputStrategy(fallback.structuredResponseFormat) : null;
        const strategies=resolveStructuredTargetStrategyOrder({
          profile,
          schema:request.asset.outputSchema!,
          requestProtocol:target.requestProtocol,
          preferredStrategy:preferred,
        });
        const taskType=request.asset.taskType;
        const explicitReasoningEffort=isFallbackTarget ? fallback.reasoningEffort ?? undefined : undefined;
        const attemptSource={
          provider:target.provider,
          model:target.model,
          baseURL:target.baseURL,
          authMode:target.authMode,
          temperature:target.temperature,
          maxTokens:target.maxTokens,
          budgetTrace:target.budgetTrace,
          reasoningEnabled:options.reasoningEnabled,
          reasoningEffort:explicitReasoningEffort,
          requestProtocol:target.requestProtocol,
        };
        for(const [index,strategy]of strategies.entries()){
          formats.push(buildStructuredCallOptions({strategy,schema:request.asset.outputSchema!,label:`${request.asset.id}@${request.asset.version}`}));
          const initialTemperature=computeStructuredAttemptTemperature(target.temperature,index);
          const actual=await resolve(target.provider,buildStructuredAttemptClientOptions({
            target:attemptSource,
            strategy,
            temperature:initialTemperature,
            timeoutMs:options.timeoutMs,
            taskType,
          }));
          await add(actual);
          // A route-level preferredStrategy can promote any strategy to index 0 (initial base temperature),
          // while structured retries reuse strategies at min(base, 0.2). Register both when distinct.
          if(initialTemperature !== target.temperature){
            await add(await resolve(target.provider,buildStructuredAttemptClientOptions({
              target:attemptSource,
              strategy,
              temperature:target.temperature,
              timeoutMs:options.timeoutMs,
              taskType,
            })));
          }
          const retryTemperature=Math.min(target.temperature,0.2);
          if(retryTemperature !== initialTemperature){
            await add(await resolve(target.provider,buildStructuredAttemptClientOptions({
              target:attemptSource,
              strategy,
              temperature:retryTemperature,
              timeoutMs:options.timeoutMs,
              taskType,
            })));
          }
          // JSON correction uses the actual attempt's output cap and its own native temperature.
          await add(await resolve(target.provider,buildStructuredRepairClientOptions({
            provider:target.provider,
            model:target.model,
            baseURL:target.baseURL,
            authMode:target.authMode,
            maxTokens:actual.maxTokens,
            timeoutMs:options.timeoutMs,
            taskType,
            reasoningEnabled:options.reasoningEnabled,
            reasoningEffort:explicitReasoningEffort,
            requestProtocol:target.requestProtocol,
          })));
        }
      }
    }
    const rows=[...configurations.entries()],outputTokens=Math.max(...rows.map(([,row])=>row.configuration.maxTokens!));
    const contextWindow=Math.min(...rows.map(([,row])=>row.window)),renderedInput=canonical({messages:initial,responseFormats:formats});
    const encoder=new TextEncoder();
    const targetBudgetsMap=new Map<string,ArtifactPromptTargetBudget>();
    for(const [,row]of rows){
      const rowInput=canonical({messages:initial,responseFormats:formats,modelKwargs:row.configuration.modelKwargs ?? null});
      const inputTokenCount=encoder.encode(rowInput).length;
      const targetBudget:ArtifactPromptTargetBudget={
        provider:row.configuration.provider,
        model:row.configuration.model,
        contextWindow:row.window,
        outputTokens:row.configuration.maxTokens!,
        inputTokenCount,
      };
      const key=JSON.stringify([targetBudget.provider,targetBudget.model,targetBudget.contextWindow,targetBudget.outputTokens,targetBudget.inputTokenCount]);
      if(!targetBudgetsMap.has(key))targetBudgetsMap.set(key,targetBudget);
    }
    const targetBudgets=[...targetBudgetsMap.values()];
    const description:ArtifactPromptDescription={identity:digest({asset:request.asset.id,version:request.asset.version,
      configurations:rows.map(([key,row])=>({key,window:row.window})),fallback,renderedHash:hashProductionContent(renderedInput)}),
      promptVersion:request.asset.version,provider:primary.provider,model:primary.model,outputTokens,requestOutputTokens:primary.maxTokens!,contextWindow,renderedInput,targetBudgets};
    const budgetCheck=checkArtifactPromptContextBudget(description,1024);
    if(!budgetCheck.ok){
      throw new ProductionContextBudgetError(
        `模型 ${budgetCheck.failedTarget.provider}/${budgetCheck.failedTarget.model} 上下文预算不足（窗口 ${budgetCheck.failedTarget.contextWindow ?? "未知"}，输出上限 ${budgetCheck.failedTarget.outputTokens}，安全预留 1024）。`,
      );
    }
    const assertConfiguration=(configuration:ResolvedLLMClientOptions)=>{
      const row=configurations.get(configurationKey(configuration));if(!row){throw new Error("Kernel model configuration snapshot changed");}return row;
    };
    const reserveTokens=(physical:PhysicalModelRequest|undefined):number=>{
      if(!physical?.configuration)throw new Error("Actual model request configuration is unavailable");
      const row=assertConfiguration(physical.configuration),call=physical.options as Record<string,unknown>|undefined;
      for(const key of ["maxTokens","max_tokens","max_completion_tokens"])if(call?.[key] !== undefined && call[key] !== row.configuration.maxTokens)throw new Error("Kernel output allowance changed");
      const input=canonical({messages:messages(physical.input),responseFormat:call?.response_format ?? null,tools:call?.tools ?? null,
        toolChoice:call?.tool_choice ?? null,modelKwargs:row.configuration.modelKwargs ?? null});
      const budget=checkContextBudget({input,contextWindow:row.window,outputTokens:row.configuration.maxTokens!,safetyTokens:1024});
      if(!budget.ok || !("requiredTokens" in budget))throw new ProductionContextBudgetError();
      return budget.requiredTokens;
    };
    return {description,reserveTokens,execute:<T>(operation:()=>Promise<T>)=>{
      let initialSeen=false;
      return withLlmExecutionPolicy({fallback,assertConfiguration,assertRequest:(configuration,physical)=>{
        reserveTokens({configuration,...physical});
        if(!initialSeen && canonical(messages(physical.input)) !== canonical(initial))throw new Error("Kernel effective Prompt snapshot changed");
        initialSeen=true;
      }},operation);
    }};
  }};
}
