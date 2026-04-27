import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { DashboardModule } from '../dashboard/dashboard.module';
import { BotService } from './bot.service';
import { ClaudeRunnerService } from './claude-runner.service';
import { ReporterService } from './reporter.service';

@Module({
  imports: [ScheduleModule.forRoot(), DashboardModule],
  providers: [ReporterService, BotService, ClaudeRunnerService],
})
export class DiscordModule {}
