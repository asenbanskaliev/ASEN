/** Preparación local P04. Nunca responde diálogos ni invoca un modelo por sí sola.
 * Usar node --import tsx scripts/p04-ensayo-humano.mjs ...
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { selectSkills } from '../src/skills/registry.ts';
import { controlledInstructionPlanCommand } from '../src/runtime/lifecycle/route-command.ts';
import { parseTodoFile, todoProjectStorageFile } from '../src/runtime/lifecycle/todo-store.ts';
import { sameWorkspaceIdentityPath } from '../src/runtime/workspace-store.ts';
import { disablePiRetries } from './t12-pi-retry-settings.mjs';

const source = realpathSync.native(fileURLToPath(new URL('../',import.meta.url)));
const piRoot = join(source,'node_modules','@earendil-works','pi-coding-agent');
const prefix = 'asen-p04-humano-';
const [action,arg,choice,...extra] = process.argv.slice(2);
const osEnv = Object.fromEntries(['PATH','PATHEXT','SystemRoot','WINDIR','SystemDrive','ComSpec','TEMP','TMP','TMPDIR','LANG','LC_ALL','TZ'].flatMap(key=>typeof process.env[key]==='string'?[[key,process.env[key]]]:[]));
const git = (cwd,env,...args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8',env,stdio:['ignore','pipe','pipe'],timeout:15000}).trim();
const same = (a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const sha = value=>typeof value==='string'&&/^[a-f0-9]{40}$/u.test(value);
const modelName = value=>typeof value==='string'&&/^nvidia\/[A-Za-z0-9._/-]{1,160}$/u.test(value);
const json = (file,data)=>writeFileSync(file,JSON.stringify(data,null,2)+'\n',{mode:0o600,flag:'wx'});
const readJson = file=>JSON.parse(readFileSync(file,'utf8'));
const actualSource = expected=>{
  assert.ok(sha(expected),'Indicar el SHA exacto de ASEN');
  assert.equal(git(source,osEnv,'rev-parse','HEAD'),expected,'Candidato de ASEN distinto');
  assert.equal(git(source,osEnv,'status','--porcelain','--untracked-files=all'),'','El código de ASEN debe estar limpio');
  const meta=readJson(join(piRoot,'package.json'));
  assert.equal(meta.version,'1.6.0','Instalar dependencias exactas con npm ci --ignore-scripts');
  const binary=join(piRoot,typeof meta.bin==='string'?meta.bin:meta.bin.pi);
  assert.ok(existsSync(binary),'Falta Pi nativo');
  return binary;
};
const plan = {taskIdentity:'p04-human-2-plus-1',instruction:'Completar a.txt y b.txt de forma independiente; después integrar c.txt',intent:'implementation',scope:{kind:'known',expectedPaths:['a.txt','b.txt','c.txt']},writes:['a.txt','b.txt','c.txt'].map(path=>({path,changeKind:'documentation'})),riskOperations:[],session:{estimatedMinutes:120,continuation:false},testing:{kind:'required'},review:{kind:'none',estimatedMinutes:0},unresolvedDecisions:[],taskUnits:[{id:'a',objective:'Modificar solo a.txt con el valor de prueba A',estimatedMinutes:40,dependsOn:[],writePaths:['a.txt']},{id:'b',objective:'Modificar solo b.txt con el valor de prueba B',estimatedMinutes:40,dependsOn:[],writePaths:['b.txt']},{id:'c',objective:'Integrar solo c.txt tras revisar A y B',estimatedMinutes:40,dependsOn:['a','b'],writePaths:['c.txt']}]};
const command='/asen-plan '+JSON.stringify(plan);
// Comprobar el grafo antes de entrar en una sesión que pueda solicitar permisos.
function assertGraph(tasks,model,revision){
  assert.equal(tasks.length,3,'Se requieren exactamente tres tareas');
  assert.equal(new Set(tasks.map(t=>t.id)).size,3);
  assert.ok(tasks.every(t=>t.role==='worker'&&t.model===model&&t.revision===revision&&t.writeSurfaces.length===1));
  const roots=tasks.filter(t=>t.dependsOn.length===0);
  assert.equal(roots.length,2);
  assert.deepEqual(roots.map(t=>t.writeSurfaces[0]).sort(),['a.txt','b.txt']);
  const successor=tasks.find(t=>t.writeSurfaces[0]==='c.txt');
  assert.ok(successor);assert.deepEqual([...successor.dependsOn].sort(),roots.map(t=>t.id).sort());
}
function previewGraph(project,baseline,profiles,model){
  const candidate={id:'p04-human-preview',repository:project,revision:baseline,createdAt:'2026-11-29T00:00:00.000Z'};
  const output=JSON.parse(controlledInstructionPlanCommand(JSON.stringify(plan),project,candidate,{global:profiles}));
  assert.equal(output.partitionExecution,'supervised-worktrees-required');
  assert.deepEqual(output.execution,{started:false,authorized:false});
  const tasks=output.executablePlan.tasks.map(t=>({id:t.id,role:t.role,model:t.model,revision:t.candidate?.revision,writeSurfaces:t.writeSurfaces,dependsOn:t.dependsOn,status:t.status,skillPaths:t.skillPaths}));
  assertGraph(tasks,model,baseline);
  assert.ok(tasks.filter(t=>!t.dependsOn.length).every(t=>t.status==='ready'));
  assert.equal(tasks.find(t=>t.writeSurfaces[0]==='c.txt').status,'waiting');
  for(const task of tasks)for(const path of task.skillPaths)assert.ok(existsSync(join(project,path)),'Falta una habilidad prevista en el proyecto');
  return tasks;
}
const envFor = root=>{
  const home=join(root,'home');
  return {...osEnv,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,PI_CODING_AGENT_DIR:join(home,'pi'),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(home,'empty.gitconfig'),GIT_TERMINAL_PROMPT:'0',PI_TELEMETRY:'0',ASEN_MAX_AGENTS:'2'};
};
async function prepare(expected,model,verifyOnly=false){
  actualSource(expected);assert.ok(modelName(model),'Elegir un modelo NVIDIA exacto del catálogo de Pi');
  const root=realpathSync.native(mkdtempSync(join(tmpdir(),prefix)));
  try{
    const env=envFor(root),home=env.HOME,project=join(root,'project'),session=join(root,'parent.jsonl');
    mkdirSync(home);mkdirSync(project);mkdirSync(join(home,'.asen'));mkdirSync(env.PI_CODING_AGENT_DIR);
    mkdirSync(join(root,'empty-hooks'));writeFileSync(env.GIT_CONFIG_GLOBAL,'');
    await disablePiRetries(env.PI_CODING_AGENT_DIR);
    json(join(home,'.asen','profiles.json'),{schema:'asen.runtime-profiles/v1',active:'ensayo',profiles:[{name:'ensayo',mode:'full-delegation',routes:{worker:{model,thinking:'minimal'}}}]});
    for(const file of ['a.txt','b.txt','c.txt'])writeFileSync(join(project,file),'original\n');
    for(const skill of selectSkills({selectionProfile:'organic',phase:'apply',risk:'low',defect:false,codeChange:false,behaviorChange:false,filesTouched:1})){
      const target=join(project,skill.path);mkdirSync(dirname(target),{recursive:true});copyFileSync(join(source,skill.path),target);
    }
    const g=(...args)=>git(project,env,...args);
    g('init','-q','-b','p04-ensayo');g('config','user.name','P04 ensayo');g('config','user.email','p04@example.invalid');g('config','core.autocrlf','false');g('config','core.hooksPath',join(root,'empty-hooks'));
    writeFileSync(join(project,'.git','info','exclude'),'/.asen/skill-registry.md\n/.asen/skill-registry.cache.json\n');
    g('add','.');g('commit','-qm','Base de prueba P04');const baseline=g('rev-parse','HEAD');g('branch','main',baseline);
    const preview=previewGraph(realpathSync.native(project),baseline,readJson(join(home,'.asen','profiles.json')),model);
    json(join(root,'manifest.json'),{schema:'asen.p04.humano/v1',sourceSha:expected,model,baseline});
    json(join(root,'preview.json'),{execution:{started:false,authorized:false},tasks:preview});
    writeFileSync(join(root,'plan.txt'),command+'\n',{mode:0o600,flag:'wx'});
    // Extensión de ensayo: utiliza el punto de entrada real, sin reemplazar ni
    // interceptar los diálogos. Solo materializa una sesión persistente inicial.
    const extension=[
      'import assert from "node:assert/strict";',
      'import {dirname,basename} from "node:path";',
      'import {existsSync,realpathSync,readFileSync,writeFileSync} from "node:fs";',
      'import {createPiExtension} from '+JSON.stringify(pathToFileURL(join(source,'extensions','asen.ts')).href)+';',
      'export default function(pi){',
      ' createPiExtension({homeDir:()=>'+JSON.stringify(home)+',packageRoot:'+JSON.stringify(source)+',enableMemoryRuntime:false,autoAdvancePlans:true})(pi);',
      ' pi.on("session_start",async(_event,ctx)=>{',
      '  assert.ok(ctx.hasUI&&ctx.mode==="tui");',
      '  const marker='+JSON.stringify(join(root,'parent-identity.json'))+';',
      '  const file=ctx.sessionManager.getSessionFile();assert.ok(file);',
      '  const canonical=value=>{const p=realpathSync.native(value);return process.platform==="win32"?p.toLowerCase():p;};',
      '  const canonicalFile=value=>canonical(dirname(value))+"/"+basename(value);',
      '  const scope={sessionId:ctx.sessionManager.getSessionId(),projectId:canonical(ctx.cwd),sessionFile:canonicalFile(file)};',
      '  assert.equal(scope.projectId,canonical('+JSON.stringify(project)+'));assert.equal(scope.sessionFile,canonicalFile('+JSON.stringify(session)+'));',
      '  if(existsSync(marker)){assert.deepEqual(scope,JSON.parse(readFileSync(marker,"utf8")));}',
      '  else{ctx.sessionManager.appendMessage({role:"user",content:[{type:"text",text:"P04: inicio del ensayo aislado; sin orden al modelo"}],timestamp:Date.now()});assert.ok(existsSync(file));writeFileSync(marker,JSON.stringify(scope),{mode:0o600,flag:"wx"});}',
      ' });',
      '}'
    ].join('\n');
    writeFileSync(join(root,'operator.ts'),extension,{mode:0o600,flag:'wx'});
    assert.equal(g('status','--porcelain','--untracked-files=all'),'');
    assert.equal(readJson(join(env.PI_CODING_AGENT_DIR,'settings.json')).retry.enabled,false);
    assert.equal(readJson(join(root,'manifest.json')).baseline,baseline);
    assert.equal(existsSync(session),false);
    for(const name of ['a.txt','b.txt','c.txt'])assert.equal(g('show','HEAD:'+name),'original');
    assert.throws(()=>assertGraph(preview.slice(0,2),model,baseline));
    assert.throws(()=>assertGraph(preview.map(t=>({...t,model:'nvidia/otro'})),model,baseline));
    assert.throws(()=>assertGraph(preview.map(t=>({...t,revision:'0'.repeat(40)})),model,baseline));
    assert.throws(()=>assertGraph(preview.map(t=>({...t,dependsOn:[]})),model,baseline));
    if(verifyOnly){console.log('P04 preparación local=correcta proyecto-aislado=true grafo-2+1=verificado negativos=4 reintentos=false modelo-invocado=false');return;}
    console.log('Proyecto de ensayo creado: '+root);
    console.log('Abrir: node --import tsx scripts/p04-ensayo-humano.mjs abrir "'+root+'" presupuesto-confirmado');
    console.log('Reabrir: node --import tsx scripts/p04-ensayo-humano.mjs reabrir "'+root+'" presupuesto-confirmado');
    console.log('Inspeccionar durante el primer diálogo (otra terminal): node --import tsx scripts/p04-ensayo-humano.mjs inspeccionar "'+root+'"');
    console.log('Grafo previo sin autoridad: dos raíces a.txt/b.txt, sucesora c.txt. Consultar preview.json.');
    console.log('Orden para copiar en Pi (también guardada en plan.txt):\n'+command);
    console.log('No se ha iniciado Pi, ningún agente ni ninguna llamada al proveedor.');
  }finally{if(verifyOnly)rmSync(root,{recursive:true,force:true});}
}
function preparedRoot(dir){
  assert.ok(isAbsolute(dir??''),'Indicar directorio absoluto de un ensayo preparado');
  const root=realpathSync.native(dir);
  assert.ok(same(dirname(root),realpathSync.native(tmpdir()))&&basename(root).startsWith(prefix),'No es un directorio de ensayo P04 del sistema');
  return root;
}
// Lectura estricta sin abrir un almacén que pudiera recuperar o modificar datos.
// Solo para el primer diálogo, antes de conceder permisos; no certifica ejecución.
function inspect(dir){
  const root=preparedRoot(dir),manifest=readJson(join(root,'manifest.json'));
  assert.equal(manifest.schema,'asen.p04.humano/v1');assert.ok(modelName(manifest.model));
  actualSource(manifest.sourceSha);
  const env=envFor(root),project=realpathSync.native(join(root,'project'));
  assert.equal(git(project,env,'rev-parse','HEAD'),manifest.baseline);
  assert.equal(git(project,env,'status','--porcelain','--untracked-files=all'),'');
  const marker=readJson(join(root,'parent-identity.json'));
  assert.ok(typeof marker.sessionId==='string'&&marker.sessionId.length>0&&sameWorkspaceIdentityPath(marker.projectId,project));
  const session=join(root,'parent.jsonl');
  const canonicalFile=value=>{const p=realpathSync.native(dirname(value));return (process.platform==='win32'?p.toLowerCase():p)+'/'+basename(value);};
  assert.equal(marker.sessionFile,canonicalFile(session));assert.ok(existsSync(session));
  const file=todoProjectStorageFile(join(env.HOME,'.asen','todos'),project);
  const data=parseTodoFile(readFileSync(file,'utf8'));
  const rows=data.items.filter(t=>t.events[0].sessionId===marker.sessionId&&sameWorkspaceIdentityPath(t.events[0].projectId,project));
  assert.equal(rows.length,3);assert.ok(rows.every(t=>t.events.length===1&&t.events[0].state==='planned'&&t.events[0].revision===1));
  const graph=rows.map(t=>({id:t.taskId,role:t.plan?.role,model:t.plan?.model,revision:t.plan?.candidate?.revision,writeSurfaces:t.plan?.writeSurfaces??[],dependsOn:t.dependsOn??[]}));
  assertGraph(graph,manifest.model,manifest.baseline);
  console.log(JSON.stringify({status:'plan-guardado-verificado',tareas:graph.map(t=>({archivo:t.writeSurfaces[0],dependencias:t.dependsOn.length,estado:'planned'})),modelo:manifest.model,autorizacion:'no-acreditada',ejecucion:'no-acreditada'},null,2));
}
async function open(mode,dir,budget){
  const root=preparedRoot(dir);
  const manifest=readJson(join(root,'manifest.json'));
  assert.equal(manifest.schema,'asen.p04.humano/v1');assert.ok(modelName(manifest.model));
  const binary=actualSource(manifest.sourceSha),env=envFor(root),project=join(root,'project'),session=join(root,'parent.jsonl');
  assert.equal(git(project,env,'rev-parse','HEAD'),manifest.baseline,'HEAD de origen distinto: revisar sin ejecutar');
  previewGraph(realpathSync.native(project),manifest.baseline,readJson(join(env.HOME,'.asen','profiles.json')),manifest.model);
  assert.equal(readJson(join(env.PI_CODING_AGENT_DIR,'settings.json')).retry.enabled,false);
  assert.equal(readJson(join(env.PI_CODING_AGENT_DIR,'settings.json')).retry.maxRetries,0);
  assert.equal(readJson(join(env.PI_CODING_AGENT_DIR,'settings.json')).retry.provider.maxRetries,0);
  assert.equal(budget,'presupuesto-confirmado','Confirmar antes el modelo, el coste y los límites con el proveedor');
  assert.ok(process.stdin.isTTY&&process.stdout.isTTY,'Se requiere una terminal interactiva real');
  assert.ok(process.env.NVIDIA_API_KEY,'Configurar NVIDIA_API_KEY localmente sin compartirla');
  const marker=join(root,'parent-identity.json');
  if(mode==='abrir'){assert.equal(existsSync(marker),false,'Sesión existente: usar reabrir');}
  else{assert.ok(existsSync(marker)&&existsSync(session),'No hay una sesión persistida para recuperar');}
  const child=spawn(process.execPath,[binary,'--no-extensions','--extension',join(root,'operator.ts'),'--no-skills','--provider','nvidia','--model',manifest.model.slice('nvidia/'.length),'--session',session],{cwd:project,env:{...env,NVIDIA_API_KEY:process.env.NVIDIA_API_KEY,ASEN_AGENT_PROVIDER_CREDENTIAL:'NVIDIA_API_KEY'},stdio:'inherit',shell:false});
  console.log('PID de Pi del ensayo: '+child.pid+'. No detener otros procesos. Conservar esta carpeta: '+root);
  console.log(mode==='abrir'?'Introducir manualmente la orden guardada en plan.txt y revisar cada diálogo.':'Inspeccionar la recuperación sin emitir una orden nueva.');
  const result=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
  console.log('Pi cerrado. El estado de prueba se conserva. Revisar los diarios y los procesos antes de reabrir.');
  if(result.code!==0)process.exitCode=result.code??1;
}
try{
  assert.equal(extra.length,0,'Argumentos adicionales no admitidos');
  if(action==='preparar')await prepare(arg,choice);
  else if(action==='verificar-preparacion'){assert.equal(choice,undefined);await prepare(arg,'nvidia/nemotron-3.5-lightning-30b-a3b',true);}
  else if(action==='abrir'||action==='reabrir')await open(action,arg,choice);
  else if(action==='inspeccionar'){assert.equal(choice,undefined);inspect(arg);}
  else throw Error('Uso: preparar SHA modelo-nvidia | abrir carpeta presupuesto-confirmado | reabrir carpeta presupuesto-confirmado | inspeccionar carpeta');
}catch(error){console.error('P04: '+(error instanceof Error?error.message:'Error de preparación'));process.exitCode=1;}
