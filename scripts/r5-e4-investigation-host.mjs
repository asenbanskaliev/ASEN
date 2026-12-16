/** Prueba nativa acotada de investigación R5 con Pi real y transporte local.
 * No es la comparativa E4; jamás usa credenciales ni un endpoint externo. */
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync,rmSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {materializeR5Investigation,gradeR5Investigation,R5_INVESTIGATION_FILES,R5_INVESTIGATION_PROMPT} from './r5-e4-investigation-fixture.mjs';
import {disablePiRetries} from './t12-pi-retry-settings.mjs';
import {publishReceipt} from './p04-atomic-receipt.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const provider='asen-r5-fixture',model='investigation',paths=Object.keys(R5_INVESTIGATION_FILES);
const maxBytes=1_000_000;

/** El servidor local no tiene transporte de red saliente. Sus respuestas son sintéticas. */
export async function startInvestigationFixtureProvider(){
 const apiKey=randomBytes(32).toString('hex'),salt=randomBytes(16).toString('hex');
 const calls=paths.map((path,index)=>({index,id:'r5_'+salt+'_'+index,type:'function',function:{name:'read',arguments:JSON.stringify({path})}}));
 let attempts=0,rejected=0;const receipts=[];
 const server=createServer((req,res)=>{
  const reject=()=>{rejected++;if(!res.headersSent)res.writeHead(400,{'content-type':'application/json'});res.end('{"error":{"message":"Petición ajena al banco R5"}}');};
  void(async()=>{
   if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization!=='Bearer '+apiKey){reject();return;}
   let size=0;const chunks=[];
   for await(const chunk of req){size+=chunk.length;if(size>maxBytes){reject();return;}chunks.push(chunk);}
   const raw=Buffer.concat(chunks,size),body=JSON.parse(raw.toString('utf8'));
   if(body.model!==model||body.stream!==true||!Array.isArray(body.messages)||!Array.isArray(body.tools)||
    !body.tools.some(t=>t?.function?.name==='read')||body.tools.some(t=>['write','edit','bash'].includes(t?.function?.name))||
    !body.messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes(R5_INVESTIGATION_PROMPT))||attempts>=2){reject();return;}
   const attempt=++attempts,tools=body.messages.filter(m=>m.role==='tool');
   if(attempt===1&&tools.length!==0||attempt===2&&(tools.length!==calls.length||!calls.every(c=>tools.some(t=>t.tool_call_id===c.id)))){reject();return;}
   const content=JSON.stringify({ruta:'fixture/calculo.mjs',operacion:'Math.floor',observado:52,esperado:53});
   const deltas=attempt===1?[[{role:'assistant',tool_calls:calls},null],[{},'tool_calls']]:[[{role:'assistant',content},null],[{},'stop']];
   const response=deltas.map(([delta,finish_reason])=>JSON.stringify({id:'r5_'+salt+'_'+attempt,object:'chat.completion.chunk',created:1,model,choices:[{index:0,delta,finish_reason}]}));
   receipts.push({attempt,requestDigest:hash(raw),responseDigest:hash(response.join('\n')),requestBytes:size,
    responseBytes:Buffer.byteLength(response.join('\n')),toolsInHistory:tools.length});
   res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'});
   for(const chunk of response)res.write('data: '+chunk+'\n\n');res.end('data: [DONE]\n\n');
  })().catch(reject);
 });
 server.requestTimeout=20_000;server.headersTimeout=10_000;server.listen(0,'127.0.0.1');await once(server,'listening');
 const models={providers:{[provider]:{baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey,api:'openai-completions',
  models:[{id:model,name:'R5 fixture local',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:32768,maxTokens:1024}]}}};
 return {models,summary:()=>({attempts,rejected,receipts:receipts.map(r=>({...r})),providerCalls:0,synthetic:true}),
  close:async()=>{const complete=new Promise((ok,fail)=>server.close(e=>e?fail(e):ok()));server.closeAllConnections();await complete;}};
}
function environment(root,agent,variant){return {PATH:process.env.PATH,HOME:root,USERPROFILE:root,TMPDIR:root,TMP:root,TEMP:root,
 PI_CODING_AGENT_DIR:agent,ASEN_CONTEXT_GUIDANCE_VARIANT:variant,ASEN_NO_SKILL_REGISTRY:'1',PI_OFFLINE:'1',PI_SKIP_VERSION_CHECK:'1',PI_TELEMETRY:'0',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',TERM:'dumb',NO_COLOR:'1',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'};}

export async function runRpc({cli,extension,project,home,agent,variant}){
 const processArgs=[cli,'--mode','rpc','--no-extensions','--extension',extension,'--no-skills','--tools','read','--model',`${provider}/${model}`,'--thinking','off'];
 const child=spawn(process.execPath,processArgs,{cwd:project,env:environment(home,agent,variant),stdio:['pipe','pipe','pipe']});
 let buffer='',bytes=0,stderrBytes=0,answer='',modelValidated=false,starts=0,ends=0,exited=false,exitCode=null,problem=null;
 const reads=new Map(),finished=new Set(),pending=new Map();
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let resolveEnd,rejectEnd;
 const turnEnded=new Promise((ok,fail)=>{resolveEnd=ok;rejectEnd=fail;});void turnEnded.catch(()=>{});
 const fail=reason=>{if(problem)return;problem=reason;child.kill('SIGKILL');rejectEnd(Error(reason));for(const p of pending.values())p.reject(Error(reason));pending.clear();};
 const close=new Promise(ok=>child.once('close',code=>{exited=true;exitCode=code;for(const p of pending.values())p.reject(Error('pi-cerrado'));pending.clear();if(!ends)rejectEnd(Error('sin-fin'));ok();}));
 child.once('error',()=>fail('proceso-no-disponible'));child.stdin.on('error',()=>fail('canal-cerrado'));
 const watchdog=setTimeout(()=>fail('tiempo-agotado'),110_000);
 child.stderr.on('data',data=>{stderrBytes+=data.length;if(stderrBytes>maxBytes)fail('stderr-excesivo');});
 child.stdout.on('data',raw=>{
  bytes+=raw.length;if(bytes>maxBytes){fail('salida-excesiva');return;}
  try{buffer+=decoder.decode(raw,{stream:true});}catch{fail('utf8-no-valido');return;}
  if(buffer.length>maxBytes){fail('registro-excesivo');return;}
  let i;while((i=buffer.indexOf('\n'))!==-1){const line=buffer.slice(0,i);buffer=buffer.slice(i+1);let e;try{e=JSON.parse(line);}catch{fail('rpc-json-malformado');return;}
   if(!e||typeof e!=='object'||Array.isArray(e)){fail('rpc-evento-no-valido');return;}
   if(e?.type==='response'){const p=pending.get(e.id);if(p){pending.delete(e.id);p.resolve(e);}}
   if(e?.type==='agent_start')starts++;
   if(e?.type==='tool_execution_start'){
    const path=e.args?.path,id=e.toolCallId;if(e.toolName!=='read'||typeof id!=='string'||!paths.includes(path)||reads.has(id)||[...reads.values()].includes(path)){fail('herramienta-o-ruta-fuera-del-fixture');return;}reads.set(id,path);
   }
   if(e?.type==='tool_execution_end'){
    if(e.isError!==false||e.toolName!=='read'||!reads.has(e.toolCallId)||finished.has(e.toolCallId)){fail('lectura-no-verificada');return;}finished.add(e.toolCallId);
   }
   if(e?.type==='message_end'&&e.message?.role==='assistant'){
    if(e.message.provider!==provider||e.message.model!==model){fail('modelo-no-verificado');return;}
    if(e.message.stopReason==='stop'){
     answer=(e.message.content??[]).filter(c=>c.type==='text').map(c=>c.text).join('').trim();modelValidated=true;
    }else if(e.message.stopReason!=='toolUse'&&e.message.stopReason!=='tool_calls'){fail('modelo-error');return;}
   }
   if(e?.type==='agent_end'){ends++;resolveEnd();}
  }
 });
 const send=(type,id,more={})=>new Promise((ok,failRequest)=>{
  if(exited||problem){failRequest(Error('pi-no-disponible'));return;}pending.set(id,{resolve:ok,reject:failRequest});
  child.stdin.write(JSON.stringify({id,type,...more})+'\n',error=>{if(error){pending.delete(id);failRequest(Error('envio-fallido'));}});
 });
 const started=performance.now();
 let state,failure=null;
 try{
  const commands=await send('get_commands','r5:commands');assert.equal(commands.success,true);
  assert.ok(commands.data?.commands?.some(c=>c.name==='asen-status'&&c.source==='extension'),'extension-no-verificada');
  state=await send('get_state','r5:state');assert.equal(state.success,true);
  assert.equal(state.data?.model?.provider,provider);assert.equal(state.data?.model?.id,model);
  const reply=await send('prompt','r5:prompt',{message:R5_INVESTIGATION_PROMPT});assert.equal(reply.success,true);
  await turnEnded;
 }catch{failure=problem??'rpc-o-contrato-no-verificado';}
 finally{
  if(!exited)child.stdin.end();let timer;await Promise.race([close,new Promise(ok=>{timer=setTimeout(()=>{child.kill('SIGKILL');ok();},5000);})]);clearTimeout(timer);clearTimeout(watchdog);
  if(!exited||exitCode!==0)failure=problem??'pi-no-termino-naturalmente';
 }
 // El primer agent_end no es el final del proceso: admitir sólo los eventos y disco
 // observados una vez cerrado naturalmente stdout, stderr y el hijo.
 try{buffer+=decoder.decode();}catch{failure??='utf8-no-valido';}
 if(buffer.length)failure??='rpc-residuo-tras-cierre';
 failure??=problem;
 if(starts!==1||ends!==1||!modelValidated)failure??='ciclo-nativo-no-verificado';
 if(failure){
  const error=Error(failure);error.partial={reason:failure,agentStarts:starts,agentEnds:ends,readsStarted:reads.size,readsFinished:finished.size,
   stdoutBytes:bytes,stderrBytes,naturalExit:exited&&exitCode===0};throw error;
 }
 const observed=gradeR5Investigation(project,{reads:[...finished].map(id=>reads.get(id)),answer});
 return {observed,durationMs:Math.max(1,Math.ceil(performance.now()-started)),extensionLoaded:true,
  sessionDigest:typeof state.data?.sessionId==='string'?hash(state.data.sessionId):null,agentStarts:starts,agentEnds:ends,stdoutBytes:bytes,stderrBytes};
}

export async function runInvestigationHost({host,output,candidate}){
 assert.match(candidate??'',/^[a-f0-9]{40}$/u);assert.equal(candidate.length,40);
 const repository=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
 assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:repository,encoding:'utf8'}).trim(),candidate);
 assert.equal(execFileSync('git',['status','--porcelain=v1','--untracked-files=all'],{cwd:repository,encoding:'utf8'}).trim(),'');
 const peer=join(realpathSync(host),'node_modules','@earendil-works','pi-coding-agent');
 const metadata=JSON.parse(readFileSync(join(peer,'package.json'),'utf8'));assert.equal(metadata.version,'1.2.0');
 const cli=join(peer,typeof metadata.bin==='string'?metadata.bin:metadata.bin.pi);
 const extension=join(realpathSync(host),'node_modules','asen','extensions','asen.ts');
 const root=mkdtempSync(join(tmpdir(),'r5-native-'));mkdirSync(output,{mode:0o700});
 const rows=[];
 try{
  for(const variant of ['anterior','nueva']){
   // Marca create-only antes de arrancar: si el proceso cae, no se reusa su directorio de evidencia.
   publishReceipt(join(output,variant+'.intento.json'),{candidate,variant,synthetic:true,providerCalls:0});
   const home=join(root,variant),project=join(root,'proyecto-'+variant),agent=join(home,'agent');mkdirSync(home);mkdirSync(agent);
   materializeR5Investigation(project);await disablePiRetries(agent);
   const broker=await startInvestigationFixtureProvider();
   let row;
   try{
    writeFileSync(join(agent,'models.json'),JSON.stringify(broker.models),{flag:'wx',mode:0o600});
    const variantProbe=join(home,'variante-efectiva.json'),bridgeExtension=join(home,'r5-extension.ts');
    // La extensión puente sólo recibe la variante efectiva seleccionada dentro del paquete real.
    writeFileSync(bridgeExtension,`import {createPiExtension} from ${JSON.stringify(extension)};\nimport {writeFileSync} from 'node:fs';\nexport default createPiExtension({observeContextGuidanceVariant: variant=>writeFileSync(${JSON.stringify(variantProbe)},JSON.stringify(variant),{flag:'wx',mode:0o600})});\n`,{flag:'wx',mode:0o600});
    const native=await runRpc({cli,extension:bridgeExtension,project,home,agent,variant});const transport=broker.summary();
    const effective=JSON.parse(readFileSync(variantProbe,'utf8'));assert.equal(effective,variant);
    row={candidate,pi:'1.2.0',variantRequested:variant,variantEffective:effective,synthetic:true,providerCalls:0,
     ...native,transport,passed:native.observed.passed&&transport.attempts===2&&transport.rejected===0};
   }catch(error){row={candidate,pi:'1.2.0',variantRequested:variant,variantEffective:null,synthetic:true,providerCalls:0,
    transport:broker.summary(),passed:false,reason:'pi-o-oraculo-no-verificado',nativePartial:error?.partial??null};}
   finally{await broker.close();}
   rows.push(row);publishReceipt(join(output,variant+'.resultado.json'),row);
   if(!row.passed)break;
  }
 }finally{rmSync(root,{recursive:true,force:true});}
 const report={schema:'asen.r5-investigation-native-offline/v1',candidate,rows,providerCalls:0,synthetic:true,
  pricingVerified:false,providerAuthenticated:false,externalComparison:false,globalFull:false,
  passed:rows.length===2&&rows.every(r=>r.passed)};
 publishReceipt(join(output,'resumen.json'),report);return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{const [host,output,candidate]=process.argv.slice(2);if(!host||!output)throw Error('Uso: anfitrión salida-nueva SHA');
  const result=await runInvestigationHost({host:resolve(host),output:resolve(output),candidate});
  console.log(JSON.stringify({passed:result.passed,providerCalls:0,globalFull:false}));process.exitCode=result.passed?0:1;
 }catch{console.error('No fue posible verificar el anfitrión R5 sin proveedor.');process.exitCode=1;}
}
