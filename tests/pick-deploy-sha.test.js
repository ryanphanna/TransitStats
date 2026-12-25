// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pickDeploy, run } from '../scripts/pick-deploy-sha.mjs';

let cwd;
let a;
let b;
let c;
let stray;

const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const commit = (message, date) => {
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', message], {
    cwd, env: { ...process.env, GIT_COMMITTER_DATE: date },
  });
  return git('rev-parse', 'HEAD');
};
const pick = (tested, live) => pickDeploy({ cwd, mainRef: 'main', tested, live });

beforeAll(() => {
  cwd = mkdtempSync(join(tmpdir(), 'pick-deploy-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  // Dates run backwards on purpose: only ancestry may decide what is newest.
  a = commit('a', '2030-03-01T00:00:00Z');
  b = commit('b', '2030-02-01T00:00:00Z');
  c = commit('c', '2030-01-01T00:00:00Z');
  git('checkout', '-q', '-b', 'side', a);
  stray = commit('stray', '2030-04-01T00:00:00Z');
  git('checkout', '-q', 'main');
});

afterAll(() => rmSync(cwd, { recursive: true, force: true }));

describe('pickDeploy', () => {
  it('deploys the newest tested commit in the normal order', () => {
    expect(pick([a, b], a)).toMatchObject({ sha: b, deploy: true });
  });

  it('never deploys an older commit whose tests finished last', () => {
    expect(pick([c, b, a], c)).toMatchObject({ sha: c, deploy: true });
  });

  it('ships the newer commit when its own pending run was cancelled', () => {
    expect(pick([b, c, a], a)).toMatchObject({ sha: c, deploy: true });
  });

  it('never picks an untested or off-main commit', () => {
    expect(pick([a, stray], null)).toMatchObject({ sha: a, deploy: true });
    expect(() => pick([stray], null)).toThrow(/No tested commit/);
  });

  it('skips when the live site is already newer', () => {
    expect(pick([a, b], c).deploy).toBe(false);
  });

  it('redeploys the live commit, so a failed re-run can finish', () => {
    expect(pick([a, b], b)).toMatchObject({ sha: b, deploy: true });
  });

  it('deploys when the live commit is unreadable, unknown or off main', () => {
    for (const live of [null, '', 'f'.repeat(40), stray]) {
      expect(pick([a], live)).toMatchObject({ sha: a, deploy: true });
    }
  });
});

describe('run', () => {
  const call = (env, options) => run({
    env: { MAIN_REF: 'main', ...env }, cwd, waitMs: 0, live: async () => a, ...options,
  });

  it('counts the triggering commit even if the run list lags, and writes outputs', async () => {
    const output = join(cwd, 'output');
    await call({ TRIGGER_SHA: b, GITHUB_OUTPUT: output }, { tested: () => [a] });
    expect(readFileSync(output, 'utf8')).toBe(`sha=${b}\ndeploy=true\n`);
  });

  it('fails instead of guessing when the run list cannot be read', async () => {
    const tested = () => { throw new Error('API down'); };
    await expect(call({ TRIGGER_SHA: a }, { tested })).rejects.toThrow('API down');
  });

  it('lets a re-run continue only while its commit is still the one to deploy', async () => {
    const env = { TRIGGER_SHA: b, EXPECT_SHA: b };
    await expect(call(env, { tested: () => [a, b], live: async () => b })).resolves.toMatchObject({ sha: b });
    await expect(call(env, { tested: () => [a, b, c] })).rejects.toThrow(/Re-run all jobs/);
    await expect(call(env, { tested: () => [a, b], live: async () => c })).rejects.toThrow(/Re-run all jobs/);
  });
});
