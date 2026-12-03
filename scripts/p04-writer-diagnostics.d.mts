/** Clasifica un error mediante identificadores cerrados, sin texto libre. */
export function classifyWriterFailure(error: unknown): string;
/** Normaliza exclusivamente el código y la señal de salida. */
export function writerExitReceipt(code: number|null, signal: string|null): {event:"exit";code:number|null;signal:string|null};
