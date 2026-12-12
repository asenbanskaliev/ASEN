import {visibleWidth} from "@earendil-works/pi-tui";

/** Observador de celdas del ensayo PTY, no un emulador para aplicaciones.
 * Admite las actualizaciones VT absolutas/relativas de Pi y ConPTY. */
export function createPtyScreen(columns,rows){
 let x=0,y=0,wrap=true,pendingWrap=false,saved=[0,0],rest="",paint=0;
 let controlString="",controlEscape=false;
 let cells=Array.from({length:rows},()=>Array(columns).fill(null));
 const segmenter=new Intl.Segmenter(undefined,{granularity:"grapheme"});
 const clamp=(n,max)=>Math.max(0,Math.min(max-1,n));
 const blank=()=>Array(columns).fill(null);
 const move=(nx,ny)=>{x=clamp(nx,columns);y=clamp(ny,rows);pendingWrap=false;};
 const newline=(dir=1)=>{
  if(dir===1&&y===rows-1){cells.shift();cells.push(blank());}
  else if(dir===-1&&y===0){cells.pop();cells.unshift(blank());}
  else y+=dir;
  pendingWrap=false;
 };
 const erase=(row,from,to)=>cells[row].fill(null,Math.max(0,from),Math.min(columns,to));
 const csi=(params,op)=>{
  if(params.startsWith("?")){
   const modes=params.slice(1).split(";");
   if(op==="h"||op==="l"){
    if(modes.includes("7")){wrap=op==="h";pendingWrap=false;}
    if(op==="h"&&(modes.includes("1049")||modes.includes("47"))){
     cells=Array.from({length:rows},blank);move(0,0);
    }
   }
   return;
  }
  if(!/^[\d;]*$/u.test(params))return;
  const [a=0,b=0]=params.split(";").map(n=>Number(n));
  const n=a||1;
  switch(op){
  case "H":case "f":move((b||1)-1,n-1);break;
  case "G":case "`":move(n-1,y);break;
  case "d":move(x,n-1);break;
  case "A":move(x,y-n);break;
  case "B":case "e":move(x,y+n);break;
  case "C":case "a":move(x+n,y);break;
  case "D":move(x-n,y);break;
  case "E":move(0,y+n);break;
  case "F":move(0,y-n);break;
  case "s":saved=[x,y];break;
  case "u":move(...saved);break;
  case "X":erase(y,x,x+n);break;
  case "K":
   if(a===0)erase(y,x,columns);
   else if(a===1)erase(y,0,x+1);
   else if(a===2)erase(y,0,columns);
   break;
  case "J":
   if(a===2)cells=Array.from({length:rows},blank);
   else if(a===0){erase(y,x,columns);for(let row=y+1;row<rows;row++)cells[row]=blank();}
   else if(a===1){erase(y,0,x+1);for(let row=0;row<y;row++)cells[row]=blank();}
   break;
  }
 };
 const write=text=>{
  for(const {segment} of segmenter.segment(text)){
   const wide=visibleWidth(segment);
   if(wide===0){
    const prior=cells[y][pendingWrap?x:x-1];
    if(prior)prior.char+=segment;
    continue;
   }
   if((pendingWrap||x+wide>columns)&&wrap){x=0;newline();}
   if(x+wide>columns)continue;
   cells[y][x]={char:segment,at:paint};
   for(let pad=1;pad<wide;pad++)cells[y][x+pad]={char:"",at:paint};
   if(x+wide>=columns){x=columns-1;pendingWrap=wrap;}
   else x+=wide;
  }
 };
 function feed(chunk){
  paint++;
  const raw=rest+chunk;rest="";
  let at=0;
  while(at<raw.length){
   const code=raw.charCodeAt(at);
   if(controlString){
    // Sólo conservamos el tipo y el posible primer byte de ST. El payload
    // no ocupa memoria ni se confunde con celdas, aunque cruce callbacks.
    if((controlString==="]"&&code===7)||(controlEscape&&code===92)){
     controlString="";controlEscape=false;
    }else controlEscape=code===27;
    at++;continue;
   }
   if(code===27){
    const kind=raw[at+1];
    if(kind===undefined)break;
    if(kind==="["){
     const token=/^\x1b\[([0-?]*[ -/]*)([@-~])/u.exec(raw.slice(at));
     if(!token)break;
     csi(token[1],token[2]);at+=token[0].length;continue;
    }
    if(["]","P","_","^"].includes(kind)){
     controlString=kind;controlEscape=false;at+=2;continue;
    }
    const token=/^\x1b[ -/]*[0-~]/u.exec(raw.slice(at));
    if(!token)break;
    if(kind==="7")saved=[x,y];
    else if(kind==="8")move(...saved);
    else if(kind==="D")newline();
    else if(kind==="E"){x=0;newline();}
    else if(kind==="M")newline(-1);
    at+=token[0].length;continue;
   }
   if(code<32||code===127){
    if(code===13)move(0,y);
    else if(code===10||code===11||code===12)newline();
    else if(code===8)move(x-1,y);
    else if(code===9)move(Math.floor(x/8)*8+8,y);
    at++;continue;
   }
   const next=raw.slice(at).search(/[\x00-\x1f\x7f]/u);
   const end=next===-1?raw.length:at+next;
   write(raw.slice(at,end));at=end;
  }
  // Fragmentos CSI/ESC pueden cruzar callbacks; el límite evita conservar
  // indefinidamente una secuencia dañada. Sólo se observan fixtures aislados.
  if(at<raw.length&&raw.length-at<=16384)rest=raw.slice(at);
 }
 function resize(width,height){
  columns=width;rows=height;
  cells=Array.from({length:rows},(_,row)=>Array.from({length:columns},(_,col)=>cells[row]?.[col]??null));
  move(x,y);
 }
 function find(text,after=0){
  const wanted=Array.from(segmenter.segment(text),({segment})=>({segment,wide:visibleWidth(segment)}));
  if(!wanted.length||wanted.some(row=>row.wide<1))return undefined;
  const total=wanted.reduce((sum,row)=>sum+row.wide,0);
  for(let row=0;row<rows;row++)for(let col=0;col<=columns-total;col++){
   let recent=false,pos=col;
   for(const {segment,wide} of wanted){
    const cell=cells[row][pos];
    if((cell?.char??" ")!==segment)break;
    // Una celda ancha parcialmente sobrescrita no representa ese grafema.
    if(wide>1&&cells[row].slice(pos+1,pos+wide).some(pad=>pad?.char!==""||pad.at!==cell?.at))break;
    if((cell?.at??0)>after)recent=true;
    pos+=wide;
   }
   if(pos===col+total&&recent)return {x:col+1,y:row+1};
  }
  return undefined;
 }
 return {feed,resize,mark:()=>paint,find,lines:()=>cells.map(row=>row.map(cell=>cell?.char??" ").join("").trimEnd())};
}
