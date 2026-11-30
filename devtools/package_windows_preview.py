"""Assemble a portable Windows x64 demo from the official embeddable Python runtime.
Run only on Windows CI. No production configuration is copied.
"""
from pathlib import Path
import io
import shutil
import subprocess
import sys
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "preview-dist" / "Ward-Tracker-Preview"
RUNTIME = OUT / "runtime"
APP = OUT / "app"
if sys.platform != "win32" or sys.maxsize <= 2**32:
    raise SystemExit("Windows x64 runner required.")
if OUT.exists():
    shutil.rmtree(OUT)
RUNTIME.mkdir(parents=True)
APP.mkdir()
version = ".".join(map(str, sys.version_info[:3]))
url = f"https://www.python.org/ftp/python/{version}/python-{version}-embed-amd64.zip"
with urllib.request.urlopen(url, timeout=90) as response:
    payload = response.read()
with zipfile.ZipFile(io.BytesIO(payload)) as archive:
    archive.extractall(RUNTIME)
# The embed runtime ignores the host environment and uses only its own paths.
pth = next(RUNTIME.glob("python*._pth"))
pth.write_text(pth.read_text(encoding="utf-8").replace("#import site", "import site") + "\nsite-packages\n", encoding="utf-8")
subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                "--target", str(RUNTIME / "site-packages"), "-r", str(ROOT / "requirements.txt"),
                "tzdata"], check=True)
# Explicit allowlist of application files. No .env, database dump, Git metadata or tests.
for source in ROOT.glob("*.py"):
    if not source.name.startswith("scripts_"):
        shutil.copy2(source, APP / source.name)
shutil.copytree(ROOT / "frontend", APP / "frontend", ignore=shutil.ignore_patterns("*.test.js"))
shutil.copytree(ROOT / "static", APP / "static")
(APP / "devtools").mkdir()
for name in ["local_server.py", "synthetic_data.py", "memory_db.py"]:
    shutil.copy2(ROOT / "devtools" / name, APP / "devtools" / name)
(OUT / "Start Preview.cmd").write_text(
    '@echo off\r\n'
    'setlocal\r\n'
    'cd /d "%~dp0"\r\n'
    'runtime\\python.exe launch_preview.py\r\n'
    'if errorlevel 1 pause\r\n', encoding="ascii", newline="")
(OUT / "launch_preview.py").write_text("""import os
import pathlib
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser

root = pathlib.Path(__file__).resolve().parent
app = root / "app"
# Restrict the server to a fresh loopback port. Never expose to the network.
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
env = os.environ.copy()
# The isolated server itself overwrites the DB and sign-in configuration.
for key in list(env):
    if key.upper().startswith(("MONGO", "SMARTSHEET", "RAILWAY", "VERCEL", "SERVICE_DELIVERY", "JWT_", "ADMIN_PIN", "COORDINATOR_LEADER")):
        env.pop(key, None)
env["WARD_TRACKER_LOCAL_PORT"] = str(port)
url = f"http://127.0.0.1:{port}/"
print("Starting Ward Tracker — synthetic preview only.")
process = subprocess.Popen([sys.executable, str(app / "devtools" / "local_server.py")], cwd=app, env=env)
try:
    for _ in range(90):
        if process.poll() is not None:
            raise RuntimeError("The preview server stopped during startup.")
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.headers.get("X-Ward-Tracker-Environment") == "local-synthetic":
                    break
        except OSError:
            pass
        time.sleep(0.5)
    else:
        raise RuntimeError("Could not start the local preview.")
    print("Open:", url)
    print("Close this window to stop the preview. All sample changes are temporary.")
    webbrowser.open(url)
    process.wait()
except KeyboardInterrupt:
    pass
finally:
    if process.poll() is None:
        process.terminate()
        process.wait(timeout=10)
""", encoding="utf-8")
(OUT / "READ ME.txt").write_text(
    "WARD TRACKER - PORTABLE WINDOWS PREVIEW\n\n"
    "Extract the entire ZIP to a folder. Double-click Start Preview.cmd.\n"
    "Your normal browser opens automatically. Keep the console window open.\n"
    "No Git, Python installation or administrator rights are required.\n\n"
    "Synthetic demo access:\n"
    "Councillor: Ayanda Zondi; service code: local-councillor-service-demo\n"
    "Coordinator: PIN 1111\n"
    "Leadership: PIN 2222; service code: local-kevin-service-demo\n"
    "PHO: select the Provincial Head Office button\n\n"
    "All data is fictional and held in memory. Closing the server resets changes.\n"
    "Do not send actual external fault reports from the demo.\n"
    "Geography is researched but awaits formal PHO approval.\n"
    "No production database connection. Windows x64 only.\n", encoding="utf-8")
print(OUT)
