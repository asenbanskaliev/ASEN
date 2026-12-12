import type {ExtensionAPI,MarkdownTransformer} from "@earendil-works/pi-coding-agent";
import {Marked} from "@earendil-works/pi-tui";

const leadingMarkdown=new Marked({gfm:true});
const marker="**›**";

/** Marca sólo el texto mostrado en la conversación, nunca el borrador ni el mensaje guardado. */
export const renderNocturnoChatAuthor:MarkdownTransformer=(markdown,context)=>{
 if(context.messageType!=="user"||!markdown.trim())return markdown;
 // No anteponer texto a un bloque: convertiría listas, citas o código en un párrafo.
 // Sólo se toca la presentación. El Markdown original nunca se guarda modificado.
 if(context.availableWidth>2&&!/^\s/u.test(markdown)){
  try{
   if(leadingMarkdown.lexer(markdown)[0]?.type==="paragraph")return marker+" "+markdown;
  }catch{/* Si no se puede clasificar, mantener la estructura original. */}
 }
 return marker+"\n\n"+markdown;
};

export function installNocturnoChatAuthor(host:Partial<Pick<ExtensionAPI,"registerMarkdownTransformer">>):void{
 try{
  host.registerMarkdownTransformer?.(renderNocturnoChatAuthor,{messageTypes:["user"]});
 }catch{/* La presentación es opcional; conserva el chat nativo si el host rechaza el registro. */}
}
