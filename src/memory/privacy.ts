const credential=/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/-]{16,}|\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|AKIA[A-Z0-9]{16})\b|\b(?:api[_ -]?key|password|client[_ -]?secret|access[_ -]?token)\s*["']?\s*[:=]\s*["']?[^\s,;"']{8,}/iu;
const hidingControls=/[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu;

/** Comprueba también las formas que pueden reaparecer al limpiar controles para la interfaz. */
export function likelyMemoryCredential(value:string):boolean{
 if(credential.test(value))return true;
 const collapsed=value.replace(hidingControls,"");
 return collapsed!==value&&(credential.test(collapsed)||credential.test(value.replace(hidingControls," ")));
}
