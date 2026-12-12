# Claude Desktop Wallpaper

[English](README.md) | **한국어** · [홈페이지](https://un1876.github.io/claude-desktop-wallpaper/ko/)

**Claude 데스크톱 앱**(Code 탭)의 대화 뒤에 내 사진을 배경으로 깝니다. 멈춘 배경도 움직이는 배경도 되고, 컨텍스트 사용량을 보여 주는 스티커도 붙일 수 있습니다.

> 비공식 팬 프로젝트입니다. Anthropic이 만들거나 보증한 것이 아닙니다.

![대화 뒤로 배경이 보이고, 거베라 스티커가 컨텍스트 55%를 보여 주는 Claude 데스크톱 앱](docs/v4-app.jpg)

## 설치

```bash
claude plugin install desktop-wallpaper --marketplace un1876/claude-desktop-wallpaper
```

데스크톱 앱에서는: 입력창 옆 **+** → **Plugins** → **Add marketplace** → `un1876/claude-desktop-wallpaper` → **Add plugin**.

Code 탭에서 새 세션을 열고 `/wallpaper`를 입력합니다. 끌 때는 `/wallpaper-off`입니다.

## 배경 만들기

1. **+ New wallpaper**로 사진을 고르고, **Zoom**을 올린 뒤 상자를 끌어 원하는 부분을 정합니다. 파란 띠는 세션 목록에 가려지는 부분입니다.
2. 움직이게 하려면 **Motion**을 켜고 **Analyze the photo**를 누릅니다. 어떻게 움직일지 Claude에게 말하고 배경에 띄워 봅니다.
3. **Save and use**를 누릅니다.

![배경 목록에서 새 움직이는 배경까지](docs/v2-demo.gif)

## 컨텍스트 스티커

대화가 컨텍스트를 쓴 만큼 차오르는 작은 게이지입니다. 편집기에서 **Battery**, **Ring**, **Capsule**을 누르거나 **Cut out a photo…**로 내 사진을 넣고(macOS 14 이상), 미리보기를 눌러 위치를 정합니다.

![컨텍스트 사용량을 보여 주는 배터리, 링, 캡슐](docs/v3-stickers.png)

### Claude와 직접 디자인하기

왜 거베라냐고요? "cause I love Reze". (거베라는 AI 생성 그림입니다.)

1. **Cut out a photo…**로 거베라를 고릅니다. 스티커가 선택된 상태라 Claude가 그 사진을 직접 봅니다.
2. **Look**에 `컨텍스트가 찰수록 흰 꽃잎이 시계방향으로 하나씩 빨갛게 물든다`라고 적고 **Send**를 누릅니다.
3. **Apply to Photo 1**을 누릅니다.

![컨텍스트 0·25·50·75·100%일 때의 거베라](docs/v4-gerbera.png)

사진 스티커를 선택하지 않으면 적은 글만 보고 디자인합니다.

## 알아 두기

- macOS와 Windows의 데스크톱 앱에서 되고, 따로 설치할 것은 없습니다. 사진 변환은 시스템에 이미 있는 것으로 합니다(macOS는 기본 JavaScript 엔진, Windows는 창 없이 띄운 Microsoft Edge). 사진 오려 내기와 그리기 프로그램은 macOS만 됩니다.
- 사진을 색 줄로 다시 그려서 원본보다 덜 선명합니다.
- 머리카락, 꽃, 물, 빛처럼 작은 것만 움직입니다. **Motion quality**를 올리면 부드러워지고 CPU를 더 씁니다.
- 퍼센트는 세션마다 자기 값을 보여 줍니다.
- 모든 파일은 `~/.claude/wallpapers`에 있습니다. 사진은 **Analyze the photo**를 누르거나 그 스티커로 디자인할 때만 Claude에게 보내지고, 사용량에 포함됩니다.
- 특이한 디자인은 Claude가 작은 그리기 프로그램을 써서 만듭니다. 이 프로그램은 내 맥에서 돌지만 내 파일과 인터넷은 쓸 수 없습니다.

## 라이선스

[MIT](LICENSE)
