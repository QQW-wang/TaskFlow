"""Make a per-user Windows x64 installer from immutable local build inputs."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
os.chdir(root)
sys.path.insert(0, str(root))
from app import __version__

tmp = root / ".tmp"
work = Path(tempfile.mkdtemp(prefix="win-", dir=tmp))
payload = work / "program"
runtime = payload / "python"
source = root / "windows"
output = root / "dist" / ("TaskFlow-" + __version__ + "-RC1-Setup.exe")
compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def prepare():
    embedded = tmp / "python-3.13.12-embed-amd64.zip"
    if digest(embedded) != "76f238f606250c87c6beac75dccd35ee99070a13490555936abb6cb64ecce3d0":
        raise ValueError("unexpected Python archive")
    with ZipFile(embedded) as z:
        z.extractall(runtime)
    (runtime / "python313._pth").write_text("python313.zip\n.\npackages\n..\n", encoding="ascii")
    expected = {line.split("sha256:")[1] for line in (source / "wheels.txt").read_text().splitlines()}
    for path in sorted((tmp / "windows-wheels").glob("*.whl")):
        expected.remove(digest(path))
        with ZipFile(path) as z:
            for entry in z.namelist():
                if ".data/" in entry:
                    if ".data/headers/" not in entry:
                        raise ValueError(entry)
                    continue
                z.extract(entry, runtime / "packages")
    if expected:
        raise ValueError("missing wheels")
    for folder in ("app", "alembic"):
        for file in (root / folder).rglob("*.py"):
            target = payload / file.relative_to(root)
            target.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(file, target)
    shutil.copyfile("alembic.ini", payload / "alembic.ini")
    shutil.copyfile(source / "desktop.py", payload / "desktop.py")
    shutil.copyfile(source / "legacy.py", payload / "legacy.py")
    for file in Path("frontend/dist").rglob("*"):
        if file.is_file() and file.suffix in {".css", ".js", ".html", ".svg"}:
            target = payload / file
            target.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(file, target)
    assert (payload / "frontend/dist/index.html").is_file()
    for name in ("vue", "@lucide/vue", "qrcode.vue", "@vue/runtime-core", "@vue/runtime-dom",
                 "@vue/reactivity", "@vue/shared"):
        license_path = Path("frontend/node_modules") / name / "LICENSE"
        shutil.copyfile(license_path, payload / ("LICENSE-" + name.replace("/", "-") + ".txt"))
    (payload / "version.txt").write_text(__version__, encoding="ascii")
    print(payload, flush=True)


def compile_cs(name, exe, *opts):
    subprocess.run([str(compiler), "/nologo", "/target:winexe", "/platform:x64", "/optimize+",
                    "/win32icon:" + str(source / "TaskFlow.ico"),
                    "/codepage:65001", "/r:System.IO.Compression.dll", "/r:System.IO.Compression.FileSystem.dll",
                    "/r:Microsoft.CSharp.dll", "/out:" + str(exe), *opts, str(source / "Paths.cs"),
                    str(source / name)], check=True)


def build():
    info = work / "Info.cs"
    info.write_text('[assembly:System.Reflection.AssemblyVersion("' + __version__ + '.0")]\n'
                    '[assembly:System.Reflection.AssemblyProduct("TaskFlow")]\n', encoding="ascii")
    compile_cs("Launcher.cs", payload / "TaskFlow.exe", str(info))
    compile_cs("Setup.cs", payload / "Uninstall.exe", "/define:UNINSTALL", str(info))
    archive = work / "payload.zip"
    with ZipFile(archive, "w", ZIP_DEFLATED) as z:
        for file in payload.rglob("*"):
            if file.is_file():
                z.write(file, file.relative_to(payload).as_posix())
    setup = work / output.name
    compile_cs("Setup.cs", setup, "/resource:" + str(archive) + ",program", str(info))
    output.parent.mkdir(exist_ok=True)
    shutil.copyfile(setup, output)
    print(output, digest(output))


if __name__ == "__main__":
    prepare()
    if "--stage" not in sys.argv:
        build()
