import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {createPiVerifierEnvironment} from "../scripts/gsp06-pi-free-environment.mjs";
import {parseSkillIndexMetadata} from "../src/skills/document.js";
import {selectSkills,type SkillPhase} from "../src/skills/registry.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const names=[
 "asen-adversarial-review","asen-collaboration-message","asen-comment-writer",
 "asen-delivery-branch","asen-delivery-chain","asen-doc-design","asen-issue-workflow",
 "asen-skill-audit","asen-skill-authoring","asen-skill-improver","asen-skill-registry","asen-work-unit",
] as const;
const lifecycleAndDesignNames=[
 "asen-apply","asen-archive","asen-context-init","asen-defect-workflow","asen-design","asen-explore",
 "asen-odd","asen-phase-protocol","asen-proposal","asen-review","asen-safe-change","asen-specification",
 "asen-status","asen-tasks","asen-tdd","asen-ts-testing","asen-verify",
] as const;
const pathFor=(name:string)=>join(root,"skills",name,"SKILL.md");
const hostPath=process.env.ASEN_EDITORIAL_PI_ROOT;

for(const [group,selectedNames] of [["comunes",names],["flujo y diseño",lifecycleAndDesignNames]] as const)
 test("las skills de "+group+" conservan identidad, estructura y descubrimiento en Pi sin modelos",t=>{
 const home=mkdtempSync(join(realpathSync(tmpdir()),"asen-editorial-skills-"));
 t.after(()=>rmSync(home,{recursive:true,force:true,maxRetries:3,retryDelay:100}));
 const paths=selectedNames.map(pathFor);
 const expected=paths.map((path,index)=>{
  const raw=readFileSync(path,"utf8").replace(/\r\n/gu,"\n");
  const metadata=parseSkillIndexMetadata(raw);
  assert.ok(metadata, path);
  assert.equal(metadata?.name,selectedNames[index],path);
  assert.ok(metadata?.description.startsWith("Trigger:")&&metadata.description.length<=250,path);
  assert.deepEqual([...raw.matchAll(/^## (.+)$/gmu)].map(match=>match[1]),[
   "Activation Contract","Hard Rules","Decision Gates","Execution Steps","Output Contract","References",
  ],path);
  return {name:"skill:"+selectedNames[index],description:metadata.description,path:realpathSync(path)};
 }).sort((a,b)=>a.name.localeCompare(b.name));
 const cli=hostPath
  ? join(resolve(hostPath),"dist","bundle","cli.js")
  : join(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))),"bundle","cli.js");
 if(hostPath)assert.equal(JSON.parse(readFileSync(join(hostPath,"package.json"),"utf8")).version,"1.8.0");
 const request={id:"skills-editorial",type:"get_commands"};
 const child=spawnSync(process.execPath,[cli,"--mode","rpc","--no-session","--no-extensions",
  "--no-skills","--no-prompt-templates","--no-builtin-tools",...paths.flatMap(path=>["--skill",path])],{
  cwd:home,env:{...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,PI_CODING_AGENT_DIR:home},
  timeout:20_000,input:JSON.stringify(request)+"\n",encoding:"utf8",
 });
 assert.ifError(child.error);
 assert.equal(child.status,0,child.stderr);
 const responses=child.stdout.trim().split(/\r?\n/u).map(line=>JSON.parse(line));
 // Sólo se pide inventario. No hay prompt, proveedor ni ejecutor de skills.
 assert.equal(responses.length,1,child.stdout);
 const [response]=responses;
 assert.equal(response?.id,request.id);
 assert.equal(response?.command,"get_commands");
 assert.equal(response?.success,true,child.stdout);
 const observed=(response.data.commands as {source:string;name:string;description:string;sourceInfo:{path:string}}[])
  .filter(entry=>entry.source==="skill")
  .map(entry=>({name:entry.name,description:entry.description,path:realpathSync(entry.sourceInfo.path)}))
  .sort((a,b)=>a.name.localeCompare(b.name));
 assert.deepEqual(observed,expected);
});

const phases=[
 ["collaboration-message",["asen-collaboration-message"]],
 ["docs",["asen-doc-design"]],
 ["issue",["asen-issue-workflow"]],
 ["delivery-branch",["asen-work-unit","asen-delivery-branch"]],
 ["delivery-chain",["asen-work-unit","asen-delivery-chain"]],
 ["adversarial-review",["asen-work-unit","asen-review","asen-adversarial-review"]],
 ["skill-audit",["asen-skill-registry","asen-skill-audit"]],
 ["skill-authoring",["asen-skill-registry","asen-skill-authoring"]],
 ["skill-registry",["asen-skill-registry"]],
] as const satisfies readonly (readonly [SkillPhase,readonly string[]])[];
for(const [phase,expected] of phases)
 test("selección estructurada conserva fase y dependencias: "+phase,()=>{
  assert.deepEqual(selectSkills({phase}).map(x=>x.id),expected);
 });
test("sin fase aplicable no se activa una skill por estar instalada",()=>{
 assert.deepEqual(selectSkills({risk:"low",filesTouched:1}),[]);
 assert.deepEqual(selectSkills({verification:true}).map(x=>x.id),["asen-work-unit","asen-review"]);
});

test("los metadatos de descubrimiento separan comentar, coordinar y publicar",()=>{
 const get=(name:string)=>parseSkillIndexMetadata(readFileSync(pathFor(name),"utf8"))!.description;
 const comment=get("asen-comment-writer"), coordination=get("asen-collaboration-message"),issue=get("asen-issue-workflow");
 assert.match(comment,/PR feedback.*issue reply.*comentario de PR/u);
 assert.doesNotMatch(comment,/status update|handoff|publish issue comment/iu);
 assert.match(coordination,/handoff.*status update.*relevo/u);
 assert.doesNotMatch(coordination,/review comment|issue reply|PR feedback|publish issue comment/iu);
 assert.match(issue,/publish issue comment/u);
 assert.doesNotMatch(issue,/draft issue reply|PR feedback|handoff/iu);
});
test("los metadatos distinguen auditar de aplicar y el cuerpo mantiene la negativa sin permiso",()=>{
 const audit=readFileSync(pathFor("asen-skill-audit"),"utf8"),improve=readFileSync(pathFor("asen-skill-improver"),"utf8");
 const auditDescription=parseSkillIndexMetadata(audit)!.description,improveDescription=parseSkillIndexMetadata(improve)!.description;
 assert.match(auditDescription,/audit skills.*audita las skills/u);
 assert.doesNotMatch(auditDescription,/improve skills|apply skill edits|rewrite existing skill/iu);
 assert.match(improveDescription,/apply skill edits.*aplica las mejoras/u);
 assert.doesNotMatch(improveDescription,/audit skills|audita las skills|skill findings/iu);
 assert.match(improve,/Without an edit request, report findings only/u);
 assert.match(audit,/review or recommend changes alone does not permit edits/u);
});
