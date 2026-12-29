"""Offline checks for TaskFlow handoff files. Run from any working directory."""
import re
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
RECORDS = (
    "AGENTS.md",
    "PROJECT_CONTEXT.md",
    "CHANGELOG.md",
    "ROADMAP.md",
    "KNOWN_ISSUES.md",
)


def main() -> int:
    errors = []
    docs = {}
    for name in (*RECORDS, "README.md", "docs/android.md", "docs/sync.md", "docs/qq.md", "docs/backup.md", "docs/planning.md"):
        path = ROOT / name
        if path.is_file():
            docs[path] = path.read_text(encoding="utf-8")
        else:
            errors.append(f"Missing {name}")

    # Check local Markdown paths and TF issue IDs without contacting GitHub.
    for path, body in docs.items():
        for number, line in enumerate(body.splitlines(), 1):
            for link in re.findall(r"\]\(([^)]+)\)", line):
                if re.match(r"^[a-z]+:", link, re.I):
                    continue
                file, _, anchor = unquote(link).partition("#")
                target = (path.parent / file).resolve() if file else path
                if not target.is_relative_to(ROOT) or not target.exists():
                    errors.append(f"{path.name}:{number} missing target {link}")
                elif anchor.startswith("tf-"):
                    headings = re.findall(r"^## (TF-\d+)$", docs.get(target, ""), re.M)
                    if headings.count(anchor.upper()) != 1:
                        errors.append(f"{path.name}:{number} invalid issue link {link}")

    manifest = ElementTree.parse(ROOT / "android/mobile/AndroidManifest.xml")
    android = "{http://schemas.android.com/apk/res/android}"
    version = manifest.getroot().attrib[android + "versionName"]
    package = (ROOT / "app/__init__.py").read_text(encoding="utf-8")
    if f'__version__ = "{version}.0"' not in package:
        errors.append("Desktop and Android version mismatch")
    apk = f"TaskFlow-Mobile-{version}.apk"
    for name in (
        "README.md",
        "PROJECT_CONTEXT.md",
        "docs/android.md",
    ):
        path = ROOT / name
        if not path.is_file() or apk not in path.read_text(encoding="utf-8"):
            errors.append(f"{name} should reference {apk}")

    for name in ("android/build.py", "frontend/tests/mobile.mjs"):
        source = (ROOT / name).read_text(encoding="utf-8")
        if "AndroidManifest.xml" not in source or "versionName" not in source:
            errors.append(f"{name} should use the manifest version")
    changelog = docs.get(ROOT / "CHANGELOG.md", "")
    if not re.search(rf"^## {re.escape(version)}(?:\s|$)", changelog, re.M):
        errors.append(f"Missing CHANGELOG.md entry for {version}")

    if errors:
        print("\n".join(errors))
        return 1
    print(f"OK: {len(RECORDS)} handoff files, local links, issue references and Android {version}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
