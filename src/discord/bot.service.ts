import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, GatewayIntentBits, Message } from 'discord.js';

import { BriefingService } from '../dashboard/briefing.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { ClaudeRunnerService } from './claude-runner.service';

interface PendingItem {
  msg: Message;
  prompt: string;
}

@Injectable()
export class BotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BotService.name);
  private client: Client | null = null;
  private readonly token: string;
  private readonly allowedUsers: Set<string>;

  // rate limit 상태
  private rateLimitUntil: Date | null = null;
  private rateLimitQueue: PendingItem[] = [];
  private rateWaiterRunning = false;

  constructor(
    private readonly config: ConfigService,
    private readonly dashSvc: DashboardService,
    private readonly briefingSvc: BriefingService,
    private readonly runner: ClaudeRunnerService,
  ) {
    this.token = this.config.get<string>('DISCORD_BOT_TOKEN') || '';
    const allowed = (this.config.get<string>('DISCORD_ALLOWED_USERS') || '').trim();
    this.allowedUsers = new Set(
      allowed
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s),
    );
  }

  async onModuleInit(): Promise<void> {
    if (!this.token) {
      this.logger.warn('DISCORD_BOT_TOKEN 미설정 — 봇 비활성');
      return;
    }
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
      ],
    });

    this.client.once('clientReady', (c) => {
      this.logger.log(`Bot logged in as ${c.user.tag} (id=${c.user.id})`);
      this.logger.log(
        `Joined ${c.guilds.cache.size} guild(s): ${c.guilds.cache.map((g) => g.name).join(', ')}`,
      );
      this.logger.log(`Allowed users: ${[...this.allowedUsers].join(', ') || '(none)'}`);
    });

    this.client.on('messageCreate', async (msg) => {
      if (msg.author.bot) return;
      const content = msg.content.trim();
      if (!content) return;

      const isAdmin = this.allowedUsers.has(msg.author.id);

      // prefix 명령
      if (content.startsWith('!')) {
        const cmd = content.split(/\s+/)[0].toLowerCase();
        try {
          const reply = this.handleCommand(cmd, isAdmin);
          if (reply) {
            await msg.reply({ content: reply, allowedMentions: { parse: [] } });
            return;
          }
          // !c <메시지> 또는 !claude — 명시적 Claude 라우팅
          const m = /^!(c|claude)\s+(.+)/is.exec(content);
          if (m && isAdmin) {
            await this.routeToClaude(msg, m[2].trim());
            return;
          }
          await msg.reply(`알 수 없는 명령: \`${cmd}\` — \`!help\` 참고`).catch(() => undefined);
        } catch (err) {
          this.logger.error(`명령어 처리 실패: ${(err as Error).message}`);
          await msg.reply(`❌ 에러: \`${(err as Error).message}\``).catch(() => undefined);
        }
        return;
      }

      // prefix 없는 일반 메시지 — 화이트리스트만 Claude 자동 라우팅
      if (!isAdmin) return;
      await this.routeToClaude(msg, content);
    });

    try {
      await this.client.login(this.token);
    } catch (err) {
      this.logger.error(`Discord 로그인 실패: ${(err as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.destroy();
      this.client = null;
    }
  }

  private handleCommand(cmd: string, isAdmin: boolean): string | null {
    if (['!status', '!상태', '!s'].includes(cmd)) return this.buildStatus();
    if (['!briefing', '!브리핑', '!b'].includes(cmd)) return this.buildBriefing();
    if (['!projects', '!프로젝트', '!p'].includes(cmd)) return this.buildProjects();
    if (['!sessions', '!세션'].includes(cmd)) return this.buildSessions();
    if (['!help', '!도움말', '!h'].includes(cmd)) return this.buildHelp(isAdmin);
    return null;
  }

  // ---------- Claude 자동 라우팅 ----------

  private async routeToClaude(msg: Message, prompt: string): Promise<void> {
    if (!prompt) return;

    // rate limit 중이면 큐에 저장
    if (this.rateLimitUntil && Date.now() < this.rateLimitUntil.getTime()) {
      this.rateLimitQueue.push({ msg, prompt });
      await msg
        .reply(
          `⏸ rate limit 중. ${this.formatHM(this.rateLimitUntil)} 이후 자동 재개. (큐 ${this.rateLimitQueue.length}개)`,
        )
        .catch(() => undefined);
      return;
    }

    if (this.runner.isBusy(msg.author.id)) {
      await msg.reply('⏳ 이전 작업 진행 중 — 끝나면 큐 순서로 처리됩니다.').catch(() => undefined);
    }

    await msg.react('⏳').catch(() => undefined);
    const result = await this.runner.run(prompt, msg.author.id);

    if (result.rateLimited) {
      this.rateLimitUntil = result.resetAt ?? new Date(Date.now() + 5 * 3600 * 1000);
      this.rateLimitQueue.push({ msg, prompt });
      await msg.react('⛔').catch(() => undefined);
      const waitMin = Math.ceil((this.rateLimitUntil.getTime() - Date.now()) / 60000);
      await msg
        .reply(
          `⛔ Claude 한도 도달 — ${this.formatHM(this.rateLimitUntil)} 에 자동 재개 (~${waitMin}분 후). 큐에 저장됨.`,
        )
        .catch(() => undefined);
      void this.rateLimitWaiter();
      return;
    }

    if (!result.ok) {
      await msg.react('❌').catch(() => undefined);
      const detail = result.stderr || `exit ${result.exitCode}`;
      await msg.reply(`❌ 실패\n\`\`\`\n${detail.slice(0, 1500)}\n\`\`\``).catch(() => undefined);
      return;
    }

    await msg.react('✅').catch(() => undefined);
    const reply = result.stdout || '_(빈 응답)_';
    for (const chunk of this.splitForDiscord(reply)) {
      await msg
        .reply({ content: `\`\`\`\n${chunk}\n\`\`\``, allowedMentions: { parse: [] } })
        .catch(() => undefined);
    }
  }

  private async rateLimitWaiter(): Promise<void> {
    if (this.rateWaiterRunning) return;
    this.rateWaiterRunning = true;
    try {
      const until = this.rateLimitUntil;
      if (!until) return;
      const waitMs = until.getTime() - Date.now() + 60_000; // 1분 여유
      if (waitMs > 0) {
        this.logger.log(
          `[rate-limit] ${this.formatHM(until)} 까지 ${Math.round(waitMs / 1000)}s 대기`,
        );
        await new Promise((r) => setTimeout(r, waitMs));
      }
      this.rateLimitUntil = null;

      const queue = [...this.rateLimitQueue];
      this.rateLimitQueue = [];
      for (const item of queue) {
        await item.msg
          .reply({
            content: `▶ rate limit 풀림 — 자동 재시작: \`${item.prompt.slice(0, 60)}${item.prompt.length > 60 ? '...' : ''}\``,
          })
          .catch(() => undefined);
        await this.routeToClaude(item.msg, item.prompt);
      }
    } finally {
      this.rateWaiterRunning = false;
    }
  }

  private splitForDiscord(text: string, maxChars = 1900): string[] {
    if (text.length <= maxChars) return [text];
    const out: string[] = [];
    let cur = '';
    for (const line of text.split('\n')) {
      if (cur.length + line.length + 1 > maxChars) {
        out.push(cur);
        cur = '';
      }
      cur += (cur ? '\n' : '') + line;
    }
    if (cur) out.push(cur);
    return out;
  }

  private formatHM(d: Date): string {
    const M = (d.getMonth() + 1).toString().padStart(2, '0');
    const D = d.getDate().toString().padStart(2, '0');
    const h = d.getHours().toString().padStart(2, '0');
    const m = d.getMinutes().toString().padStart(2, '0');
    return `${M}/${D} ${h}:${m}`;
  }

  // ---------- builders ----------

  private buildStatus(): string {
    const device = this.dashSvc.deviceInfo();
    const overview = this.briefingSvc.briefingOverview();
    const cliStr = device.cli ? `✅ ${device.cli.version}` : '❌ 미설치';
    const deskStr = device.desktop.installed ? '✅ 설치됨' : '❌ 미설치';
    return [
      `📊 **현재 상태** | ${this.now()}`,
      '```',
      `CLAUDE CLI:      ${cliStr}`,
      `CLAUDE Desktop:  ${deskStr}`,
      `활성 세션:       ${overview.sessionCount}`,
      `전체 프로젝트:   ${overview.projectCount}`,
      `전체 태스크:     ${overview.taskCount}`,
      '```',
    ].join('\n');
  }

  private buildBriefing(): string {
    const activity = this.briefingSvc.briefingActivity();
    const approvals = this.briefingSvc.briefingPendingApprovals();
    const schedule = this.briefingSvc.briefingSchedule();
    const activeTasks = schedule.tasks.filter((t) => t.lockActive).length;
    const pending = approvals.pending;
    const pendingLines = pending.length
      ? pending
          .slice(0, 3)
          .map((p) => `• ${p.project} — ${p.tool} (${p.ageSeconds}s 전)`)
          .join('\n')
      : '_없음_';
    return [
      `📋 **오늘 브리핑** | ${this.now()}`,
      '```',
      `오늘 명령:      ${activity.today.commandCount}회`,
      `오늘 프로젝트:  ${activity.today.projectCount}개`,
      `진행 중 태스크: ${activeTasks}`,
      '```',
      `**⏳ 승인 대기 (${pending.length})**`,
      pendingLines,
    ].join('\n');
  }

  private buildProjects(): string {
    const data = this.briefingSvc.briefingProjectsSummary();
    const summaries = data.summaries.slice(0, 5);
    if (summaries.length === 0) return '_프로젝트 데이터 없음_';
    const lines = summaries.map((s) => `• **${s.displayName}** — 세션 ${s.sessionCount}회`);
    return ['🚀 **최근 프로젝트 Top 5**', ...lines].join('\n');
  }

  private buildSessions(): string {
    const status = this.dashSvc.getSystemStatus();
    const sessions = status.sessions;
    if (sessions.length === 0) return '🟢 활성 세션: 0';
    const lines = sessions.slice(0, 5).map((s) => {
      const sid = (s.sessionId || '?').slice(0, 8);
      return `• \`${sid}\` — ${s.project}`;
    });
    return [`🟢 **활성 세션 (${sessions.length})**`, ...lines].join('\n');
  }

  private buildHelp(isAdmin: boolean): string {
    const base = [
      '**🤖 Claude 대시보드 봇 명령어**',
      '```',
      '!status    !상태   !s    현재 시스템 상태',
      '!briefing  !브리핑       오늘 활동 + 승인 대기',
      '!projects  !프로젝트     최근 프로젝트 Top 5',
      '!sessions  !세션         활성 세션 상세',
      '!help      !도움말       이 도움말',
      '```',
    ];
    if (isAdmin) {
      base.push(
        '',
        '**🔒 Claude 인터랙티브 (화이트리스트 전용)**',
        '```',
        '<자유 메시지>           prefix 없이 보내면 Claude로 자동 라우팅 (claude -p)',
        '!c <메시지>             명시적 라우팅',
        '```',
      );
    }
    return base.join('\n');
  }

  // ---------- utils ----------

  private now(): string {
    const d = new Date();
    return `${(d.getMonth() + 1).toString().padStart(2, '0')}/${d
      .getDate()
      .toString()
      .padStart(2, '0')} ${d.getHours().toString().padStart(2, '0')}:${d
      .getMinutes()
      .toString()
      .padStart(2, '0')}`;
  }
}
