"""Pruebas del workflow sobre sus bloques exactos; nunca usa red ni credenciales reales."""
import os, http.client, io, json, re, tempfile, contextlib
from pathlib import Path
src=(Path(__file__).resolve().parents[1] / ".github/workflows/asen-nvidia-smoke-pr201.yml").read_text(encoding="utf-8")
assert "github.actor == 'asenbanskaliev'" in src
assert "github.run_attempt == 1" in src and "asen-nv-{0}" in src
assert "contents: read" in src and "id-token:" not in src and "actions/checkout" not in src
assert src.count("${{ secrets.NVIDIA_API_KEY }}")==1 and len("asen-nv-"+"f"*40)<=50
pre,call=[re.sub("^          ","",code,flags=re.M) for code in re.findall("python3 - <<'PY'\n(.*?)\n          PY",src,re.S)]
sha='f'*40; root='/repos/asenbanskaliev/ASEN'; branch='work/asen-r3-host-diario-20261209'; base='work/asen-flujo-integracion-sin-proveedores-20261209'; model='nvidia/nemotron-3.5-lightning-30b-a3b'
previous='2026-12-11T00:00:00Z'; now='2026-12-11T00:02:00Z'; current=10
pull=dict(number=201,state='open',head=dict(sha=sha,ref=branch,repo={'full_name':'asenbanskaliev/ASEN','private':False}),base=dict(ref=base,repo={'full_name':'asenbanskaliev/ASEN','private':False}),labels=[dict(name='asen-nv-'+sha)])
run=dict(id=current,workflow_id=3,head_sha=sha,head_branch=branch,event='pull_request',run_attempt=1,actor=dict(login='asenbanskaliev'),created_at=now,status='in_progress')
ci=[dict(run,id=i,name=name,status='completed',conclusion='success',created_at=previous,updated_at=previous) for i,name in enumerate(('CI','Release Gate','Compatibilidad exacta Pi 1.8.0 sin modelos'),1)]
history=[run]
jobs={'jobs':[dict(name='consultar',conclusion='success')],'total_count':1}
paths={'':dict(visibility='public',private=False),'/pulls/201':pull,'/actions/runs/10':run,'/actions/runs/7/jobs?per_page=100':jobs}
def inventory(items):return dict(workflow_runs=items,total_count=len(items))
def gh(path):
 if 'head_sha=' in path:return inventory(ci)
 if '/actions/workflows/' in path:return inventory(history)
 return paths[path]
class Response:
 def __init__(self,status,obj):self.status=status;self.obj=obj
 def getheader(self,*a):return ''
 def read(self,x):return json.dumps(self.obj).encode()[:x]
requests=[]; nv_status=200
class Connection:
 def __init__(self,host,timeout): self.host=host
 def request(self,method,path,body=None,headers=None):
  self.method,self.path=method,path
  requests.append((self.host,self.method,self.path))
  if self.host=='integrate.api.nvidia.com':
   assert json.loads(body)['model']==model
   assert json.loads(body)['max_tokens']==64
   assert headers['Authorization']=='Bearer fixture-local'
 def getresponse(self):
  if self.host=='api.github.com':
   assert self.method=='GET';return Response(200,gh(self.path[len(root):]))
  assert self.host=='integrate.api.nvidia.com' and self.method=='POST' and self.path=='/v1/chat/completions'
  return Response(nv_status,dict(model=model,choices=[{'finish_reason':'stop','message':dict(content='36',imagined_secret='NO_DEBE_SALIR')}],usage={'total_tokens':40}))
 def close(self):pass
http.client.HTTPSConnection=Connection
def exec_mock(code):
 old=os.environ.copy()
 try:
  with tempfile.NamedTemporaryFile() as output:
   os.environ.update(CANDIDATE_SHA=sha,SMOKE_RUN_ID=str(current),GITHUB_OUTPUT=output.name,NVIDIA_API_KEY='fixture-local')
   stdout=io.StringIO()
   with contextlib.redirect_stdout(stdout):
    try: exec(code,{})
    except SystemExit as error: return str(error),stdout.getvalue()
   return output.read().decode(),stdout.getvalue()
 finally:
  os.environ.clear();os.environ.update(old)
assert exec_mock(pre)[0]=='approved=true\n'
# La propia etiqueta puede iniciar otra CI; sólo cuenta la más reciente anterior.
ci.append(dict(run,id=11,name='CI',status='in_progress',conclusion=None,created_at=now,updated_at=now))
assert exec_mock(pre)[0]=='approved=true\n'
ci[0]['conclusion']='failure'
assert 'Puerta no aprobada' in exec_mock(pre)[0]
ci[0]['conclusion']='success'
ci.pop()
ci[1]['updated_at']=now;assert 'Puerta no aprobada' in exec_mock(pre)[0];ci[1]['updated_at']=previous
history += [dict(run,id=7,status='completed')];assert 'Intento anterior no omitido' in exec_mock(pre)[0]
jobs['jobs'][0]['conclusion']='skipped';assert exec_mock(pre)[0]=='approved=true\n'
# Una ejecución fallida antes de abrir el secreto no puede haber consumido NVIDIA.
jobs['jobs'][0].update(conclusion='failure',steps=[
 dict(name='Confirmar candidato, puertas y primer intento sin secretos',status='completed',conclusion='failure'),
 dict(name='Hacer una consulta NVIDIA de solo lectura (sin checkout)',status='completed',conclusion='skipped')])
assert exec_mock(pre)[0]=='approved=true\n'
jobs['jobs'][0]['steps'][1]['conclusion']='failure'
assert 'Intento anterior no omitido' in exec_mock(pre)[0]
jobs['jobs'][0].pop('steps')
assert 'Intento anterior no omitido' in exec_mock(pre)[0]
# GitHub puede omitir la instantánea del PR en ejecuciones antiguas.
older='e'*40
history[-1]['head_sha']=older
compare_path='/compare/'+older+'...'+sha
paths[compare_path]=dict(status='ahead',ahead_by=15,behind_by=0,base_commit=dict(sha=older),merge_base_commit=dict(sha=older))
jobs['jobs'][0]['conclusion']='success'
assert exec_mock(pre)[0]=='approved=true\n'
# Sin prueba de ascendencia, conservar el bloqueo.
paths[compare_path]['status']='diverged'
assert 'Intento anterior no omitido' in exec_mock(pre)[0]
paths[compare_path]['status']='ahead'
paths[compare_path]['merge_base_commit']['sha']='d'*40
assert 'Intento anterior no omitido' in exec_mock(pre)[0]
paths[compare_path]['merge_base_commit']['sha']=older
# Si la instantánea atribuye el intento a este mismo SHA, no es otro candidato.
history[-1]['pull_requests']=[dict(number=201,head=dict(sha=sha))]
assert 'Intento anterior no omitido' in exec_mock(pre)[0]
history[-1].pop('pull_requests')
history[-1]['status']='in_progress'
assert 'Intento anterior en curso' in exec_mock(pre)[0]
history.pop();run['actor']['login']='otro';assert 'titular' in exec_mock(pre)[0];run['actor']['login']='asenbanskaliev'
requests.clear()
status,stdout=exec_mock(call);receipt=json.loads(stdout);assert not status and receipt['result']=='pass' and receipt['total_tokens']==40
assert 'NO_DEBE_SALIR' not in stdout and 'fixture-local' not in stdout
assert sum(host=='integrate.api.nvidia.com' for host,*_ in requests)==1
requests.clear();nv_status=302
status,stdout=exec_mock(call);assert json.loads(stdout)['result']=='blocked' and len(requests)==2
pull['base']['ref']='rama-no-autorizada';requests.clear();status,stdout=exec_mock(call)
print('Mocks nominales, tiempo, replay, dueño y redirección: pasan.')
print('Deriva de rama base antes de consulta:',any(x[0]=='integrate.api.nvidia.com' for x in requests))
assert not any(x[0]=='integrate.api.nvidia.com' for x in requests) and 'Cero llamadas' in status
pull['base']['ref']=base;pull['head']['repo']['private']=True;requests.clear();status,stdout=exec_mock(call)
assert [x[0] for x in requests]==['api.github.com'] and 'Cero llamadas' in status
print('Visibilidad cambiada antes de consulta: bloqueada.')
