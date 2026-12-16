import assert from 'node:assert/strict';
import test from 'node:test';
import {startInvestigationFixtureProvider} from '../scripts/r5-e4-investigation-host.mjs';
import {R5_INVESTIGATION_PROMPT} from '../scripts/r5-e4-investigation-fixture.mjs';
const base=()=>({model:'investigation',stream:true,messages:[{role:'user',content:R5_INVESTIGATION_PROMPT}],tools:[{type:'function',function:{name:'read'}}]});
async function provider(t){const p=await startInvestigationFixtureProvider();t.after(()=>p.close());const conf=p.models.providers['asen-r5-fixture'];const call=(body,key=conf.apiKey)=>fetch(conf.baseUrl+'/chat/completions',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body)});return {p,call};}
test('la pasarela local exige petición, identidad y dos turnos sin llamar fuera del banco',async t=>{
 const {p,call}=await provider(t);const first=await call(base());assert.equal(first.status,200);const wire=await first.text();
 const events=wire.split('\n').filter(l=>l.startsWith('data: {')).map(l=>JSON.parse(l.slice(6)));
 const calls=events[0].choices[0].delta.tool_calls;assert.equal(calls.length,4);
 const second=await call({...base(),messages:[...base().messages,...calls.map(c=>({role:'tool',tool_call_id:c.id,content:'fixture'}))]});
 assert.equal(second.status,200);assert.match(await second.text(),/Math\.floor/);
 assert.equal((await call(base())).status,400);
 const s=p.summary();assert.equal(s.attempts,2);assert.equal(s.rejected,1);assert.equal(s.providerCalls,0);assert.equal(s.synthetic,true);
 assert.equal(s.receipts.length,2);assert.ok(s.receipts.every(row=>row.requestDigest.length===64&&row.responseDigest.length===64));
});
test('bloquea token ajeno, herramienta de escritura, modelo fuera del banco y ausencia de consulta',async t=>{
 const {p,call}=await provider(t);
 const responses=await Promise.all([call(base(),'otra'),call({...base(),tools:[...base().tools,{type:'function',function:{name:'write'}}]}),
  call({...base(),model:'otro'}),call({...base(),messages:[]})]);
 for(const r of responses){assert.equal(r.status,400);await r.text();}
 assert.equal(p.summary().attempts,0);assert.equal(p.summary().rejected,4);
});

import {runRpc} from '../scripts/r5-e4-investigation-host.mjs';
import {materializeR5Investigation,R5_INVESTIGATION_FILES} from '../scripts/r5-e4-investigation-fixture.mjs';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
function fakeChild(t,late){
 const root=mkdtempSync(join(tmpdir(),'r5-rpc-fake-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const project=join(root,'fixture-project'),home=join(root,'home'),agent=join(home,'agent'),cli=join(root,'fake.mjs');
 materializeR5Investigation(project);mkdirSync(home);mkdirSync(agent);
 writeFileSync(cli,`import {createInterface} from 'node:readline';import {writeFileSync} from 'node:fs';
const out=e=>console.log(JSON.stringify(e));const r=createInterface({input:process.stdin});
r.on('line',line=>{const e=JSON.parse(line);const response=data=>out({type:'response',id:e.id,success:true,data});
if(e.type==='get_commands')response({commands:[{name:'asen-status',source:'extension'}]});
if(e.type==='get_state')response({model:{provider:'asen-r5-fixture',id:'investigation'},sessionId:'fake-session'});
if(e.type==='prompt'){
 response({});out({type:'agent_start'});
 for(const [index,path] of ${JSON.stringify(Object.keys(R5_INVESTIGATION_FILES))}.entries()){
  const toolCallId='t'+index;out({type:'tool_execution_start',toolName:'read',toolCallId,args:{path}});
  out({type:'tool_execution_end',toolName:'read',toolCallId,isError:false});
 }
 out({type:'message_end',message:{role:'assistant',provider:'asen-r5-fixture',model:'investigation',stopReason:'stop',content:[{type:'text',text:'{"ruta":"fixture/calculo.mjs","operacion":"Math.floor","observado":52,"esperado":53}'}]}});
 out({type:'agent_end'});
}});
r.on('close',()=>{${late==='event'?'out({type:"agent_start"});':late==='disk'?'writeFileSync("fixture/config.json","alterado");':late==='malformed'?'console.log("{mal formado}");':late==='residue'?'process.stdout.write("residuo");':''}});`);
 return {cli,extension:cli,project,home,agent,variant:'anterior'};
}
test('la ventana posterior a agent_end se observa hasta el cierre natural',async t=>{
 const good=await runRpc(fakeChild(t,'none'));assert.equal(good.observed.passed,true);
 await assert.rejects(runRpc(fakeChild(t,'event')),e=>e.message==='ciclo-nativo-no-verificado'&&e.partial.agentStarts===2&&e.partial.naturalExit);
 await assert.rejects(runRpc(fakeChild(t,'malformed')),e=>e.message==='rpc-json-malformado'&&e.partial.agentStarts===1);
 await assert.rejects(runRpc(fakeChild(t,'residue')),e=>e.message==='rpc-residuo-tras-cierre'&&e.partial.naturalExit);
 const changed=await runRpc(fakeChild(t,'disk'));assert.equal(changed.observed.passed,false);assert.equal(changed.observed.unchanged,false);
});
