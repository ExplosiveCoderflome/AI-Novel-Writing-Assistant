function invalid(message) {const error=new Error(message);error.status=400;error.code='DEMO_TEXT_REQUEST_ONLY';throw error;}
function textContent(content, response = false) {
  if (content===null || typeof content==='string') return content;
  if (!Array.isArray(content)) invalid('体验模型只接受文本内容。');
  return content.map(part=>{
    const allowed=response?['input_text','output_text']:['text'];
    if(!part || !allowed.includes(part.type) || typeof part.text!=='string') invalid('体验模型只接受文本内容。');
    return {type:part.type,text:part.text};
  });
}
function textRequest(input,responses,model,maxOutputTokens) {
  if(!input || typeof input!=='object' || Array.isArray(input)) invalid('模型请求格式无效。');
  const body={model};
  const fields=['temperature','top_p','frequency_penalty','presence_penalty','stop','seed','stream','response_format',
    'reasoning_effort','reasoning','thinking','text','tool_choice','parallel_tool_calls'];
  for(const field of fields) if(input[field]!==undefined) body[field]=input[field];
  if(typeof input.enable_thinking==='boolean') body.enable_thinking=input.enable_thinking;
  if(responses) {
    if(typeof input.input==='string') body.input=input.input;
    else if(Array.isArray(input.input)) body.input=input.input.map(item=>{
      if(item.type==='function_call_output' && typeof item.call_id==='string' && typeof item.output==='string')
        return {type:item.type,call_id:item.call_id,output:item.output};
      if(item.type==='function_call' && typeof item.call_id==='string' && typeof item.name==='string' && typeof item.arguments==='string')
        return {type:item.type,call_id:item.call_id,name:item.name,arguments:item.arguments};
      if(!['system','developer','user','assistant'].includes(item.role)) invalid('不支持引用供应商历史或远程资源。');
      return {role:item.role,content:textContent(item.content,true)};
    });
    else invalid('模型请求缺少文本内容。');
    if(input.instructions!==undefined) {if(typeof input.instructions!=='string')invalid('模型指令必须是文本。');body.instructions=input.instructions;}
    body.store=false;
  } else {
    if(!Array.isArray(input.messages)) invalid('模型请求缺少消息。');
    body.messages=input.messages.map(item=>{
      if(!['system','developer','user','assistant','tool'].includes(item.role))invalid('模型消息角色无效。');
      const row={role:item.role,content:textContent(item.content)};
      if(typeof item.name==='string')row.name=item.name;
      if(typeof item.tool_call_id==='string')row.tool_call_id=item.tool_call_id;
      if(item.tool_calls!==undefined) {
        if(!Array.isArray(item.tool_calls))invalid('工具调用格式无效。');
        row.tool_calls=item.tool_calls.map(call=>{
          if(call.type!=='function' || typeof call.id!=='string' || typeof call.function?.name!=='string' || typeof call.function?.arguments!=='string')invalid('体验模型仅支持应用内函数工具。');
          return {id:call.id,type:'function',function:{name:call.function.name,arguments:call.function.arguments}};
        });
      }
      return row;
    });
    body.n=1;body.store=false;
  }
  if(input.tools!==undefined) {
    if(!Array.isArray(input.tools) || input.tools.some(tool=>tool.type!=='function'))invalid('体验模型仅支持应用内函数工具。');
    body.tools=input.tools;
  }
  if(input.previous_response_id || input.conversation || input.prompt || input.background || input.webhook)invalid('不支持供应商历史、后台任务或远程资源。');
  const requested=responses?input.max_output_tokens:input.max_completion_tokens??input.max_tokens;
  const capped=Number.isSafeInteger(maxOutputTokens)&&maxOutputTokens>0;
  const output=capped
    ?(Number.isSafeInteger(requested)&&requested>0?Math.min(requested,maxOutputTokens):maxOutputTokens)
    :(Number.isSafeInteger(requested)&&requested>0?requested:undefined);
  if(output!==undefined) {
    if(responses)body.max_output_tokens=output;
    else if(input.max_completion_tokens!==undefined)body.max_completion_tokens=output;
    else body.max_tokens=output;
  }
  if(body.stream&&!responses)body.stream_options={include_usage:true};
  return {body,output};
}
module.exports={textRequest};
