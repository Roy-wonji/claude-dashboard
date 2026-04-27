import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * `~/.claude` 파일 시스템 접근 헬퍼.
 *
 * 기존 server.py 의 다음 helper 들을 1:1 포팅한다:
 *   - `_safe_read(path, limit=None)` → `safeRead`
 *   - `_parse_frontmatter(text)`     → `parseFrontmatter`
 *   - 디렉터리 entries / glob 패턴   → `listEntries`, `globFiles`
 *
 * 예외 발생 시 모두 안전한 default(빈 문자열 / null / 빈 배열)를 반환한다.
 * server.py 와 동일하게 깨진 symlink 도 listing 에선 잡히되 read/stat 에선 빈 결과로.
 */
@Injectable()
export class ClaudeFsService {
  private readonly logger = new Logger(ClaudeFsService.name);
  readonly base: string;

  constructor(private readonly config: ConfigService) {
    const fromEnv = this.config.get<string>('CLAUDE_HOME');
    this.base = fromEnv && fromEnv.trim() ? fromEnv : path.join(os.homedir(), '.claude');
    this.logger.log(`CLAUDE_HOME = ${this.base}`);
  }

  // ---------- 주요 디렉터리/파일 ----------

  get sessionsDir(): string {
    return path.join(this.base, 'sessions');
  }
  get skillsDir(): string {
    return path.join(this.base, 'skills');
  }
  get agentsDir(): string {
    return path.join(this.base, 'agents');
  }
  get hooksDir(): string {
    return path.join(this.base, 'hooks');
  }
  get pluginsDir(): string {
    return path.join(this.base, 'plugins');
  }
  get installedPluginsJson(): string {
    return path.join(this.pluginsDir, 'installed_plugins.json');
  }
  get settingsJson(): string {
    return path.join(this.base, 'settings.json');
  }
  get projectsDir(): string {
    return path.join(this.base, 'projects');
  }
  /** ~/.claude.json — base 의 부모 디렉터리에 위치.
   *  - host: base=/Users/<user>/.claude → /Users/<user>/.claude.json
   *  - docker: base=/data/claude → /data/.claude.json (compose 에서 마운트)
   *  - CLAUDE_JSON_PATH env 로 명시적 override 가능. */
  get claudeJson(): string {
    const fromEnv = this.config.get<string>('CLAUDE_JSON_PATH');
    if (fromEnv && fromEnv.trim()) return fromEnv;
    return path.join(path.dirname(this.base), '.claude.json');
  }

  // ---------- path 조작 ----------

  resolve(...parts: string[]): string {
    return path.join(this.base, ...parts);
  }

  // ---------- exists/stat ----------

  exists(p: string): boolean {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  }

  isFile(p: string): boolean {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  }

  isDirectory(p: string): boolean {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  }

  // ---------- read ----------

  /** UTF-8 읽기. 예외 시 ''. 옵션 limit 으로 처음 N 글자만. */
  safeRead(p: string, limit?: number): string {
    try {
      const text = fs.readFileSync(p, { encoding: 'utf-8' });
      return limit !== undefined ? text.slice(0, limit) : text;
    } catch {
      return '';
    }
  }

  /** 빈 문자열이거나 파싱 실패면 null. */
  safeReadJson<T = unknown>(p: string): T | null {
    const text = this.safeRead(p);
    if (!text) return null;
    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }

  // ---------- frontmatter ----------

  /**
   * `---\nkey: value\nkey2: value2\n---` 블록을 dict 로.
   * 형식 위반 시 빈 객체.
   */
  parseFrontmatter(text: string): Record<string, string> {
    const m = /^---\s*\n([\s\S]*?)\n---/.exec(text);
    if (!m) return {};
    const out: Record<string, string> = {};
    for (const rawLine of m[1].split('\n')) {
      const line = rawLine.trim();
      const kv = /^(\w[\w-]*):\s*(.*)$/.exec(line);
      if (kv) {
        out[kv[1]] = kv[2].trim();
      }
    }
    return out;
  }

  // ---------- listing ----------

  /** 디렉터리 entry 이름들 (sorted). 예외 시 []. */
  listEntries(dir: string): string[] {
    try {
      return fs.readdirSync(dir).sort();
    } catch {
      return [];
    }
  }

  /** 디렉터리 안 entry 의 절대 경로들. predicate 로 필터링. */
  globFiles(dir: string, predicate: (name: string) => boolean): string[] {
    return this.listEntries(dir)
      .filter(predicate)
      .map((name) => path.join(dir, name));
  }

  /** suffix 매칭 헬퍼 (예: '.json', '.md'). */
  filesWithSuffix(dir: string, suffix: string): string[] {
    return this.globFiles(dir, (name) => name.endsWith(suffix));
  }
}
