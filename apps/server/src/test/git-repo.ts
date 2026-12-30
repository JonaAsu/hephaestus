import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Un repositorio git real y descartable para probar snapshots y diffs. */
export function makeRepo(files: Record<string, string> = { 'a.txt': 'uno\n' }, options: { commit?: boolean } = {}): { dir: string; git: (...args: string[]) => string; write: (rel: string, content: string) => void } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aisd-repo-')));
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  const write = (rel: string, content: string): void => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  };
  git('init', '-q');
  for (const [rel, content] of Object.entries(files)) write(rel, content);
  if (options.commit !== false) {
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
  }
  return { dir, git, write };
}
