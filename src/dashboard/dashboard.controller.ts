import { Controller, Get } from '@nestjs/common';

import { DashboardService } from './dashboard.service';

/**
 * server.py 의 GET endpoints 1:1 매핑.
 * (POST /api/open-folder 는 Docker 컨테이너 안에서 의미 없음 — 의도적으로 제외)
 */
@Controller('api')
export class DashboardController {
  constructor(private readonly svc: DashboardService) {}

  @Get('claude-md')
  claudeMd() {
    return this.svc.getClaudeMd();
  }

  @Get('settings')
  settings() {
    return this.svc.getSettings();
  }

  @Get('system/status')
  systemStatus() {
    return this.svc.getSystemStatus();
  }

  @Get('skills')
  skills() {
    return this.svc.listSkills();
  }

  @Get('agents')
  agents() {
    return this.svc.listAgents();
  }

  @Get('hooks')
  hooks() {
    return this.svc.getHooks();
  }

  @Get('plugins')
  plugins() {
    return this.svc.listPluginsApi();
  }

  @Get('connectors')
  connectors() {
    return this.svc.listConnectors();
  }

  @Get('projects')
  projects() {
    return this.svc.listProjects();
  }

  @Get('guide/recommended-settings')
  recommendedSettings() {
    return this.svc.getRecommendedSettings();
  }

  @Get('device/info')
  deviceInfo() {
    return this.svc.deviceInfo();
  }
}
