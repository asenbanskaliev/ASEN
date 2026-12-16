import type {ExtensionAPI,MarkdownTransformer} from "@earendil-works/pi-coding-agent";
import * as tui from "@earendil-works/pi-tui";
import {ASEN_NOCTURNO} from "./nocturno-theme.js";
import {renderNocturnoChatAuthor} from "./nocturno-chat-author.js";

const lexer=typeof tui.Marked==="function"?new tui.Marked({gfm:true}):undefined;
const escapeText=(s:string)=>s.replace(/[\\`*_{}\[\]<>#!~|]/gu,"\\$&");
const isPlain=(c:tui.Tokens.TableCell)=>c.text.trim()!==""&&
 !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(c.text)&&
 Array.isArray(c.tokens)&&c.tokens.every(token=>token.type==="text");

function compactTable(table:tui.Tokens.Table,width:number):string|undefined{
 if(/\\|&[a-zA-Z#]/u.test(table.raw))return;
 const cols=table.header.length;
 if(cols<2||cols>8||table.rows.length<1||table.rows.length>20||
  !table.header.every(isPlain)||table.rows.some(row=>row.length!==cols||!row.every(isPlain)))return;
 const headers=table.header.map(cell=>cell.text.trim());
 if(new Set(headers).size!==cols)return;
 const rows=table.rows.map(row=>row.map(cell=>cell.text.trim()));
 const natural=headers.reduce((total,head,i)=>total+Math.max(tui.visibleWidth(head),
  ...rows.map(row=>tui.visibleWidth(row[i]!))),3*cols+1);
 // Cuando la tabla cabe sin estrangular las celdas, conservar la presentación nativa.
 if(natural<=width)return;
 return rows.map(row=>{
  const label=(index:number)=>[headers[index],row[index]].join(": ");
  const lines=["**"+escapeText(label(0))+"**"];
  let run="";
  for(let i=1;i<cols;i++){
   const field=label(i);
   const next=run?run+" · "+field:field;
   if(run&&tui.visibleWidth(next)>width){lines.push(escapeText(run));run=field;}
   else run=next;
  }
  if(run)lines.push(escapeText(run));
  return lines.join("  \n");
 }).join("\n\n");
}

/** Sólo lectura: adapta tablas simples completas; los bloques ricos conservan Pi nativo. */
export const renderNocturnoAssistantTables:MarkdownTransformer=(markdown,context)=>{
 const width=context.availableWidth;
 if(!lexer||context.messageType!=="assistant"||context.isStreaming||
  !Number.isInteger(width)||width<24||markdown.length>24_576||
  !/(?:^|\n)[ \t]*\|?[ \t]*:?-+:?[ \t]*\|[ \t]*:?-+/u.test(markdown))return markdown;
 try{
  let offset=0,changed=false;
  const output:string[]=[];
  for(const token of lexer.lexer(markdown)){
   // Comparar trozos con la fuente real: no reescribir HTML, citas, código ni separadores vecinos.
   if(!token.raw||!markdown.startsWith(token.raw,offset))return markdown;
   offset+=token.raw.length;
   const replacement=token.type==="table"?compactTable(token as tui.Tokens.Table,width):undefined;
   if(replacement!==undefined){
    output.push(replacement+(token.raw.endsWith("\n")?"\n\n":""));
    changed=true;
   }else output.push(token.raw);
  }
  if(!changed||offset!==markdown.length)return markdown;
  const result=output.join("");
  return result.length<=markdown.length*3+2048?result:markdown;
 }catch{return markdown;}
};

export function installNocturnoAssistantTables(
 host:Partial<Pick<ExtensionAPI,"registerMarkdownTransformer">>,theme:()=>string|undefined,
):void{
 try{
  // Pi admite un único transformador por extensión: registrar las dos superficies juntas.
  host.registerMarkdownTransformer?.((markdown,context)=>{
   if(context.messageType==="user")return renderNocturnoChatAuthor(markdown,context);
   return theme()===ASEN_NOCTURNO?renderNocturnoAssistantTables(markdown,context):markdown;
  },{messageTypes:["user","assistant"]});
 }catch{/* La presentación es opcional: conservar la nativa si Pi rechaza el registro. */}
}
