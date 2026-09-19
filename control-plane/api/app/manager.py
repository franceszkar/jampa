from __future__ import annotations

import json
import os
import signal
import subprocess
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import psutil

ROOT = Path(__file__).resolve().parents[3]
CONTROL_DATA = ROOT / "control-plane" / "data"
TTS_MODELS = (
    {"id": "thonburian", "name": "Thonburian TTS"},
    {"id": "omnivoice", "name": "OmniVoice"},
)


@dataclass(frozen=True)
class ServiceDefinition:
    name: str
    command: tuple[str, ...]
    cwd: Path
    health_url: str


def _python_for(service: str, environment: str = ".venv") -> str:
    windows = ROOT / "services" / service / environment / "Scripts" / "python.exe"
    unix = ROOT / "services" / service / environment / "bin" / "python"
    return str(windows if os.name == "nt" else unix)


def _tts_python(environment: str) -> str:
    root = ROOT / "services" / "tts-service" / environment
    candidate = root / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    return str(candidate)


def _cuda_runtime_directory() -> Path | None:
    """Return a bundled CUDA DLL directory usable by CTranslate2 on Windows."""
    if os.name != "nt":
        return None
    candidates = (
        ROOT / "services" / "agent-service" / ".venv" / "Lib" / "site-packages" / "torch" / "lib",
        ROOT / "services" / "tts-service" / ".venv" / "Lib" / "site-packages" / "torch" / "lib",
        ROOT / "services" / "tts-service" / ".venv-omnivoice" / "Lib" / "site-packages" / "torch" / "lib",
    )
    return next((path for path in candidates if (path / "cublas64_12.dll").is_file()), None)


class TtsModelStore:
    def __init__(self):
        self.path = CONTROL_DATA / "settings.json"
        self.lock = threading.Lock()

    def get(self) -> str:
        try:
            value = json.loads(self.path.read_text(encoding="utf-8")).get("ttsModel", "thonburian")
            return value if value in {model["id"] for model in TTS_MODELS} else "thonburian"
        except (OSError, ValueError):
            return "thonburian"

    def set(self, model: str) -> None:
        if model not in {item["id"] for item in TTS_MODELS}:
            raise ValueError("Unsupported TTS model")
        with self.lock:
            CONTROL_DATA.mkdir(parents=True, exist_ok=True)
            temporary = self.path.with_suffix(".tmp")
            temporary.write_text(json.dumps({"ttsModel": model}, indent=2), encoding="utf-8")
            temporary.replace(self.path)


tts_model_store = TtsModelStore()


SERVICES = {
    "discord-gateway": ServiceDefinition(
        "discord-gateway", ("node", "src/index.js"),
        ROOT / "services" / "discord-gateway", os.getenv("DISCORD_GATEWAY_HEALTH_URL", "http://127.0.0.1:8010/health")),
    "tts-service": ServiceDefinition(
        "tts-service", (_python_for("tts-service"), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"),
        ROOT / "services" / "tts-service", os.getenv("TTS_HEALTH_URL", "http://127.0.0.1:8000/health")),
    "stt-service": ServiceDefinition(
        "stt-service", (_python_for("stt-service"), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8020"),
        ROOT / "services" / "stt-service", os.getenv("STT_HEALTH_URL", "http://127.0.0.1:8020/health")),
    "agent-service": ServiceDefinition(
        "agent-service", (_python_for("agent-service"), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8030"),
        ROOT / "services" / "agent-service", os.getenv("AGENT_HEALTH_URL", "http://127.0.0.1:8030/health")),
}


class ServiceManager(Protocol):
    def start(self, name: str) -> None: ...
    def stop(self, name: str) -> None: ...
    def restart(self, name: str) -> None: ...
    def status(self, name: str) -> dict: ...
    def logs(self, name: str) -> list[str]: ...


def _health(url: str) -> dict | None:
    try:
        with urllib.request.urlopen(url, timeout=1.5) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        # FastAPI intentionally returns 503 while loading or after a model-load
        # failure. The JSON body still contains the lifecycle state we need.
        try:
            return json.load(exc)
        except (OSError, ValueError):
            return None
    except (OSError, ValueError):
        return None


def _service_state(health: dict | None, running: bool) -> str:
    if health:
        return {"ready": "healthy", "loading": "starting", "error": "unhealthy"}.get(
            health.get("status"), health.get("status", "starting")
        )
    return "starting" if running else "stopped"


class ProcessServiceManager:
    """Own child processes started by this control-plane instance."""

    def __init__(self):
        self.processes: dict[str, subprocess.Popen] = {}
        self.output = {name: deque(maxlen=200) for name in SERVICES}

    def _definition(self, name: str) -> ServiceDefinition:
        if name not in SERVICES:
            raise KeyError(name)
        if name == "tts-service":
            model = tts_model_store.get()
            environment = ".venv-omnivoice" if model == "omnivoice" else ".venv"
            return ServiceDefinition(
                name,
                (_tts_python(environment), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"),
                SERVICES[name].cwd,
                SERVICES[name].health_url,
            )
        return SERVICES[name]

    def tts_models(self) -> dict:
        status = self.status("tts-service")
        return {"models": list(TTS_MODELS), "selectedModel": tts_model_store.get(),
                "editable": status["state"] == "stopped" and not status["processRunning"]}

    def select_tts_model(self, model: str) -> dict:
        status = self.status("tts-service")
        if status["state"] != "stopped" or status["processRunning"]:
            raise RuntimeError("Stop the TTS process completely before changing models")
        tts_model_store.set(model)
        return self.tts_models()

    def _external_process(self, name: str, health: dict | None = None):
        """Find a JAMPA process listening on the service health port.

        A matching port alone is not enough: both cwd and command line are validated
        before lifecycle control is allowed.
        """
        try:
            port = urlparse(self._definition(name).health_url).port
            connection = next((item for item in psutil.net_connections(kind="tcp")
                               if item.status == psutil.CONN_LISTEN and item.laddr.port == port and item.pid), None)
            if not connection:
                return None
            process = psutil.Process(connection.pid)
            try:
                cwd = Path(process.cwd()).resolve()
                command = " ".join(process.cmdline()).lower()
                expected = "src/index.js" if name == "discord-gateway" else "uvicorn"
                if not cwd.is_relative_to(ROOT.resolve()) or expected not in command:
                    return None
            except psutil.AccessDenied:
                # An elevated orphan cannot expose cwd/cmdline to a normal control
                # process. Require all remaining independent signals to match.
                health = health or _health(self._definition(name).health_url)
                expected_executable = "node" if name == "discord-gateway" else "python"
                if health is None or health.get("service") != name or expected_executable not in process.name().lower():
                    return None
            return process
        except (psutil.AccessDenied, psutil.NoSuchProcess, OSError, StopIteration):
            return None

    def start(self, name: str) -> None:
        definition = self._definition(name)
        current = self.processes.get(name)
        if current and current.poll() is None:
            return
        if _health(definition.health_url) is not None:
            return
        if name == "tts-service" and not Path(definition.command[0]).is_file():
            model = tts_model_store.get()
            script = "scripts/setup-omnivoice.sh" if model == "omnivoice" else "scripts/setup-native.sh"
            raise RuntimeError(f"Python environment for {model} is missing. Run: bash {script}")
        if name in {"stt-service", "agent-service"} and not Path(definition.command[0]).is_file():
            raise RuntimeError("AI service environment is missing. Run: bash scripts/setup-ai.sh")
        environment = os.environ.copy()
        if name == "tts-service":
            environment["TTS_MODEL"] = tts_model_store.get()
        if name == "stt-service":
            cuda_runtime = _cuda_runtime_directory()
            if cuda_runtime:
                environment["PATH"] = f"{cuda_runtime}{os.pathsep}{environment.get('PATH', '')}"
        process = subprocess.Popen(
            definition.command, cwd=definition.cwd, env=environment,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            encoding="utf-8", errors="replace",
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0,
        )
        self.processes[name] = process
        threading.Thread(target=self._collect, args=(name, process), daemon=True).start()
        if name == "tts-service":
            threading.Thread(
                target=self._watch_tts_startup, args=(process, definition), daemon=True
            ).start()

    def _watch_tts_startup(self, process: subprocess.Popen, definition: ServiceDefinition) -> None:
        model = tts_model_store.get()
        default_timeout = 1800 if model == "omnivoice" else 600
        timeout_seconds = float(os.getenv("TTS_START_TIMEOUT_SECONDS", default_timeout))
        deadline = time.monotonic() + timeout_seconds
        while process.poll() is None and self.processes.get("tts-service") is process:
            health = _health(definition.health_url)
            if health and health.get("status") == "ready":
                return
            if health and health.get("status") == "error":
                self.output["tts-service"].append(
                    f"Model startup failed: {health.get('error') or 'unknown error'}; stopping process"
                )
                self.stop("tts-service")
                return
            if time.monotonic() >= deadline:
                self.output["tts-service"].append(
                    f"Model startup exceeded {timeout_seconds:g} seconds; stopping process"
                )
                self.stop("tts-service")
                return
            time.sleep(1)

    def _collect(self, name: str, process: subprocess.Popen) -> None:
        if process.stdout:
            for line in process.stdout:
                self.output[name].append(line.rstrip())

    def stop(self, name: str) -> None:
        self._definition(name)
        process = self.processes.get(name)
        if process and process.poll() is None:
            if os.name == "nt":
                process.send_signal(signal.CTRL_BREAK_EVENT)
            else:
                process.terminate()
            try:
                process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            return

        external = self._external_process(name)
        if not external:
            return
        try:
            children = external.children(recursive=True)
            external.terminate()
            _, alive = psutil.wait_procs([external], timeout=15)
            for remaining in alive:
                remaining.kill()
            for child in children:
                if child.is_running():
                    child.terminate()
            _, alive_children = psutil.wait_procs(children, timeout=5)
            for child in alive_children:
                child.kill()
        except (psutil.AccessDenied, psutil.NoSuchProcess) as exc:
            raise RuntimeError(f"Cannot stop external {name}: {exc}") from exc

    def restart(self, name: str) -> None:
        self.stop(name)
        self.start(name)

    def status(self, name: str) -> dict:
        definition = self._definition(name)
        process = self.processes.get(name)
        owned_running = bool(process and process.poll() is None)
        health = _health(definition.health_url)
        state = _service_state(health, owned_running)
        external = self._external_process(name, health) if health and not owned_running else None
        resources = None
        observed_pid = process.pid if owned_running else external.pid if external else None
        if observed_pid:
            try:
                observed = psutil.Process(observed_pid)
                resources = {"cpuPercent": observed.cpu_percent(), "memoryBytes": observed.memory_info().rss}
            except (psutil.AccessDenied, psutil.NoSuchProcess, OSError):
                pass
        return {"name": name, "state": state, "pid": observed_pid,
                "processRunning": owned_running or health is not None,
                "managedByThisInstance": owned_running, "canControlExternal": external is not None,
                "health": health, "resources": resources,
                **({"selectedModel": tts_model_store.get(), "activeModel": health.get("model") if health else None}
                   if name == "tts-service" else {})}

    def logs(self, name: str) -> list[str]:
        self._definition(name)
        return list(self.output[name])


class DockerComposeManager:
    """Host-side adapter; the browser never receives Docker access."""

    def _run(self, *arguments: str) -> subprocess.CompletedProcess:
        return subprocess.run(("docker", "compose", *arguments), cwd=ROOT, check=True,
                              capture_output=True, text=True, timeout=60)

    def start(self, name: str) -> None:
        self._run("up", "-d", name)

    def stop(self, name: str) -> None:
        self._run("stop", name)

    def restart(self, name: str) -> None:
        self._run("restart", name)

    def status(self, name: str) -> dict:
        definition = SERVICES[name]
        result = self._run("ps", "--status", "running", "--services")
        running = name in result.stdout.splitlines()
        health = _health(definition.health_url)
        return {"name": name, "state": _service_state(health, running),
                "processRunning": running, "managedByThisInstance": True, "health": health}

    def logs(self, name: str) -> list[str]:
        return self._run("logs", "--tail", "200", "--no-color", name).stdout.splitlines()


class ObserveOnlyManager:
    """Container-safe health view that has no host process or Docker privileges."""

    def start(self, name: str) -> None:
        raise RuntimeError("Lifecycle actions require the host-side control plane")

    stop = start
    restart = start

    def status(self, name: str) -> dict:
        health = _health(SERVICES[name].health_url)
        return {"name": name, "state": _service_state(health, False),
                "processRunning": health is not None, "managedByThisInstance": False,
                "health": health, "resources": None}

    def logs(self, name: str) -> list[str]:
        return ["Logs are available through `docker compose logs`. Run the control plane on the host for captured logs."]
