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
