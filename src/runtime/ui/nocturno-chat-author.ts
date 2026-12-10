import type {ExtensionAPI,MarkdownTransformer} from "@earendil-works/pi-coding-agent";

/** Marca sólo el texto mostrado en la conversación, nunca el borrador ni el mensaje guardado. */
export const renderNocturnoChatAuthor:MarkdownTransformer=(markdown,context)=>{
 if(context.messageType!=="user"||!markdown.trim())return markdown;
 // En su propia línea y sin emojis: el contraste no depende de la fuente
 // ni del color. La separación conserva listas, citas y bloques de código.
 return "**Tú**\n\n"+markdown;
};

export function installNocturnoChatAuthor(host:Partial<Pick<ExtensionAPI,"registerMarkdownTransformer">>):void{
 try{
  host.registerMarkdownTransformer?.(renderNocturnoChatAuthor,{messageTypes:["user"]});
 }catch{/* La presentación es opcional; conserva el chat nativo si el host rechaza el registro. */}
}
