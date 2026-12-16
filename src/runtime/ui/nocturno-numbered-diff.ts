/** Coordinates for an already admitted unified diff. No file or Git access. */
type Side = " "|"-"|"+";
export type NumberedDiffRow=Readonly<{text:string;mark?:Side;previous?:number;next?:number;hunk?:true}>;
export function parseNumberedDiff(lines:readonly string[]){
 const hunks:number[]=[];
 let old=0,current=0,oldLeft=0,newLeft=0,digits=1;
 const reset=()=>{oldLeft=0;newLeft=0;};
 const rows=lines.map((text,index):NumberedDiffRow=>{
  if(text.startsWith("@@")){
   reset();
   const h=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/u.exec(text);
   if(!h)return {text};
   const a=Number(h[1]),b=Number(h[3]),countA=Number(h[2]??"1"),countB=Number(h[4]??"1");
   if(![a,b,countA,countB,a+countA,b+countB].every(Number.isSafeInteger)||
    (!a&&!!countA)||(!b&&!!countB)||!countA&&!countB)return {text};
   old=a;current=b;oldLeft=countA;newLeft=countB;
   digits=Math.max(digits,String(a+Math.max(0,countA-1)).length,String(b+Math.max(0,countB-1)).length);
   hunks.push(index);
   return {text,hunk:true};
  }
  if((!oldLeft&&!newLeft)||text.startsWith("\\ "))return {text};
  const mark=text[0];
  const hasOld=mark===" "||mark==="-",hasNew=mark===" "||mark==="+";
  if((mark!==" "&&mark!=="-"&&mark!=="+")||hasOld&&!oldLeft||hasNew&&!newLeft){reset();return {text};}
  const previous=hasOld?old++:undefined,next=hasNew?current++:undefined;
  if(hasOld)oldLeft--;if(hasNew)newLeft--;
  return {text,mark,...(previous===undefined?{}:{previous}),...(next===undefined?{}:{next})};
 });
 return {rows,hunks,digits};
}

export function printNumberedDiffRow(row:NumberedDiffRow,digits:number,width:number):string{
 if(!row.mark||width<14)return row.text;
 const left=row.previous===undefined?"":String(row.previous),right=row.next===undefined?"":String(row.next);
 // En estrecho el prefijo +/- ya indica el lado del número; en contexto
 // se muestra la línea nueva. Nunca mostramos una coordenada recortada.
 if(width<=60||2*digits+12>width){
  const one=right||left;
  if(one.length+8>width)return row.text;
  return one.padStart(Math.min(digits,width-8))+" "+row.text;
 }
 return left.padStart(digits)+" "+right.padStart(digits)+" │ "+row.text;
}
