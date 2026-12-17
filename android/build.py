"""Build a locally signed APK with JDK 17+ and Android API 35 build tools."""
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
src = root / "android"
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
apk = out / "TaskFlow-QQ-2.1.apk"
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
        *sorted((src / "src").glob("*.java"))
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
        *sorted(classes.rglob("*.class"))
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
    )
    with ZipFile(tmp / "raw.apk", "a") as z:
        z.write(tmp / "classes.dex", "classes.dex")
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
        tmp / "aligned.apk"
    )
    run(*signer, "verify", "--verbose", "--print-certs", apk)
    run(tools / "aapt.exe", "dump", "badging", apk)
