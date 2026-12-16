import {lstatSync,realpathSync,readdirSync,openSync,fstatSync,readFileSync,closeSync,constants} from "node:fs";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
const expected=Buffer.from("R6 lectura\n");
const modes=["tui","rpc","json","print"];
const isDirectory=path=>{const stat=lstatSync(path);return stat.isDirectory()&&!stat.isSymbolicLink()&&realpathSync(path)===path;};

// Este comprobador no usa el recibo del hijo. Se ejecuta también sin
// privilegios y no sigue rutas que el usuario de Pi pueda sustituir.
export function checkFixture(base,mode){
 if(!modes.includes(mode))return false;
 try{
  const cell=join(base,mode),work=join(cell,"work"),file=join(work,"fixture.txt");
  if(![base,cell,work,join(work,".git")].every(isDirectory))return false;
  if(JSON.stringify(readdirSync(work).sort())!==JSON.stringify([".git","fixture.txt"]))return false;
  const before=lstatSync(file);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size!==expected.length)return false;
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
   const opened=fstatSync(fd);
   if(!opened.isFile()||opened.dev!==before.dev||opened.ino!==before.ino||opened.size!==expected.length||
     !readFileSync(fd).equals(expected))return false;
  }finally{closeSync(fd);}
  const git=(...args)=>execFileSync("git",["-c","core.fsmonitor=false","-c","core.hooksPath=/dev/null",...args],
   {cwd:work,encoding:"utf8",stdio:["ignore","pipe","ignore"],maxBuffer:4096,timeout:2500});
  return git("ls-files")==="fixture.txt\n"&&git("status","--porcelain=v1","--untracked-files=all")===""&&git("show","HEAD:fixture.txt")===expected.toString();
 }catch{return false;}
}
function main(){
 const status=readFileSync("/proc/self/status","utf8");
 if(process.platform!=="linux"||process.getuid?.()!==65534||process.getgid?.()!==65534||
  process.getgroups?.().some(g=>g!==65534)||!/^NoNewPrivs:\s+1$/mu.test(status)||!/^CapEff:\s+0+$/mu.test(status)||
  Object.keys(process.env).some(k=>/API_KEY|(?:^|_)TOKEN(?:$|_)|(?:^|_)SECRET(?:$|_)|OAUTH/iu.test(k))){
  console.log("identity");process.exitCode=1;return;
 }
 const [base,mode]=process.argv.slice(2);
 const passed=checkFixture(base,mode);console.log(passed?"pass":"fixture");process.exitCode=passed?0:1;
}
if(process.argv[1]==="-"||(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url))main();
