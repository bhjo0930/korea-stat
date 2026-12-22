# 사이트 글꼴

지도(`site/index.html`)의 화면 틀, 출처 페이지(`site/sources/`), 교육의 활용 페이지(`site/edu/`)가 쓰는 글꼴이다. 지도 캔버스 안의 이름표는 기기의 글꼴을 쓰되, 시도 이름만 Hahmlet 을 쓴다.
모두 자체 호스팅이고 SIL Open Font License 1.1 이다. `python tools/build_fonts.py` 가 이 폴더의 파일을 다시 만든다
(원본은 `tools/fonts_src/`, 2026-11-27 에 받음). 출처 기록(`pipeline/build_sources.py`)은 `fonts.json` 을 읽어 글꼴 이름과 이용허락을 적는다.

| 파일 | 쓰임 | 원본 | 이용허락 |
|---|---|---|---|
| `Hahmlet-VF.subset.woff2` | 제목 · 지도의 시도 이름 | Hahmlet 1.002 가변(100–900), google/fonts `ofl/hahmlet/Hahmlet[wght].ttf` (커밋 c1eda92) | OFL 1.1 — `Hahmlet-OFL.txt`. 예약 글꼴 이름 없음 |
| `YeojidoSans-VF.subset.woff2` | 본문 · 표 · 단추 | Pretendard Variable 1.309, orioncactus/pretendard `packages/pretendard/dist/public/variable/PretendardVariable.ttf` (커밋 7aeb069) | OFL 1.1 — `YeojidoSans-Pretendard-OFL.txt`. 예약 글꼴 이름 있음 (아래) |
| `charset.txt` | 글자 범위 | KS X 1001 한글 2,350 + ASCII + 기호 + `site/data/*.json` · `site/js/**` · `site/sources/**` · `site/edu/**` 의 모든 글자 | — |

## Pretendard 의 예약 글꼴 이름

원본 LICENSE 첫머리는 'Pretendard' 를 예약 글꼴 이름으로 둔다 (바탕 글꼴의 예약 이름 'Source', 'Inter', 'M PLUS 1' 도 함께 적혀 있다).
OFL 1.1 제3조는 수정본이 예약 글꼴 이름을 쓰지 못하게 한다. 글자를 줄인 파일은 수정본이므로
글꼴 안의 이름 레코드(1·3·4·6·16·25 와 가변 인스턴스 이름)를 `Yeojido Sans` / `YeojidoSans` 로 바꿨고, CSS 에서도 그 이름으로만 부른다.
저작권(0)·상표(7)·만든이(8·9)·이용허락(13·14) 레코드는 제2조에 따라 그대로 두었다. 짓는 스크립트가 이름에 예약 이름이 남으면 멈춘다.
화면이나 문서에서 이 글꼴을 가리킬 때는 "Pretendard 의 수정본(Yeojido Sans)"이라고 적는다. 이름은 이 글꼴을 처음 실은 신여지도 판(지금은 지웠다)에서 왔다.

## 원본에 없는 글자

`build_fonts.py` 가 돌 때마다 찍고 `fonts.json` 의 `missing` 에 남긴다. 두 글꼴에 없는 글자(한자, 일부 기호, 그림문자)는 기기의 글꼴로 넘어간다.

## 지운 것

신여지도 판을 지우면서(2026-12-21) 그 판에서만 쓰던 제호 한자(Yuji Syuku 윤곽), 한글 낙관(Hahmlet 900 윤곽), 자료 속 한자용 Noto Serif KR 서브셋을 뺐다.
옛 파일과 고른 까닭은 커밋 3a0b1ed 의 `site/yeojido/fonts/` 에 있다.
