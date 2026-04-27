import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'child_process';

export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  rateLimited: boolean;
  resetAt?: Date;
}

@Injectable()
export class ClaudeRunnerService {
  private readonly logger = new Logger(ClaudeRunnerService.name);
  private readonly timeoutMs: number;
  private readonly bin = 'claude';

  // 동시성 제어 — 사용자 ID 별 1개씩 큐
  private inflight = new Map<string, Promise<RunResult>>();

  constructor(private readonly config: ConfigService) {
    const t = parseInt(this.config.get<string>('CLAUDE_RUN_TIMEOUT_MS') || '60000', 10);
    this.timeoutMs = Number.isFinite(t) ? t : 60000;
  }

  async run(prompt: string, userKey: string): Promise<RunResult> {
    // 같은 user 의 이전 작업 끝나기를 기다림 (FIFO)
    const prev = this.inflight.get(userKey);
    if (prev) {
      try {
        await prev;
      } catch {
        // 이전 실패 무시
      }
    }
    const p = this.execClaude(prompt);
    this.inflight.set(userKey, p);
    try {
      return await p;
    } finally {
      if (this.inflight.get(userKey) === p) this.inflight.delete(userKey);
    }
  }

  isBusy(userKey: string): boolean {
    return this.inflight.has(userKey);
  }

  private execClaude(prompt: string): Promise<RunResult> {
    return new Promise((resolve) => {
      execFile(
        this.bin,
        ['-p', prompt, '--output-format', 'text'],
        {
          timeout: this.timeoutMs,
          maxBuffer: 10 * 1024 * 1024,
          env: {
            ...process.env,
            ANTHROPIC_API_KEY: this.config.get<string>('ANTHROPIC_API_KEY') || '',
          },
        },
        (err, stdout, stderr) => {
          const out = stdout?.toString() || '';
          const errStr = stderr?.toString() || '';
          const combined = `${out}\n${errStr}`;
          const rl = this.detectRateLimit(combined);
          const exitCode = err
            ? (err as NodeJS.ErrnoException).code === 'ETIMEDOUT'
              ? 124
              : 1
            : 0;
          if (err && exitCode !== 0 && !rl) {
            this.logger.warn(`claude -p 실패 (exit=${exitCode}): ${errStr.slice(0, 200)}`);
          }
          resolve({
            ok: !err && !rl,
            stdout: out.trim(),
            stderr: errStr.trim(),
            exitCode,
            rateLimited: !!rl,
            resetAt: rl,
          });
        },
      );
    });
  }

  /** 출력에서 rate limit 메시지 감지 + reset 시간 추출. */
  private detectRateLimit(text: string): Date | undefined {
    const low = text.toLowerCase();
    const hit = ['limit reached', 'usage limit', 'rate_limit', 'try again in', 'rate limit'].some(
      (k) => low.includes(k),
    );
    if (!hit) return undefined;

    const m1 = /resets?\s+at\s+(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(text);
    if (m1) {
      let h = parseInt(m1[1], 10);
      const mn = parseInt(m1[2], 10);
      const ampm = (m1[3] || '').toLowerCase();
      if (ampm === 'pm' && h < 12) h += 12;
      if (ampm === 'am' && h === 12) h = 0;
      const target = new Date();
      target.setHours(h, mn, 0, 0);
      if (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
      return target;
    }
    const m2 = /try\s+again\s+in\s+(?:(\d+)h)?\s*(?:(\d+)m)?/i.exec(text);
    if (m2 && (m2[1] || m2[2])) {
      const h = parseInt(m2[1] || '0', 10);
      const mn = parseInt(m2[2] || '0', 10);
      return new Date(Date.now() + h * 3600 * 1000 + mn * 60 * 1000);
    }
    return new Date(Date.now() + 5 * 3600 * 1000);
  }
}
