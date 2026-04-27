import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';

import { BriefingService } from '../dashboard/briefing.service';
import { DashboardService } from '../dashboard/dashboard.service';

@Injectable()
export class ReporterService implements OnModuleInit {
  private readonly logger = new Logger(ReporterService.name);
  private readonly webhookUrl: string;
  private readonly mention: string;

  constructor(
    private readonly config: ConfigService,
    private readonly dashSvc: DashboardService,
    private readonly briefingSvc: BriefingService,
  ) {
    this.webhookUrl = this.config.get<string>('DISCORD_WEBHOOK_URL') || '';
    this.mention = this.config.get<string>('DISCORD_MENTION') || '';
  }

  onModuleInit(): void {
    if (this.webhookUrl) {
      this.logger.log('Discord 리포터 활성화 (1시간 주기 + RunAtLoad 1회)');
      // 컨테이너 시작 직후 한번 발송
      void this.sendReport();
    } else {
      this.logger.warn('DISCORD_WEBHOOK_URL 미설정 — 리포터 비활성');
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async hourlyReport(): Promise<void> {
    if (!this.webhookUrl) return;
    await this.sendReport();
  }

  private async sendReport(): Promise<void> {
    try {
      const content = this.buildContent();
      const res = await fetch(this.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) {
        this.logger.warn(`Discord webhook 실패 — HTTP ${res.status}`);
      } else {
        this.logger.log('Discord 리포트 전송 완료');
      }
    } catch (err) {
      this.logger.error(`리포트 전송 에러: ${(err as Error).message}`);
    }
  }

  private buildContent(): string {
    const device = this.dashSvc.deviceInfo();
    const overview = this.briefingSvc.briefingOverview();
    const activity = this.briefingSvc.briefingActivity();
    const summary = this.briefingSvc.briefingProjectsSummary();
    const approvals = this.briefingSvc.briefingPendingApprovals();
    const schedule = this.briefingSvc.briefingSchedule();

    const cliStr = device.cli ? `✅ ${device.cli.version}` : '❌ 미설치';
    const deskStr = device.desktop.installed ? '✅ 설치됨' : '❌ 미설치';
    const todayCmds = activity.today.commandCount;
    const todayProj = activity.today.projectCount;
    const activeTasks = schedule.tasks.filter((t) => t.lockActive).length;

    const topProjects = summary.summaries
      .slice(0, 3)
      .map((s) => `• ${s.displayName} (세션 ${s.sessionCount})`)
      .join('\n');

    const pending = approvals.pending;
    const pendingText = pending.length
      ? pending
          .slice(0, 3)
          .map((p) => `• ${p.project} — ${p.tool} (${p.ageSeconds}s 전)`)
          .join('\n')
      : '_없음_';

    const now = new Date();
    const stamp = `${(now.getMonth() + 1).toString().padStart(2, '0')}/${now
      .getDate()
      .toString()
      .padStart(2, '0')} ${now.getHours().toString().padStart(2, '0')}:${now
      .getMinutes()
      .toString()
      .padStart(2, '0')}`;

    const body = [
      `📊 **Claude 워크스페이스 상태** | ${stamp}`,
      '',
      '**🖥 시스템**',
      '```',
      `CLAUDE CLI:      ${cliStr}`,
      `CLAUDE Desktop:  ${deskStr}`,
      '```',
      '',
      '**📋 브리핑 (Today)**',
      '```',
      `오늘 명령:    ${todayCmds}회`,
      `오늘 프로젝트: ${todayProj}개`,
      `활성 세션:    ${overview.sessionCount}`,
      `진행 중 태스크: ${activeTasks}`,
      '```',
      '',
      '**🚀 최근 프로젝트 Top 3**',
      topProjects || '_없음_',
      '',
      `**⏳ 승인 대기 (${pending.length})**`,
      pendingText,
      '',
      '**📈 누적**',
      `\`전체 프로젝트 ${overview.projectCount} · 전체 태스크 ${overview.taskCount}\``,
    ].join('\n');

    return this.mention ? `${this.mention}\n${body}` : body;
  }
}
