"""전체 빌드: world -> regions -> lenses -> econ -> layers -> layers2(5b 2부) -> layers3(5d) -> layers5e(5e) -> phase6(6단계) -> insights(7b) -> ridges -> sources -> notice(NOTICE.md) -> validate.
(NOTICE.md 는 빌드의 끝에서 sources.json 으로 만들고, 마지막 검증이 둘이 맞는지 본다.)

실행: python pipeline/build_all.py [--profile full|public] [--skip-world]
  --profile full   (기본) 전체판 — 내부 열람용. site-internal/ 에 만든다.
  --profile public 공개판 — GitHub Pages 에 올리는 판. site/ 에 만든다.
판은 환경 변수 KOREA_STAT_PROFILE 로 각 단계에 넘긴다(단계를 따로 돌릴 때도 같은 변수).
(인구 원자료를 새로 받으려면 먼저 python pipeline/collect_population.py)
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
STEPS = ["build_landstats_open.py", "build_world.py", "build_regions.py", "build_lenses.py", "build_econ.py", "build_layers.py", "build_layers2.py", "build_layers3.py", "build_layers5e.py", "build_phase6.py", "build_insights.py", "build_ridges.py", "build_local.py", "build_sources.py", "build_notice.py", "validate.py", "build_edu.py"]


def prepare_internal(source, target, profile):
    # 복사할 대상에 이전 작업이 남긴 링크가 있으면 파일을 쓰기 전에 멈춘다.
    for directory, dirs, files in os.walk(target):
        for name in dirs + files:
            profile.check_output(Path(directory) / name)
    target.mkdir(exist_ok=True)
    profile.check_output(target / profile.INTERNAL_MARKER).write_text("full\n", encoding="utf-8")
    shutil.copytree(source, target, dirs_exist_ok=True,
                    ignore=lambda directory, names: {"data"} if Path(directory) == source else ())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=("full", "public"), default="full")
    parser.add_argument("--skip-world", action="store_true")
    args = parser.parse_args()
    prof = args.profile
    sys.path.insert(0, str(HERE))
    os.environ["KOREA_STAT_PROFILE"] = prof
    from lib import profile as P
    env = dict(os.environ, PYTHONHASHSEED="0")
    output = P.check_output(P.site_directory(ROOT, prof))
    P.check_output(output / "data")
    print(P.banner(), flush=True)
    steps = STEPS
    if args.skip_world:
        wp = P.check_output(output / "data" / "world.json")
        got = json.loads(wp.read_text(encoding="utf-8")).get("build_profile") if wp.exists() else None
        if got != prof:
            raise SystemExit(f"--skip-world: 지금 world.json 은 {got} 판이다. {prof} 판은 world 부터 다시 빌드한다 (--skip-world 없이).")
        steps = [step for step in STEPS if step != "build_world.py"]
    if not P.PUBLIC:
        prepare_internal(P.site_directory(ROOT, "public"), output, P)
    for s in steps:
        print(f"=== {s}  [{prof}]", flush=True)
        r = subprocess.run([sys.executable, HERE / s], cwd=HERE, env=env)
        if r.returncode:
            print(f"!!! {s} 실패 (코드 {r.returncode}) — 판 {prof}")
            sys.exit(r.returncode)
    print(f"출력 폴더: {output.relative_to(ROOT)}", flush=True)
    print(P.banner().replace("빌드 판:", "빌드 완료, 검증 통과 — 판:"), flush=True)


if __name__ == "__main__":
    main()
