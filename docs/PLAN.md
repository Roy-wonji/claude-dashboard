# PLAN — claude-dashboard 포팅 (Python → TS+Docker)

기존 `~/claude-dashboard` (server.py + scripts/discord-\*.{sh,py}) 를 NestJS + Docker로 이관.

> 진행 규칙: 단계는 위에서 아래로 순차. 단계 안의 task는 가능하면 병렬. 각 task는 **수락 기준**(Acceptance) 체크박스가 있고 모두 ✅ 되어야 단계 완료.

---

## 단계 1 — NestJS API 1:1 포팅 + Docker 화

기존 server.py의 모든 GET endpoint를 NestJS로 옮기고, 기존 React `dist`를 정적으로 서빙. Docker로 동작 검증.

### 1.1 프로젝트 init

- [ ] `npm init` + NestJS CLI로 src 골격 (또는 수동 설정)
- [ ] `tsconfig.json`, `nest-cli.json`, `package.json` 작성
- [ ] **수락**: `npm run build` 가 `dist/main.js` 생성

### 1.2 ClaudeFsService — `~/.claude` 읽기 헬퍼

- [ ] `_safe_read`, frontmatter 파서, `glob` 등 server.py helper 매핑
- [ ] env `CLAUDE_HOME` (default `~/.claude`) 로 base path 받기
- [ ] **수락**: 단위 테스트 — 가짜 fixture 디렉터리에서 정상 read

### 1.3 DashboardController + Service (16개 endpoint)

- [ ] `GET /api/claude-md`
- [ ] `GET /api/system/status`
- [ ] `GET /api/skills`
- [ ] `GET /api/agents`
- [ ] `GET /api/hooks` (글로벌 + workspace mirror)
- [ ] `GET /api/plugins`
- [ ] `GET /api/connectors`
- [ ] `GET /api/projects`
- [ ] `GET /api/settings`
- [ ] `GET /api/guide/recommended-settings`
- [ ] `GET /api/device/info`
- [ ] `GET /api/briefing/overview`
- [ ] `GET /api/briefing/devices`
- [ ] `GET /api/briefing/activity`
- [ ] `GET /api/briefing/schedule`
- [ ] `GET /api/briefing/projects-summary`
- [ ] `GET /api/briefing/pending-approvals`
- [ ] **수락**: 각 endpoint가 server.py와 동일한 JSON 스키마 반환 (snapshot 비교 가능)

### 1.4 정적 파일 serve (기존 React dist)

- [ ] `~/claude-dashboard/dist` 를 `public/`로 복사 (또는 빌드 시점에)
- [ ] `app.useStaticAssets(public/)`
- [ ] **수락**: `http://localhost:3000` 에서 기존 UI 그대로 표시

### 1.5 Dockerfile (multi-stage)

- [ ] `node:20-alpine` 베이스, deps → build → runner
- [ ] non-root user 권장
- [ ] **수락**: `docker build .` 성공, 이미지 크기 < 250MB 목표

### 1.6 docker-compose.yaml

- [ ] service: `dashboard`
- [ ] port: 3000
- [ ] volumes: `${HOME}/.claude:/data/claude:ro`
- [ ] env_file: `.env` (`.env.example` 제공)
- [ ] **수락**: `docker compose up -d` 후 `curl localhost:3000/api/briefing/overview` 정상

### 단계 1 완료 조건

- 브라우저에서 `localhost:3000` 열면 기존 대시보드와 동일하게 보임
- `/api/*` 응답 형식이 server.py와 일치
- 컨테이너 재시작·재부팅 후 자동 복구 (`restart: always`)

---

## 단계 2 — Discord 리포터 + 단순 봇

### 2.1 ReporterService (@Cron)

- [ ] NestJS `@nestjs/schedule` 추가
- [ ] `@Cron(CronExpression.EVERY_HOUR)` 으로 webhook POST
- [ ] 메시지 포맷은 기존 `discord-report.sh` 동일 (시스템/브리핑/프로젝트/승인 대기)
- [ ] **수락**: 컨테이너 띄우면 1시간 안에 Discord에 메시지 1회 도착

### 2.2 BotService (discord.js v14)

- [ ] login + Intents (Guilds, GuildMessages, MessageContent)
- [ ] 명령어: `!status`, `!briefing`, `!projects`, `!sessions`, `!help`, `!screen`(no-op), `!end`(no-op)
- [ ] (단순 봇은 인터랙티브 X — 단계 3에서 추가)
- [ ] **수락**: Discord 채널에서 `!status` 입력 → 봇 응답 도착

### 2.3 환경변수 처리

- [ ] `DISCORD_WEBHOOK_URL`, `DISCORD_BOT_TOKEN`, `DISCORD_MENTION` 등을 NestJS Config로 로드
- [ ] `.env.example` 업데이트
- [ ] **수락**: 시크릿 누락 시 startup에서 명확한 에러 메시지

### 단계 2 완료 조건

- 컨테이너 안에서 정해진 주기에 Discord 알림 발송
- 봇이 단순 명령에 응답

---

## 단계 3 — `claude -p` 헤드리스 통합

### 3.1 Claude CLI 컨테이너 설치

- [ ] Dockerfile에 `npm install -g @anthropic-ai/claude-code` 추가
- [ ] `claude --version` 컨테이너에서 동작
- [ ] **수락**: 컨테이너 안에서 `claude -p "ping"` 응답 받음 (`ANTHROPIC_API_KEY` 주입)

### 3.2 ClaudeRunnerService

- [ ] `runHeadless(prompt: string, opts: { timeout, cwd })`
- [ ] child_process spawn → stdout 캡처 → 결과 반환
- [ ] timeout 기본 60s, 환경변수로 override
- [ ] **수락**: 단위 테스트 — `claude -p "1+1"` 같은 짧은 프롬프트 응답

### 3.3 Bot에 자동 라우팅 추가

- [ ] prefix 없는 메시지 + 화이트리스트 user ID → ClaudeRunnerService.runHeadless
- [ ] 응답을 Discord 청크 분할 (1900자) 회신
- [ ] 작업 중 ⏳ 리액션, 끝나면 ✅
- [ ] **수락**: Discord에서 "안녕" 보내면 ClaudeBot이 답장

### 3.4 동시성 제어

- [ ] 한 사용자당 동시 작업 1개로 제한 (큐)
- [ ] 진행 중이면 "이미 작업 중입니다 — 끝나면 답장 드릴게요"
- [ ] **수락**: 빠르게 두 메시지 보내면 두 번째가 큐에 들어감

### 단계 3 완료 조건

- 봇에 보내는 모든 자연어 메시지가 컨테이너 안 Claude로 전달되어 응답
- API 키 누출 없음 (.env 읽기 전용 마운트, log에 키 노출 X)

---

## ~~단계 4 — k3d / k8s 매니페스트~~ (스킵)

사용자 결정: **Docker 단독 운영** — k8s 사용하지 않음. `k8s/` 폴더 및 매니페스트 모두 삭제됨.

---

## 단계 5 — UI React 재작성

목적: 기존 minified React bundle (`public/assets/index-DYwNDC3K.js`, 1MB+, 수정 불가)을 **소스 코드 있는 새 React 앱**으로 교체. 학습 + 향후 기능 확장.

### 5.0 결정 사항 (사용자 동의 필요)

- **스택**: Vite + React 19 + TypeScript + Tailwind CSS + shadcn/ui
- **위치**: `web/` 폴더 (NestJS `src/` 와 분리, 같은 monorepo 안)
- **빌드 흐름**: `web/` build → `public/` 으로 결과물 복사 → NestJS 가 정적 서빙 (현재와 동일 경로)
- **디자인 톤**: 기존 dark dashboard 와 유사 (zinc base + violet/amber accent) — 변경 원하시면 알려주세요

### 5.1 셋업

- [ ] `web/package.json`, `vite.config.ts`, `tsconfig.json` (별도 sub-project)
- [ ] React 19 + Vite 5 + TypeScript 5
- [ ] Tailwind CSS + PostCSS 설정
- [ ] shadcn/ui 초기화 + 기본 컴포넌트 (Button, Card, Tabs)
- [ ] ESLint + Prettier (NestJS와 동일 룰)
- [ ] **수락**: `cd web && npm run build` 가 `web/dist/` 생성

### 5.2 API client + 공용 layout

- [ ] `web/src/api/client.ts` — fetch wrapper (NestJS API 호출)
- [ ] React Query (TanStack Query) — 캐싱 + 자동 refetch
- [ ] `Sidebar` 컴포넌트 (대시보드 / 브리핑 / 프로젝트 / 스킬 / 에이전트 / 훅 / 커넥터 / 설정)
- [ ] `Layout` (sidebar + main area)
- [ ] React Router 또는 단순 state 기반 라우팅
- [ ] **수락**: 사이드바 클릭으로 페이지 전환

### 5.3 페이지별 구현 (각 endpoint 매핑)

- [ ] **Monitor** (`/api/device/info` + `/api/system/status` + `/api/briefing/overview`) — CLI/Desktop 상태 + 활성 세션 카드
- [ ] **Briefing** (`/api/briefing/*` 6개) — 오늘 활동 + 프로젝트 요약 + 승인 대기 + 스케줄
- [ ] **Projects** (`/api/projects` + `/api/briefing/projects-summary`) — 카드 그리드
- [ ] **Skills / Agents / Hooks / Plugins / Connectors** — 각 API 결과를 리스트로
- [ ] **Settings** (`/api/settings` + `/api/guide/recommended-settings`) — read-only 표시
- [ ] **수락**: 모든 페이지가 NestJS API에서 데이터 받아 표시

### 5.4 빌드 자동화

- [ ] root `package.json`에 `web:build` 스크립트 (`cd web && npm run build && cp -R web/dist/* public/`)
- [ ] `Dockerfile` multi-stage 에 web build stage 추가 — Node 베이스에서 `web/` 빌드 후 결과물을 runner stage `public/`로 복사
- [ ] **수락**: `npm run docker:up` 한방에 web build + NestJS build + 컨테이너 띄우기

---

## 단계 6 — 추가 기능 (사용자 결정 필요)

다음 후보 중 어느 걸 추가할지 알려주세요. 복수 선택 OK.

### 6.A 봇 명령어 확장

- [ ] `!logs <N>` — 최근 N건 봇/리포터 로그 회신
- [ ] `!restart` — 컨테이너 재시작 트리거 (Docker socket 마운트 필요)
- [ ] `!clear` / `!reset` — 봇 큐 / rate limit 강제 초기화
- [ ] `!run <project> <prompt>` — 특정 프로젝트 디렉터리에서 `claude -p` 실행 (cwd 옵션)
- [ ] `!agents` — 활성 에이전트 목록
- [ ] `!hooks` — 등록된 hook 요약

### 6.B 새 API endpoint

- [ ] `GET /api/system/health` — 컨테이너 자체 health (uptime, memory)
- [ ] `GET /api/logs?limit=N` — 최근 봇/리포터 로그 stream
- [ ] `GET /api/discord/status` — Discord 봇 연결 상태 + 가입 길드
- [ ] `POST /api/run` — REST API 로 `claude -p` 호출 (인증 필요)
- [ ] `GET /api/metrics` — Prometheus 형식 (요청 수, 평균 응답 시간 등)

### 6.C 통합/알림

- [ ] Slack incoming webhook 추가 (Discord와 병행)
- [ ] Telegram bot 추가
- [ ] Email 알림 (SMTP)
- [ ] 매일 아침 9시 자동 브리핑 발송 (현재는 매시간)

### 6.D UI 기능

- [ ] 다크/라이트 모드 전환
- [ ] 설정 화면에서 환경변수 직접 수정 + 컨테이너 재시작 트리거
- [ ] 로그 실시간 스트림 (Server-Sent Events)
- [ ] WebSocket 으로 실시간 데이터 업데이트

---

## 누적 진행 상태

| 단계                | 상태                   | 시작일     | 완료일     |
| ------------------- | ---------------------- | ---------- | ---------- |
| 1.1 init            | ✅ 완료                | 2026-04-28 | 2026-04-28 |
| 1.2 ClaudeFsService | ✅ 완료 (테스트 17/17) | 2026-04-28 | 2026-04-28 |
| 1.3 17 endpoints    | ✅ 완료                | 2026-04-28 | 2026-04-28 |
| 1.4 정적 dist serve | ✅ 완료                | 2026-04-28 | 2026-04-28 |
| 1.5 Dockerfile      | ✅ 완료                | 2026-04-28 | 2026-04-28 |
| 1.6 docker-compose  | ✅ 완료 (8080 응답)    | 2026-04-28 | 2026-04-28 |
| 2.1 ReporterService | ✅ 완료 (1h cron)      | 2026-04-28 | 2026-04-28 |
| 2.2 BotService      | ✅ 완료 (5개 명령어)   | 2026-04-28 | 2026-04-28 |
| 2.3 환경변수        | ✅ 완료                | 2026-04-28 | 2026-04-28 |
| 3.1 Claude CLI 설치 | ✅ 완료 (이미지 안)    | 2026-04-28 | 2026-04-28 |
| 3.2 ClaudeRunnerSvc | ✅ 완료 (rate limit)   | 2026-04-28 | 2026-04-28 |
| 3.3 자동 라우팅     | ✅ 완료                | 2026-04-28 | 2026-04-28 |
| 3.4 동시성 제어     | ✅ 완료                | 2026-04-28 | 2026-04-28 |
| 4.x k8s 매니페스트  | ❎ 스킵 (Docker 단독)  | -          | -          |

> 모든 단계 완료. 운영은 `npm run docker:up` 한방.
