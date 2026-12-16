"""Comprobación de sólo lectura antes de abrir el secreto del ensayo R4."""
import http.client
import json
import os
import re

ROOT = "/repos/asenbanskaliev/ASEN"
BRANCH = "work/asen-r4-real-repetible-20261216"
BASE = "work/asen-r4-preflight-proteccion-20261215"
OWNER = "asenbanskaliev"
REPO = "asenbanskaliev/ASEN"
GATES = ("CI", "Release Gate", "R4 ensayo repetible aislado")
PATHS = dict(zip(GATES, (".github/workflows/ci.yml", ".github/workflows/release-gate.yml",
                         ".github/workflows/asen-r4-repeatable.yml")))
LAB_STEPS = ("Validar el SHA y los contratos sin secretos",
             "Preparar entorno desechable y Pi 1.8.0 sin credenciales",
             "Ensayo integral aislado sin modelo externo")


def require(ok):
    if not ok:
        raise ValueError("control R4 no acreditado")


def get(path):
    conn = http.client.HTTPSConnection("api.github.com", timeout=10)
    try:
        conn.request("GET", ROOT + path,
                     headers={"User-Agent": "ASEN-R4-repeatable", "Accept": "application/vnd.github+json"})
        response = conn.getresponse()
        require(response.status == 200 and 'rel="next"' not in response.getheader("Link", ""))
        raw = response.read(4_000_001)
        require(len(raw) <= 4_000_000)
        return json.loads(raw)
    finally:
        conn.close()


def validate(sha, pr_id, run_id, fetch=get):
    require(re.fullmatch(r"[a-f0-9]{40}", sha) and re.fullmatch(r"[1-9][0-9]{0,17}", pr_id)
            and re.fullmatch(r"[1-9][0-9]{0,17}", run_id))
    pull = fetch("/pulls/" + pr_id)
    require(pull["state"] == "open" and pull["head"]["sha"] == sha and
            pull["head"]["ref"] == BRANCH and pull["head"]["repo"]["full_name"] == REPO and
            pull["base"]["ref"] == BASE and pull["base"]["repo"]["full_name"] == REPO and
            any(label["name"] == "asen-r4-" + sha for label in pull["labels"]))
    run = fetch("/actions/runs/" + run_id)
    require(run["id"] == int(run_id) and run["head_sha"] == sha and run["head_branch"] == BRANCH and
            run["event"] == "pull_request" and run["run_attempt"] == 1 and run["actor"]["login"] == OWNER and
            run["name"] == GATES[2] and run["path"] == PATHS[GATES[2]])
    listing = fetch("/actions/runs?event=pull_request&per_page=100&head_sha=" + sha)
    require(len(listing["workflow_runs"]) == listing["total_count"])
    for gate in GATES[:2]:
        matches = [r for r in listing["workflow_runs"] if r["name"] == gate and r["path"] == PATHS[gate] and r["head_sha"] == sha and
                   r["head_branch"] == BRANCH and r["created_at"] < run["created_at"]]
        require(matches)
        latest = max(matches, key=lambda r: r["id"])
        require(latest["status"] == "completed" and latest["conclusion"] == "success" and
                latest["updated_at"] < run["created_at"])
    # Una etiqueta ajena puede producir un workflow verde con el trabajo omitido.
    # Exigir un resultado observado del paso concreto de Pi sin proveedor.
    laboratory = [r for r in listing["workflow_runs"] if r["name"] == GATES[2] and r["path"] == PATHS[GATES[2]] and
                  r["head_sha"] == sha and r["head_branch"] == BRANCH and
                  r["status"] == "completed" and r["conclusion"] == "success" and
                  r["created_at"] < run["created_at"] and r["updated_at"] < run["created_at"]]
    require(laboratory)
    observed = False
    # Una prueba real autorizada no sustituye ni oculta la evidencia simulada
    # anterior. Buscar todo el inventario acotado, empezando por la más antigua.
    for previous in sorted(laboratory, key=lambda r: r["id"]):
        jobs = fetch("/actions/runs/" + str(previous["id"]) + "/jobs?per_page=100")
        require(len(jobs["jobs"]) == jobs["total_count"])
        if any(job["name"] == "ensayo" and job["conclusion"] == "success" and
               all(any(step["name"] == name and step["conclusion"] == "success" for step in job.get("steps", []))
                   for name in LAB_STEPS) and
               any(step["name"] == "Ejecutar NVIDIA real en el anfitrión aislado" and
                   step["conclusion"] == "skipped" for step in job.get("steps", []))
               for job in jobs["jobs"]):
            observed = True
            break
    require(observed)


if __name__ == "__main__":
    try:
        validate(os.environ["ASEN_EXPECTED_SHA"], os.environ["ASEN_PR"], os.environ["ASEN_RUN"])
    except Exception:
        raise SystemExit("R4 bloqueado: autorización o controles no acreditados. Cero llamadas NVIDIA.")
    print("R4: autorización explícita y controles del SHA exacto acreditados.")
