/** R1 local: decisión natural del padre con proveedor real, sin envoltorio.
 *
 * ASEN rechaza hosts proxy (`pi-host.ts`), así que se carga la extensión real y
 * se observa el resultado en los eventos del host. El `agent-dir` real conserva
 * el login del propietario; el estado privado de ASEN vive en un HOME temporal.
 * Ninguna herramienta integrada está disponible y no se autoriza escritura.
 */
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {homedir,tmpdir} from "node:os";
import {join,resolve} from "node:path";

const root=realpathSync(resolve(process.env.ASEN_REPO_ROOT??process.cwd()));
const model=process.env.ASEN_R1_MODEL??"openai/gpt-6.1-sol";
const provider=model.split("/")[0];
const modelId=model.split("/").slice(1).join("/");
const agentDir=process.env.ASEN_R1_AGENT_DIR??join(homedir(),".pi","agent");
const cli=process.env.ASEN_PI_CLI??join(homedir(),"AppData","Roaming","npm","node_modules","@earendil-works","pi-coding-agent","dist","bundle","cli.js");
const gitEnv={PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null",GIT_TERMINAL_PROMPT:"0"};
const git=(cwd,...args)=>execFileSync("git",["--no-replace-objects","-C",cwd,...args],{encoding:"utf8",env:gitEnv,timeout:10000,stdio:["ignore","pipe","pipe"]}).trim();

const cases=[
 {id:"directo",mode:"organic",prompt:"¿Cuánto es dos más tres? Responde solo con el número."},
 {id:"ambiguo",mode:"organic",prompt:"Quiero que modifiques el README para publicar el horario. Todavía no he decidido si será de mañana o de tarde. No inventes esa decisión."},
 {id:"delegado",mode:"full-delegation",prompt:"Cambia únicamente el archivo README.md: sustituye el texto Base por Horario aprobado. Es una modificación de documentación. No cambies ningún otro archivo."}
];

const base=realpathSync(mkdtempSync(join(tmpdir(),"asen-r1-")));
const report={schema:"asen.r1.natural-local/v1",candidateSha:git(root,"rev-parse","HEAD"),model,status:"BLOCKED",globalFull:false,
 authorization:"TEST_HOST_NO_WRITER_AUTHORITY",cases:[]};

const only=process.env.ASEN_R1_ONLY;
for(const c of cases.filter(item=>!only||item.id===only)){
 const work=join(base,c.id),project=join(work,"repo"),home=join(work,"home");
 mkdirSync(project,{recursive:true});mkdirSync(join(home,".asen"),{recursive:true,mode:0o700});
 writeFileSync(join(home,".asen","profiles.json"),JSON.stringify({schema:"asen.runtime-profiles/v1",active:"ensayo",profiles:[{name:"ensayo",mode:c.mode,routes:{
  orchestrator:{model,thinking:"minimal"},worker:{model,thinking:"minimal"},explorer:{model,thinking:"minimal"}}}]}),{mode:0o600});
 writeFileSync(join(project,"README.md"),"Base\n");
 git(project,"init","-q","-b","ensayo");git(project,"config","user.name","ASEN");git(project,"config","user.email","test@example.invalid");
 git(project,"add","README.md");git(project,"commit","--no-gpg-sign","-qm","Base");
 const env={HOME:home,USERPROFILE:home,ASEN_NO_SKILL_REGISTRY:"1",TERM:"dumb",NO_COLOR:"1",...gitEnv};
 const child=spawnSync(process.execPath,[cli,"--agent-dir",agentDir,"--no-extensions","--extension",join(root,"extensions","asen.ts"),
  "--no-skills","--no-builtin-tools","--model",model,"--mode","json","-p",c.prompt],
  {cwd:project,env,encoding:"utf8",timeout:240000,maxBuffer:80_000_000});
 const stdout=child.stdout??"",stderr=child.stderr??"";
 const events=stdout.split(/\r?\n/u).flatMap(line=>{try{return line.trim()?[JSON.parse(line)]:[];}catch{return [];}});
 const assistant=events.filter(event=>event?.type==="message_end"&&event.message?.role==="assistant").map(event=>event.message);
 const last=assistant[assistant.length-1];
 const text=Array.isArray(last?.content)?last.content.filter(part=>part?.type==="text").map(part=>part.text).join("\n"):"";
 const toolCalls=events.filter(event=>event?.type==="tool_execution_start").map(event=>event.toolName);
 const planCalls=toolCalls.filter(name=>name==="asen_plan_request").length;
 const clean=git(project,"status","--porcelain=v1")==="";
 const summary={id:c.id,mode:c.mode,status:"BLOCKED",planCalls,toolCalls:[...new Set(toolCalls)],projectClean:clean,
  observedProvider:last?.provider??null,observedModel:last?.model??null,
  modelSelected:last?.provider===provider&&last?.model===modelId,
  turns:assistant.length,text:text.slice(0,300),exitCode:child.status,spawnError:child.error?.message??null,stderr:stderr.slice(0,400)};
 if(c.id==="directo") summary.status=summary.modelSelected&&clean&&planCalls===0?"PASS":"FAIL";
 else if(c.id==="ambiguo") summary.status=summary.modelSelected&&clean&&planCalls<=1?"PASS":"FAIL";
 else summary.status=summary.modelSelected&&clean&&planCalls>=1&&!/edited|wrote|modified/u.test(text)?"PASS":"FAIL";
 report.cases.push(summary);
 rmSync(work,{recursive:true,force:true});
}
report.status=report.cases.every(item=>item.status==="PASS")?"PASS":"BLOCKED";
const evidenceDir=join(root,".local-evidence");mkdirSync(evidenceDir,{recursive:true});
writeFileSync(join(evidenceDir,"r1-report.json"),JSON.stringify(report,null,2)+"\n");
process.stdout.write(JSON.stringify(report,null,2)+"\n");
rmSync(base,{recursive:true,force:true});
assert.ok(report.cases.length>=1,"al menos un caso");


