import { Module } from '@nestjs/common';

import { BriefingController } from './briefing.controller';
import { BriefingService } from './briefing.service';
import { ClaudeFsService } from './claude-fs.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  controllers: [DashboardController, BriefingController],
  providers: [ClaudeFsService, DashboardService, BriefingService],
  exports: [ClaudeFsService, DashboardService, BriefingService],
})
export class DashboardModule {}
