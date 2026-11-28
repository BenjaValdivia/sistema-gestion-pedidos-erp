"""Lanzador de escritorio de ERP Pedidos.

Orquesta la infraestructura Docker del proyecto y abre el frontend en una ventana nativa
(Edge WebView2 vía pywebview), sin navegador.

Flujo:
  1. Localiza la carpeta del proyecto (donde está docker-compose.yml).
  2. Verifica Docker Desktop; si no está iniciado, lo informa y permite iniciarlo/reintentar.
  3. Ejecuta `docker compose up -d` en segundo plano (sin ventanas de consola) y muestra el
     progreso de cada servicio hasta que todos los /health y el frontend respondan 200.
  4. Carga http://localhost:3000 en la ventana.
  5. Al cerrar la ventana ejecuta `docker compose stop` (conserva volúmenes y contenedores).

Uso:
  python desktop_launcher.py            # modo ventana
  python desktop_launcher.py --check    # diagnóstico sin interfaz (resultado en el log)

Registro: %LOCALAPPDATA%\\ERP-Pedidos\\launcher.log
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from logging.handlers import RotatingFileHandler
from pathlib import Path

APP_NAME = "ERP Pedidos"
COMPOSE_FILE = "docker-compose.yml"
FRONTEND_URL = "http://localhost:3000"
DATALAKE_URL = "http://localhost:8004"
STARTUP_TIMEOUT_S = 25 * 60          # la primera ejecución compila imágenes
DOCKER_BOOT_TIMEOUT_S = 4 * 60
SINGLE_INSTANCE_PORT = 47913
CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0

DATA_DIR = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "ERP-Pedidos"
LOG_FILE = DATA_DIR / "launcher.log"
COMPOSE_LOG = DATA_DIR / "compose-up.log"
ROOT_HINT_FILE = DATA_DIR / "project_root.txt"
DOCKER_DESKTOP_EXE = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Docker" / "Docker" / "Docker Desktop.exe"

# Pasos visibles en la pantalla de arranque. `service` = nombre en docker-compose.yml
STEPS = [
    {"id": "infra", "label": "PostgreSQL / Kafka / S3", "port": None, "url": None, "service": None},
    {"id": "inventory", "label": "Inventory", "port": 8001, "url": "http://localhost:8001/health", "service": "inventory-service"},
    {"id": "orders", "label": "Order", "port": 8002, "url": "http://localhost:8002/health", "service": "order-service"},
    {"id": "billing", "label": "Billing", "port": 8003, "url": "http://localhost:8003/health", "service": "billing-service"},
    {"id": "datalake", "label": "DataLake", "port": 8004, "url": "http://localhost:8004/health", "service": "datalake-sink"},
    {"id": "frontend", "label": "Frontend", "port": 3000, "url": "http://localhost:3000/", "service": "frontend"},
]
INFRA_SERVICES = ("postgres", "kafka", "aws-emulator", "init-s3")

DATA_DIR.mkdir(parents=True, exist_ok=True)
log = logging.getLogger("erp-launcher")
log.setLevel(logging.INFO)
_handler = RotatingFileHandler(LOG_FILE, maxBytes=1_000_000, backupCount=2, encoding="utf-8")
_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
log.addHandler(_handler)


# --------------------------------------------------------------------------- utilidades


def find_project_root() -> Path | None:
    """Busca la carpeta con docker-compose.yml subiendo desde varias ubicaciones.

    Cubre: ejecución con Python (.venv), exe en la raíz, exe en dist/, acceso directo en
    el Escritorio (usa la ruta real del exe) y, como último recurso, la última ruta válida
    recordada o la variable de entorno ERP_PEDIDOS_HOME.
    """
    bases: list[Path] = []
    if os.environ.get("ERP_PEDIDOS_HOME"):
        bases.append(Path(os.environ["ERP_PEDIDOS_HOME"]))
    if getattr(sys, "frozen", False):
        bases.append(Path(sys.executable).resolve().parent)
    else:
        bases.append(Path(__file__).resolve().parent)
    bases.append(Path.cwd())
    if ROOT_HINT_FILE.is_file():
        bases.append(Path(ROOT_HINT_FILE.read_text(encoding="utf-8").strip()))

    for base in bases:
        for d in [base, *list(base.parents)[:3]]:
            if (d / COMPOSE_FILE).is_file() and (d / "services").is_dir():
                try:
                    ROOT_HINT_FILE.write_text(str(d), encoding="utf-8")
                except OSError:
                    pass
                return d
    return None


def find_docker() -> str | None:
    found = shutil.which("docker")
    if found:
        return found
    fallback = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Docker" / "Docker" / "resources" / "bin" / "docker.exe"
    return str(fallback) if fallback.is_file() else None


def run(args: list[str], cwd: Path | None = None, timeout: float = 60) -> subprocess.CompletedProcess:
    return subprocess.run(
        args, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace",
        timeout=timeout, creationflags=CREATE_NO_WINDOW,
    )


def http_ok(url: str, timeout: float = 2.0) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return resp.status == 200
    except (urllib.error.URLError, OSError, ValueError):
        return False


def parse_compose_ps(output: str) -> dict[str, dict]:
    """`docker compose ps --format json` devuelve un array o NDJSON según la versión."""
    output = output.strip()
    if not output:
        return {}
    rows = json.loads(output) if output.startswith("[") else [json.loads(l) for l in output.splitlines() if l.strip()]
    return {r.get("Service"): r for r in rows}


# --------------------------------------------------------------------------- orquestación


class Launcher:
    def __init__(self, headless: bool = False):
        self.headless = headless
        self.window = None
        self.loaded = threading.Event()
        self.busy = threading.Lock()
        self.root: Path | None = None
        self.docker: str | None = None
        self.compose_proc: subprocess.Popen | None = None
        self.stack_started = False
        self.ready = False

    # ---- comunicación con la pantalla de arranque

    def render(self, **state) -> None:
        state.setdefault("actions", [])
        if self.headless:
            line = state.get("title", "")
            if state.get("steps"):
                line += " | " + ", ".join(f"{s['label']}={s['status']}" for s in state["steps"])
            log.info("[estado] %s", line)
            return
        if self.window is None:
            return
        try:
            self.window.evaluate_js(f"window.render && window.render({json.dumps(state)})")
        except Exception:  # la ventana puede estar cerrándose
            pass

    def compose(self, *args: str) -> list[str]:
        assert self.docker and self.root
        return [self.docker, "compose", "-f", str(self.root / COMPOSE_FILE), "--project-directory", str(self.root), *args]

    def docker_running(self) -> bool:
        try:
            return run([self.docker, "info", "--format", "{{.ServerVersion}}"], timeout=25).returncode == 0
        except (subprocess.TimeoutExpired, OSError):
            return False

    # ---- acciones invocadas desde la interfaz

    def retry(self) -> None:
        threading.Thread(target=self.bootstrap, daemon=True).start()

    def start_docker_desktop(self) -> None:
        def worker():
            if not DOCKER_DESKTOP_EXE.is_file():
                self.render(phase="error", title="No se encontró Docker Desktop",
                            message=f"No existe {DOCKER_DESKTOP_EXE}. Inícialo manualmente y pulsa Reintentar.",
                            actions=["retry", "open_log"])
                return
            log.info("Iniciando Docker Desktop: %s", DOCKER_DESKTOP_EXE)
            subprocess.Popen([str(DOCKER_DESKTOP_EXE)], creationflags=CREATE_NO_WINDOW)
            t0 = time.time()
            while time.time() - t0 < DOCKER_BOOT_TIMEOUT_S:
                self.render(phase="checking", title="Iniciando Docker Desktop…",
                            message="Esperando a que el motor de Docker esté disponible.",
                            elapsed=int(time.time() - t0))
                if self.docker_running():
                    self.bootstrap()
                    return
                time.sleep(3)
            self.render(phase="error", title="Docker Desktop no respondió",
                        message="El motor de Docker no estuvo disponible a tiempo. Verifica Docker Desktop y reintenta.",
                        actions=["retry", "start_docker", "open_log"])
        threading.Thread(target=worker, daemon=True).start()

    # ---- arranque

    def bootstrap(self) -> None:
        if not self.busy.acquire(blocking=False):
            return
        try:
            self._bootstrap()
        except Exception as e:  # nunca dejar la pantalla colgada sin explicación
            log.exception("Error inesperado en el arranque")
            self.render(phase="error", title="Error inesperado", message=str(e), actions=["retry", "open_log"])
        finally:
            self.busy.release()

    def _bootstrap(self) -> None:
        if not self.headless:
            self.loaded.wait(15)

        self.render(phase="checking", title="Verificando entorno…", message="Localizando el proyecto y Docker.")
        self.root = find_project_root()
        if not self.root:
            log.error("No se encontró %s", COMPOSE_FILE)
            self.render(phase="error", title="No se encontró el proyecto",
                        message="Ejecuta ERP-Pedidos.exe desde la carpeta del repositorio (junto a docker-compose.yml) "
                                "o usa un acceso directo a ese archivo. También puedes definir la variable ERP_PEDIDOS_HOME.",
                        actions=["retry", "open_log"])
            return
        log.info("Proyecto: %s", self.root)

        self.docker = find_docker()
        if not self.docker:
            self.render(phase="error", title="Docker no está instalado",
                        message="Instala Docker Desktop para Windows y vuelve a abrir la aplicación.",
                        actions=["retry", "open_log"])
            return

        if not self.docker_running():
            log.warning("docker info falló: Docker Desktop no está iniciado")
            self.render(phase="docker_down", title="Docker Desktop no está iniciado",
                        message="ERP Pedidos necesita Docker Desktop en ejecución. Inícialo y pulsa Reintentar, "
                                "o deja que la aplicación lo inicie por ti.",
                        actions=["start_docker", "retry", "open_log"])
            return

        # docker compose up -d en segundo plano, sin consola
        log.info("Ejecutando docker compose up -d")
        compose_log = open(COMPOSE_LOG, "w", encoding="utf-8", errors="replace")
        self.compose_proc = subprocess.Popen(
            self.compose("up", "-d"), cwd=self.root, stdout=compose_log, stderr=subprocess.STDOUT,
            creationflags=CREATE_NO_WINDOW,
        )
        self.stack_started = True

        t0 = time.time()
        while True:
            elapsed = int(time.time() - t0)
            steps, all_ok = self._collect_status()
            proc_running = self.compose_proc.poll() is None
            hint = ""
            if proc_running and elapsed > 25:
                hint = "La primera ejecución descarga y compila las imágenes; puede tardar varios minutos."
            self.render(phase="starting", title="Iniciando servicios…",
                        message="Levantando la infraestructura del ERP.", steps=steps, elapsed=elapsed, hint=hint)

            # Listo solo cuando `up -d` terminó (evita leer estados de la ejecución anterior,
            # p. ej. init-s3 "exited 0" viejo, o abrir la UI mientras se recrea un contenedor)
            rc = self.compose_proc.poll()
            if all_ok and rc == 0:
                break
            if rc not in (None, 0):
                compose_log.flush()
                tail = COMPOSE_LOG.read_text(encoding="utf-8", errors="replace").strip().splitlines()[-12:]
                log.error("docker compose up falló (rc=%s):\n%s", rc, "\n".join(tail))
                self.render(phase="error", title="No se pudieron iniciar los servicios",
                            message="docker compose up terminó con error.", detail="\n".join(tail),
                            steps=steps, actions=["retry", "open_log"])
                compose_log.close()
                return
            if elapsed > STARTUP_TIMEOUT_S:
                self.render(phase="error", title="Tiempo de espera agotado",
                            message="Algunos servicios no respondieron a tiempo. Revisa Docker Desktop y reintenta.",
                            steps=steps, actions=["retry", "open_log"])
                compose_log.close()
                return
            time.sleep(1.5)

        compose_log.close()
        log.info("Todos los servicios responden (%ss). Abriendo %s", int(time.time() - t0), FRONTEND_URL)
        self.ready = True
        self.render(phase="ready", title="Listo", message="Abriendo ERP Pedidos…", steps=steps)
        threading.Thread(target=self._warm_up_analytics, daemon=True).start()
        if self.window is not None:
            time.sleep(0.4)
            self.window.load_url(FRONTEND_URL)

    def _collect_status(self) -> tuple[list[dict], bool]:
        try:
            ps = parse_compose_ps(run(self.compose("ps", "-a", "--format", "json"), cwd=self.root, timeout=20).stdout)
        except Exception:
            ps = {}

        def svc(name: str) -> dict:
            return ps.get(name, {})

        steps, all_ok = [], True
        for step in STEPS:
            if step["id"] == "infra":
                pg, kf, s3, init = (svc(n) for n in INFRA_SERVICES)
                ok = (pg.get("Health") == "healthy" and kf.get("Health") == "healthy"
                      and s3.get("State") == "running"
                      and init.get("State") == "exited" and init.get("ExitCode", 1) == 0)
                started = any(svc(n).get("State") in ("running", "exited") for n in INFRA_SERVICES)
            else:
                ok = http_ok(step["url"])
                started = svc(step["service"]).get("State") == "running"
            status = "ok" if ok else ("starting" if started else "pending")
            all_ok &= ok
            steps.append({"id": step["id"], "label": step["label"], "port": step["port"], "status": status})
        return steps, all_ok

    def _warm_up_analytics(self) -> None:
        """Si Gold no tiene corridas (Moto se reinició), ejecuta el ETL una vez para que el
        Dashboard muestre datos. Espera unos segundos a que Bronze se re-ingiera desde Kafka."""
        try:
            time.sleep(12)
            with urllib.request.urlopen(f"{DATALAKE_URL}/etl/status", timeout=5) as r:
                if json.loads(r.read()).get("last_run"):
                    return
            log.info("Gold sin corridas: ejecutando ETL inicial")
            req = urllib.request.Request(f"{DATALAKE_URL}/etl/run", method="POST")
            with urllib.request.urlopen(req, timeout=120) as r:
                log.info("ETL inicial: HTTP %s", r.status)
        except Exception as e:
            log.warning("No se pudo ejecutar el ETL inicial: %s", e)

    # ---- cierre

    def shutdown(self) -> None:
        if self.compose_proc and self.compose_proc.poll() is None:
            log.info("Cancelando docker compose up en curso")
            self.compose_proc.terminate()
            try:
                self.compose_proc.wait(15)
            except subprocess.TimeoutExpired:
                self.compose_proc.kill()
        if self.stack_started and self.docker and self.root:
            log.info("Ejecutando docker compose stop")
            try:
                res = run(self.compose("stop"), cwd=self.root, timeout=240)
                log.info("docker compose stop rc=%s", res.returncode)
            except subprocess.TimeoutExpired:
                log.error("docker compose stop excedió el tiempo de espera")


class JsApi:
    """API expuesta a la pantalla de arranque (window.pywebview.api.*).
    El atributo privado evita que pywebview intente serializar el Launcher."""

    def __init__(self, launcher: Launcher):
        self._launcher = launcher

    def retry(self):
        self._launcher.retry()

    def start_docker(self):
        self._launcher.start_docker_desktop()

    def open_log(self):
        if os.name == "nt":
            os.startfile(LOG_FILE)  # type: ignore[attr-defined]


# --------------------------------------------------------------------------- pantalla de arranque

SPLASH_HTML = r"""<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>ERP Pedidos</title>
<style>
  :root { --bg:#F8FAFC; --surface:#FFFFFF; --line:#E2E8F0; --subtle:#F1F5F9; --accent:#0369A1; --accent-h:#075985;
          --accent-soft:#E0F2FE; --ink:#0F172A; --muted:#475569; --ok:#166534; --ok-bg:#DCFCE7; --bad:#B91C1C; --bad-bg:#FEE2E2; }
  * { box-sizing:border-box; margin:0; }
  body { background:var(--bg); color:var(--ink); font:14px/1.45 "Segoe UI Variable Text","Segoe UI",Inter,system-ui,sans-serif;
         min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; -webkit-font-smoothing:antialiased; }
  .card { width:100%; max-width:460px; background:var(--surface); border:1px solid var(--line); border-radius:8px; }
  .head { display:flex; align-items:center; gap:10px; padding:16px 20px; border-bottom:1px solid var(--line); }
  .logo { width:28px; height:28px; border-radius:6px; background:var(--accent); display:grid; place-items:center; }
  .brand { font-weight:600; }
  .env { margin-left:auto; font-size:12px; color:var(--muted); }
  .body { padding:20px; }
  h1 { font-size:15px; font-weight:600; }
  .msg { margin-top:4px; color:var(--muted); font-size:13px; }
  .bar { margin-top:16px; height:4px; background:var(--accent-soft); border-radius:2px; overflow:hidden; }
  .bar > div { height:100%; background:var(--accent); width:0; transition:width .4s ease; }
  ul { list-style:none; padding:0; margin-top:16px; border:1px solid var(--line); border-radius:6px; }
  li { display:flex; align-items:center; gap:10px; height:38px; padding:0 12px; font-size:13px; }
  li + li { border-top:1px solid var(--line); }
  li .port { margin-left:auto; font:12px "Cascadia Mono",Consolas,monospace; color:var(--muted); }
  li .st { width:72px; text-align:right; font-size:12px; color:var(--muted); }
  li.ok .st { color:var(--ok); } li.starting .st { color:var(--accent); }
  .ico { width:16px; height:16px; flex:none; display:grid; place-items:center; }
  .dot { width:8px; height:8px; border-radius:50%; background:#CBD5E1; }
  .spin { width:14px; height:14px; border:2px solid var(--accent-soft); border-top-color:var(--accent); border-radius:50%; animation:spin .8s linear infinite; }
  @keyframes spin { to { transform:rotate(360deg); } }
  .foot { display:flex; justify-content:space-between; margin-top:12px; font-size:12px; color:var(--muted); }
  .hint { margin-top:12px; padding:8px 10px; background:var(--subtle); border-radius:6px; font-size:12px; color:var(--muted); }
  .alert { margin-top:16px; padding:10px 12px; border:1px solid var(--bad-bg); background:#FEF2F2; border-radius:6px; color:var(--bad); font-size:13px; }
  pre { margin-top:10px; max-height:140px; overflow:auto; padding:8px 10px; background:var(--subtle); border-radius:6px;
        font:11px/1.4 "Cascadia Mono",Consolas,monospace; color:var(--ink); white-space:pre-wrap; }
  .actions { display:flex; gap:8px; margin-top:16px; flex-wrap:wrap; }
  button { height:36px; padding:0 14px; border-radius:6px; font-family:inherit; font-size:13px; font-weight:500; cursor:pointer; border:1px solid #CBD5E1; background:var(--surface); color:var(--ink); }
  button:hover { background:var(--subtle); }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
  button.primary:hover { background:var(--accent-h); }
  button.link { border:none; background:none; color:var(--muted); padding:0 6px; }
  .hidden { display:none !important; }
</style></head>
<body>
  <main class="card" role="status" aria-live="polite">
    <div class="head">
      <div class="logo"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8 12 3 3 8l9 5 9-5Z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg></div>
      <span class="brand">ERP Pedidos</span><span class="env">Entorno local</span>
    </div>
    <div class="body">
      <h1 id="title">Verificando entorno…</h1>
      <p class="msg" id="msg">Preparando el inicio de la aplicación.</p>
      <div class="bar" id="bar"><div id="fill"></div></div>
      <ul id="steps" class="hidden"></ul>
      <div class="foot hidden" id="foot"><span id="count"></span><span id="elapsed"></span></div>
      <p class="hint hidden" id="hint"></p>
      <div class="alert hidden" id="alert"><span id="alertmsg"></span><pre id="detail" class="hidden"></pre></div>
      <div class="actions hidden" id="actions"></div>
    </div>
  </main>
<script>
  const LABELS = { ok:'Listo', starting:'Iniciando', pending:'En espera' };
  const ACTIONS = {
    retry:        { text:'Reintentar', cls:'primary', fn:'retry' },
    start_docker: { text:'Iniciar Docker Desktop', cls:'', fn:'start_docker' },
    open_log:     { text:'Ver registro', cls:'link', fn:'open_log' },
  };
  const $ = (id) => document.getElementById(id);
  const call = (fn) => window.pywebview && window.pywebview.api[fn]();
  const fmt = (s) => s >= 60 ? `${Math.floor(s/60)} min ${s%60} s` : `${s} s`;
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

  window.render = function (s) {
    const isError = s.phase === 'error' || s.phase === 'docker_down';
    $('title').textContent = s.title || '';
    $('msg').textContent = isError ? '' : (s.message || '');
    $('msg').classList.toggle('hidden', isError);

    const steps = s.steps || [];
    $('steps').classList.toggle('hidden', !steps.length);
    $('steps').innerHTML = steps.map((st0) => {
      // En error nada sigue "iniciando": se congela como pendiente
      const st = isError && st0.status === 'starting' ? { ...st0, status: 'pending' } : st0;
      const ico = st.status === 'ok'
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#166534" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>'
        : st.status === 'starting' ? '<span class="spin"></span>' : '<span class="dot"></span>';
      return `<li class="${st.status}"><span class="ico">${ico}</span><span>${esc(st.label)}</span>
              <span class="port">${st.port ? ':' + st.port : ''}</span><span class="st">${LABELS[st.status] || ''}</span></li>`;
    }).join('');

    const done = steps.filter((x) => x.status === 'ok').length;
    const pct = s.phase === 'ready' ? 100 : steps.length ? Math.max(4, (done / steps.length) * 100) : (isError ? 0 : 4);
    $('fill').style.width = pct + '%';
    $('bar').classList.toggle('hidden', isError);

    const showFoot = steps.length && !isError;
    $('foot').classList.toggle('hidden', !showFoot);
    $('count').textContent = `${done} de ${steps.length} servicios listos`;
    $('elapsed').textContent = s.elapsed != null ? fmt(s.elapsed) : '';

    $('hint').textContent = s.hint || '';
    $('hint').classList.toggle('hidden', !s.hint);

    $('alert').classList.toggle('hidden', !isError);
    $('alertmsg').textContent = s.message || '';
    $('detail').textContent = s.detail || '';
    $('detail').classList.toggle('hidden', !s.detail);

    const acts = s.actions || [];
    $('actions').classList.toggle('hidden', !acts.length);
    $('actions').innerHTML = acts.map((a) => `<button class="${ACTIONS[a].cls}" data-fn="${ACTIONS[a].fn}">${ACTIONS[a].text}</button>`).join('');
    $('actions').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => call(b.dataset.fn)));
  };
</script>
</body></html>"""


# --------------------------------------------------------------------------- entrada


def acquire_single_instance() -> socket.socket | None:
    """Evita dos lanzadores simultáneos (ambos harían up/stop del mismo stack)."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind(("127.0.0.1", SINGLE_INSTANCE_PORT))
        sock.listen(1)
        return sock
    except OSError:
        sock.close()
        return None


def message_box(text: str) -> None:
    if os.name == "nt":
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, APP_NAME, 0x40)


def main() -> int:
    headless = "--check" in sys.argv
    log.info("==== Inicio (%s) exe=%s", "check" if headless else "ventana", sys.executable)

    lock = acquire_single_instance()
    if lock is None:
        log.info("Ya hay una instancia en ejecución")
        if not headless:
            message_box("ERP Pedidos ya está en ejecución.")
        return 1

    launcher = Launcher(headless=headless)
    if headless:
        launcher.bootstrap()
        log.info("Resultado --check: %s", "OK" if launcher.ready else "FALLÓ")
        return 0 if launcher.ready else 1

    import webview  # importación diferida: --check no requiere WebView2

    window = webview.create_window(
        APP_NAME, html=SPLASH_HTML, js_api=JsApi(launcher),
        width=1360, height=860, min_size=(1024, 700), background_color="#F8FAFC",
    )
    launcher.window = window
    window.events.loaded += lambda *_: launcher.loaded.set()

    try:
        webview.start(launcher.bootstrap)  # bloquea hasta que se cierra la ventana
    finally:
        log.info("Ventana cerrada")
        launcher.shutdown()
        lock.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
