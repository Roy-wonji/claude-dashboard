# claude-dashboard (TS + Docker 포팅) — Project Contract

기존 `~/claude-dashboard` (Python `server.py`) 를 TypeScript + NestJS + Docker 로 1:1 포팅하는 프로젝트.

## 목적
- 학습용 + 운영용 (둘 다)
- 봇 인터랙티브 모드까지 컨테이너 안에서 (`claude -p` 헤드리스)
- 일단 docker-compose, 이후 k3d 매니페스트

## 스택
| 영역 | 선택 | 비고 |
|------|------|------|
| Backend | **NestJS 10+** | DI/모듈 구조, scheduled task, discord.js 통합 |
| ORM/DB | (없음) | 모든 데이터는 `~/.claude` 파일 시스템에서 read |
| Frontend | 기존 React `dist` 그대로 serve (단계 1) → 추후 Vite+React 19로 재작성 |
| Bot | discord.js v14 | 기존 Python 봇 1:1 매핑 |
| Claude 통합 | `@anthropic-ai/claude-code` 헤드리스 + `ANTHROPIC_API_KEY` |
| 컨테이너 | Docker multi-stage, docker-compose |
| Lint/Format | Biome 또는 ESLint+Prettier (Biome 우선) |
| 테스트 | Jest (NestJS 기본) |
| Node | v20 LTS |

## 디렉터리 구조 (예정)
```
claude-dashboard/
├── src/
│   ├── main.ts
│   ├── app.module.ts
│   ├── dashboard/                  # 1:1 포팅된 API endpoints
│   │   ├── dashboard.module.ts
│   │   ├── dashboard.controller.ts
│   │   ├── dashboard.service.ts
│   │   └── claude-fs.service.ts    # ~/.claude 읽기 헬퍼
│   ├── briefing/
│   ├── discord/
│   │   ├── discord.module.ts
│   │   ├── bot.service.ts
│   │   ├── reporter.service.ts     # @Cron 1시간
│   │   └── claude-runner.service.ts
│   └── common/
├── public/                          # 기존 React dist (단계 1)
├── test/
├── .claude/                         # 프로젝트 지침 + hooks
│   ├── settings.json
│   └── hooks/
├── .omc/handoff.md                  # 실패 누적 기록 (Layer 3)
├── Dockerfile                       # multi-stage
├── docker-compose.yaml
├── .env.example
├── package.json
├── tsconfig.json
├── nest-cli.json
└── README.md
```

## 명령어 (계획)
```sh
# 개발
npm run start:dev          # NestJS hot-reload
npm run lint               # Biome/ESLint
npm run typecheck          # tsc --noEmit
npm run test               # Jest unit
npm run test:e2e           # Jest e2e

# Docker
docker compose build
docker compose up -d
docker compose logs -f dashboard
docker compose down

# 빌드 (host에서 직접)
npm run build              # dist/main.js
node dist/main.js
```

## 작업 규칙

### 매 수정 전 (Layer 2 — 컨텍스트)
1. `PLAN.md` 의 현재 단계 확인 — 어디 작업 중인지
2. 영향 받을 파일 grep, 기존 패턴 확인
3. 외부 lib (NestJS, discord.js) 사용 시 **context7로 최신 문서 조회**

### 수정 시 (Layer 3 — 하네스)
- 가설 1-3개 + 수정 범위 + 검증 방법 PLAN.md 또는 답변에 명시
- 동의 없이 destructive 명령 사용 금지 (`rm -rf`, force push, dependency 제거)
- `.env*` 파일 직접 수정 금지

### 수정 후 (Layer 3)
- TypeScript: `npm run typecheck` 자동 (PostToolUse hook)
- Lint: `npm run lint` 자동
- 테스트: 영향 모듈에 한해 `npm test -- <pattern>`
- 결과 정확히 보고 (통과/실패 개수, 실패 메시지)

### 실패 시 (Layer 3)
- `.omc/handoff.md` 에 누적: 시도한 가설, 실패 이유, 다음 시도 방향
- **동일 가설 재시도 금지** — 항상 handoff.md 먼저 읽기

## 안전 규칙
- `.env*` 파일 수정 금지 (시크릿)
- `Bash(rm -rf:*)`, `Bash(sudo:*)` 금지
- `git push --force` 금지
- `package-lock.json` 임의 삭제 금지
- 컨테이너 이미지에서 `latest` 태그 의존 금지 (재현성)

## 응답 톤
- 한국어, 직설적, 짧게
- 결과/결정 직접 명시, 자기 합리화 금지
- 커밋 메시지 한국어, "Co-Authored-By: Claude" 자동 서명 금지

## Claude 통합 (단계 3)
- `claude -p "<prompt>"` 헤드리스 모드로 봇이 호출
- 인증: `ANTHROPIC_API_KEY` 환경변수 (.env)
- 출력은 stdout 캡처 → 디스코드로 청크 분할 회신
- 한 작업당 timeout: 기본 60s, 환경변수로 조정 가능

## 데이터 마운트 (Docker)
- `${HOME}/.claude:/data/claude:ro` — read-only (대시보드만 읽음)
- 봇 컨테이너의 Claude 호출은 ANTHROPIC_API_KEY로 인증, ~/.claude 의존 X
