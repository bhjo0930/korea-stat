"""공개용 Pages 산출물을 업로드 전에 확인한다. 원자료 없이 실행할 수 있다."""
import argparse
import json
import os
import stat
import sys
from pathlib import Path

from lib import profile

INTERNAL_NAMES = {profile.INTERNAL_MARKER, profile.OLD_INTERNAL_MARKER, profile.SITE_DIRS["full"], "site_data_full"}
INTERNAL_NOTICE_HEADING = f"## 이 판: {profile.NAME['full']} (`full`)"


def unique_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError(f"중복 JSON 필드: {key}")
        obj[key] = value
    return obj


def reject_constant(value):
    raise ValueError(f"잘못된 JSON 값: {value}")


def read_data(path, expected_type=dict):
    try:
        with path.open(encoding="utf-8") as fh:
            data = json.load(fh, object_pairs_hook=unique_object, parse_constant=reject_constant)
    except (OSError, ValueError, RecursionError) as exc:
        raise ValueError(f"{path.name}: {exc}") from exc
    if not isinstance(data, expected_type):
        raise ValueError(f"{path.name}: 잘못된 JSON 구조")
    return data


def raise_walk_error(error):
    raise error


def verify_public(root):
    root = Path(os.path.abspath(root))
    root = root.parent.resolve() / root.name
    if root.is_symlink() or not root.is_dir() or root.resolve() != root:
        raise ValueError(f"실제 공개용 디렉터리가 필요합니다: {root}")
    for directory, dirs, files in os.walk(root, onerror=raise_walk_error):
        for name in dirs + files:
            path = Path(directory) / name
            if name.casefold() in INTERNAL_NAMES:
                raise ValueError(f"내부용 산출물: {path.relative_to(root)}")
            if name.startswith("._") or name.casefold() == ".ds_store":
                raise ValueError(f"macOS 메타데이터 파일: {path.relative_to(root)}")
            info = path.lstat()
            regular = stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            if not (stat.S_ISDIR(info.st_mode) or regular) or path.resolve() != path:
                raise ValueError(f"링크 또는 특수 파일: {path.relative_to(root)}")
            if regular and name.casefold() == "notice.md" and INTERNAL_NOTICE_HEADING in path.read_text(encoding="utf-8"):
                raise ValueError(f"내부판 고지: {path.relative_to(root)}")

    data = root / "data"
    sources = read_data(data / "sources.json")
    manifest = sources.get("profile")
    if not isinstance(manifest, dict) or manifest.get("profile") != "public":
        raise ValueError("sources.json: profile.profile 값이 정확히 'public'이어야 합니다")
    if read_data(data / "world.json").get("build_profile") != "public":
        raise ValueError("world.json: build_profile 값이 정확히 'public'이어야 합니다")
    if not isinstance(read_data(data / "lenses.json").get("removed"), dict):
        raise ValueError("lenses.json: 공개판의 removed 기록이 필요합니다")

    entries = sources.get("sources")
    if not isinstance(entries, list):
        raise ValueError("sources.json: sources 목록이 필요합니다")
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("key"), str):
            raise ValueError("sources.json: 각 출처에 문자열 key가 필요합니다")
        if profile.key_excluded(entry["key"], "public") or profile.never_used(entry["key"]):
            raise ValueError(f"sources.json: 공개판에서 제외하는 출처 {entry['key']}")

    # 매니페스트만 남기고 내부판 데이터 파일을 일부 복사한 경우도 막는다.
    for name in ("cities.json", "states.json"):
        if any(not isinstance(row, dict) or "housing" in row for row in read_data(data / name, list)):
            raise ValueError(f"{name}: 잘못된 지역 기록 또는 내부판 주택 자료")
    econ = read_data(data / "nation.json").get("econ", {})
    if not isinstance(econ, dict) or {"housing_note", "housing_counts"} & econ.keys():
        raise ValueError("nation.json: 잘못된 경제 기록 또는 내부판 주택 자료")
    resources = read_data(data / "resources.json")
    kinds = resources.get("kinds", {})
    farm = resources.get("farm", {})
    if (not isinstance(kinds, dict) or not isinstance(farm, dict) or "mines_5d" in resources
            or {"mine", "cattle"} & kinds.keys() or "cattle" in farm):
        raise ValueError("resources.json: 잘못된 자원 기록 또는 내부판 광산·한우 자료")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", nargs="?", type=Path,
                        default=Path(__file__).resolve().parents[1] / profile.SITE_DIRS["public"])
    args = parser.parse_args()
    try:
        verify_public(args.directory)
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"Pages 공개판 검증 실패 — {exc}", file=sys.stderr)
        return 1
    print(f"Pages 공개판 검증 통과 — {args.directory}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
