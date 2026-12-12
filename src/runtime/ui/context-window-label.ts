const compactDecimal=new Intl.NumberFormat("es-ES",{maximumFractionDigits:1,useGrouping:false});

/** Abrevia contadores validados sólo al dibujar la ventana de contexto. */
export function formatContextTokens(tokens:number):string{
 if(tokens<1_000)return String(tokens);
 // A partir de aquí, redondear a una décima en K ya daría 1000K.
 return tokens>=999_950?compactDecimal.format(tokens/1_000_000)+"M":compactDecimal.format(tokens/1_000)+"K";
}
