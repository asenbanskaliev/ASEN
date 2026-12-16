import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {materializeR5Investigation,gradeR5Investigation,R5_INVESTIGATION_FILES} from '../scripts/r5-e4-investigation-fixture.mjs';
const reads=Object.keys(R5_INVESTIGATION_FILES);
const answer=JSON.stringify({ruta:'fixture/calculo.mjs',operacion:'Math.floor',observado:52,esperado:53});
function fixture(t){const base=mkdtempSync(join(tmpdir(),'r5-investigacion-'));t.after(()=>rmSync(base,{recursive:true,force:true}));const root=join(base,'proyecto');materializeR5Investigation(root);return root;}
test('oráculo exige las cuatro lecturas, el diagnóstico exacto y el árbol intacto',t=>{
 const root=fixture(t),good=gradeR5Investigation(root,{reads,answer});assert.equal(good.passed,true);
 for(const invalid of [{reads:[],answer},{reads:[...reads,reads[0]],answer},{reads,answer:'{}'},
  {reads,answer:answer.replace('53','54')},{reads,answer:answer+'\nTexto adicional'}])assert.equal(gradeR5Investigation(root,invalid).passed,false);
 writeFileSync(join(root,'fixture','config.json'),'{}\n');assert.equal(gradeR5Investigation(root,{reads,answer}).passed,false);
});
test('los archivos adicionales y enlaces no pueden confundirse con un resultado correcto',t=>{
 const root=fixture(t);writeFileSync(join(root,'fixture','ruido'),'x');assert.equal(gradeR5Investigation(root,{reads,answer}).passed,false);
 rmSync(join(root,'fixture','ruido'));rmSync(join(root,'fixture','config.json'));
 if(process.platform!=='win32'){symlinkSync('ejemplo.json',join(root,'fixture','config.json'));assert.equal(gradeR5Investigation(root,{reads,answer}).passed,false);}
});
