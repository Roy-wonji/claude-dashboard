# ─────────────────────────── Stage 1: deps ───────────────────────────
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --include=dev

# ─────────────────────────── Stage 2: build ──────────────────────────
FROM node:20-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN npx nest build

# ─────────────────────────── Stage 3: runner ─────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# non-root user 먼저 생성
RUN addgroup -S app && adduser -S app -G app

# 단계 3 — claude -p 헤드리스 호출용 Claude Code CLI
# (root 단계에서 글로벌 설치, app 사용자가 PATH로 호출)
RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force

# 프로덕션 의존성만 (소유권 app:app)
COPY --chown=app:app package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force && chown -R app:app /app

# 빌드 결과물 + 정적 파일
COPY --from=build --chown=app:app /app/dist ./dist
COPY --chown=app:app public ./public

USER app

EXPOSE 8080
CMD ["node", "dist/main.js"]
