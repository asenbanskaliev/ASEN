import {CustomEditor,type ExtensionContext,type Theme} from "@earendil-works/pi-coding-agent";
import type {EditorTheme,TUI} from "@earendil-works/pi-tui";
import type {KeybindingsManager} from "@earendil-works/pi-coding-agent";
import {ASEN_NOCTURNO} from "./nocturno-theme.js";

type ComposerUi=Partial<Pick<ExtensionContext["ui"],"getEditorComponent"|"setEditorComponent"|"getEditorText"|"theme">>;
type WorkingIndicator=Parameters<CustomEditor["setWorkingStatusIndicator"]>[0];

/**
 * La geometría, edición, selección, cursor IME, pegado, atajos y sugerencias
 * siguen siendo de Pi. Sólo se pintan las dos líneas existentes del marco.
 */
export class NocturnoComposer extends CustomEditor{
 #hasWorkingIndicator=false;

 constructor(tui:TUI,theme:EditorTheme,keys:KeybindingsManager,private readonly readTheme:()=>Theme|undefined){
  super(tui,theme,keys,{embedWorkingStatus:true});
 }

 override setWorkingStatusIndicator(indicator:WorkingIndicator):void{
  this.#hasWorkingIndicator=indicator!==undefined;
  super.setWorkingStatusIndicator(indicator);
 }

 // Pi anuncia su modo de shell cambiando el color de ambas líneas.
 // Comparar el estilo público evita volver a leer o interpretar el borrador.
 #preserveNativeBorder(theme:Theme):boolean{
  return this.borderColor("─")===theme.fg("bashMode","─");
 }

 protected override renderTopBorder(width:number,hiddenLineCount:number):string{
  const theme=this.readTheme();
  // Pi conserva sus avisos reales y los indicadores de desplazamiento;
  // no se dibuja un estado paralelo que pueda contradecirlos.
  if(theme?.name!==ASEN_NOCTURNO||this.#hasWorkingIndicator||hiddenLineCount>0||width<15||this.#preserveNativeBorder(theme))
   return super.renderTopBorder(width,hiddenLineCount);
  // Grafito enfocado: la entrada gana contraste, sin añadir filas. La
  // regla mantiene el color semántico que Pi asigna al nivel de pensamiento.
  const focus=this.focused===true;
  const rule=(value:string)=>focus?this.borderColor(value):theme.fg("borderMuted",value);
  return rule("╶─ ")+theme.fg(focus?"accent":"muted",focus?theme.bold("›")+" ":"› ")+
   theme.fg(focus?"text":"muted","Mensaje")+rule(" "+"─".repeat(width-14)+"╴");
 }

 protected override renderBottomBorder(width:number,hiddenLineCount:number):string{
  const theme=this.readTheme();
  if(theme?.name!==ASEN_NOCTURNO||hiddenLineCount>0||width<15||this.#preserveNativeBorder(theme))
   return super.renderBottomBorder(width,hiddenLineCount);
  return theme.fg("borderMuted","╶"+"─".repeat(width-2)+"╴");
 }
}

/** Pi 1.8 migra el texto, no el cursor ni el historial del editor. No
 * sustituir un editor ajeno, ni un borrador, ni instalar a mitad de sesión. */
export function installNocturnoComposer(ui:ComposerUi,version:string,reason:unknown):boolean{
 if(!/^1\.8\.\d+$/u.test(version)||!(reason==="startup"||reason==="reload"))return false;
 try{
  if(ui.theme?.name!==ASEN_NOCTURNO||typeof ui.getEditorText!=="function"||
   typeof ui.getEditorComponent!=="function"||typeof ui.setEditorComponent!=="function"||
   ui.getEditorComponent()!==undefined||ui.getEditorText()!=="")return false;
  ui.setEditorComponent((tui,theme,keys)=>new NocturnoComposer(tui,theme,keys,()=>ui.theme));
  return true;
 }catch{return false;}
}
