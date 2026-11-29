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
    json(join(root,'manifest.json'),{schema:'asen.p04.humano/v1',sourceSha:expected,model,baseline});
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
    if(verifyOnly){console.log('P04 preparación local=correcta proyecto-aislado=true reintentos=false modelo-invocado=false');return;}
    console.log('Proyecto de ensayo creado: '+root);
    console.log('Abrir: node --import tsx scripts/p04-ensayo-humano.mjs abrir "'+root+'" presupuesto-confirmado');
    console.log('Reabrir: node --import tsx scripts/p04-ensayo-humano.mjs reabrir "'+root+'" presupuesto-confirmado');
    console.log('Orden para copiar en Pi (también guardada en plan.txt):\n'+command);
    console.log('No se ha iniciado Pi, ningún agente ni ninguna llamada al proveedor.');
  }finally{if(verifyOnly)rmSync(root,{recursive:true,force:true});}
}
async function open(mode,dir,budget){
  assert.ok(isAbsolute(dir??''),'Indicar directorio absoluto de un ensayo preparado');
  const root=realpathSync.native(dir);
  assert.ok(same(dirname(root),realpathSync.native(tmpdir()))&&basename(root).startsWith(prefix),'No es un directorio de ensayo P04 del sistema');
  const manifest=readJson(join(root,'manifest.json'));
  assert.equal(manifest.schema,'asen.p04.humano/v1');assert.ok(modelName(manifest.model));
  const binary=actualSource(manifest.sourceSha),env=envFor(root),project=join(root,'project'),session=join(root,'parent.jsonl');
  assert.equal(git(project,env,'rev-parse','HEAD'),manifest.baseline,'HEAD de origen distinto: revisar sin ejecutar');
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
  else throw Error('Uso: preparar SHA modelo-nvidia | abrir carpeta presupuesto-confirmado | reabrir carpeta presupuesto-confirmado');
}catch(error){console.error('P04: '+(error instanceof Error?error.message:'Error de preparación'));process.exitCode=1;}
