// Inspección sin privilegios, sin entorno del proveedor y lectura acotada.
// El anfitrión suministra este programa fijo por stdin, no desde el árbol de Pi.
import {createHash} from "node:crypto";
import {constants,closeSync,fstatSync,lstatSync,openSync,readSync,readdirSync} from "node:fs";
import {join} from "node:path";

const [tmp,path,hash,sizeText]=process.argv.slice(2);
const size=Number(sizeText);
function directory(path){
 const stat=lstatSync(path);return stat.isDirectory()&&!stat.isSymbolicLink()&&stat.uid===65534;
}
function verify(){
 if(process.getuid?.()!==65534||process.getgid?.()!==65534||
  process.getgroups?.().some(g=>g!==65534)||Object.hasOwn(process.env,"NVIDIA_API_KEY"))return "identity";
 if(path!=="r4-model-fallback.txt"||!Number.isInteger(size)||size<1||size>64||! /^[a-f0-9]{64}$/u.test(hash))return "contract";
 if(!directory(tmp))return "tmp";
 const roots=readdirSync(tmp).filter(n=>/^asen-r4-[A-Za-z0-9]+$/u.test(n));
 if(roots.length!==1)return "root-count";
 const root=join(tmp,roots[0]),parent=join(root,"worktrees");
 if(!directory(root))return "root";
 if(!directory(parent))return "worktree-parent";
 const trees=readdirSync(parent).filter(n=>/^asen-worker-r4-writer-[0-9a-f-]+$/u.test(n));
 if(trees.length!==1)return "tree-count";
 const tree=join(parent,trees[0]);
 if(!directory(tree))return "tree";
 const fd=openSync(join(tree,path),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const stat=fstatSync(fd);
  if(!stat.isFile()||stat.uid!==65534||stat.size!==size)return "file";
  const buffer=Buffer.alloc(size+1);
  const length=readSync(fd,buffer,0,buffer.length,0);
  return length===size&&createHash("sha256").update(buffer.subarray(0,length)).digest("hex")===hash?"pass":"bytes";
 }finally{closeSync(fd);}
}
let result;
try{result=verify();}catch{result="io";}
console.log(result);
process.exitCode=result==="pass"?0:1;
