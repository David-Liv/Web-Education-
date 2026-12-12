import {ui} from '../i18n';
import type { Catalog, Database, DailyReview, PublicQuestion, Quiz, ChatMessage } from '../types';
import { classifyApiAiWork, finishAiWork, markAiStreaming, startAiWork } from '../mascot-events';
import { sessionStore } from '../platform/storage';
import { authTokenStore, isBearerAuthMode } from '../platform/auth';

const base=(import.meta.env.VITE_API_BASE_URL??'/api/v1').replace(/\/+$/,'');
export class ApiError extends Error{constructor(message:string,public code:string,public status:number){super(message)}}
export const realMode=import.meta.env.VITE_API_MODE==='real';
export function apiUrl(path:string):string{return base+(path.startsWith('/')?path:'/'+path)}

export function parseContentDispositionFilename(header:string|null):string|undefined{
  if(!header)return;
  const extended=header.match(/(?:^|;)\s*filename\*\s*=\s*UTF-8''([^;]+)/i);
  let filename:string|undefined;
  if(extended){
    const encoded=extended[1].trim().replace(/^"([^"]*)"$/,'$1');
    try{filename=decodeURIComponent(encoded)}catch{return}
  }else{
    const plain=header.match(/(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;\s"]+))\s*(?:;|$)/i);
    filename=plain?.[1]??plain?.[2];
  }
  filename=filename?.trim();
  return filename&&!/[\/\\]/.test(filename)?filename:undefined;
}

function requestCredentials():RequestCredentials{
  return isBearerAuthMode()?'omit':'same-origin';
}

function buildAuthHeaders(extra:Record<string,string>={},options?:{requestBearerSession?:boolean}):Record<string,string>{
  const headers={...extra};
  if(isBearerAuthMode()){
    if(options?.requestBearerSession)headers['X-Hokse-Auth-Mode']='bearer';
    const token=authTokenStore.get();
    if(token)headers.Authorization='Bearer '+token;
  }
  return headers;
}

function notifyUnauthorized(status:number,path=''){
  if(status!==401||path.startsWith('/auth/'))return;
  if(isBearerAuthMode())authTokenStore.clear();
  if(realMode&&typeof window!=='undefined')window.dispatchEvent(new Event('hokse:unauthorized'));
}

const pendingAI=new Map<string,string>();
function operationKey(path:string,body:unknown){
  if(!realMode||!(/\/test$|\/analyse$|\/explain$|\/submit$/.test(path)||path==='/studio/quizzes'))return '';
  const signature=path+JSON.stringify(body);let code=2166136261;for(const c of signature)code=Math.imul(code^c.charCodeAt(0),16777619);
  const storage='hokse.ai.pending.'+(code>>>0).toString(16);
  const id=pendingAI.get(signature)??sessionStore.get(storage)??crypto.randomUUID();
  pendingAI.set(signature,id);sessionStore.set(storage,id);
  return {id,signature,storage};
}

export async function api<T=any>(path:string,method='GET',body?:unknown,signal?:AbortSignal):Promise<T>{
  const isSessionIssue=method==='POST'&&(path==='/auth/login'||path==='/auth/setup'||path==='/auth/register');
  const isLogout=method==='POST'&&path==='/auth/logout';
  const operation=method==='POST'?operationKey(path,body):'';
  const aiKind=classifyApiAiWork(path,method);
  const aiJobId=aiKind?`${aiKind}:${Date.now()}:${Math.random().toString(36).slice(2,7)}`:'';
  const aiRoute=aiKind==='quiz'?(path.startsWith('/studio')?'/studio':'/quizzes'):undefined;
  if(aiKind&&aiJobId)startAiWork(aiJobId,aiKind,aiRoute);
  try{
    const headers=buildAuthHeaders({
      ...(body?{'Content-Type':'application/json'}:{}),
      'X-Hokse-Client':'1',
      ...(operation?{'X-Hokse-Request-ID':operation.id}:{}),
    },{requestBearerSession:isSessionIssue});
    const result=await fetch(apiUrl(path),{method,credentials:requestCredentials(),headers,body:body?JSON.stringify(body):undefined,signal});
    if(!result.ok)notifyUnauthorized(result.status,path);
    const data=await result.json();
    if(!result.ok)throw new ApiError(ui(data.error?.message??'暫時未能完成操作，請再試一次'),data.error?.code??'UNKNOWN',result.status);
    if(operation){pendingAI.delete(operation.signature);sessionStore.remove(operation.storage)}
    if(aiJobId)finishAiWork(aiJobId,'done',{route:aiRoute});
    if(isBearerAuthMode()&&data&&typeof data==='object'){
      if(path==='/auth/status'&&method==='GET'&&!data.identity)authTokenStore.clear();
      if(isSessionIssue&&'sessionToken' in data){
        const {sessionToken,...identity}=data;
        if(typeof sessionToken==='string'&&sessionToken.trim())authTokenStore.set(sessionToken);
        return identity;
      }
    }
    return data;
  }catch(e){
    if(aiJobId)finishAiWork(aiJobId,(e as Error).name==='AbortError'?'aborted':'error',{route:aiRoute});
    throw e;
  }finally{
    if(isLogout&&isBearerAuthMode())authTokenStore.clear();
  }
}

export const getBootstrap=()=>api<Database>('/bootstrap');
export const getCatalog=()=>api<Catalog>('/catalog');
export const getDailyReview=()=>api<DailyReview>('/daily-review');
export const getQuiz=(id:string)=>api<{quiz:Quiz;questions:PublicQuestion[]}>(`/quizzes/${id}`);

export async function uploadForumImage(blob:Blob):Promise<{id:string;mimeType:string;byteSize?:number;size?:number}>{
  const result=await fetch(apiUrl('/forum/images'),{method:'POST',credentials:requestCredentials(),headers:buildAuthHeaders({'Content-Type':blob.type||'image/webp','X-Hokse-Client':'1'}),body:blob});
  const data=await result.json();
  if(!result.ok){notifyUnauthorized(result.status,'/forum/images');throw new ApiError(ui(data.error?.message??'圖片上傳失敗，請重試'),data.error?.code??'UPLOAD_FAILED',result.status)}
  return data;
}

export async function uploadAttachment(file:Blob,name:string):Promise<{id:string;name:string;type:string;size:number}>{
  const result=await fetch(apiUrl('/attachments/upload'),{method:'POST',credentials:requestCredentials(),headers:buildAuthHeaders({'Content-Type':file.type,'X-File-Name':encodeURIComponent(name),'X-Hokse-Client':'1'}),body:file});
  const data=await result.json();
  if(!result.ok){notifyUnauthorized(result.status,'/attachments/upload');throw new ApiError(ui(data.error?.message??'附件上傳失敗'),data.error?.code??'UPLOAD_FAILED',result.status)}
  return data;
}

export async function downloadAttachment(id:string):Promise<Blob>{
  const result=await fetch(apiUrl(`/attachments/${id}`),{credentials:requestCredentials(),headers:buildAuthHeaders()});
  if(!result.ok){notifyUnauthorized(result.status,'/attachments');throw new Error(ui('未能讀取此帳戶附件'))}
  return result.blob();
}

export async function downloadApiBlob(path:string,signal?:AbortSignal):Promise<{blob:Blob;filename?:string}>{
  const result=await fetch(apiUrl(path),{method:'GET',credentials:requestCredentials(),headers:buildAuthHeaders({'X-Hokse-Client':'1'}),signal});
  if(!result.ok){
    notifyUnauthorized(result.status,path);
    const data=result.headers.get('content-type')?.includes('application/json')
      ?await result.json().catch(()=>null):null;
    throw new ApiError(ui(data?.error?.message??'暫時未能完成操作，請再試一次'),data?.error?.code??'DOWNLOAD_FAILED',result.status);
  }
  return {blob:await result.blob(),filename:parseContentDispositionFilename(result.headers.get('content-disposition'))};
}

export async function fetchStaticJson<T>(url:string,errorMessage:string,signal?:AbortSignal):Promise<T>{
  const result=await fetch(url,{signal});
  if(!result.ok)throw new Error(errorMessage);
  return await result.json() as T;
}

const pendingMessages=new Map<string,{signature:string;requestId:string}>();
export function clearPendingChat(id:string){pendingMessages.delete(id);sessionStore.remove('hokse.chat.pending.'+id)}

export async function streamChat(id:string,content:string,attachmentIds:string[],signal:AbortSignal,onDelta:(text:string)=>void,onMessage?:(message:ChatMessage,user?:ChatMessage)=>void,retryMessageId?:string,lesson?:{questionId?:string;lessonAction?:'next'|'revise';sourceDocumentId?:string;documentId?:string}):Promise<'done'|'error'|'aborted'>{
  const signature=JSON.stringify([content,attachmentIds,retryMessageId,lesson]);let pendingRequest=pendingMessages.get(id);
  if(!pendingRequest)try{pendingRequest=JSON.parse(sessionStore.get('hokse.chat.pending.'+id)??'null')}catch{/* ignore malformed local metadata */}
  if(!pendingRequest||pendingRequest.signature!==signature){pendingRequest={signature,requestId:crypto.randomUUID()};pendingMessages.set(id,pendingRequest)}
  sessionStore.set('hokse.chat.pending.'+id,JSON.stringify(pendingRequest));
  const aiJobId=`chat:${id}:${pendingRequest.requestId}`;
  const chatRoute=`/learn/${id}`;
  startAiWork(aiJobId,'chat',chatRoute);
  try{
    const chatPath=`/chats/${id}/messages${retryMessageId?'/'+retryMessageId+'/retry':''}`;
    const result=await fetch(apiUrl(chatPath),{method:'POST',credentials:requestCredentials(),headers:buildAuthHeaders({'Content-Type':'application/json','X-Hokse-Client':'1'}),body:JSON.stringify({content,attachmentIds,requestId:pendingRequest.requestId,...lesson}),signal});
    if(!result.ok){notifyUnauthorized(result.status,chatPath);const error=await result.json();throw new Error(ui(error.error?.message??'無法開始對話'))}
    if(!result.body)throw new Error('瀏覽器未提供串流回覆');
    const reader=result.body.getReader(),decoder=new TextDecoder();let pending='',completed=false;let lastMessage:ChatMessage|undefined;
    function frame(text:string){const lines=text.split('\n'),event=lines.find(s=>s.startsWith('event:'))?.slice(6).trim(),raw=lines.filter(s=>s.startsWith('data:')).map(s=>s.slice(5).trimStart()).join('\n');if(!raw)return;const data=JSON.parse(raw);if(event==='delta'){markAiStreaming(aiJobId);onDelta(data.text)}if(event==='message'){lastMessage=data.message;if(data.message?.status==='streaming'&&data.message?.content?.trim())markAiStreaming(aiJobId);if(onMessage)onMessage(data.message,data.user)}if(event==='done')completed=true;if(event==='error')throw new Error(ui(data.message??'生成中斷'))}
    while(true){const {done,value}=await reader.read();if(done)break;pending+=decoder.decode(value,{stream:true});const frames=pending.split(/\r?\n\r?\n/);pending=frames.pop()??'';for(const text of frames)frame(text)}
    if(pending.trim())frame(pending);if(!completed)throw new Error('回覆未完成，可重試或重新載入');clearPendingChat(id);
    const outcome:'done'|'error'|'aborted'=lastMessage?.practice?.failed?'error':lastMessage?.status==='interrupted'?'aborted':'done';
    finishAiWork(aiJobId,outcome,{route:chatRoute});
    return outcome;
  }catch(e){
    finishAiWork(aiJobId,(e as Error).name==='AbortError'?'aborted':'error',{route:chatRoute});
    throw e;
  }
}
