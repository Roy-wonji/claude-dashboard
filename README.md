# claude-dashboard

기존 Python `~/claude-dashboard` (server.py) 를 **NestJS + Docker** 로 1:1 포팅한 프로젝트.
Discord 리포트 / 봇 / `claude -p` 헤드리스 통합까지 컨테이너 안에서 동작.

## 문서

| 문서                                   | 내용                                      |
| -------------------------------------- | ----------------------------------------- |
| [`docs/CLAUDE.md`](./docs/CLAUDE.md)   | 작업 규칙, 스택, 디렉터리 구조, 안전 규칙 |
| [`docs/PLAN.md`](./docs/PLAN.md)       | 4단계 구현 계획 + 수락 기준 + 진행 상태   |
| [`.omc/handoff.md`](./.omc/handoff.md) | 도구 실패 누적 — 동일 가설 재시도 금지    |

## 빠른 시작 (host)

```sh
# 의존성 + build
npm install
npm run build

# host 직접 실행 (~/.claude 사용)
npm run start:dev   # hot-reload
# 또는
node dist/main.js
```

## Docker compose (운영)

```sh
# .env 복사 후 시크릿 채우기
cp .env.example .env
$EDITOR .env

# 빌드 + 백그라운드 실행
npm run docker:up
npm run docker:logs       # 실시간 로그
npm run docker:rebuild    # down + up --build 한방에
npm run docker:down       # 종료
```

브라우저: http://localhost:8080

컨테이너에는:

- NestJS API (16개 endpoint, 1:1 포팅) + 정적 React UI
- Discord 리포터 (`@nestjs/schedule` 1시간 cron)
- Discord 봇 (`!status`, `!briefing`, `!projects`, `!sessions`, `!help`)
- Claude CLI (`@anthropic-ai/claude-code`) — 봇이 prefix 없는 메시지를 `claude -p` 헤드리스로 전달

## 환경 변수

| 키                      | 용도                                                |
| ----------------------- | --------------------------------------------------- |
| `ANTHROPIC_API_KEY`     | 컨테이너 안 `claude -p` 인증                        |
| `DISCORD_WEBHOOK_URL`   | 1시간 자동 리포트 발송                              |
| `DISCORD_BOT_TOKEN`     | 봇 로그인                                           |
| `DISCORD_MENTION`       | 리포트 멘션 (예: `<@USER_ID>`)                      |
| `DISCORD_ALLOWED_USERS` | Claude 자동 라우팅 화이트리스트 (콤마 구분)         |
| `PORT`                  | 기본 8080                                           |
| `CLAUDE_HOME`           | host 미설정 시 `~/.claude`, docker는 `/data/claude` |
| `CLAUDE_RUN_TIMEOUT_MS` | claude -p 호출당 타임아웃 (기본 60000)              |

## 진행 상태

Docker 단독 운영 — k8s 사용 안 함.

- [x] **단계 1**: NestJS init + 17 endpoint 1:1 포팅 + 정적 dist + Dockerfile + compose
- [x] **단계 2**: Discord 리포터 (@Cron) + 봇 (5개 명령)
- [x] **단계 3**: `claude -p` 헤드리스 통합 + rate limit 자동 큐 + 동시성 제어

세부 진행은 [`docs/PLAN.md`](./docs/PLAN.md) 참조.
