"""Offline comparison of trusted local TaskFlow Android builds. Never installs."""
import argparse
import hashlib
import os
import re
import subprocess
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
ANDROID = "{http://schemas.android.com/apk/res/android}"


def output(*args):
    result = subprocess.run(args, capture_output=True, timeout=60)
    if result.returncode:
        raise ValueError("Android 工具验证失败，请检查 APK、SDK 与 JDK")
    return result.stdout.decode("utf-8", errors="replace")


def inspect_apk(path, tools, java):
    if not 0 < path.stat().st_size <= 64 * 1024 * 1024:
        raise ValueError("文件为空或超过 64 MiB")
    verification = output(
        java, "-jar", tools / "lib/apksigner.jar", "verify", "--print-certs", path
    )
    signers = re.findall(
        r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]{64})\s*$",
        verification,
        re.M,
    )
    if len(signers) != 1:
        raise ValueError("无法确认唯一签名")
    info = output(tools / "aapt.exe", "dump", "badging", path)
    package = re.search(
        r"^package: name='local\.taskflow\.mobile' versionCode='(\d+)' versionName='([^']+)'",
        info,
        re.M,
    )
    if not package:
        raise ValueError("非 TaskFlow 安卓独立版")
    code, version = package.groups()
    permissions = set(re.findall(r"^uses-permission[^:]*: name='([^']+)'", info, re.M))
    return int(code), version, signers[0], permissions


def verify(old, new, candidate, manifest):
    code, version, signer, permissions = new
    if old[2] != signer:
        raise ValueError("新旧包签名不同")
    if code <= old[0]:
        raise ValueError("版本号没有递增")
    if (str(code), version) != (
        manifest.attrib[ANDROID + "versionCode"],
        manifest.attrib[ANDROID + "versionName"],
    ):
        raise ValueError("安装包与当前源码版本不一致")
    if permissions - old[3]:
        raise ValueError("新增权限待人工核对：" + "、".join(sorted(permissions - old[3])))
    checksum = hashlib.sha256(candidate.read_bytes()).hexdigest()
    sidecar = candidate.with_suffix(".apk.sha256").read_text(encoding="ascii")
    if sidecar.strip() != f"{checksum}  {candidate.name}":
        raise ValueError("校验文件与安装包不一致")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path, help="可信的旧版 APK")
    args = parser.parse_args()
    manifest = ElementTree.parse(ROOT / "android/mobile/AndroidManifest.xml").getroot()
    version = manifest.attrib[ANDROID + "versionName"]
    candidate = ROOT / "dist" / f"TaskFlow-Mobile-{version}.apk"
    sdk = Path(os.environ.get("ANDROID_HOME", ROOT / ".tmp/android-build/tools"))
    tools = sdk / "build-tools/35.0.0"
    if not tools.is_dir():
        tools = sdk / "android-15"
    try:
        java = Path(os.environ["JAVA_HOME"]) / "bin/java.exe"
        old = inspect_apk(args.baseline.resolve(), tools, java)
        new = inspect_apk(candidate, tools, java)
        verify(old, new, candidate, manifest)
    except (KeyError, OSError, ValueError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(f"升级预检未通过，请检查工具和构建文件。{exc}") from None
    print(f"通过 {old[1]} → {version}，包名、签名、版本递增、权限和 SHA-256 已核对，未安装")


if __name__ == "__main__":
    main()
