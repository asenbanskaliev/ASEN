import {randomBytes,timingSafeEqual} from "node:crypto";
import {spawn} from "node:child_process";
import {createServer,type IncomingMessage,type ServerResponse} from "node:http";
import type {AddressInfo} from "node:net";

export type BrowserConsentOutcome="confirmed"|"cancelled"|"timeout";
export interface BrowserConsentRequest{
 readonly title:string;
 readonly lines:readonly string[];
 readonly facts?:readonly {readonly label:string;readonly value:string}[];
 readonly confirmLabel?:string;
 readonly timeoutMs?:number;
 /** Receives the one-time loopback URL. Production callers print it and optionally open it. */
 readonly onUrl:(url:string)=>void;
}

const escapeHtml=(value:string)=>value.replace(/[&<>"']/gu,character=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[character]!));
const safeEqual=(left:string,right:string)=>{const a=Buffer.from(left),b=Buffer.from(right);return a.length===b.length&&timingSafeEqual(a,b);};

/**
 * Local consent page: loopback-only, random port, unguessable path token, strict Host/Origin checks,
 * CSP nonce, a single decision, and a bounded lifetime. It authorizes one pending operation only.
 */
export async function requestBrowserConsent(request:BrowserConsentRequest):Promise<BrowserConsentOutcome>{
 const token=randomBytes(32).toString("base64url"),nonce=randomBytes(16).toString("base64url");
 return await new Promise<BrowserConsentOutcome>((resolve,reject)=>{
  let settled=false,port=0;
  const finish=(outcome:BrowserConsentOutcome)=>{
   if(settled)return;settled=true;clearTimeout(timer);
   setTimeout(()=>server.close(),50).unref();
   server.closeAllConnections?.();
   resolve(outcome);
  };
  const hostOk=(req:IncomingMessage)=>req.headers.host===`127.0.0.1:${port}`||req.headers.host===`localhost:${port}`;
  const send=(res:ServerResponse,status:number,body:string,type="text/html; charset=utf-8")=>{
   res.writeHead(status,{"content-type":type,"cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer","x-frame-options":"DENY",
    "content-security-policy":`default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'`});
   res.end(body);
  };
  const page=()=>`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(request.title)}</title>
<style nonce="${nonce}">
:root{color-scheme:dark;background:#151a22;color:#e6edf3;font:16px/1.5 system-ui,sans-serif}
*,*::before,*::after{box-sizing:border-box}
body{max-width:45rem;margin:0 auto;padding:clamp(1rem,5vw,3rem)}
h1{font-size:clamp(1.5rem,5vw,2.1rem);margin:.2rem 0 1rem;line-height:1.2}
.eyebrow{letter-spacing:.08em;font-size:.78rem;color:#a6bad1;text-transform:uppercase;margin:0}
dl{margin:1.4rem 0;border-block:1px solid #47556a;padding:1rem 0;display:grid;gap:.85rem}
dt{font-weight:650}dd{margin:0;color:#c0cddd;overflow-wrap:anywhere}
code{font:inherit;font-family:ui-monospace,monospace}
ul{padding-inline-start:1.2rem}li+li{margin-block-start:.45rem}
.actions{display:flex;flex-wrap:wrap;gap:.75rem}
button{color:#e6edf3;background:#202936;border:1px solid #7891ad;border-radius:.32rem;font:inherit;padding:.45rem .95rem;min-height:44px}
#y{background:#a4cbff;color:#151a22;font-weight:650}
button:focus-visible{outline:2px solid #a4cbff;outline-offset:3px}
button:disabled{opacity:.6}#s{color:#c0cddd;margin-block:1.4rem .8rem}
</style></head>
<body><main><p class="eyebrow">ASEN · Instalación administrada</p><h1>${escapeHtml(request.title)}</h1>
<p>Revisa los datos antes de decidir. Esta página aún no ha aplicado el cambio.</p>
${request.facts?.length?`<dl>${request.facts.map(({label,value})=>`<div><dt>${escapeHtml(label)}</dt><dd><code><bdi>${escapeHtml(value)}</bdi></code></dd></div>`).join("")}</dl>`:""}
${request.lines.length?`<ul>${request.lines.map(line=>`<li>${escapeHtml(line)}</li>`).join("")}</ul>`:""}
<p id="s" role="status">Esperando tu decisión.</p>
<div class="actions"><button type="button" id="n" autofocus>Cancelar</button><button type="button" id="y">${escapeHtml(request.confirmLabel??"Confirmar")}</button></div>
</main><script nonce="${nonce}">
const s=document.getElementById("s"),y=document.getElementById("y"),n=document.getElementById("n");
let sent=false;
const d=async a=>{
 if(sent)return;
 sent=true;y.disabled=true;n.disabled=true;s.textContent="Enviando tu decisión…";
 try{
  const response=await fetch("/${token}/"+a,{method:"POST",headers:{"x-asen-token":"${token}"}});
  if(!response.ok)throw new Error("failed");
  s.textContent=a==="confirm"?"Confirmación recibida. Consulta el resultado en la terminal.":"Cancelación recibida. Puedes cerrar esta pestaña.";
 }catch{
  s.textContent="La página no pudo comprobar si llegó tu decisión. Consulta la terminal antes de repetir.";
 }
};
y.onclick=()=>d("confirm");n.onclick=()=>d("cancel");
</script></body></html>`;
  const server=createServer((req,res)=>{
   if(!hostOk(req)||settled){send(res,403,"Forbidden","text/plain");return;}
   const url=new URL(req.url??"/","http://127.0.0.1");
   const segments=url.pathname.split("/").filter(Boolean);
   if(segments.length<1||!safeEqual(segments[0]!,token)){send(res,404,"Not found","text/plain");return;}
   if(req.method==="GET"&&segments.length===1){send(res,200,page());return;}
   if(req.method==="POST"&&segments.length===2&&(segments[1]==="confirm"||segments[1]==="cancel")){
    const origin=req.headers.origin;
    const originOk=origin===undefined||origin===`http://127.0.0.1:${port}`||origin===`http://localhost:${port}`;
    const header=req.headers["x-asen-token"];
    if(!originOk||typeof header!=="string"||!safeEqual(header,token)||req.headers["sec-fetch-site"]==="cross-site"){send(res,403,"Forbidden","text/plain");return;}
    send(res,200,"ok","text/plain");
    finish(segments[1]==="confirm"?"confirmed":"cancelled");return;
   }
   send(res,405,"Method not allowed","text/plain");
  });
  const timer=setTimeout(()=>finish("timeout"),request.timeoutMs??120_000);
  server.once("error",error=>{clearTimeout(timer);reject(error);});
  server.listen(0,"127.0.0.1",()=>{
   port=(server.address() as AddressInfo).port;
   request.onUrl(`http://127.0.0.1:${port}/${token}`);
  });
 });
}

/** Best-effort opener without a shell; failure only means the user opens the printed URL manually. */
export function openInBrowser(url:string,platform:NodeJS.Platform=process.platform):void{
 if(!/^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]+$/u.test(url))return;
 const [command,args]=platform==="darwin"?["open",[url]]:platform==="win32"?["rundll32",["url.dll,FileProtocolHandler",url]]:["xdg-open",[url]];
 try{const child=spawn(command!,args as string[],{stdio:"ignore",detached:true,shell:false});child.once("error",()=>undefined);child.unref();}catch{/* manual URL remains available */}
}
