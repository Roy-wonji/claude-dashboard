import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

import { ClaudeFsService } from './claude-fs.service';
import { DashboardService } from './dashboard.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface BriefingOverview {
  projectCount: number;
  taskCount: number;
  sessionCount: number;
  commandCount: number;
  todayProjectCount: number;
  lastUpdate: number;
}

export interface DeviceBriefing {
  id: string;
  label: string;
  projectCount: number;
  recentProjects: { displayName: string; path: string; lastActivity: number }[];
}

export interface ProjectSummary {
  displayName: string;
  cwd: string;
  device: string;
  sessionCount: number;
  lastActivity: number;
  firstRequest: string;
  lastResult: string;
}

export interface ScheduledTask {
  id: string;
  title: string;
  name: string;
  description: string;
  updatedAt: number | null;
}

export interface RunningTask {
  id: string;
  kind: string;
  teamName: string;
  totalCount: number;
  completedCount: number;
  lockActive: boolean;
  device: string;
  updatedAt: number | null;
  subtasks: { id: string; subject: string; description: string; status: string }[];
}

export interface PendingApproval {
  project: string;
  tool: string;
  device: string;
  ageSeconds: number;
  sessionId: string;
}

interface HistoryEntry {
  timestamp?: number;
  project?: string;
  display?: string;
}

@Injectable()
export class BriefingService {
  private readonly todosDir: string;
  private readonly tasksDir: string;
  private readonly scheduledTasksDir: string;
  private readonly historyJsonl: string;

  constructor(
    private readonly fsSvc: ClaudeFsService,
    private readonly dashSvc: DashboardService,
  ) {
    this.todosDir = path.join(this.fsSvc.base, 'todos');
    this.tasksDir = path.join(this.fsSvc.base, 'tasks');
    this.scheduledTasksDir = path.join(this.fsSvc.base, 'scheduled-tasks');
    this.historyJsonl = path.join(this.fsSvc.base, 'history.jsonl');
  }

  // ---------- /api/briefing/overview ----------

  briefingOverview(): BriefingOverview {
    const today = this.todayHistoryStats();
    return {
      projectCount: this.countProjects(),
      taskCount: this.countTasksInTodos(),
      sessionCount: this.countActiveSessions(),
      commandCount: today.commandCount,
      todayProjectCount: today.projectCount,
      lastUpdate: Date.now(),
    };
  }

  // ---------- /api/briefing/devices ----------

  briefingDevices(): { devices: DeviceBriefing[] } {
    type DeviceBucket = Record<string, { displayName: string; path: string; lastActivity: number }>;
    const byDevice: Record<string, DeviceBucket> = { 맥미니: {}, 맥북: {} };

    for (const entry of this.iterHistoryRecent(3000)) {
      const proj = entry.project;
      const ts = entry.timestamp;
      if (!proj || typeof ts !== 'number') continue;
      const device = this.dashSvc.classifyCwdToDevice(proj);
      const bucket = byDevice[device];
      if (!bucket) continue;
      const slot = bucket[proj] ?? {
        displayName: path.basename(proj) || proj,
        path: proj,
        lastActivity: 0,
      };
      if (ts > slot.lastActivity) slot.lastActivity = ts;
      bucket[proj] = slot;
    }

    const devices: DeviceBriefing[] = [];
    for (const [label, bucket] of Object.entries(byDevice)) {
      const values = Object.values(bucket);
      if (values.length === 0) continue;
      const recent = values.sort((a, b) => b.lastActivity - a.lastActivity).slice(0, 8);
      devices.push({
        id: label === '맥미니' ? 'gimsuho' : 'kimsuho',
        label,
        projectCount: values.length,
        recentProjects: recent,
      });
    }
    return { devices };
  }

  // ---------- /api/briefing/activity ----------

  briefingActivity(): {
    today: { commandCount: number; projectCount: number };
    activities: unknown[];
  } {
    const today = this.todayHistoryStats();
    return {
      today: { commandCount: today.commandCount, projectCount: today.projectCount },
      activities: [],
    };
  }

  // ---------- /api/briefing/schedule ----------

  briefingSchedule(): { scheduled: ScheduledTask[]; tasks: RunningTask[] } {
    return {
      scheduled: this.readScheduledTasks(),
      tasks: this.readTasks(),
    };
  }

  private readScheduledTasks(): ScheduledTask[] {
    const out: ScheduledTask[] = [];
    if (!this.fsSvc.exists(this.scheduledTasksDir)) return out;
    for (const name of this.fsSvc.listEntries(this.scheduledTasksDir)) {
      const d = path.join(this.scheduledTasksDir, name);
      if (!this.fsSvc.isDirectory(d)) continue;
      const skillMd = path.join(d, 'SKILL.md');
      let meta: Record<string, string> = {};
      let updatedAt: number | null = null;
      if (this.fsSvc.exists(skillMd)) {
        meta = this.fsSvc.parseFrontmatter(this.fsSvc.safeRead(skillMd, 4000));
        try {
          updatedAt = Math.floor(fs.statSync(skillMd).mtimeMs);
        } catch {
          updatedAt = null;
        }
      }
      out.push({
        id: name,
        title: meta.name || name,
        name: meta.name || name,
        description: meta.description || '',
        updatedAt,
      });
    }
    return out;
  }

  private readTasks(): RunningTask[] {
    const out: RunningTask[] = [];
    if (!this.fsSvc.exists(this.tasksDir)) return out;
    const device = this.deviceLabel(os.hostname());
    for (const name of this.fsSvc.listEntries(this.tasksDir)) {
      const d = path.join(this.tasksDir, name);
      if (!this.fsSvc.isDirectory(d)) continue;
      const isUuid = UUID_RE.test(name);
      const kind = isUuid ? 'agent' : 'named';

      const subtasks: RunningTask['subtasks'] = [];
      try {
        for (const f of this.fsSvc.filesWithSuffix(d, '.json')) {
          const data = this.fsSvc.safeReadJson<Record<string, unknown>>(f);
          if (!data || typeof data !== 'object') continue;
          subtasks.push({
            id: (data.id as string) || path.basename(f, '.json'),
            subject: (data.subject as string) || '',
            description: ((data.description as string) || '').slice(0, 200),
            status: (data.status as string) || 'pending',
          });
        }
      } catch {
        // continue
      }

      const totalCount = subtasks.length;
      const completedCount = subtasks.filter((s) => s.status === 'completed').length;
      const lockActive = this.fsSvc.exists(path.join(d, '.lock'));
      let updatedAt: number | null = null;
      try {
        updatedAt = Math.floor(fs.statSync(d).mtimeMs);
      } catch {
        updatedAt = null;
      }

      out.push({
        id: name,
        kind,
        teamName: isUuid ? '' : name,
        totalCount,
        completedCount,
        lockActive,
        device,
        updatedAt,
        subtasks,
      });
    }
    return out;
  }

  // ---------- /api/briefing/projects-summary ----------

  briefingProjectsSummary(): {
    summaries: ProjectSummary[];
    projects: { name: string; path: string; raw: string; hasClaudeMd: boolean }[];
  } {
    return {
      summaries: this.projectsSummary(),
      projects: this.dashSvc.listProjects().projects,
    };
  }

  private projectsSummary(): ProjectSummary[] {
    type Slot = ProjectSummary & { firstTs: number };
    const byProject: Record<string, Slot> = {};
    for (const entry of this.iterHistoryRecent(5000)) {
      const proj = entry.project;
      const ts = entry.timestamp;
      if (!proj || typeof ts !== 'number') continue;
      const display = (entry.display || '').trim();
      const slot: Slot = byProject[proj] ?? {
        displayName: path.basename(proj) || proj,
        cwd: proj,
        device: this.dashSvc.classifyCwdToDevice(proj),
        sessionCount: 0,
        lastActivity: 0,
        firstRequest: '',
        firstTs: 0,
        lastResult: '',
      };
      slot.sessionCount += 1;
      if (ts > slot.lastActivity) {
        slot.lastActivity = ts;
        if (display) slot.lastResult = display.slice(0, 160);
      }
      if (slot.firstTs === 0 || ts < slot.firstTs) {
        slot.firstTs = ts;
        if (display) slot.firstRequest = display.slice(0, 160);
      }
      byProject[proj] = slot;
    }
    return Object.values(byProject)
      .sort((a, b) => b.lastActivity - a.lastActivity)
      .slice(0, 20)
      .map(
        (s): ProjectSummary => ({
          displayName: s.displayName,
          cwd: s.cwd,
          device: s.device,
          sessionCount: s.sessionCount,
          lastActivity: s.lastActivity,
          firstRequest: s.firstRequest,
          lastResult: s.lastResult,
        }),
      );
  }

  // ---------- /api/briefing/pending-approvals ----------

  briefingPendingApprovals(): { approvals: unknown[]; pending: PendingApproval[] } {
    const out: PendingApproval[] = [];
    if (!this.fsSvc.exists(this.fsSvc.sessionsDir)) {
      return { approvals: [], pending: out };
    }

    const nowMs = Date.now();
    for (const sessionFile of this.fsSvc.filesWithSuffix(this.fsSvc.sessionsDir, '.json')) {
      const sd = this.fsSvc.safeReadJson<Record<string, unknown>>(sessionFile);
      if (!sd || typeof sd !== 'object') continue;
      const sid = sd.sessionId as string | undefined;
      const cwd = (sd.cwd as string) || '';
      if (!sid) continue;

      // projects/*/SID.jsonl 찾기
      let jsonl: string | null = null;
      if (this.fsSvc.exists(this.fsSvc.projectsDir)) {
        for (const projName of this.fsSvc.listEntries(this.fsSvc.projectsDir)) {
          const candidate = path.join(this.fsSvc.projectsDir, projName, `${sid}.jsonl`);
          if (this.fsSvc.exists(candidate)) {
            jsonl = candidate;
            break;
          }
        }
      }
      if (!jsonl) continue;

      const text = this.fsSvc.safeRead(jsonl);
      const lines = text.split('\n').slice(-150);
      let lastTool: string | null = null;
      let lastTsMs: number | null = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (!line) continue;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.type !== 'assistant') continue;
        const message = (msg.message as Record<string, unknown>) || {};
        const content = message.content;
        if (!Array.isArray(content)) continue;
        let toolName: string | null = null;
        for (const c of content) {
          if (c && typeof c === 'object' && (c as Record<string, unknown>).type === 'tool_use') {
            toolName = ((c as Record<string, unknown>).name as string) || null;
            break;
          }
        }
        if (toolName) {
          const tsStr = (msg.timestamp as string) || '';
          try {
            const ts = new Date(tsStr.replace('Z', '+00:00')).getTime();
            if (!Number.isNaN(ts)) lastTsMs = ts;
          } catch {
            lastTsMs = null;
          }
          lastTool = toolName;
          break;
        }
      }

      if (!lastTool) continue;
      const ageSeconds = lastTsMs ? Math.max(0, Math.floor((nowMs - lastTsMs) / 1000)) : 0;
      out.push({
        project: path.basename(cwd) || sid.slice(0, 8),
        tool: lastTool,
        device: this.dashSvc.classifyCwdToDevice(cwd),
        ageSeconds,
        sessionId: sid,
      });
    }

    out.sort((a, b) => a.ageSeconds - b.ageSeconds);
    return { approvals: [], pending: out };
  }

  // ---------- helpers ----------

  private countProjects(): number {
    if (!this.fsSvc.exists(this.fsSvc.projectsDir)) return 0;
    return this.fsSvc
      .listEntries(this.fsSvc.projectsDir)
      .filter((n) => this.fsSvc.isDirectory(path.join(this.fsSvc.projectsDir, n))).length;
  }

  private countActiveSessions(): number {
    if (!this.fsSvc.exists(this.fsSvc.sessionsDir)) return 0;
    return this.fsSvc.filesWithSuffix(this.fsSvc.sessionsDir, '.json').length;
  }

  private countTasksInTodos(): number {
    if (!this.fsSvc.exists(this.todosDir)) return 0;
    let total = 0;
    for (const f of this.fsSvc.filesWithSuffix(this.todosDir, '.json')) {
      const data = this.fsSvc.safeReadJson<unknown>(f);
      if (Array.isArray(data)) total += data.length;
    }
    return total;
  }

  private todayStartTsMs(): number {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  private todayHistoryStats(): { commandCount: number; projectCount: number } {
    const todayStart = this.todayStartTsMs();
    let cmdCount = 0;
    const projectsToday = new Set<string>();
    for (const entry of this.iterHistoryRecent()) {
      if (typeof entry.timestamp !== 'number') continue;
      if (entry.timestamp >= todayStart) {
        cmdCount += 1;
        if (entry.project) projectsToday.add(entry.project);
      }
    }
    return { commandCount: cmdCount, projectCount: projectsToday.size };
  }

  private *iterHistoryRecent(limitLines = 5000): Generator<HistoryEntry> {
    if (!this.fsSvc.exists(this.historyJsonl)) return;
    const text = this.fsSvc.safeRead(this.historyJsonl);
    if (!text) return;
    const allLines = text.split('\n');
    const lines = allLines.slice(-limitLines);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      try {
        yield JSON.parse(line) as HistoryEntry;
      } catch {
        continue;
      }
    }
  }

  private deviceLabel(hostname: string): string {
    const h = hostname.toLowerCase();
    if (h.includes('macbook') || h.includes('mbp')) return '맥북';
    if (h.includes('macmini') || h.includes('mac-mini') || h.includes('mini')) return '맥미니';
    return hostname;
  }
}
