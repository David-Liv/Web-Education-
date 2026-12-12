import type { ModelConfig } from './store.ts';
import { reject } from './learning.ts';
import { beginProvider, normalizeTokens, recordProvider } from './billing.ts';
import { isAllowedModel } from '../src/model-catalog.ts';

export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_MAX_TOKENS = 60000;
export const PROVIDER_TIMEOUT_MS = 240000;

export function chatExecutionTimeoutMs(maxRetries?: number): number {
  const retryCount = typeof maxRetries === 'number' ? Math.max(0, Math.min(5, Math.floor(maxRetries))) : DEFAULT_MAX_RETRIES;
  return PROVIDER_TIMEOUT_MS * 2 + retryCount * 60000;
}
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

function isRecord(value:unknown):value is Record<string,unknown>{
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}
function items(value:unknown):unknown[]{return Array.isArray(value)?value:[]}
function modelIds(ids:unknown[]):string[]{return [...new Set(ids.filter(isAllowedModel))].slice(0,1000)}

export function publicModel(config:ModelConfig|null){if(!config)return null;const {secret,...pub}=config;return {...pub,maxRetries:config.maxRetries??DEFAULT_MAX_RETRIES,hasKey:!!secret}}
export function validateModel(input:unknown,previous:ModelConfig|null):ModelConfig{
  if(!isRecord(input))reject('請填寫有效的 API Base URL');
  let url:URL;try{url=new URL(String(input.baseUrl))}catch{reject('請填寫有效的 API Base URL')}
  if(url.username||url.password||/[?#]/.test(url.href)||!['http:','https:'].includes(url.protocol))reject('API 地址不可含帳密、查詢參數或片段');
  if(url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))reject('遠端 API 請使用 HTTPS；本機服務可用 HTTP');
  if(input.protocol!=='openai-chat'&&input.protocol!=='openai-responses')reject('請選擇服務實際支援的協議');
  const model=String(input.model??'').trim();if(model.length>200)reject('模型 ID 過長');
  if(input.enabled!==false&&model&&!isAllowedModel(model))reject('只可使用抗截斷模型；此模型不可用',403,'MODEL_NOT_ALLOWED');
  const maxRetries=input.maxRetries===undefined?(previous?.maxRetries??DEFAULT_MAX_RETRIES):Number(input.maxRetries);
  if(!Number.isInteger(maxRetries)||maxRetries<0||maxRetries>5)reject('失敗自動重試次數須為 0 至 5 的整數');
  const baseUrl=url.toString().replace(/\/$/,''),secret=input.clearKey?'':typeof input.apiKey==='string'&&input.apiKey?input.apiKey:previous?.baseUrl===baseUrl?previous.secret:'';
  const sameConnection=previous?.baseUrl===baseUrl&&previous.secret===secret&&previous.protocol===input.protocol;
  const models=Array.isArray(input.models)?modelIds(input.models):sameConnection?previous.models:undefined;
  return {id:'default',name:String(input.name??'我的模型服務').slice(0,80),baseUrl,secret,model,protocol:input.protocol,enabled:input.enabled!==false,maxRetries,models,tested:sameConnection&&previous.model===model?previous.tested:undefined};
}
async function readBoundedText(response:Response,maxBytes:number):Promise<string>{
  const tooLarge=async(stream:{cancel():Promise<void>}|null):Promise<never>=>{
    await stream?.cancel().catch(()=>{});
    reject('模型服務回應過大',502,'RESPONSE_TOO_LARGE');
  };
  if(Number(response.headers.get('content-length'))>maxBytes)return tooLarge(response.body);
  const reader=response.body?.getReader();
  if(!reader)return '';
  const decoder=new TextDecoder('utf-8',{ignoreBOM:true});
  let bytes=0,decodedBytes=0,text='';
  try{
    while(true){
      const {value,done}=await reader.read();
      // Fetch decompresses the body. Invalid UTF-8 may expand further into replacement characters.
      bytes+=value?.byteLength??0;
      if(bytes>maxBytes)return await tooLarge(reader);
      const part=decoder.decode(value,{stream:!done});
      decodedBytes+=Buffer.byteLength(part);
      if(decodedBytes>maxBytes)return await tooLarge(reader);
      text+=part;
      if(done)return text;
    }
  }finally{reader.releaseLock()}
}

async function provider(config:ModelConfig,path:string,body?:unknown,signal?:AbortSignal):Promise<unknown>{
  const result=await fetch(`${config.baseUrl}/${path}`,{method:body?'POST':'GET',headers:{...(config.secret?{Authorization:`Bearer ${config.secret}`} :{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(45000)]):AbortSignal.timeout(45000),redirect:'error'});
  if(!result.ok){
    await result.body?.cancel().catch(()=>{});
    reject(result.status===401||result.status===403?'API 認證失敗；請檢查密鑰與模型權限':result.status===429?'提供方限額或速率限制，稍後可再試':`模型服務回傳 HTTP ${result.status}`,502,'PROVIDER_ERROR');
  }
  try{
    const raw=await readBoundedText(result,MAX_RESPONSE_BYTES);
    return JSON.parse(raw.replace(/^\uFEFF/,''));
  }catch(error){
    if(isRecord(error)&&error.code==='RESPONSE_TOO_LARGE')throw error;
    reject('模型服務未返回有效 JSON',502,'PROTOCOL_ERROR');
  }
}
export async function listModels(config:ModelConfig){
  const result=await provider(config,'models');
  if(!isRecord(result)||!Array.isArray(result.data))reject('此服務未提供相容模型清單，可手動填寫 model ID',502,'NO_MODEL_LIST');
  return modelIds(items(result.data).map(m=>isRecord(m)?m.id:undefined));
}

function firstChoice(result:Record<string,unknown>):Record<string,unknown>{
  const choice=items(result.choices)[0];
  return isRecord(choice)?choice:{};
}
function extractContent(protocol:ModelConfig['protocol'],result:Record<string,unknown>):string{
  if(protocol==='openai-chat'){
    const message=firstChoice(result).message;
    const raw=isRecord(message)?message.content:undefined;
    if(typeof raw==='string')return raw;
    return items(raw).flatMap(p=>isRecord(p)&&typeof p.text==='string'?[p.text]:[]).join('\n');
  }
  if(typeof result.output_text==='string')return result.output_text;
  return items(result.output).flatMap(o=>isRecord(o)?o.content??[]:[])
    .flatMap(c=>isRecord(c)&&c.type==='output_text'&&typeof c.text==='string'?[c.text]:[]).join('\n');
}
function isRetryableFailure(error:unknown,httpStatus:number|null):boolean{
  const code=(error as {code?:string}|null)?.code;
  if(code==='RESPONSE_TOO_LARGE'||code==='PROVIDER_AUTH_ERROR')return false;
  if(code==='EMPTY_MODEL_RESPONSE'||code==='PROTOCOL_ERROR')return true;
  if(httpStatus===401||httpStatus===403)return false;
  if(httpStatus!==null)return httpStatus===408||httpStatus===429||httpStatus>=500;
  return true;
}
export function parseRetryAfterMs(header:string|null,now=Date.now(),maxMs=15_000):number|null{
  const value=header?.trim();
  if(!value)return null;
  let ms:number;
  if(/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)){
    ms=Number(value)*1000;
  }else{
    // Limit Date.parse to the three HTTP date forms. It also accepts signed numbers.
    const standard=/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/i.test(value);
    const rfc850=/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{2}-[A-Za-z]{3}-\d{2} \d{2}:\d{2}:\d{2} GMT$/i.test(value);
    const asctime=/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [A-Za-z]{3} [ \d]\d \d{2}:\d{2}:\d{2} \d{4}$/i.test(value);
    if(!standard&&!rfc850&&!asctime)return null;
    const date=new Date(asctime?value+' GMT':value);
    ms=date.getTime()-now;
    if(!Number.isFinite(ms)||ms<0)return null;
    if(standard&&date.toUTCString().slice(5).toLowerCase()!==value.slice(5).toLowerCase())return null;
  }
  return Math.max(0,Math.min(maxMs,Math.round(ms)));
}

export function computeRetryDelayMs(attempt:number,options:{
  localHost?:boolean;retryAfterMs?:number|null;baseMs?:number;capMs?:number;random?:()=>number;
}={}):number{
  const {localHost,retryAfterMs,baseMs=400,capMs,random=Math.random}=options;
  if(retryAfterMs!=null&&Number.isFinite(retryAfterMs)&&retryAfterMs>=0)return Math.min(capMs??15_000,retryAfterMs);
  if(localHost)return 20;
  return Math.round(random()*Math.min(capMs??8_000,baseMs*2**attempt));
}

async function waitBackoff(ms:number,signal?:AbortSignal){
  if(ms<=0||signal?.aborted)return;
  await new Promise<void>((resolve,rejectWait)=>{
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',onAbort);resolve()},ms);
    const onAbort=()=>{clearTimeout(timer);rejectWait(signal!.reason??new DOMException('Aborted','AbortError'))};
    signal?.addEventListener('abort',onAbort,{once:true});
  });
}
export type MultimodalPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'input_audio'; input_audio: { data: string; format: 'wav' | 'mp3' | 'm4a' | 'ogg' | 'webm' } };

export interface MultimodalMessage {
  role: string;
  content: string | MultimodalPart[];
}

function responsesInputMessages(messages: MultimodalMessage[]) {
  return messages.map(m => {
    if (typeof m.content === 'string') return { role: m.role, content: m.content };
    return {
      role: m.role,
      content: m.content.map(part => {
        if (part.type === 'text') return { type: 'input_text', text: part.text };
        if (part.type === 'image_url') return { type: 'input_image', image_url: part.image_url.url };
        return { type: 'input_audio', input_audio: part.input_audio };
      }),
    };
  });
}

function messageChars(messages: MultimodalMessage[]): number {
  return messages.reduce((sum, m) => {
    if (typeof m.content === 'string') return sum + m.content.length;
    return sum + m.content.reduce((acc, part) => {
      if (part.type === 'text') return acc + part.text.length;
      if (part.type === 'image_url') return acc + part.image_url.url.length;
      return acc + part.input_audio.data.length;
    }, 0);
  }, 0);
}

export async function generate(config:ModelConfig,messages:{role:string;content:string}[],signal?:AbortSignal, review=false,tokenBudget?:number,reviewModelOverride?:string){
  return generateMultimodal(config,messages,signal,review,tokenBudget,reviewModelOverride);
}

export async function generateMultimodal(config:ModelConfig,messages:MultimodalMessage[],signal?:AbortSignal, review=false,tokenBudget?:number,reviewModelOverride?:string){
  if(!config.enabled||!config.model)reject('開發者尚未啟用模型或選擇模型 ID',503,'MODEL_NOT_CONFIGURED');
  const scoped=await beginProvider(config,review,reviewModelOverride);config=scoped.config;
  if(!isAllowedModel(config.model))reject('只可使用抗截斷模型；此模型不可用',403,'MODEL_NOT_ALLOWED');
  signal=signal&&scoped.signal?AbortSignal.any([signal,scoped.signal]):signal??scoped.signal;
  const maxTokens=tokenBudget===undefined?DEFAULT_MAX_TOKENS:Math.min(DEFAULT_MAX_TOKENS,Math.max(1000,Math.floor(tokenBudget)));
  const payload=config.protocol==='openai-chat'?{model:config.model,messages,max_tokens:maxTokens}:{model:config.model,input:responsesInputMessages(messages),max_output_tokens:maxTokens};
  const parsedUrl=new URL(config.baseUrl),endpoint=parsedUrl.pathname.replace(/\/$/,'')+'/'+(config.protocol==='openai-chat'?'chat/completions':'responses');
  const channel=/^pgg?o?-/i.test(config.model)?'PGGO':/^bdg?o?-/i.test(config.model)?'BDGO':parsedUrl.hostname;
  const request={model:config.model,stream:false,msg_count:messages.length,chars:messageChars(messages),has_tools:false,tools_count:0,first_role:messages[0]?.role??null,temperature:null,max_tokens:maxTokens};
  const maxRetries=typeof config.maxRetries==='number'?Math.max(0,Math.min(5,Math.floor(config.maxRetries))):DEFAULT_MAX_RETRIES;
  const localHost=['localhost','127.0.0.1','[::1]'].includes(parsedUrl.hostname);
  for(let attempt=0;attempt<=maxRetries;attempt++){
    const start=Date.now();
    let httpStatus:number|null=null,raw='',content='',usage:unknown;
    let retryAfterMs:number|null=null;
    try{
      const attemptSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(PROVIDER_TIMEOUT_MS)]):AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
      const response=await fetch(config.baseUrl+'/'+(config.protocol==='openai-chat'?'chat/completions':'responses'),{method:'POST',headers:{'Content-Type':'application/json',...(config.secret?{Authorization:`Bearer ${config.secret}`}:{})},body:JSON.stringify(payload),redirect:'error',signal:attemptSignal});
      httpStatus=response.status;
      retryAfterMs=parseRetryAfterMs(response.headers.get('retry-after'));
      raw=await readBoundedText(response,MAX_RESPONSE_BYTES);
      if(!response.ok)reject(response.status===401||response.status===403?`API 認證失敗（HTTP ${response.status}，模型：${config.model}）；請檢查密鑰與模型權限`:response.status===429?'提供方限額或速率限制，稍後可再試':`模型服務回傳 HTTP ${response.status}`,502,response.status===401||response.status===403?'PROVIDER_AUTH_ERROR':'PROVIDER_ERROR');
      let parsed:unknown;try{parsed=JSON.parse(raw)}catch{reject('模型服務未返回有效 JSON',502,'PROTOCOL_ERROR')}
      const result=isRecord(parsed)?parsed:{};
      usage=result.usage;
      content=extractContent(config.protocol,result);
      if(typeof content!=='string'||!content.trim())reject(firstChoice(result).finish_reason==='length'?'模型輸出達到長度上限且未返回正文，請稍後重試':'模型沒有回傳可用文字；請檢查協議與能力',502,'EMPTY_MODEL_RESPONSE');
      await recordProvider({stage:review?'review':'generation',model:config.model,channel,endpoint,at:new Date(start).toISOString(),status:'success',httpStatus,durationMs:Date.now()-start,request,tokens:normalizeTokens(usage),error:null,truncated:content.length>30000},content,config.secret);
      return content.slice(0,30000);
    }catch(e){
      const error=e as Error&{code?:string};
      await recordProvider({stage:review?'review':'generation',model:config.model,channel,endpoint,at:new Date(start).toISOString(),status:'error',httpStatus,durationMs:Date.now()-start,request,tokens:normalizeTokens(usage),error:{type:signal?.aborted?'CANCELLED':httpStatus&&httpStatus>=400?'UPSTREAM_ERROR':'PROTOCOL_OR_NETWORK_ERROR',code:httpStatus?`HTTP_${httpStatus}`:error.code??error.name,message:(raw||error.message).slice(0,2000)},truncated:raw.length>30000},raw||error.message,config.secret);
      if(attempt>=maxRetries||signal?.aborted||!isRetryableFailure(e,httpStatus))throw e;
      await waitBackoff(computeRetryDelayMs(attempt,{localHost,retryAfterMs}),signal);
    }
  }
  throw new Error('MODEL_RETRY_EXHAUSTED');
}
