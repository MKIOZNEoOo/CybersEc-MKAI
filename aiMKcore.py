from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import asyncio
import fcntl
import getpass
import json
import os
import pty
import shutil
import signal
import socket
import struct
import subprocess
import sys
import termios
import threading
import time
import urllib.error
import urllib.request
import webbrowser
import shlex
from typing import Dict, List, Optional

import websockets

DEFAULT_PORT = 3005
DEFAULT_WS_PORT = DEFAULT_PORT + 1
WEB_DIR = Path(__file__).resolve().parent / "web"
OLLAMA_HOST = "127.0.0.1"
OLLAMA_PORT = 11434
OLLAMA_URL = f"http://{OLLAMA_HOST}:{OLLAMA_PORT}"
PROJECT_DIR = Path(__file__).resolve().parent
TERMINAL_WS_PORT = DEFAULT_WS_PORT
TERMINAL_TIMEOUT = 120
OPENAI_DEFAULT_API_URL = "https://api.openai.com/v1"
ALLOW_UNSAFE_TERMINAL = True
SAFE_TERMINAL_COMMANDS = {
    "pwd",
    "ls",
    "whoami",
    "date",
    "uname",
    "uptime",
}
OPENAI_KEY_PATH = Path.home() / ".config" / "mkai" / "openai_key"
OPENAI_EXCLUDED_MODEL_SUBSTRINGS = (
    "audio",
    "embedding",
    "instruct",
    "moderation",
    "realtime",
    "speech",
    "transcribe",
    "tts",
    "whisper",
)


def get_openai_api_url() -> str:
    raw = (
        os.environ.get("OPENAI_API_URL")
        or os.environ.get("OPENAI_BASE_URL")
        or os.environ.get("OPENAI_API_BASE")
        or OPENAI_DEFAULT_API_URL
    )
    raw = raw.strip()
    if not raw:
        return OPENAI_DEFAULT_API_URL
    base = raw.rstrip("/")
    if not base.endswith("/v1"):
        base = f"{base}/v1"
    return base


def get_openai_truncation() -> str:
    value = (os.environ.get("OPENAI_TRUNCATION") or "auto").strip().lower()
    if value in {"auto", "disabled"}:
        return value
    return "auto"


def require_root() -> None:
    if os.name == "nt":
        try:
            import ctypes  # noqa: PLC0415

            is_admin = ctypes.windll.shell32.IsUserAnAdmin() != 0
        except Exception:
            is_admin = False
        if not is_admin:
            print("This server must be run with Administrator privileges.")
            sys.exit(1)
        return
    if hasattr(os, "geteuid") and os.geteuid() != 0:
        print("This server must be run as root. Re-run with sudo.")
        sys.exit(1)
TERMINAL_EMULATOR_ENV_KEYS = ("TERMINAL", "TERMINAL_EMULATOR", "XDG_TERMINAL")
TERMINAL_EMULATOR_CANDIDATES = [
    ("x-terminal-emulator", []),
    ("gnome-terminal", []),
    ("konsole", []),
    ("xfce4-terminal", []),
    ("mate-terminal", []),
    ("lxterminal", []),
    ("terminator", []),
    ("tilix", []),
    ("qterminal", []),
    ("xterm", []),
    ("alacritty", []),
    ("kitty", []),
    ("wezterm", ["start"]),
    ("exo-open", ["--launch", "TerminalEmulator"]),
]


def resolve_desktop_dir() -> Path:
    home = Path.home()
    desktop = home / "Desktop"
    if desktop.is_dir():
        return desktop
    return home


def build_terminal_command(binary: str, extra_args: List[str], command: Optional[str]) -> List[str]:
    if not command:
        return [binary, *extra_args]

    shell_command = f"{command}; exec bash"
    base = os.path.basename(binary)
    if base in {"gnome-terminal", "mate-terminal"}:
        return [binary, *extra_args, "--", "bash", "-lc", shell_command]
    if base == "terminator":
        return [binary, *extra_args, "-x", "bash", "-lc", shell_command]
    if base == "wezterm":
        return [binary, *extra_args, "--", "bash", "-lc", shell_command]
    if base == "exo-open":
        return [binary, *extra_args]
    return [binary, *extra_args, "-e", "bash", "-lc", shell_command]


def run_cmd(cmd: List[str]) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True)

def read_openai_key() -> Optional[str]:
    try:
        if not OPENAI_KEY_PATH.exists():
            return None
        key = OPENAI_KEY_PATH.read_text(encoding="utf-8").strip()
        return key or None
    except Exception:
        return None


def get_openai_key() -> Optional[str]:
    return os.environ.get("OPENAI_API_KEY") or read_openai_key()


def get_openai_key_source() -> tuple[Optional[str], str]:
    env_key = os.environ.get("OPENAI_API_KEY")
    if env_key:
        return env_key, "env"
    file_key = read_openai_key()
    if file_key:
        return file_key, "file"
    return None, ""


def write_openai_key(key: str) -> None:
    OPENAI_KEY_PATH.parent.mkdir(parents=True, exist_ok=True)
    OPENAI_KEY_PATH.write_text(key.strip(), encoding="utf-8")
    os.chmod(OPENAI_KEY_PATH, 0o600)


def clear_openai_key() -> None:
    try:
        if OPENAI_KEY_PATH.exists():
            OPENAI_KEY_PATH.unlink()
    except Exception:
        return


def build_openai_headers(api_key: Optional[str]) -> Dict[str, str]:
    if not api_key:
        return {}
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    org = os.environ.get("OPENAI_ORG") or os.environ.get("OPENAI_ORGANIZATION")
    project = os.environ.get("OPENAI_PROJECT")
    if org:
        headers["OpenAI-Organization"] = org
    if project:
        headers["OpenAI-Project"] = project
    return headers


def openai_headers() -> Dict[str, str]:
    return build_openai_headers(get_openai_key())


def openai_request(path: str, payload: Optional[dict] = None) -> dict:
    headers = openai_headers()
    if not headers:
        raise RuntimeError("Missing OPENAI_API_KEY")
    url = f"{get_openai_api_url()}{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    with urllib.request.urlopen(request, timeout=30) as response:
        body = response.read()
        return json.loads(body.decode("utf-8"))


def openai_request_with_key(path: str, api_key: str, payload: Optional[dict] = None) -> dict:
    headers = build_openai_headers(api_key)
    url = f"{get_openai_api_url()}{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    with urllib.request.urlopen(request, timeout=30) as response:
        body = response.read()
        return json.loads(body.decode("utf-8"))


def is_openai_text_model(model_id: str) -> bool:
    if not model_id:
        return False
    lower = model_id.lower()
    if not (lower.startswith("gpt-") or lower.startswith("o")):
        return False
    if any(token in lower for token in OPENAI_EXCLUDED_MODEL_SUBSTRINGS):
        return False
    return True


def openai_list_models() -> List[Dict[str, str]]:
    data = openai_request("/models")
    models = data.get("data", [])
    filtered = []
    for item in models:
        model_id = item.get("id")
        if not model_id:
            continue
        if is_openai_text_model(model_id):
            filtered.append({"id": model_id})
    filtered.sort(key=lambda x: x["id"])
    return filtered


def openai_extract_text(response: dict) -> str:
    output = response.get("output") or []
    parts: List[str] = []
    for item in output:
        content = item.get("content") or []
        for part in content:
            if "text" in part and isinstance(part["text"], str):
                parts.append(part["text"])
    if parts:
        return "".join(parts).strip()
    return response.get("output_text") or ""


def openai_extract_chat_text(response: dict) -> str:
    choices = response.get("choices") or []
    for choice in choices:
        message = choice.get("message") or {}
        content = message.get("content")
        if isinstance(content, str):
            return content.strip()
        if isinstance(content, list):
            parts: List[str] = []
            for part in content:
                if isinstance(part, dict):
                    text = part.get("text")
                    if isinstance(text, str):
                        parts.append(text)
            if parts:
                return "".join(parts).strip()
    return ""


def parse_openai_http_error(error: urllib.error.HTTPError) -> tuple[int, str]:
    body = error.read() if error.fp else b""
    message = ""
    if body:
        try:
            payload = json.loads(body.decode("utf-8"))
            message = payload.get("error", {}).get("message") or ""
        except Exception:
            message = body.decode("utf-8", errors="ignore").strip()
    if not message:
        message = f"HTTP {error.code}"
    return error.code, message


def should_fallback_to_chat(message: str) -> bool:
    if not message:
        return False
    lower = message.lower()
    triggers = (
        "chat/completions",
        "chat completions",
        "use the chat completions",
        "not supported for this endpoint",
        "not supported on the responses api",
        "responses api",
    )
    return any(trigger in lower for trigger in triggers)


def build_response_input(messages: List[Dict[str, str]]) -> List[Dict[str, object]]:
    items: List[Dict[str, object]] = []
    for message in messages:
        role = message.get("role") or "user"
        if role == "system":
            role = "developer"
        text = message.get("content") or ""
        content_type = "output_text" if role == "assistant" else "input_text"
        items.append(
            {
                "type": "message",
                "role": role,
                "content": [{"type": content_type, "text": text}],
            }
        )
    return items


def get_prompt_info() -> Dict[str, str]:
    try:
        user = getpass.getuser()
    except Exception:
        user = os.environ.get("USER") or "user"
    host = socket.gethostname().split(".")[0] or "host"
    cwd = resolve_desktop_dir().resolve()
    try:
        home = Path.home().resolve()
    except Exception:
        home = None
    cwd_display = str(cwd)
    if home:
        home_str = str(home)
        if cwd_display.startswith(home_str):
            suffix = cwd_display[len(home_str) :]
            if suffix == "":
                cwd_display = "~"
            else:
                cwd_display = f"~{suffix}"
    return {"user": user, "host": host, "cwd": cwd_display}


def docker_cli_available() -> bool:
    return shutil.which("docker") is not None


def docker_running() -> bool:
    result = run_cmd(["docker", "info"])
    return result.returncode == 0


def try_start_docker() -> bool:
    if shutil.which("systemctl"):
        run_cmd(["systemctl", "start", "docker"])
        run_cmd(["systemctl", "enable", "docker"])
    if shutil.which("service"):
        run_cmd(["service", "docker", "start"])
    return docker_running()


def ollama_api_available(timeout: int = 2) -> bool:
    try:
        with urllib.request.urlopen(f"{OLLAMA_URL}/api/version", timeout=timeout) as response:
            return response.status == 200
    except Exception:
        return False


def wait_for_ollama(timeout: int = 30) -> bool:
    start = time.time()
    while time.time() - start < timeout:
        if ollama_api_available(timeout=2):
            return True
        time.sleep(1)
    return False


def container_running(name: str) -> bool:
    result = run_cmd(["docker", "ps", "--filter", f"name={name}", "--format", "{{.Names}}"])
    return name in result.stdout.splitlines()


def container_exists(name: str) -> bool:
    result = run_cmd(["docker", "ps", "-a", "--filter", f"name={name}", "--format", "{{.Names}}"])
    return name in result.stdout.splitlines()

def stop_ollama_container() -> None:
    if not docker_cli_available():
        return
    if not docker_running():
        return
    if container_running("ollama"):
        run_cmd(["docker", "stop", "ollama"])


def resolve_shell() -> str:
    shell = os.environ.get("SHELL")
    if shell and shutil.which(shell):
        return shell
    if shutil.which("/bin/bash"):
        return "/bin/bash"
    return "/bin/sh"


def build_shell_command(shell: str) -> list[str]:
    base = os.path.basename(shell)
    interactive_shells = {"bash", "zsh", "fish", "ksh", "sh", "dash"}
    if base in interactive_shells:
        if base == "bash":
            return [shell, "--noprofile", "--norc", "-i"]
        if base == "zsh":
            return [shell, "-f", "-i"]
        return [shell, "-i"]
    return [shell]


def build_prompt_env(shell_base: str) -> dict[str, str]:
    if shell_base == "zsh":
        prompt = "%F{white}┌──(%F{blue}%n㉿%m%f%F{white})-[%F{white}%~%f%F{white}]\n%F{cyan}└─$%f "
        return {"PROMPT": prompt, "PS1": prompt}
    prompt = (
        "\\[\\e[0;37m\\]┌──(\\[\\e[1;34m\\]\\u㉿\\h\\[\\e[0;37m\\])"
        "-[\\[\\e[1;37m\\]\\w\\[\\e[0;37m\\]]\\n\\[\\e[1;36m\\]└─$\\[\\e[0m\\] "
    )
    return {"PS1": prompt}


def set_pty_winsize(fd: int, cols: int, rows: int) -> None:
    if cols <= 0 or rows <= 0:
        return
    packed = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, packed)


def spawn_terminal_pty() -> tuple[int, subprocess.Popen]:
    master_fd, slave_fd = pty.openpty()
    env = os.environ.copy()
    env.setdefault("TERM", "xterm-256color")
    env.setdefault("COLORTERM", "truecolor")
    shell = resolve_shell()
    command = build_shell_command(shell)
    env.update(build_prompt_env(os.path.basename(shell)))
    process = subprocess.Popen(
        command,
        stdin=slave_fd,
        stdout=slave_fd,
        stderr=slave_fd,
        cwd=str(resolve_desktop_dir()),
        env=env,
        start_new_session=True,
    )
    os.close(slave_fd)
    flags = fcntl.fcntl(master_fd, fcntl.F_GETFL)
    fcntl.fcntl(master_fd, fcntl.F_SETFL, flags | os.O_NONBLOCK)
    return master_fd, process


def run_shell_command(command: str, timeout: int = TERMINAL_TIMEOUT) -> subprocess.CompletedProcess:
    shell = resolve_shell()
    base = os.path.basename(shell)
    cwd = str(resolve_desktop_dir())
    if base in {"bash", "zsh", "ksh", "sh", "dash", "fish"}:
        return subprocess.run(
            [shell, "-lc", command],
            capture_output=True,
            text=True,
            cwd=cwd,
            timeout=timeout,
        )
    return subprocess.run(
        command,
        capture_output=True,
        text=True,
        shell=True,
        executable=shell,
        cwd=cwd,
        timeout=timeout,
    )


def terminate_process(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except Exception:
        try:
            process.terminate()
        except Exception:
            return


def open_system_terminal(command: Optional[str] = None) -> tuple[bool, str]:
    if not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        return False, "No GUI display detected. Run the server in a desktop session."

    cwd = resolve_desktop_dir()
    normalized = (command or "").strip() or None
    last_error = ""
    for key in TERMINAL_EMULATOR_ENV_KEYS:
        value = os.environ.get(key)
        if not value:
            continue
        try:
            tokens = shlex.split(value)
        except ValueError as exc:
            last_error = f"{key} is invalid: {exc}"
            continue
        if not tokens:
            continue
        path = shutil.which(tokens[0])
        if not path:
            last_error = f"{key} points to missing binary: {tokens[0]}"
            continue
        try:
            launch = build_terminal_command(path, tokens[1:], normalized)
            subprocess.Popen(launch, cwd=str(cwd), start_new_session=True)
            return True, f"Opened {tokens[0]}."
        except Exception as exc:
            last_error = f"{tokens[0]} failed: {exc}"

    for binary, extra_args in TERMINAL_EMULATOR_CANDIDATES:
        path = shutil.which(binary)
        if not path:
            continue
        try:
            launch = build_terminal_command(path, extra_args, normalized)
            process = subprocess.Popen(
                launch,
                cwd=str(cwd),
                start_new_session=True,
            )
            time.sleep(0.2)
            exit_code = process.poll()
            if exit_code not in (None, 0):
                last_error = f"{binary} exited with code {exit_code}"
                continue
            return True, f"Opened {binary}."
        except Exception as exc:
            last_error = f"{binary} failed: {exc}"

    if last_error:
        return False, last_error
    return False, "No supported terminal emulator found."


async def terminal_ws_handler(websocket) -> None:
    master_fd, process = spawn_terminal_pty()
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[Optional[bytes]] = asyncio.Queue()

    def on_pty_readable() -> None:
        try:
            data = os.read(master_fd, 4096)
        except OSError:
            data = b""
        if not data:
            loop.remove_reader(master_fd)
            queue.put_nowait(None)
            return
        queue.put_nowait(data)

    loop.add_reader(master_fd, on_pty_readable)

    async def send_loop() -> None:
        while True:
            chunk = await queue.get()
            if chunk is None:
                break
            try:
                await websocket.send(chunk)
            except Exception:
                break

    send_task = asyncio.create_task(send_loop())

    try:
        async for message in websocket:
            if isinstance(message, bytes):
                data = message
                if data:
                    os.write(master_fd, data)
                continue
            payload = None
            try:
                payload = json.loads(message)
            except json.JSONDecodeError:
                payload = {"type": "input", "data": message}
            if payload.get("type") == "resize":
                cols = int(payload.get("cols") or 0)
                rows = int(payload.get("rows") or 0)
                set_pty_winsize(master_fd, cols, rows)
                continue
            data = payload.get("data") or ""
            if data:
                os.write(master_fd, data.encode("utf-8", errors="ignore"))
    finally:
        loop.remove_reader(master_fd)
        try:
            os.close(master_fd)
        except Exception:
            pass
        terminate_process(process)
        send_task.cancel()


def start_terminal_ws_server(host: str, port: int) -> threading.Thread:
    def _run() -> None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        async def _start_server():
            return await websockets.serve(terminal_ws_handler, host, port, max_size=2**20)

        server = loop.run_until_complete(_start_server())
        loop.run_forever()

    thread = threading.Thread(target=_run, daemon=True)
    thread.start()
    return thread


def ensure_docker_running() -> bool:
    if not docker_cli_available():
        print("Docker CLI not found. Install Docker to use the Ollama container.")
        return False

    if docker_running():
        return True

    print("Docker is not running. Attempting to start it now...")
    if try_start_docker():
        print("Docker started successfully.")
        return True

    print("Docker could not be started automatically. Please start Docker manually.")
    return False


def ensure_ollama_container() -> bool:
    if ollama_api_available():
        print("Ollama API already reachable.")
        return True

    if not ensure_docker_running():
        return False

    if container_running("ollama"):
        print("Ollama container is running. Waiting for API...")
        return wait_for_ollama()

    if container_exists("ollama"):
        print("Starting existing Ollama container...")
        run_cmd(["docker", "start", "ollama"])
        return wait_for_ollama()

    print("Creating a new Ollama container...")
    run_cmd(
        [
            "docker",
            "run",
            "-d",
            "--name",
            "ollama",
            "-p",
            f"{OLLAMA_PORT}:{OLLAMA_PORT}",
            "-v",
            "ollama:/root/.ollama",
            "--restart",
            "unless-stopped",
            "ollama/ollama",
        ]
    )
    return wait_for_ollama()


class WebHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_DIR), **kwargs)

    def log_message(self, fmt, *args):
        # Keep server output clean while still showing startup info.
        pass

    def _send_json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            return

    def _proxy_ollama(self, method: str, path: str, payload: Optional[Dict] = None) -> None:
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        request = urllib.request.Request(
            f"{OLLAMA_URL}{path}",
            data=data,
            headers={"Content-Type": "application/json"},
            method=method,
        )
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                body = response.read()
                self.send_response(response.status)
                self.send_header("Content-Type", response.headers.get("Content-Type", "application/json"))
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                try:
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    return
        except urllib.error.HTTPError as error:
            error_body = error.read() if error.fp else b""
            self.send_response(error.code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(error_body)))
            self.end_headers()
            try:
                self.wfile.write(error_body)
            except (BrokenPipeError, ConnectionResetError):
                return
        except Exception as exc:
            self._send_json(503, {"error": f"Ollama unavailable: {exc}"})

    def _read_json_body(self) -> Optional[Dict]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return None
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            return None

    def _shutdown_server(self) -> None:
        def _stop():
            time.sleep(0.2)
            self.server.shutdown()

        threading.Thread(target=_stop, daemon=True).start()

    def do_GET(self):
        if self.path == "/api/ollama/health":
            self._proxy_ollama("GET", "/api/version")
            return
        if self.path == "/api/ollama/tags":
            self._proxy_ollama("GET", "/api/tags")
            return
        if self.path == "/api/openai/models":
            try:
                models = openai_list_models()
            except RuntimeError as exc:
                self._send_json(403, {"error": str(exc)})
                return
            except Exception as exc:
                self._send_json(502, {"error": f"OpenAI model fetch failed: {exc}"})
                return
            self._send_json(200, {"models": models})
            return
        if self.path == "/api/openai/key":
            key, source = get_openai_key_source()
            if not key:
                self._send_json(200, {"present": False})
                return
            if source == "env":
                hint = "env"
            else:
                hint = f"...{key[-4:]}" if len(key) >= 4 else "saved"
            self._send_json(200, {"present": True, "hint": hint, "source": source})
            return
        if self.path == "/api/terminal/prompt":
            self._send_json(200, {"prompt": get_prompt_info()})
            return
        try:
            super().do_GET()
        except (BrokenPipeError, ConnectionResetError):
            return

    def do_POST(self):
        if self.path == "/api/exit":
            self._send_json(200, {"status": "shutting_down"})
            threading.Thread(target=stop_ollama_container, daemon=True).start()
            self._shutdown_server()
            return
        if self.path == "/api/terminal/open":
            payload = self._read_json_body()
            command = None
            if isinstance(payload, dict):
                command = payload.get("command")
            ok, message = open_system_terminal(command)
            status = 200 if ok else 500
            self._send_json(status, {"status": "ok" if ok else "error", "message": message})
            return
        if self.path == "/api/openai/key/test":
            payload = self._read_json_body()
            key = ""
            if isinstance(payload, dict):
                key = str(payload.get("key") or "").strip()
            if not key:
                self._send_json(400, {"ok": False, "error": "Key is required."})
                return
            try:
                openai_request_with_key("/models", key)
                self._send_json(200, {"ok": True})
            except urllib.error.HTTPError as error:
                status, message = parse_openai_http_error(error)
                self._send_json(200, {"ok": False, "status": status, "error": message})
            except Exception as exc:
                self._send_json(200, {"ok": False, "error": str(exc)})
            return
        if self.path == "/api/openai/key":
            payload = self._read_json_body()
            key = ""
            if isinstance(payload, dict):
                key = str(payload.get("key") or "").strip()
            if not key:
                clear_openai_key()
                self._send_json(200, {"ok": True})
                return
            try:
                openai_request_with_key("/models", key)
            except urllib.error.HTTPError as error:
                status, message = parse_openai_http_error(error)
                self._send_json(200, {"ok": False, "status": status, "error": message})
                return
            except Exception as exc:
                self._send_json(200, {"ok": False, "error": str(exc)})
                return
            write_openai_key(key)
            self._send_json(200, {"ok": True})
            return
        if self.path == "/api/openai/chat":
            payload = self._read_json_body()
            if payload is None:
                self._send_json(400, {"error": "Invalid JSON payload."})
                return
            model = str(payload.get("model") or "").strip()
            messages = payload.get("messages") or []
            key = get_openai_key()
            if not key:
                self._send_json(403, {"error": "Missing OPENAI_API_KEY."})
                return
            if not model:
                self._send_json(400, {"error": "Model is required."})
                return
            try:
                response = openai_request_with_key(
                    "/responses",
                    key,
                    {
                        "model": model,
                        "input": build_response_input(messages),
                        "truncation": get_openai_truncation(),
                    },
                )
                text = openai_extract_text(response) or "(no response)"
                self._send_json(200, {"message": {"content": text}})
            except urllib.error.HTTPError as error:
                status, message = parse_openai_http_error(error)
                if should_fallback_to_chat(message):
                    try:
                        chat_response = openai_request_with_key(
                            "/chat/completions",
                            key,
                            {
                                "model": model,
                                "messages": messages,
                            },
                        )
                        chat_text = openai_extract_chat_text(chat_response) or "(no response)"
                        self._send_json(
                            200,
                            {"message": {"content": chat_text}, "fallback": "chat_completions"},
                        )
                        return
                    except urllib.error.HTTPError as chat_error:
                        chat_status, chat_message = parse_openai_http_error(chat_error)
                        self._send_json(502, {"error": f"OpenAI error HTTP {chat_status}: {chat_message}"})
                        return
                    except Exception as exc:
                        self._send_json(502, {"error": f"OpenAI request failed: {exc}"})
                        return
                self._send_json(502, {"error": f"OpenAI error HTTP {status}: {message}"})
            except Exception as exc:
                self._send_json(502, {"error": f"OpenAI request failed: {exc}"})
            return
        if self.path == "/api/terminal":
            payload = self._read_json_body()
            if payload is None:
                self._send_json(400, {"error": "Invalid JSON payload."})
                return
            command = (payload.get("command") or "").strip()
            if not command:
                self._send_json(400, {"error": "Command is required."})
                return
            try:
                if ALLOW_UNSAFE_TERMINAL:
                    result = run_shell_command(command, timeout=TERMINAL_TIMEOUT)
                else:
                    tokens = shlex.split(command)
                    if not tokens:
                        self._send_json(400, {"error": "Command is required."})
                        return
                    if tokens[0] not in SAFE_TERMINAL_COMMANDS:
                        self._send_json(
                            403,
                            {
                                "error": (
                                    "Command not allowed. Update SAFE_TERMINAL_COMMANDS or set "
                                    "ALLOW_UNSAFE_TERMINAL = True to permit more."
                                )
                            },
                        )
                        return
                    result = subprocess.run(
                        tokens,
                        capture_output=True,
                        text=True,
                        shell=False,
                        cwd=str(resolve_desktop_dir()),
                        timeout=TERMINAL_TIMEOUT,
                    )
            except subprocess.TimeoutExpired:
                self._send_json(408, {"error": "Command timed out.", "prompt": get_prompt_info()})
                return
            self._send_json(
                200,
                {
                    "stdout": result.stdout,
                    "stderr": result.stderr,
                    "code": result.returncode,
                    "prompt": get_prompt_info(),
                },
            )
            return
        if self.path == "/api/ollama":
            payload = self._read_json_body()
            if payload is None:
                self._send_json(400, {"error": "Invalid JSON payload."})
                return

            messages = payload.get("messages") or []
            system_prompt = payload.get("system")
            if system_prompt:
                messages = [{"role": "system", "content": system_prompt}] + messages

            ollama_payload = {
                "model": payload.get("model", "llama3.1"),
                "messages": messages,
                "stream": False,
            }
            if payload.get("options"):
                ollama_payload["options"] = payload["options"]

            self._proxy_ollama("POST", "/api/chat", ollama_payload)
            return

        super().do_POST()


def run_server(port: int, open_browser: bool) -> None:
    server_address = ("127.0.0.1", port)
    httpd = ThreadingHTTPServer(server_address, WebHandler)
    url = f"http://localhost:{port}"
    print(f"Serving {WEB_DIR} at {url}")
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server.")
    finally:
        httpd.server_close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Run local web server for the UI.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="Port to bind (default 3005)")
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Disable automatically opening the UI in a browser.",
    )
    parser.add_argument(
        "--ws-port",
        type=int,
        default=0,
        help="WebSocket port for the terminal (default: --port + 1)",
    )
    args = parser.parse_args()
    require_root()
    print("Checking Docker and Ollama status...")
    if ensure_ollama_container():
        print(f"Ollama is ready at {OLLAMA_URL}.")
    else:
        print("Ollama is not ready. The UI will load but responses may fail.")
    ws_port = args.ws_port or (args.port + 1)
    if ws_port == args.port:
        ws_port = args.port + 1
    if ws_port > 65535:
        ws_port = DEFAULT_WS_PORT
    start_terminal_ws_server("127.0.0.1", ws_port)
    print(f"Terminal WebSocket running at ws://localhost:{ws_port}/terminal")
    run_server(args.port, open_browser=not args.no_browser)


if __name__ == "__main__":
    main()
