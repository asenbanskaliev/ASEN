import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {cpSync,mkdirSync,mkdtempSync,realpathSync,renameSync,rmSync,statSync,symlinkSync,utimesSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {captureWorkspaceReviewProjection,type WorkspaceReviewProjection,type WorkspaceReviewProjectionRequest} from "../src/review/workspace-review-projection.js";
import {closeWorkspaceReview,openWorkspaceReview,readWorkspaceReviewEvidence} from "../src/review/workspace-review-session.js";
import {assertReviewSessionOpen,bindReviewSessionWorkspaceSource,closeReviewSession,openScopedWorkspaceReviewSession} from "../src/review/review-session.js";

const risk={riskId:"WR-test",reason:"full worktree freshness",severity:"high" as const,lenses:["risk" as const]};

function repository(t:{after(callback:()=>void):void}):{root:string;git:(...args:string[])=>string}{
 const root=realpathSync(mkdtempSync(join(tmpdir(),"asen-workspace-review-")));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
 git("init","-q");git("config","user.name","ASEN test");git("config","user.email","asen@example.invalid");
 writeFileSync(join(root,"target.txt"),"base\n");
 writeFileSync(join(root,"protected.txt"),"safe\n");
 git("add",".");git("commit","-qm","base");
 return {root,git};
}
function viewParent(t:{after(callback:()=>void):void}):string{
 const parent=realpathSync(mkdtempSync(join(tmpdir(),"asen-workspace-review-view-")));
 t.after(()=>rmSync(parent,{recursive:true,force:true}));
 return parent;
}
function identity(projection:WorkspaceReviewProjection){
 return {requestId:"request",sessionId:"session",reviewerId:"reviewer",revision:projection.candidateTree,
  treeIdentity:projection.candidateTree,parentIdentity:projection.baseCommit??projection.baseTree};
}
function capture(request:WorkspaceReviewProjectionRequest,selection:readonly string[]){
 return captureWorkspaceReviewProjection(request,[...selection]);
}
function sessionFor(t:{after(callback:()=>void):void},projection:WorkspaceReviewProjection){
 const {session}=openScopedWorkspaceReviewSession(projection,viewParent(t),risk);
 return session;
}

test("detects a selected file change that preserves mtime and size between capture and binding",t=>{
 const {root}=repository(t);
 writeFileSync(join(root,"target.txt"),"candidate-A\n");
 writeFileSync(join(root,"new.txt"),"new\n");
 const request={repositoryRoot:root,intendedUntracked:["new.txt"]};
 const projection=capture(request,["target.txt","new.txt"]);
 const session=sessionFor(t,projection);
 try{
  const file=join(root,"target.txt"),before=statSync(file);
  writeFileSync(file,"candidate-B\n");
  utimesSync(file,before.atime,before.mtime);
  const after=statSync(file);
  assert.equal(after.size,before.size);
  assert.throws(()=>bindReviewSessionWorkspaceSource(session,projection,request,identity(projection)),/drift|changed|stale|identity/u);
 }finally{closeReviewSession(session);}
});

test("detects an out-of-scope change that preserves mtime and size after opening",t=>{
 const {root}=repository(t);
 writeFileSync(join(root,"target.txt"),"review change\n");
 const review=openWorkspaceReview({repositoryRoot:root,intendedUntracked:[],sessionId:"s",reviewerId:"r",viewParent:viewParent(t),risk},
  {reviewPaths:["target.txt"]});
 try{
  const file=join(root,"protected.txt"),before=statSync(file);
  writeFileSync(file,"sAfE\n");
  utimesSync(file,before.atime,before.mtime);
  const after=statSync(file);
  assert.equal(after.size,before.size);
  assert.throws(()=>assertReviewSessionOpen(review.session),/stale|drift|changed|invalidated/u);
 }finally{closeWorkspaceReview(review);}
});

test("detects a staged change between capture and binding",t=>{
 const {root,git}=repository(t);
 writeFileSync(join(root,"target.txt"),"staged candidate\n");
 const request={repositoryRoot:root,intendedUntracked:[]};
 const projection=capture(request,["target.txt"]);
 const session=sessionFor(t,projection);
 try{
  git("add","target.txt");
  assert.throws(()=>bindReviewSessionWorkspaceSource(session,projection,request,identity(projection)),/drift|index|stale/u);
 }finally{closeReviewSession(session);}
});

test("detects a staged removal between capture and binding",t=>{
 const {root,git}=repository(t);
 writeFileSync(join(root,"target.txt"),"candidate\n");
 const request={repositoryRoot:root,intendedUntracked:[]};
 const projection=capture(request,["target.txt"]);
 const session=sessionFor(t,projection);
 try{
  git("rm","-q","protected.txt");
  assert.throws(()=>bindReviewSessionWorkspaceSource(session,projection,request,identity(projection)),/drift|index|worktree|stale/u);
 }finally{closeReviewSession(session);}
});

test("detects an undeclared added file between capture and binding",t=>{
 const {root}=repository(t);
 writeFileSync(join(root,"target.txt"),"candidate\n");
 const request={repositoryRoot:root,intendedUntracked:[]};
 const projection=capture(request,["target.txt"]);
 const session=sessionFor(t,projection);
 try{
  writeFileSync(join(root,"surprise.txt"),"unexpected\n");
  assert.throws(()=>bindReviewSessionWorkspaceSource(session,projection,request,identity(projection)),/drift|untracked|stale/u);
 }finally{closeReviewSession(session);}
});

test("detects a tracked deletion that reappears between capture and binding",t=>{
 const {root}=repository(t);
 rmSync(join(root,"protected.txt"));
 const request={repositoryRoot:root,intendedUntracked:[]};
 const projection=captureWorkspaceReviewProjection(request);
 const session=sessionFor(t,projection);
 try{
  writeFileSync(join(root,"protected.txt"),"safe\n");
  assert.throws(()=>bindReviewSessionWorkspaceSource(session,projection,request,identity(projection)),/drift|worktree|stale/u);
 }finally{closeReviewSession(session);}
});

test("detects an out-of-scope change that preserves mtime and size between capture and binding",t=>{
 const {root}=repository(t);
 writeFileSync(join(root,"target.txt"),"candidate\n");
 const request={repositoryRoot:root,intendedUntracked:[]};
 const projection=capture(request,["target.txt"]);
 const session=sessionFor(t,projection);
 try{
  const file=join(root,"protected.txt"),before=statSync(file);
  writeFileSync(file,"sAfE\n");
  utimesSync(file,before.atime,before.mtime);
  assert.equal(statSync(file).size,before.size);
  assert.throws(()=>bindReviewSessionWorkspaceSource(session,projection,request,identity(projection)),/drift|changed|worktree|stale/u);
 }finally{closeReviewSession(session);}
});

test("detects a physical repository replacement between capture and binding",t=>{
 const {root}=repository(t);
 writeFileSync(join(root,"target.txt"),"candidate\n");
 const request={repositoryRoot:root,intendedUntracked:[]};
 const projection=capture(request,["target.txt"]);
 const session=sessionFor(t,projection);
 const original=root+"-original";
 try{
  renameSync(root,original);cpSync(original,root,{recursive:true});
  assert.throws(()=>bindReviewSessionWorkspaceSource(session,projection,request,identity(projection)),/changed|identity|drift|stale/u);
 }finally{closeReviewSession(session);rmSync(original,{recursive:true,force:true});}
});

test("detects a Git directory replacement between capture and binding",t=>{
 const {root}=repository(t);
 writeFileSync(join(root,"target.txt"),"candidate\n");
 const request={repositoryRoot:root,intendedUntracked:[]};
 const projection=capture(request,["target.txt"]);
 const session=sessionFor(t,projection);
 const gitDirectory=join(root,".git"),copy=join(root,".git-copy");
 try{
  renameSync(gitDirectory,copy);cpSync(copy,gitDirectory,{recursive:true});
  assert.throws(()=>bindReviewSessionWorkspaceSource(session,projection,request,identity(projection)),/changed|identity|drift|stale/u);
 }finally{closeReviewSession(session);rmSync(copy,{recursive:true,force:true});}
});

test("rejects a junction or symlink ancestor before reading any content",t=>{
 const {root,git}=repository(t);
 mkdirSync(join(root,"nested"));
 writeFileSync(join(root,"nested","inner.txt"),"inside\n");
 git("add",".");git("commit","-qm","nested");
 const outside=realpathSync(mkdtempSync(join(tmpdir(),"asen-workspace-review-outside-")));
 t.after(()=>rmSync(outside,{recursive:true,force:true}));
 writeFileSync(join(outside,"inner.txt"),"outside\n");
 rmSync(join(root,"nested"),{recursive:true,force:true});
 try{
  symlinkSync(outside,join(root,"nested"),process.platform==="win32"?"junction":"dir");
 }catch(error){
  const code=(error as NodeJS.ErrnoException).code??"";
  if(["EPERM","EACCES","ENOSYS","EINVAL"].includes(code)){t.skip("host does not permit junction/symlink creation");return;}
  throw error;
 }
 assert.throws(()=>captureWorkspaceReviewProjection({repositoryRoot:root,intendedUntracked:[]}),
  /unsafe ancestor|unsafe|symlink|junction/u);
});

test("reads evidence only after the full worktree still matches",t=>{
 const {root}=repository(t);
 writeFileSync(join(root,"target.txt"),"candidate\n");
 const review=openWorkspaceReview({repositoryRoot:root,intendedUntracked:[],sessionId:"s",reviewerId:"r",viewParent:viewParent(t),risk},
  {reviewPaths:["target.txt"]});
 try{
  const evidence=readWorkspaceReviewEvidence(review);
  assert.equal(evidence.candidate.treeIdentity,review.projection.candidateTree);
  assert.match(evidence.diff,/candidate/u);
 }finally{closeWorkspaceReview(review);}
});
