# CHU_Office

macOS 10.13.6 (High Sierra, Intel x64) 환경에서도 가볍고 안정적으로 동작하는 **통합 문서 뷰어**입니다.  
네이티브 C++ 모듈 없이 **Electron 26(Chromium 116) + 순수 JS / WebAssembly(WASM)** 로 제작되어 인터넷 연결 없이 로컬에서 문서를 열고 드래그·복사할 수 있습니다.

## 지원 파일 형식
- **한글:** `.hwp`, `.hwpx` (`@rhwp/core` WASM 렌더링 + 텍스트 보기/전체 복사)
- **PDF:** `.pdf` (`PDF.js 3.11` Retina 렌더링 + 텍스트 레이어 드래그 복사)
- **파워포인트:** `.pptx` (슬라이드 미리보기 + 텍스트 보기/복사), `.ppt` (텍스트 추출 + 선택적 LibreOffice 변환)
- **워드:** `.docx` (서식 유지 렌더링), `.doc` (텍스트 추출 + 선택적 LibreOffice 변환)
- **엑셀/표:** `.xlsx`, `.xls`, `.csv` (시트 탭 전환 + UTF-8/EUC-KR 자동 감지 + TSV 복사)
- **텍스트/마크다운:** `.md` (미리보기/원본 전환), `.txt` (UTF-8/EUC-KR 자동 감지)

---

## macOS 10.13.6 (High Sierra) 설치 및 첫 실행
1. [최신 릴리스 다운로드](https://github.com/Roy-Chuu/CHU_Office/releases/latest)에서 `CHU_Office-*-mac-x64.dmg` 파일을 내려받습니다.
2. `.dmg`를 열고 `CHU_Office` 아이콘을 오른쪽 **Applications(응용 프로그램)** 폴더로 드래그합니다.
3. 유료 Apple 개발자 서명이 없는 무료 빌드이므로 **최초 실행 시** 보안 경고가 뜰 수 있습니다.
   - Finder에서 `CHU_Office.app`을 **우클릭(또는 Control+클릭) → 열기 → 열기**를 한 번만 눌러주면 이후에는 일반 앱처럼 실행됩니다.

---

## 연결 프로그램(기본 앱)으로 등록하기
`CHU_Office`는 `Info.plist`에 지원 확장자(`.hwp`, `.hwpx`, `.pdf`, `.pptx`, `.ppt`, `.docx`, `.doc`, `.xlsx`, `.xls`, `.csv`, `.md`, `.txt`)가 모두 등록되어 있습니다.

1. Finder에서 열고 싶은 파일(예: `.hwp`)을 선택합니다.
2. **`Cmd + I` (정보 가져오기)**를 누릅니다.
3. **다음으로 열기**에서 `CHU_Office`를 선택합니다.
4. **`모두 변경...`** 버튼을 누르면 해당 확장자 파일은 더블클릭만으로 바로 `CHU_Office` 새 탭에서 열립니다.

---

## GitHub Actions 자동 빌드 & 인앱 업데이트 설정

### 1. GitHub 저장소 연결
1. 이 폴더를 GitHub 저장소(예: `https://github.com/내아이디/CHU_Office`)에 푸시합니다.
2. `package.json`의 `"chuOffice": { "githubRepo": "내아이디/CHU_Office" }` 항목을 수정하거나, 앱 실행 후 **우측 상단 톱니바퀴(설정)** 에서 `내아이디/CHU_Office`를 입력하고 저장합니다.

### 2. macOS Intel(`x64`) 자동 빌드 및 배포
Windows에서 작업하더라도 버전 태그만 푸시하면 GitHub Actions(`macos-15`)가 Intel Mac용 `.dmg`와 `.zip`을 자동으로 빌드하여 GitHub Releases에 올립니다.

```bash
git tag v1.0.0
git push origin v1.0.0
```

새 버전(`v1.0.1` 등)을 올릴 때는 `package.json`의 `"version"`을 올린 뒤 태그를 푸시하세요.

```bash
git tag v1.0.1
git push origin v1.0.1
```

### 3. 앱 안에서 업데이트
- 앱이 실행될 때(또는 상단 **업데이트** 버튼 클릭 시) `Roy-Chuu/CHU_Office` GitHub Releases의 최신 버전을 확인합니다.
- 새 버전이 있으면 배너에서 원하는 방식을 선택할 수 있습니다.
  - **`DMG로 설치`**: `.dmg` 파일을 `다운로드` 폴더로 내려받은 뒤 바로 설치 창을 엽니다. `CHU_Office` 아이콘을 **Applications** 폴더로 드래그해 덮어쓰면 완료됩니다.
  - **`자동 교체(.zip)`**: `.zip` 파일을 내려받아 `/Applications/CHU_Office.app`을 자동 교체하고 앱을 재실행합니다. (권한 문제로 자동 교체가 불가한 경우 다운로드 폴더를 Finder로 열어 수동 교체할 수 있도록 안내합니다.)
