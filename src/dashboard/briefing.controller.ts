import { Controller, Get } from '@nestjs/common';

import { BriefingService } from './briefing.service';

@Controller('api/briefing')
export class BriefingController {
  constructor(private readonly svc: BriefingService) {}

  @Get('overview')
  overview() {
    return this.svc.briefingOverview();
  }

  @Get('devices')
  devices() {
    return this.svc.briefingDevices();
  }

  @Get('activity')
  activity() {
    return this.svc.briefingActivity();
  }

  @Get('schedule')
  schedule() {
    return this.svc.briefingSchedule();
  }

  @Get('projects-summary')
  projectsSummary() {
    return this.svc.briefingProjectsSummary();
  }

  @Get('pending-approvals')
  pendingApprovals() {
    return this.svc.briefingPendingApprovals();
  }
}
