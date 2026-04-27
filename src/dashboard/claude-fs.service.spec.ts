import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { ClaudeFsService } from './claude-fs.service';

describe('ClaudeFsService', () => {
  let service: ClaudeFsService;
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-fs-test-'));
    process.env.CLAUDE_HOME = tmpDir;

    // fixture 만들기
    fs.mkdirSync(path.join(tmpDir, 'sessions'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'skills'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'settings.json'), '{"hello":"world"}');
    fs.writeFileSync(
      path.join(tmpDir, 'skills', 'sample.md'),
      '---\nname: sample-skill\ndescription: 테스트용\n---\n\n본문 내용\n',
    );
    fs.writeFileSync(path.join(tmpDir, 'skills', 'plain.md'), 'no frontmatter here');
  });

  afterAll(() => {
    delete process.env.CLAUDE_HOME;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      providers: [ClaudeFsService, ConfigService],
    }).compile();
    service = moduleRef.get<ClaudeFsService>(ClaudeFsService);
  });

  describe('base / 디렉터리 경로', () => {
    it('CLAUDE_HOME env 가 base 가 된다', () => {
      expect(service.base).toBe(tmpDir);
    });

    it('주요 path 헬퍼들이 올바르게 결합된다', () => {
      expect(service.sessionsDir).toBe(path.join(tmpDir, 'sessions'));
      expect(service.skillsDir).toBe(path.join(tmpDir, 'skills'));
      expect(service.settingsJson).toBe(path.join(tmpDir, 'settings.json'));
      expect(service.installedPluginsJson).toBe(
        path.join(tmpDir, 'plugins', 'installed_plugins.json'),
      );
    });

    it('claudeJson 은 home dir 기준 (CLAUDE_HOME 과 무관)', () => {
      expect(service.claudeJson).toBe(path.join(os.homedir(), '.claude.json'));
    });
  });

  describe('exists / isFile / isDirectory', () => {
    it('존재하는 파일/디렉터리 정상 판별', () => {
      expect(service.exists(service.settingsJson)).toBe(true);
      expect(service.isFile(service.settingsJson)).toBe(true);
      expect(service.isDirectory(service.skillsDir)).toBe(true);
    });

    it('없는 경로는 false 반환 (예외 던지지 않음)', () => {
      const ghost = path.join(tmpDir, 'does-not-exist');
      expect(service.exists(ghost)).toBe(false);
      expect(service.isFile(ghost)).toBe(false);
      expect(service.isDirectory(ghost)).toBe(false);
    });
  });

  describe('safeRead / safeReadJson', () => {
    it('존재하는 파일 정상 읽기', () => {
      expect(service.safeRead(service.settingsJson)).toBe('{"hello":"world"}');
    });

    it('limit 파라미터로 처음 N글자만', () => {
      expect(service.safeRead(service.settingsJson, 4)).toBe('{"he');
    });

    it('없는 파일은 빈 문자열', () => {
      expect(service.safeRead(path.join(tmpDir, 'no.txt'))).toBe('');
    });

    it('safeReadJson — 정상 JSON 파싱', () => {
      expect(service.safeReadJson(service.settingsJson)).toEqual({ hello: 'world' });
    });

    it('safeReadJson — 없는 파일 / invalid JSON 은 null', () => {
      expect(service.safeReadJson(path.join(tmpDir, 'nope.json'))).toBeNull();
      const bad = path.join(tmpDir, 'bad.json');
      fs.writeFileSync(bad, 'not json {');
      expect(service.safeReadJson(bad)).toBeNull();
    });
  });

  describe('parseFrontmatter', () => {
    it('정상 frontmatter 파싱', () => {
      const text = service.safeRead(path.join(service.skillsDir, 'sample.md'));
      expect(service.parseFrontmatter(text)).toEqual({
        name: 'sample-skill',
        description: '테스트용',
      });
    });

    it('frontmatter 없는 텍스트 → 빈 객체', () => {
      expect(service.parseFrontmatter('no fm here')).toEqual({});
    });

    it('빈 문자열 → 빈 객체', () => {
      expect(service.parseFrontmatter('')).toEqual({});
    });
  });

  describe('listEntries / globFiles', () => {
    it('디렉터리 entry 정렬되어 반환', () => {
      const entries = service.listEntries(service.skillsDir);
      expect(entries).toEqual(['plain.md', 'sample.md']);
    });

    it('없는 디렉터리는 빈 배열', () => {
      expect(service.listEntries(path.join(tmpDir, 'nodir'))).toEqual([]);
    });

    it('globFiles — predicate 로 필터링', () => {
      const mdFiles = service.globFiles(service.skillsDir, (n) => n.endsWith('.md'));
      expect(mdFiles).toHaveLength(2);
      expect(mdFiles[0]).toContain(path.join(tmpDir, 'skills'));
    });

    it('filesWithSuffix — 편의 메서드', () => {
      const mdFiles = service.filesWithSuffix(service.skillsDir, '.md');
      expect(mdFiles).toHaveLength(2);
    });
  });
});
