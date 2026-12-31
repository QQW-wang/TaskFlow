"""Disposable 3.11 script installation. No process can bind a LAN interface here."""
import builtins
from contextlib import redirect_stdout
import hashlib
from ipaddress import ip_network
from pathlib import Path
import shutil
import sys
import threading
import time
from types import SimpleNamespace
from zipfile import ZipFile

source = Path(sys.argv[1])
if hashlib.sha256(source.read_bytes()).hexdigest() != "80891cc675f02ce05435d41fe0ee4261b12a4b3cbaeeb7eebaeb00d9c2bfda3b":
    raise ValueError("Need the verified local 3.11 checkpoint")
root = Path.cwd()
if root.name != "script-311" or any(root.iterdir()):
    raise ValueError("A new fixture directory is required")
with ZipFile(source) as z:
    for name in z.namelist():
        if name.startswith(("app/", "alembic/")) or name in ("alembic.ini", "run_local.py"):
            z.extract(name, root)
shutil.copytree(sys.argv[2], root / "frontend/dist")
sys.path.insert(0, str(root))
import run_local

# Keep the original script's .local preparation, migrations, TLS and account APIs.
# Replace only the network adapter, interactive prompt and test server lifecycle.
def gateway(folder):
    from app import mobile
    mobile.socket = SimpleNamespace(gethostname=lambda: "localhost",
                                    gethostbyname_ex=lambda _: ("", [], ["127.0.0.1"]))
    mobile.ip_network = lambda _: ip_network("127.0.0.0/8")
    builtins.input = lambda _: ""
    mobile.start_gateway(folder)


def run(target, host, port):
    assert host == "127.0.0.1"
    gateway(root / ".local")
    uvicorn = run_local.uvicorn
    server = uvicorn.Server(uvicorn.Config(target, host=host, port=0, access_log=False))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(400):
        if server.started:
            break
        if not thread.is_alive():
            raise RuntimeError("script exited")
        time.sleep(.05)
    port = server.servers[0].sockets[0].getsockname()[1]
    print("http://127.0.0.1:" + str(port), file=sys.__stdout__, flush=True)
    sys.stdin.readline()
    server.should_exit = True
    thread.join(8)


sys.argv = ["run_local.py"]
run_local.uvicorn.run = run
with redirect_stdout(sys.stderr):
    run_local.main()
