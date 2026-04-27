import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';

import { ClaudeFsService } from './claude-fs.service';

export interface SkillEntry {
  id: string;
  name: string;
  path: string;
  description: string;
  source: string;
  scope: string;
}

export interface AgentEntry {
  id: string;
  name: string;
  description: string;
  model: string;
  tools: string[];
  scope: string;
  scopeLabel: string;
  source: string;
  path: string;
}

export interface PluginEntry {
  id: string;
  name: string;
  marketplace: string;
  version: string;
  scope: string;
  enabled: boolean;
  installPath: string;
  installedAt: string;
  lastUpdated: string;
}

export interface ConnectorEntry {
  id: string;
  name: string;
  type: string;
  command: string;
  args: unknown[];
  env: Record<string, unknown>;
  scope: string;
  enabled: boolean;
  tools: unknown[];
}

export interface SessionEntry {
  pid: number | null;
  sessionId: string | null;
  workspace: string;
  project: string;
  kind: string;
  entrypoint: string;
  startedAt: number | null;
  cpu: string;
  lastCommand: string;
}

@Injectable()
export class DashboardService {
  // mirror 파일 위치 (host: ~/claude-dashboard/extra-settings, docker: env 로 override)
  private readonly extraSettingsDir: string;

  constructor(
    private readonly fsSvc: ClaudeFsService,
    private readonly config: ConfigService,
  ) {
    const fromEnv = this.config.get<string>('EXTRA_WORKSPACE_SETTINGS_DIR');
    this.extraSettingsDir =
      fromEnv && fromEnv.trim()
        ? fromEnv
        : path.join(process.env.HOME || '', 'claude-dashboard', 'extra-settings');
  }

  // ---------- /api/claude-md ----------

  getClaudeMd(): { sections: { title: string; content: string[] }[]; raw: string } {
    const raw = this.fsSvc.safeRead(path.join(this.fsSvc.base, 'CLAUDE.md'));
    return { sections: this.parseSections(raw), raw };
  }

  private parseSections(raw: string): { title: string; content: string[] }[] {
    const sections: { title: string; content: string[] }[] = [];
    let cur: { title: string; content: string[] } | null = null;
    for (const line of raw.split('\n')) {
      const m = /^(#{1,3})\s+(.*)/.exec(line);
      if (m) {
        if (cur) sections.push(cur);
        cur = { title: m[2].trim(), content: [] };
      } else {
        if (cur === null) cur = { title: 'intro', content: [] };
        if (line.trim()) cur.content.push(line);
      }
    }
    if (cur) sections.push(cur);
    return sections;
  }

  // ---------- /api/settings ----------

  getSettings(): Record<string, unknown> {
    return this.fsSvc.safeReadJson<Record<string, unknown>>(this.fsSvc.settingsJson) ?? {};
  }

  // ---------- /api/system/status ----------

  getSystemStatus(): {
    hooks: Record<string, unknown>[];
    permissions: { allow: string[]; deny: string[] };
    sessions: SessionEntry[];
    settings: Record<string, unknown>;
  } {
    const s = this.getSettings();
    const permissions = this.normalizePermissions(s.permissions);
    const hooksOut: Record<string, unknown>[] = [];
    const h = (s.hooks ?? {}) as Record<string, unknown>;
    if (h && typeof h === 'object') {
      for (const [event, items] of Object.entries(h)) {
        if (Array.isArray(items)) {
          for (const item of items) {
            if (item && typeof item === 'object') {
              hooksOut.push({ event, ...(item as Record<string, unknown>) });
            } else {
              hooksOut.push({ event, value: String(item) });
            }
          }
        }
      }
    }
    return {
      hooks: hooksOut,
      permissions,
      sessions: this.runningSessions(),
      settings: s,
    };
  }

  private runningSessions(): SessionEntry[] {
    if (!this.fsSvc.exists(this.fsSvc.sessionsDir)) return [];
    const out: SessionEntry[] = [];
    for (const file of this.fsSvc.filesWithSuffix(this.fsSvc.sessionsDir, '.json')) {
      const data = this.fsSvc.safeReadJson<Record<string, unknown>>(file);
      if (!data || typeof data !== 'object') continue;
      const cwd = (data.cwd as string) || '';
      const device = this.classifyCwdToDevice(cwd);
      out.push({
        pid: (data.pid as number) ?? null,
        sessionId: (data.sessionId as string) ?? null,
        workspace: this.rewriteWorkspace(cwd, device),
        project: cwd ? path.basename(cwd) : (data.kind as string) || 'Claude Code',
        kind: (data.kind as string) || '',
        entrypoint: (data.entrypoint as string) || '',
        startedAt: (data.startedAt as number) ?? null,
        cpu: '1.0',
        lastCommand: '',
      });
    }
    return out;
  }

  // ---------- /api/skills ----------

  listSkills(): SkillEntry[] {
    if (!this.fsSvc.exists(this.fsSvc.skillsDir)) return [];
    const out: SkillEntry[] = [];
    for (const name of this.fsSvc.listEntries(this.fsSvc.skillsDir)) {
      const p = path.join(this.fsSvc.skillsDir, name);
      let isDirOrLink = false;
      try {
        const stat = fs.lstatSync(p);
        isDirOrLink = stat.isDirectory() || stat.isSymbolicLink();
      } catch {
        // skip
      }
      if (!isDirOrLink) continue;
      const skillMd = path.join(p, 'SKILL.md');
      const meta = this.fsSvc.exists(skillMd)
        ? this.fsSvc.parseFrontmatter(this.fsSvc.safeRead(skillMd, 2000))
        : {};
      out.push({
        id: name,
        name: meta.name || name,
        path: p,
        description: meta.description || '',
        source: 'user',
        scope: 'user',
      });
    }
    return out;
  }

  // ---------- /api/agents ----------

  listAgents(): { agents: AgentEntry[] } {
    if (!this.fsSvc.exists(this.fsSvc.agentsDir)) return { agents: [] };
    const agents: AgentEntry[] = [];
    for (const file of this.fsSvc.filesWithSuffix(this.fsSvc.agentsDir, '.md')) {
      const meta = this.fsSvc.parseFrontmatter(this.fsSvc.safeRead(file, 4000));
      const stem = path.basename(file, '.md');
      agents.push({
        id: stem,
        name: meta.name || stem,
        description: meta.description || '',
        model: meta.model || 'inherit',
        tools: this.parseToolsField(meta.tools || ''),
        scope: 'global',
        scopeLabel: '',
        source: 'user',
        path: file,
      });
    }
    return { agents };
  }

  private parseToolsField(raw: string): string[] {
    if (!raw) return [];
    const t = raw.trim();
    if (t.startsWith('[')) {
      try {
        const arr = JSON.parse(t) as unknown[];
        return arr.filter((x) => x !== null && x !== undefined).map((x) => String(x));
      } catch {
        // fall through
      }
    }
    return t
      .split(',')
      .map((x) => x.trim().replace(/^["']|["']$/g, ''))
      .filter((x) => x);
  }

  // ---------- /api/hooks ----------

  getHooks(): {
    hooks: Record<string, unknown>[];
    permissions: { allow: string[]; deny: string[] };
  } {
    const s = this.getSettings();
    const permissions = this.normalizePermissions(s.permissions);

    type Source = [string, Record<string, unknown>];
    const sources: Source[] = [['global', (s.hooks as Record<string, unknown>) || {}]];

    if (this.fsSvc.exists(this.extraSettingsDir)) {
      const extras = this.fsSvc.filesWithSuffix(this.extraSettingsDir, '-settings.json');
      for (const sp of extras) {
        const ws = this.fsSvc.safeReadJson<Record<string, unknown>>(sp);
        if (!ws) continue;
        let name = path.basename(sp, '.json');
        if (name.endsWith('-settings')) name = name.slice(0, -'-settings'.length);
        sources.push([`workspace:${name}`, (ws.hooks as Record<string, unknown>) || {}]);
      }
    }

    const hooksOut: Record<string, unknown>[] = [];
    for (const [scope, raw] of sources) {
      if (!raw || typeof raw !== 'object') continue;
      for (const [event, items] of Object.entries(raw)) {
        if (!Array.isArray(items)) continue;
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const sub = obj.hooks;
          const matcher = obj.matcher;
          if (Array.isArray(sub) && sub.length > 0) {
            for (const sh of sub) {
              const entry: Record<string, unknown> = { event, scope };
              if (matcher) entry.matcher = matcher;
              if (sh && typeof sh === 'object') Object.assign(entry, sh);
              hooksOut.push(entry);
            }
          } else {
            const entry: Record<string, unknown> = { event, scope };
            for (const [k, v] of Object.entries(obj)) {
              if (k !== 'hooks') entry[k] = v;
            }
            hooksOut.push(entry);
          }
        }
      }
    }
    return { hooks: hooksOut, permissions };
  }

  // ---------- /api/plugins ----------

  listPluginsApi(): PluginEntry[] {
    if (!this.fsSvc.exists(this.fsSvc.installedPluginsJson)) return [];
    const data = this.fsSvc.safeReadJson<Record<string, unknown>>(this.fsSvc.installedPluginsJson);
    if (!data) return [];
    const pluginsRaw = (data.plugins ?? {}) as Record<string, unknown>;
    const settings = this.getSettings();
    const enabledMap = (settings.enabledPlugins ?? {}) as Record<string, unknown>;

    const out: PluginEntry[] = [];
    if (typeof pluginsRaw !== 'object') return out;
    for (const [pluginId, installs] of Object.entries(pluginsRaw)) {
      if (!Array.isArray(installs) || installs.length === 0) continue;
      const last = installs[installs.length - 1];
      const latest = typeof last === 'object' && last ? (last as Record<string, unknown>) : {};
      const [name, marketplace] = pluginId.includes('@')
        ? pluginId.split('@', 2)
        : [pluginId, 'unknown'];
      out.push({
        id: pluginId,
        name,
        marketplace,
        version: (latest.version as string) || '',
        scope: (latest.scope as string) || 'user',
        enabled: Boolean(enabledMap[pluginId]),
        installPath: (latest.installPath as string) || '',
        installedAt: (latest.installedAt as string) || '',
        lastUpdated: (latest.lastUpdated as string) || '',
      });
    }
    return out;
  }

  // ---------- /api/connectors ----------

  listConnectors(): { platform: ConnectorEntry[]; local: ConnectorEntry[] } {
    const platform: ConnectorEntry[] = [];
    const local: ConnectorEntry[] = [];

    if (this.fsSvc.exists(this.fsSvc.claudeJson)) {
      const data = this.fsSvc.safeReadJson<Record<string, unknown>>(this.fsSvc.claudeJson) ?? {};
      const mcp = (data.mcpServers ?? {}) as Record<string, unknown>;
      if (typeof mcp === 'object') {
        for (const [name, rawCfg] of Object.entries(mcp)) {
          const cfg = (typeof rawCfg === 'object' && rawCfg ? rawCfg : {}) as Record<
            string,
            unknown
          >;
          const entry: ConnectorEntry = {
            id: name,
            name,
            type: (cfg.type as string) || 'stdio',
            command: (cfg.command as string) || '',
            args: (cfg.args as unknown[]) || [],
            env: (cfg.env as Record<string, unknown>) || {},
            scope: 'user',
            enabled: true,
            tools: [],
          };
          const lower = name.toLowerCase();
          if (['claude_ai_', 'anthropic_', 'claude.ai'].some((s) => lower.includes(s))) {
            platform.push(entry);
          } else {
            local.push(entry);
          }
        }
      }
    }

    return { platform, local };
  }

  // ---------- /api/projects ----------

  listProjects(): {
    projects: { name: string; path: string; raw: string; hasClaudeMd: boolean }[];
  } {
    const projects: { name: string; path: string; raw: string; hasClaudeMd: boolean }[] = [];
    if (this.fsSvc.exists(this.fsSvc.projectsDir)) {
      for (const name of this.fsSvc.listEntries(this.fsSvc.projectsDir)) {
        const p = path.join(this.fsSvc.projectsDir, name);
        if (!this.fsSvc.isDirectory(p)) continue;
        const cmd = path.join(p, 'CLAUDE.md');
        const has = this.fsSvc.exists(cmd);
        projects.push({
          name,
          path: p,
          raw: has ? this.fsSvc.safeRead(cmd) : '',
          hasClaudeMd: has,
        });
      }
    }
    return { projects };
  }

  // ---------- /api/guide/recommended-settings ----------

  getRecommendedSettings(): {
    profiles: { name: string; description: string; settings: unknown }[];
  } {
    return {
      profiles: [
        {
          name: '균형형 (Balanced)',
          description: '기본적인 안전과 자동화를 균형있게 — 대부분의 작업에 권장',
          settings: {
            permissions: {
              allow: ['Read', 'Edit', 'Write', 'Bash', 'Glob', 'Grep'],
              deny: ['Bash(rm -rf:*)', 'Bash(sudo:*)', 'Edit(.env*)'],
            },
          },
        },
        {
          name: '개발자형 (Developer)',
          description: '자주 쓰는 도구를 자동 승인 — 빠른 반복 작업에 최적',
          settings: {
            permissions: {
              allow: ['Read', 'Edit', 'Write', 'Bash', 'Glob', 'Grep', 'WebFetch', 'WebSearch'],
              deny: ['Bash(rm -rf /:*)', 'Bash(sudo:*)', 'Edit(.env*)', 'Edit(secrets/**)'],
            },
          },
        },
        {
          name: '안전 우선 (Cautious)',
          description: '모든 변경 작업에 수동 승인 필요 — 민감한 프로젝트에 권장',
          settings: { permissions: { allow: ['Read', 'Glob', 'Grep'], deny: [] } },
        },
        {
          name: '탐색 모드 (Read-only)',
          description: '읽기만 가능 — 시연이나 코드 탐색 전용',
          settings: {
            permissions: {
              allow: ['Read', 'Glob', 'Grep'],
              deny: ['Edit', 'Write', 'Bash', 'WebFetch'],
            },
          },
        },
      ],
    };
  }

  // ---------- /api/device/info ----------

  deviceInfo(): {
    cli: { installed: boolean; path: string; version: string } | null;
    desktop: { installed: boolean; path: string | null };
  } {
    // CLI 검출 — PATH 우선, 없으면 알려진 경로 fallback
    const candidates = [
      path.join(process.env.HOME || '', '.local/bin/claude'),
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude',
    ];
    let cliPath: string | null = null;
    // PATH 검색
    const pathEnv = process.env.PATH || '';
    for (const dir of pathEnv.split(':')) {
      const p = path.join(dir, 'claude');
      if (this.fsSvc.exists(p) && fs.statSync(p).isFile()) {
        cliPath = p;
        break;
      }
    }
    if (!cliPath) {
      for (const c of candidates) {
        if (this.fsSvc.exists(c)) {
          cliPath = c;
          break;
        }
      }
    }

    let cli: { installed: boolean; path: string; version: string } | null = null;
    if (cliPath) {
      let version = 'unknown';
      try {
        const { execFileSync } = require('child_process');
        const out = execFileSync(cliPath, ['--version'], {
          encoding: 'utf-8',
          timeout: 5000,
        }) as string;
        const trimmed = out.trim().split(/\s+/)[0];
        if (trimmed) version = trimmed;
      } catch {
        // unknown
      }
      cli = { installed: true, path: cliPath, version };
    }

    const desktopPath = '/Applications/Claude.app';
    const desktop = this.fsSvc.exists(desktopPath)
      ? { installed: true, path: desktopPath }
      : { installed: false, path: null };

    return { cli, desktop };
  }

  // ---------- helpers ----------

  private normalizePermissions(input: unknown): { allow: string[]; deny: string[] } {
    const p = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
    const allow = Array.isArray(p.allow) ? (p.allow as string[]) : [];
    const deny = Array.isArray(p.deny) ? (p.deny as string[]) : [];
    return { allow, deny };
  }

  /** cwd 가 home 그 자체면 '맥미니', 아니면 '맥북' (기존 휴리스틱 그대로). */
  classifyCwdToDevice(cwd: string): string {
    if (!cwd) return '맥북';
    const home = (process.env.HOME || '').replace(/\/+$/, '');
    const norm = cwd.replace(/\/+$/, '');
    return norm === home ? '맥미니' : '맥북';
  }

  rewriteWorkspace(cwd: string, device: string): string {
    if (!cwd) return cwd;
    const user = device === '맥미니' ? 'gimsuho' : device === '맥북' ? 'kimsuho' : 'unknown';
    return cwd.replace(/^\/Users\/[^/]+/, `/Users/${user}`);
  }
}
