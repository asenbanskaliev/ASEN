// Inspección sin privilegios, sin entorno del proveedor y lectura acotada.
import {createHash} from "node:crypto";
import {constants,closeSync,fstatSync,lstatSync,openSync,readSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {R4_NVIDIA_CONTRACT as c} from "./r4-nvidia-request.mjs";

const [tmp]=process.argv.slice(2);
const hash=createHash("sha256").update(c.content).digest("hex");
function directory(path){
 const stat=lstatSync(path);return stat.isDirectory()&&!stat.isSymbolicLink()&&stat.uid===65534;
}
function verify(){
 if(process.getuid?.()!==65534||process.getgid?.()!==65534||
  process.getgroups?.().some(g=>g!==65534)||Object.hasOwn(process.env,"NVIDIA_API_KEY")||!directory(tmp))return false;
 const roots=readdirSync(tmp).filter(n=>/^asen-r4-[A-Za-z0-9]+$/u.test(n));
 if(roots.length!==1)return false;
 const root=join(tmp,roots[0]),parent=join(root,"worktrees");
 if(!directory(root)||!directory(parent))return false;
 const trees=readdirSync(parent).filter(n=>/^asen-worker-r4-writer-[0-9a-f-]+$/u.test(n));
 if(trees.length!==1)return false;
 const tree=join(parent,trees[0]);
 if(!directory(tree))return false;
 const fd=openSync(join(tree,c.path),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const stat=fstatSync(fd);
  if(!stat.isFile()||stat.uid!==65534||stat.size!==Buffer.byteLength(c.content))return false;
  const buffer=Buffer.alloc(Buffer.byteLength(c.content)+1);
  const length=readSync(fd,buffer,0,buffer.length,0);
  return length===Buffer.byteLength(c.content)&&createHash("sha256").update(buffer.subarray(0,length)).digest("hex")===hash;
 }finally{closeSync(fd);}
}
try{process.exitCode=verify()?0:1;}catch{process.exitCode=1;}
