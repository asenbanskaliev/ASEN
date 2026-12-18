import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createR5Ledger} from '../scripts/r5-e4-ledger.mjs';
import {buildR5R6Plan} from '../scripts/r5-r6-preflight.mjs';

const SHA='a'.repeat(40),model='nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
const limits=Object.freeze({requestsPerRun:2,inputTokensPerRequest:1024,outputTokensPerRequest:128});
const hash=s=>createHash('sha256').update(s).digest('hex');
const setup=()=>{
 let t=0;
 const ledger=createR5Ledger({candidateSha:SHA,model,limits,clock:()=>t});
 const tick=(ms=1)=>{t+=ms;};
 const start=(id=ledger.next(),override={})=>{
  const context=ledger.start(id);
  assert.equal(ledger.openSession(id,{sessionId:'session-'+id,commit:context.commit,variant:context.variant,
   piVersion:context.piVersion,model:context.model,...override}),true);
  return context;
 };
 const reserve=(id,i=0,override={})=>ledger.reserve(id,{requestDigest:hash('request:'+id+':'+i),model,
  inputTokensBound:500,maxOutputTokens:80,...override});
 const complete=(id,r,override={})=>ledger.complete(id,r,{http:200,model,responseDigest:hash('response:'+id+':'+r.index),
  inputTokens:50,outputTokens:20,totalTokens:70,...override});
 const finish=(id,outcome='completed',override={})=>ledger.finish(id,{outcome,oraclePassed:true,evidenceDigest:hash('evidence:'+id),...override});
 return {ledger,tick,start,reserve,complete,finish};
};

test('registra las 60 sesiones en orden alternado, incluyendo estados controlados de resiliencia',()=>{
 const {ledger,tick,start,reserve,complete,finish}=setup();
 const plan=buildR5R6Plan(SHA);
 const ids=plan.r5.series.flatMap(s=>[...s.nominalPairs,...s.resiliencePairs].flatMap(p=>p.runs.map(r=>r.id)));
 for(const id of ids){
  assert.equal(ledger.next(),id);const context=start(id);
  assert.equal(context.model,model);
  const request=reserve(id);assert.ok(request);tick(100);assert.ok(complete(id,request));
  const outcome=plan.r5.fixtures.resilience[context.scenario]?.expectedStatus??'completed';
  assert.ok(finish(id,outcome));
 }
 assert.equal(ledger.next(),null);
 const summary=ledger.summary();assert.equal(summary.entries.length,60);
 assert.equal(summary.attempts,60);assert.equal(summary.maximumRequests,120);
 assert.equal(summary.maximumInputTokens,122880);assert.equal(summary.maximumOutputTokens,15360);
 assert.ok(summary.entries.every(x=>x.status==='observed'&&x.totalTokens===70&&x.durationMs===100));
 assert.ok(summary.groups.every(x=>x.blocked===null&&x.remaining===0));
 assert.equal(summary.pricingVerified,false);assert.equal(summary.authorizedToExecute,false);
 assert.equal(summary.providerAuthenticated,false);assert.equal(summary.durable,false);assert.equal(summary.globalFull,false);
 assert.ok(!JSON.stringify(summary).includes('session-guia-'));
});
test('no deja saltar orden ni abrir dos ejecuciones en paralelo',()=>{
 const {ledger,start}=setup();
 assert.throws(()=>ledger.start('inventado'),/secuencia/);
 const context=start();assert.equal(ledger.next(),null);
 assert.throws(()=>ledger.start(context.id),/activa/);
 assert.throws(()=>ledger.finish('otro',{}),/secuencia/);
});
test('la variante efectiva o modelo no coincidentes bloquean antes de cualquier reserva',()=>{
 const {ledger}=setup();const id=ledger.next();const row=ledger.start(id);
 assert.equal(ledger.openSession(id,{sessionId:'falsa',commit:row.commit,variant:'nueva',piVersion:row.piVersion,model}),false);
 assert.equal(ledger.summary().attempts,0);
 assert.equal(ledger.summary().groups[0].blocked,'sesion-o-contexto-no-coincide');
 assert.match(ledger.next(),/^equivalencia-externa/);
 assert.throws(()=>ledger.start(id),/secuencia/);
});
test('requiere sesión antes de reservar, acota entrada y salida y no reintenta un digest',()=>{
 for(const mode of ['sin-sesion','entrada','salida','modelo','duplicado','pendiente','tope']){
  const {ledger,start,reserve,complete}=setup();const id=ledger.next();
  if(mode==='sin-sesion'){ledger.start(id);assert.equal(reserve(id),null);}
  else{
   start(id);
   if(mode==='entrada')assert.equal(reserve(id,0,{inputTokensBound:1025}),null);
   if(mode==='salida')assert.equal(reserve(id,0,{maxOutputTokens:129}),null);
   if(mode==='modelo')assert.equal(reserve(id,0,{model:'nvidia/otro'}),null);
   if(mode==='duplicado'){const first=reserve(id);assert.ok(complete(id,first));assert.equal(reserve(id),null);}
   if(mode==='pendiente'){assert.ok(reserve(id));assert.equal(reserve(id,1),null);}
   if(mode==='tope'){for(let i=0;i<2;i++)assert.ok(complete(id,reserve(id,i)));assert.equal(reserve(id,2),null);}
  }
  assert.equal(ledger.summary().entries[0].status,'blocked');
  assert.ok(ledger.summary().attempts<=2);
  assert.match(ledger.next(),/^equivalencia-externa/);
 }
});
test('reserva ligada al intento y uso real acotado: pérdida, 429 o incoherencia bloquean y conservan consumo incierto',()=>{
 for(const override of [{http:429},{model:'nvidia/otro'},{inputTokens:501,outputTokens:20,totalTokens:521},
  {inputTokens:50,outputTokens:81,totalTokens:131},{totalTokens:69},{responseDigest:'mal'}]){
  const {ledger,start,reserve,complete}=setup();const {id}=start();const r=reserve(id);
  assert.equal(complete(id,r,override),false);const row=ledger.summary().entries[0];
  assert.equal(row.requestAttempts,1);assert.equal(row.requests[0].status,'uncertain');assert.equal(row.totalTokens,null);
  assert.throws(()=>reserve(id),/secuencia/);
 }
 const {ledger,start,reserve,complete}=setup();const {id}=start();const r=reserve(id);
 assert.equal(complete(id,{...r,index:2}),false);assert.equal(ledger.summary().entries[0].totalTokens,null);
});
test('no admite el mismo recibo en sesiones diferentes y conserva parcialmente las previas',()=>{
 const {ledger,start,reserve,complete,finish}=setup();const {id:a}=start();
 const r=reserve(a);assert.ok(complete(a,r,{responseDigest:hash('reuso')}));assert.ok(finish(a));
 const {id:b}=start();assert.equal(complete(b,reserve(b),{responseDigest:hash('reuso')}),false);
 const summary=ledger.summary();assert.equal(summary.entries[0].status,'observed');
 assert.equal(summary.entries[1].status,'blocked');assert.equal(summary.entries[0].totalTokens,70);
 assert.equal(summary.entries[1].totalTokens,null);
});
test('detiene por tiempo, interrupción u oráculo fallido sin marcar éxito ni autorizar continuar en la misma serie',()=>{
 for(const reason of ['tiempo','interrupcion','oraculo','sin-respuesta']){
  const {ledger,tick,start,reserve,complete,finish}=setup();const {id}=start();const request=reserve(id);
  if(reason==='tiempo'){tick(480000);assert.equal(complete(id,request),false);}
  if(reason==='interrupcion'){assert.equal(ledger.abort(id),false);}
  if(reason==='oraculo'){assert.ok(complete(id,request));assert.equal(finish(id,'completed',{oraclePassed:false}),false);}
  if(reason==='sin-respuesta'){assert.equal(finish(id),false);}
  assert.equal(ledger.summary().entries[0].status,'blocked');assert.match(ledger.next(),/^equivalencia-externa/);
 }
});
test('no acepta cotas desconocidas u objetos adicionales y la salida no puede modificar el estado interno',()=>{
 for(const bad of [{...limits,requestsPerRun:0},{...limits,inputTokensPerRequest:262145},{...limits,extra:1}])
  assert.throws(()=>createR5Ledger({candidateSha:SHA,model,limits:bad}),/inválido/);
 const {ledger,start,reserve,complete}=setup();const {id}=start();assert.ok(complete(id,reserve(id)));
 const summary=ledger.summary();summary.entries[0].requests[0].usage.total=999;
 assert.equal(ledger.summary().entries[0].totalTokens,70);
});
