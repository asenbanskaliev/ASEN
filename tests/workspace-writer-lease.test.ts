import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {acquireWorkspaceWriter} from "../src/runtime/lifecycle/workspace-writer-lease.js";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
const fixtureGit=(dir:string,...args:string[])=>execFileSync("git",["-C",dir,...args],{encoding:"utf8",env:isolatedGitEnvironment()}).trim();

test("exclusive workspace writer rejects concurrent owners, stale revisions and unauthorized paths",t=>{
 const root=mkdtempSync(join(tmpdir(),"asen-writer-lease-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
 git("init","-q");git("config","user.name","ASEN test");git("config","user.email","asen@example.invalid");
 writeFileSync(join(root,"target.txt"),"base\n");git("add","target.txt");git("commit","-qm","base");
 const head=git("rev-parse","HEAD"),args={root,expectedHead:head,authorizationId:"fresh",allowedPaths:["target.txt"]};
 assert.throws(()=>acquireWorkspaceWriter({...args,allowedPaths:["../outside"]}),/Invalid/u);
 const first=acquireWorkspaceWriter(args);
 assert.throws(()=>acquireWorkspaceWriter({...args,authorizationId:"other"}),/conflict/u);
 assert.throws(()=>acquireWorkspaceWriter({...args,authorizationId:"different-file",allowedPaths:["elsewhere.txt"]}),/conflict/u);
 first.verify();first.release();
 const second=acquireWorkspaceWriter({...args,authorizationId:"other"});second.release();
 writeFileSync(join(root,"target.txt"),"next\n");git("add","target.txt");git("commit","-qm","next");
 assert.throws(()=>acquireWorkspaceWriter(args),/Stale/u);
});

test("writer lease is exclusive across independent Node processes and releases cleanly",async t=>{
 const root=mkdtempSync(join(tmpdir(),"asen-writer-process-race-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
 git("init","-q");git("config","user.name","ASEN test");git("config","user.email","asen@example.invalid");writeFileSync(join(root,"target.txt"),"base\n");git("add","target.txt");git("commit","-qm","base");
 const head=git("rev-parse","HEAD"),moduleUrl=pathToFileURL(join(process.cwd(),"src/runtime/lifecycle/workspace-writer-lease.ts")).href;
 const script=`import {acquireWorkspaceWriter} from ${JSON.stringify(moduleUrl)};const lease=acquireWorkspaceWriter({root:process.env.ASEN_TEST_ROOT,expectedHead:process.env.ASEN_TEST_HEAD,authorizationId:"process-owner",allowedPaths:["target.txt"]});console.log("LOCKED");process.stdin.once("data",()=>{lease.release();process.exit(0)});`;
 const child=spawn(process.execPath,["--import","tsx","--input-type=module","-e",script],{cwd:process.cwd(),env:{...process.env,ASEN_TEST_ROOT:root,ASEN_TEST_HEAD:head},stdio:["pipe","pipe","pipe"]});
 let stderr="";child.stderr.setEncoding("utf8").on("data",chunk=>stderr+=chunk);
 await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("writer child did not acquire its lease")),5000);child.stdout.setEncoding("utf8").once("data",line=>{clearTimeout(timer);line.includes("LOCKED")?resolve():reject(new Error(stderr||"writer child failed"));});child.once("error",reject);child.once("close",code=>{if(code!==0)reject(new Error(stderr||`writer child exited ${code}`));});});
 assert.throws(()=>acquireWorkspaceWriter({root,expectedHead:head,authorizationId:"contender",allowedPaths:["target.txt"]}),/conflict/u);
 child.stdin.end("release");await new Promise<void>((resolve,reject)=>{child.once("close",code=>code===0?resolve():reject(new Error(stderr||`writer child exited ${code}`)));});
 const after=acquireWorkspaceWriter({root,expectedHead:head,authorizationId:"after-release",allowedPaths:["target.txt"]});after.release();
});

test("a process death releases an orphaned lease only after its recorded owner is gone",async t=>{
 const root=mkdtempSync(join(tmpdir(),"asen-writer-orphan-process-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
 git("init","-q");git("config","user.name","ASEN test");git("config","user.email","asen@example.invalid");writeFileSync(join(root,"target.txt"),"base\n");git("add","target.txt");git("commit","-qm","base");
 const head=git("rev-parse","HEAD"),moduleUrl=pathToFileURL(join(process.cwd(),"src/runtime/lifecycle/workspace-writer-lease.ts")).href;
 const script=`import {acquireWorkspaceWriter} from ${JSON.stringify(moduleUrl)};acquireWorkspaceWriter({root:process.env.ASEN_TEST_ROOT,expectedHead:process.env.ASEN_TEST_HEAD,authorizationId:"doomed",allowedPaths:["target.txt"]});console.log("LOCKED");setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,["--import","tsx","--input-type=module","-e",script],{cwd:process.cwd(),env:{...process.env,ASEN_TEST_ROOT:root,ASEN_TEST_HEAD:head},stdio:["ignore","pipe","pipe"]});
 let stderr="";child.stderr.setEncoding("utf8").on("data",chunk=>stderr+=chunk);
 await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("writer child did not acquire its lease")),5000);child.stdout.setEncoding("utf8").once("data",line=>{clearTimeout(timer);line.includes("LOCKED")?resolve():reject(new Error(stderr||"writer child failed"));});child.once("error",reject);});
 child.kill("SIGKILL");await new Promise<void>(resolve=>child.once("close",()=>resolve()));
 const recovered=acquireWorkspaceWriter({root,expectedHead:head,authorizationId:"fresh-after-death",allowedPaths:["target.txt"]});recovered.release();
});

test("a crash during lock preparation leaves no canonical lock and orphan temp files do not block writers",t=>{
 const root=mkdtempSync(join(tmpdir(),"asen-writer-temp-crash-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
 git("init","-q");git("config","user.name","ASEN test");git("config","user.email","asen@example.invalid");writeFileSync(join(root,"target.txt"),"base\n");git("add","target.txt");git("commit","-qm","base");
 const gitDir=git("rev-parse","--absolute-git-dir"),orphan=join(gitDir,"asen-t05-writer.lock.tmp-dead-owner-partial");writeFileSync(orphan,"partial owner record");
 const lease=acquireWorkspaceWriter({root,expectedHead:git("rev-parse","HEAD"),authorizationId:"after-temp-crash",allowedPaths:["target.txt"]});
 assert.equal(readFileSync(orphan,"utf8"),"partial owner record");lease.verify();lease.release();
});

test("writer verification preserves and rejects a modification outside the granted file",t=>{
 const root=mkdtempSync(join(tmpdir(),"asen-writer-outside-scope-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
 git("init","-q");git("config","user.name","ASEN test");git("config","user.email","asen@example.invalid");writeFileSync(join(root,"target.txt"),"base\n");git("add","target.txt");git("commit","-qm","base");
 const lease=acquireWorkspaceWriter({root,expectedHead:git("rev-parse","HEAD"),authorizationId:"scoped",allowedPaths:["target.txt"]});
 writeFileSync(join(root,"outside.txt"),"preserve me\n");
 assert.throws(()=>lease.verify(),/unauthorized path: outside.txt/u);
 assert.equal(readFileSync(join(root,"outside.txt"),"utf8"),"preserve me\n");lease.release();
});

test("EF-303 writer admission rejects aliased or ambiguous exact scopes before filesystem mutation",t=>{
 const root=mkdtempSync(join(tmpdir(),"asen-writer-invalid-scope-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const head="a".repeat(40),base={root,expectedHead:head,authorizationId:"reviewed",allowedPaths:["target.txt"]};
 for(const allowedPaths of [["src/../secrets.txt"],[".git/config"],["src\\out.txt"],
  ["C:/other"],["src//other"],["x\u202e.txt"],["target.txt","target.txt"],["target.txt","target.txt/"]]){
  assert.throws(()=>acquireWorkspaceWriter({...base,allowedPaths}),/Invalid writer authorization/u);
 }
 for(const authorizationId of ["\u202eFORGED","    ","a".repeat(257)]){
  assert.throws(()=>acquireWorkspaceWriter({...base,authorizationId}),/Invalid writer authorization/u);
 }
 for(const expectedHead of ["a".repeat(41),"A".repeat(40),"a".repeat(63)]){
  assert.throws(()=>acquireWorkspaceWriter({...base,expectedHead}),/Invalid writer authorization/u);
 }
});
test("EF-303 writer lease rejects symlink scopes and a symlink swap after admission",t=>{
 if(process.platform==="win32"){t.skip("POSIX symlink test requires link creation privilege");return;}
 const root=mkdtempSync(join(tmpdir(),"asen-writer-symlink-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
 git("init","-q");git("config","user.name","ASEN writer");git("config","user.email","asan@example.invalid");
 writeFileSync(join(root,"target.txt"),"original\n");git("add","target.txt");git("commit","-qm","base");
 const authorization={root,expectedHead:git("rev-parse","HEAD"),authorizationId:"path-bound",allowedPaths:["link.txt"]};
 const lease=acquireWorkspaceWriter(authorization);
 symlinkSync(join(root,"target.txt"),join(root,"link.txt"));
 assert.throws(()=>lease.verify(),/symlink/u);
 lease.release();
 git("add","link.txt");git("commit","-qm","tracked-symlink");
 assert.throws(()=>acquireWorkspaceWriter({...authorization,expectedHead:git("rev-parse","HEAD")}),/symlink/u);
});


test("el lease no se deja redirigir por un GIT_DIR/GIT_WORK_TREE heredado",t=>{
 const base=mkdtempSync(join(tmpdir(),"asen-writer-env-"));t.after(()=>rmSync(base,{recursive:true,force:true}));
 const init=(name:string)=>{const dir=join(base,name);mkdirSync(dir);
  const git=(...args:string[])=>fixtureGit(dir,...args);
  git("init","-q");git("config","user.name","ASEN test");git("config","user.email","asen@example.invalid");
  writeFileSync(join(dir,"target.txt"),name+"\n");git("add","target.txt");git("commit","-qm",name);
  return {dir,head:git("rev-parse","HEAD")};};
 const real=init("repo"),trampa=init("trampa");
 const previous={GIT_DIR:process.env.GIT_DIR,GIT_WORK_TREE:process.env.GIT_WORK_TREE};
 process.env.GIT_DIR=join(trampa.dir,".git");process.env.GIT_WORK_TREE=trampa.dir;
 try{
  const lease=acquireWorkspaceWriter({root:real.dir,expectedHead:real.head,authorizationId:"env",allowedPaths:["target.txt"]});
  lease.release();
 }finally{
  if(previous.GIT_DIR===undefined)delete process.env.GIT_DIR;else process.env.GIT_DIR=previous.GIT_DIR;
  if(previous.GIT_WORK_TREE===undefined)delete process.env.GIT_WORK_TREE;else process.env.GIT_WORK_TREE=previous.GIT_WORK_TREE;
 }
});

