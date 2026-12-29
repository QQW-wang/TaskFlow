"""Build a locally signed APK with JDK 17+ and Android API 35 build tools."""
import argparse
from xml.etree import ElementTree
import base64
import hashlib
import os
import re
import shutil
from pathlib import Path
import secrets
import subprocess
import tempfile
from zipfile import ZipFile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--mobile", action="store_true", help="Build the standalone offline workspace"
)
mobile = parser.parse_args().mobile

root = Path(__file__).resolve().parents[1]
src = root / "android"
if mobile:
    src = src / "mobile"
sdk = Path(os.environ.get("ANDROID_HOME", root / ".tmp/android-build/tools"))
platform = sdk / "platforms/android-35/android.jar"
if not platform.exists():
    platform = sdk / "android-35/android.jar"
tools = sdk / "build-tools/35.0.0"
if not tools.is_dir():
    tools = sdk / "android-15"
jdk = Path(os.environ["JAVA_HOME"]) / "bin"
out = root / "dist"
out.mkdir(exist_ok=True)
version = ElementTree.parse(src / "AndroidManifest.xml").getroot().attrib[
    "{http://schemas.android.com/apk/res/android}versionName"
]
apk = out / (f"TaskFlow-Mobile-{version}.apk" if mobile else "TaskFlow-QQ-2.1.apk")
local = root / ".local"
local.mkdir(exist_ok=True, mode=0o700)
store = local / "android.p12"
password = local / "android.pass"
if not password.exists():
    with password.open("x") as f:
        f.write(secrets.token_hex(32))
    password.chmod(0o600)


def run(*args):
    subprocess.run([str(s) for s in args], check=True)


def build_page(folder):
    """Bundle the one Vite entry point with no remote URLs or filesystem access."""
    web = folder / "web"
    run(
        shutil.which("npm.cmd") or "npm",
        "--prefix",
        root / "frontend",
        "run",
        "build",
        "--",
        "--mode",
        "mobile",
        "--outDir",
        web,
        "--target",
        "chrome92",
    )
    (script,) = web.glob("assets/*.js")
    (style,) = web.glob("assets/*.css")
    js = script.read_text(encoding="utf-8").replace("</script", "<\\/script")
    css = style.read_text(encoding="utf-8")
    digest = base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
    policy = (
        f"default-src 'none'; script-src 'sha256-{digest}'; style-src 'unsafe-inline'; "
        "base-uri 'none'; form-action 'none'; frame-src 'none'"
    )
    html = (web / "index.html").read_text(encoding="utf-8")
    html = re.sub(r"<link [^>]*>|<script [^>]*></script>", "", html)
    return html.replace(
        "</head>",
        f'<meta http-equiv="Content-Security-Policy" content="{policy}">'
        f'<style>{css}</style><script type="module">{js}</script></head>',
    )


if not store.exists():
    run(
        jdk / "keytool",
        "-genkeypair",
        "-alias",
        "taskflow",
        "-keyalg",
        "RSA",
        "-keysize",
        "3072",
        "-validity",
        "3650",
        "-dname",
        "CN=TaskFlow local",
        "-keystore",
        store,
        "-storepass:file",
        password,
    )

with tempfile.TemporaryDirectory(dir=out) as folder:
    tmp = Path(folder)
    resources = []
    if mobile:
        page = build_page(tmp)
        run(tools / "aapt2.exe", "compile", "--dir", src / "res", "-o", tmp / "res.zip")
        resources.append(tmp / "res.zip")
    classes = tmp / "classes"
    classes.mkdir()
    run(
        jdk / "javac",
        "--release",
        "8",
        "-encoding",
        "UTF-8",
        "-classpath",
        platform,
        "-d",
        classes,
        *sorted((src / "src").glob("*.java")),
    )
    run(
        jdk / "java",
        "-cp",
        tools / "lib/d8.jar",
        "com.android.tools.r8.D8",
        "--min-api",
        "28",
        "--lib",
        platform,
        "--output",
        tmp,
        *sorted(classes.rglob("*.class")),
    )
    run(
        tools / "aapt2.exe",
        "link",
        "-I",
        platform,
        "--manifest",
        src / "AndroidManifest.xml",
        "-o",
        tmp / "raw.apk",
        *resources,
    )
    with ZipFile(tmp / "raw.apk", "a") as z:
        z.write(tmp / "classes.dex", "classes.dex")
        if mobile:
            z.writestr("assets/mobile.html", page.encode("utf-8"), compress_type=8)
    run(tools / "zipalign.exe", "-f", "4", tmp / "raw.apk", tmp / "aligned.apk")
    signer = [jdk / "java", "-jar", tools / "lib/apksigner.jar"]
    run(
        *signer,
        "sign",
        "--ks",
        store,
        "--ks-pass",
        "file:" + str(password),
        "--out",
        apk,
        tmp / "aligned.apk",
    )
    run(*signer, "verify", "--verbose", "--print-certs", apk)
    run(tools / "aapt.exe", "dump", "badging", apk)
    if mobile:
        checksum = hashlib.sha256(apk.read_bytes()).hexdigest()
        apk.with_suffix(".apk.sha256").write_text(
            f"{checksum}  {apk.name}\n", encoding="ascii"
        )
