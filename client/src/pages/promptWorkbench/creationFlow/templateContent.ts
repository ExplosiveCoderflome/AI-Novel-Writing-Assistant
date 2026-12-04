/** Clipboard content follows the original template contract, independently of UI language. */
export function originalPromptRoleName(role:string):string {
 return ({system:"系统指令",human:"任务输入",user:"任务输入",ai:"模型消息",assistant:"模型消息"})[role]??role;
}
export function serializeCreationFlowMessages(messages:readonly {role:string;content:string}[]):string {
 return messages.map(m=>`【${originalPromptRoleName(m.role)}】\n${m.content}`).join("\n\n");
}
