import { providerControls, type BuilderControls } from './builder-controls.ts';
import { z } from 'zod';
import { InputError } from './git.ts';
import { request } from './builder-provider.ts';
import type { ProviderName } from './builder-provider.ts';
import type { ProviderTokenUsage } from '../../../packages/shared/src/builder.ts';

export interface NativeTool { name: string; description: string; parameters: Record<string, unknown> }
export interface NativeCall { id: string; name: string; arguments: unknown }
export interface NativeRuntime {
  tools: NativeTool[];
  execute(call: NativeCall, signal: AbortSignal): Promise<unknown>;
  roundStart?(round:number, inputBytes:number): void;
  roundEnd?(round:number, status:'complete'|'failed'|'cancelled', outputBytes:number, usage:ProviderTokenUsage|null): void;
  reset?(): void;
  delta?(call: {index: number; name?: string; id?: string}): void;
}
const callSchema = z.object({id:z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),name:z.string().regex(/^[a-z_]{1,64}$/),arguments:z.unknown()});
const count = z.number().int().min(0).max(1_000_000_000);
const invalid = () => new InputError('Provider returned an invalid tool call', 422);

/** Native wire dialects share a host-owned executor; provider content never supplies permissions. */
export async function streamToolChat(provider: ProviderName, key: string, model: string,
  messages: {role:string;content:string}[], signal: AbortSignal, onText:(text:string)=>void,
  runtime: NativeRuntime, transport = fetch, inputControls:BuilderControls={}): Promise<ProviderTokenUsage|null> {
  const controls=providerControls(provider,inputControls);
  const maximum=controls.maxOutputTokens??2048;
  const sampling=controls.temperature===undefined?{}:{temperature:controls.temperature};
  const system=messages.find(m=>m.role==='system')?.content;
  const conversation: Record<string,unknown>[] = provider==='gemini'
    ? messages.filter(m=>m.role!=='system').map(m=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content}]}))
    : messages.filter(m=>provider!=='anthropic'||m.role!=='system').map(m=>({...m}));
  let received=0, executed=0, aggregate:ProviderTokenUsage|null=null, completeUsage=true;
  const seen=new Set<string>();
  for(let round=0;round<5;round++) {
    signal.throwIfAborted();
    let path='/chat/completions';
    const functions=runtime.tools.map(t=>({name:t.name,description:t.description,parameters:t.parameters}));
    let body: Record<string,unknown>={model,messages:conversation,stream:true,stream_options:{include_usage:true},
      ...(provider==='openai'?{max_completion_tokens:maximum,...(controls.reasoningEffort?{reasoning_effort:controls.reasoningEffort}:{})}:{max_tokens:maximum}),...sampling,
      ...(functions.length?{tools:functions.map(f=>({type:'function',function:{...f,strict:true}})),tool_choice:'auto',parallel_tool_calls:false}:{})};
    if(provider==='anthropic') {
      path='/messages'; body={model,system,messages:conversation,stream:true,max_tokens:maximum,...sampling,
        ...(functions.length?{tools:functions.map(({parameters,...f})=>({...f,input_schema:parameters})),tool_choice:{type:'auto'}}:{})};
    } else if(provider==='gemini') {
      if(!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,199}$/.test(model))throw new InputError('Choose a supported Gemini model');
      path='/models/'+model+':streamGenerateContent?alt=sse';
      body={systemInstruction:{parts:[{text:system}]},generationConfig:{maxOutputTokens:maximum,...sampling},contents:conversation,
        ...(functions.length?{tools:[{functionDeclarations:functions.map(({parameters,...f})=>({...f,parametersJsonSchema:parameters}))}],toolConfig:{functionCallingConfig:{mode:'AUTO'}}}:{})};
    }
    if(Buffer.byteLength(JSON.stringify(body))>512*1024)throw new InputError('Tool conversation exceeds its context limit',413);
    const receivedBeforeRound=received;
    runtime.roundStart?.(round,Buffer.byteLength(JSON.stringify(body)));
    let response:Response;
    try {response=await request(provider,path,key,signal,body,transport);if(!response.body)throw new InputError('Provider stream unavailable',502);}
    catch(issue){runtime.roundEnd?.(round,signal.aborted?'cancelled':'failed',0,null);throw issue;}
    const reader=response.body!.pipeThrough(new TextDecoderStream()).getReader();
    const abort=()=>{void reader.cancel().catch(()=>undefined);};
    signal.addEventListener('abort',abort,{once:true});
    let pending='', terminal=false, text='', stop:string|undefined, anthropicInput:unknown;
    let usage:ProviderTokenUsage|null=null;
    const partial=new Map<number,{id:string;name:string;json:string;initial?:unknown}>();
    const geminiParts: Record<string,unknown>[]=[];
    function receipt(source:ProviderTokenUsage['source'], input:unknown, output:unknown) {
      const pair=z.tuple([count,count]).safeParse([input,output]);
      usage=pair.success?{source,inputTokens:pair.data[0],outputTokens:pair.data[1]}:null;
    }
    function item(index:unknown) {
      if(!Number.isInteger(index)||Number(index)<0||Number(index)>=8)throw invalid();
      if(!partial.has(Number(index)))partial.set(Number(index),{id:'',name:'',json:''});
      return partial.get(Number(index))!;
    }
    function emit(value:unknown) {if(typeof value==='string'){text+=value;onText(value);}}
    try {
      while(!terminal) {
        signal.throwIfAborted();
        const chunk=await reader.read(); signal.throwIfAborted();
        if(chunk.done)throw new InputError('Provider stream ended before completion',502);
        received+=Buffer.byteLength(chunk.value);
        if(received>1024*1024)throw new InputError('Provider stream exceeds limit',413);
        pending+=chunk.value;
        let end:number;
        while(!terminal && (end=pending.indexOf('\n'))!==-1) {
          const line=pending.slice(0,end).trimEnd(); pending=pending.slice(end+1);
          if(!line.startsWith('data:'))continue;
          const raw=line.slice(5).trim();
          if(raw==='[DONE]') { if(provider==='anthropic'||provider==='gemini')throw invalid();terminal=true;break; }
          let part;
          try {part=JSON.parse(raw);}catch{throw invalid();}
          if(part.error)throw new InputError('Provider could not complete this response',502);
          if(provider==='anthropic') {
            if(part.type==='message_start')anthropicInput=part.message?.usage?.input_tokens;
            if(part.type==='message_delta') {
              if(part.delta?.stop_reason)stop=part.delta.stop_reason;
              if(part.usage)receipt('messages.usage',anthropicInput,part.usage.output_tokens);
            }
            if(part.type==='content_block_start'&&part.content_block?.type==='tool_use') {
              const call=item(part.index);call.id=part.content_block.id;call.name=part.content_block.name;call.initial=part.content_block.input;
              runtime.delta?.({index:part.index,id:call.id,name:call.name});
            }
            if(part.type==='content_block_delta'&&part.delta?.type==='input_json_delta') {
              if(!partial.has(part.index)||typeof part.delta.partial_json!=='string')throw invalid();
              item(part.index).json+=part.delta.partial_json;
              if(item(part.index).json.length>8192)throw invalid();
              runtime.delta?.({index:part.index,name:item(part.index).name});
            }
            if(part.type==='content_block_delta'&&part.delta?.type==='text_delta')emit(part.delta.text);
            if(part.type==='content_block_start'&&part.content_block?.type==='text')emit(part.content_block.text);
            if(part.type==='message_stop')terminal=true;
          } else if(provider==='gemini') {
            const choice=part.candidates?.[0];
            if(part.promptFeedback?.blockReason)throw new InputError('Provider blocked this response',502);
            for(const p of choice?.content?.parts??[]) {
              if(p.functionCall) {
                const index=partial.size, call=item(index);
                call.id=p.functionCall.id??'gemini-'+round+'-'+index;call.name=p.functionCall.name;call.initial=p.functionCall.args;
                geminiParts.push(p);runtime.delta?.({index,id:call.id,name:call.name});
              } else if(!p.thought)emit(p.text);
            }
            if(part.usageMetadata)receipt('usageMetadata',part.usageMetadata.promptTokenCount,part.usageMetadata.candidatesTokenCount);
            if(choice?.finishReason){stop=choice.finishReason;terminal=true;}
          } else {
            const choice=part.choices?.[0];
            if(choice?.finish_reason)stop=choice.finish_reason;
            emit(choice?.delta?.content);
            for(const p of choice?.delta?.tool_calls??[]) {
              const call=item(p.index);
              if(p.id!==undefined)call.id+=z.string().max(128).parse(p.id);
              if(p.function?.name!==undefined)call.name+=z.string().max(64).parse(p.function.name);
              if(p.function?.arguments!==undefined)call.json+=z.string().parse(p.function.arguments);
              if(call.id.length>128||call.name.length>64||call.json.length>8192)throw invalid();
              runtime.delta?.({index:p.index,id:call.id,name:call.name});
            }
            if(part.usage)receipt('chat.completions.usage',part.usage.prompt_tokens,part.usage.completion_tokens);
          }
        }
      }
    } finally {signal.removeEventListener('abort',abort);void reader.cancel().catch(()=>undefined);runtime.roundEnd?.(round,signal.aborted?'cancelled':terminal?'complete':'failed',received-receivedBeforeRound,terminal?usage:null);}
    signal.throwIfAborted();
    const calls: NativeCall[]=[];
    for(const entry of partial.values()) {
      if(Buffer.byteLength(entry.json)>8192)throw invalid();
      let args;try {args=entry.json?JSON.parse(entry.json):entry.initial;}catch{throw invalid();}
      const parsed=callSchema.safeParse({id:entry.id,name:entry.name,arguments:args});
      if(!parsed.success||seen.has(entry.id))throw invalid();seen.add(entry.id);calls.push(parsed.data);
    }
    const expected=provider==='anthropic'?(calls.length?'tool_use':'end_turn'):provider==='gemini'?'STOP':calls.length?'tool_calls':'stop';
    if(stop!==expected && !(provider==='anthropic'&&!calls.length&&stop==='stop_sequence'))throw new InputError('Provider returned an incomplete response',502);
    const terminalUsage=usage as ProviderTokenUsage|null;
    if(!terminalUsage)completeUsage=false;
    else if(!aggregate)aggregate=terminalUsage;
    else if(aggregate.source===terminalUsage.source) {
      const input:number=aggregate.inputTokens+terminalUsage.inputTokens, output:number=aggregate.outputTokens+terminalUsage.outputTokens;
      if(!count.safeParse(input).success||!count.safeParse(output).success)completeUsage=false;
      else aggregate={source:terminalUsage.source,inputTokens:input,outputTokens:output};
    } else completeUsage=false;
    if(!calls.length)return completeUsage?aggregate:null;
    if(!runtime.tools.length)throw new InputError('Provider requested tools without explicit permission',403);
    if(round===4||executed+calls.length>8)throw new InputError('Provider tool-call budget exhausted',429);
    runtime.reset?.();
    const results=[];
    for(const call of calls) {
      signal.throwIfAborted();
      const result=await runtime.execute(call,signal);signal.throwIfAborted();executed++;
      if(Buffer.byteLength(JSON.stringify(result))>32768)throw new InputError('Tool result exceeds provider context limit',413);
      results.push({call,result});
    }
    if(provider==='anthropic') {
      conversation.push({role:'assistant',content:[...(text?[{type:'text',text}]:[]),...calls.map(c=>({type:'tool_use',id:c.id,name:c.name,input:c.arguments}))]},
        {role:'user',content:results.map(({call,result})=>({type:'tool_result',tool_use_id:call.id,content:JSON.stringify(result)}))});
    } else if(provider==='gemini') {
      conversation.push({role:'model',parts:[...(text?[{text}]:[]),...geminiParts]},
        {role:'user',parts:results.map(({call,result})=>({functionResponse:{name:call.name,response:{result},...(geminiParts.some(p=>(p.functionCall as {id?:string}).id===call.id)?{id:call.id}:{})}}))});
    } else {
      conversation.push({role:'assistant',content:text||null,tool_calls:calls.map(c=>({id:c.id,type:'function',function:{name:c.name,arguments:JSON.stringify(c.arguments)}}))},
        ...results.map(({call,result})=>({role:'tool',tool_call_id:call.id,content:JSON.stringify(result)})));
    }
  }
  throw new InputError('Provider tool-call budget exhausted',429);
}
