import hashlib
from xml.etree import ElementTree

import pytest

from scripts.check_upgrade import ANDROID, verify


def test_upgrade_preflight_rejects_wrong_signer_version_permission_and_file(tmp_path):
    old = (11, "3.0", "synthetic", {"existing"})
    new = (12, "3.1", "synthetic", {"existing"})
    manifest = ElementTree.Element("manifest", {
        ANDROID + "versionName": "3.1", ANDROID + "versionCode": "12"
    })
    candidate = tmp_path / "sample.apk"
    candidate.write_bytes(b"fixture")
    candidate.with_suffix(".apk.sha256").write_text(
        hashlib.sha256(candidate.read_bytes()).hexdigest() + "  sample.apk\n",
        encoding="ascii",
    )
    verify(old, new, candidate, manifest)
    for invalid, error in [
        (old, "未|递增"),
        ((12, "3.1", "another", set()), "签名"),
        ((12, "3.2", "synthetic", set()), "源码版本"),
        ((12, "3.1", "synthetic", {"new"}), "权限"),
    ]:
        with pytest.raises(ValueError, match=error):
            verify(old, invalid, candidate, manifest)
    candidate.write_bytes(b"changed")
    with pytest.raises(ValueError, match="校验文件"):
        verify(old, new, candidate, manifest)
