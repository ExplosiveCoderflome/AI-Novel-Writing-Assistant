import type {ModelRouteConnectivityStatus} from "@/api/settings";
export interface ConnectivityCopy {
 structuredNotRun:string;unknownError:string;notChecked:string;thinkingOff:string;separator:string;
 structuredSuccess:(protocol:string,strategy:string,thinking:string)=>string;
 structuredFailure:(category:string,error:string)=>string;
 plainSuccess:(latency:string)=>string;plainFailure:(error:string)=>string;
 latency:(value:number)=>string;summary:(provider:string,model:string,details:string)=>string;
}
export const defaultConnectivityCopy:Readonly<ConnectivityCopy>={
 structuredNotRun:"结构化诊断：未执行",unknownError:"未知错误",notChecked:"尚未检测生效路由。",thinkingOff:" · 会关闭 thinking",separator:" · ",
 structuredSuccess:(protocol,strategy,thinking)=>`结构化正常 · ${protocol} · ${strategy}${thinking}`,
 structuredFailure:(category,error)=>`结构化异常 · ${category} · ${error}`,
 plainSuccess:latency=>`普通连通正常${latency}`,plainFailure:error=>`普通连通失败 · ${error}`,
 latency:value=>` · ${value}ms`,summary:(provider,model,details)=>`${provider} / ${model} · ${details}`,
};
export function formatStructuredStatus(status:ModelRouteConnectivityStatus["structured"],copy:ConnectivityCopy=defaultConnectivityCopy):string {
 if(!status)return copy.structuredNotRun;
 if(status.ok)return copy.structuredSuccess(status.requestProtocol??"auto",status.strategy??"prompt_json",status.reasoningForcedOff?copy.thinkingOff:"");
 return copy.structuredFailure(status.errorCategory??"unknown",status.error??copy.unknownError);
}
export function formatConnectivityStatus(status?:ModelRouteConnectivityStatus|null,copy:ConnectivityCopy=defaultConnectivityCopy):string {
 if(!status)return copy.notChecked;
 const parts:string[]=[];
 if(status.plain)parts.push(status.plain.ok?copy.plainSuccess(status.plain.latency!=null?copy.latency(status.plain.latency):""):copy.plainFailure(status.plain.error??copy.unknownError));
 parts.push(formatStructuredStatus(status.structured,copy));
 return copy.summary(status.provider,status.model,parts.join(copy.separator));
}
