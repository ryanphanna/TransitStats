// Chooses the commit the deploy workflow ships (PLA-983): the newest commit on main,
// by ancestry rather than by when its tests finished, whose Test push run succeeded.
// Skips when the live site is already newer than that.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const LIVE_URL = 'https://transitstats.fyi/';
const SHA = /^[0-9a-f]{40}$/;

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
}

// False also when git can't tell (unknown SHA), so doubt never skips a deploy.
function isAncestor(cwd, older, newer) {
  try {
    git(cwd, 'merge-base', '--is-ancestor', older, newer);
    return true;
  } catch {
    return false;
  }
}

/** @returns {{sha: string, deploy: boolean, reason: string}} */
export function pickDeploy({ cwd, mainRef, tested, live }) {
  const passed = new Set(tested);
  // --topo-order: a commit is always listed before its ancestors, whatever the dates say.
  const sha = git(cwd, 'rev-list', '--topo-order', mainRef).split('\n').find((c) => passed.has(c));
  if (!sha) throw new Error('No tested commit found on main; refusing to deploy.');

  // Live equal to the target still deploys: a re-run has to be able to finish the rules
  // or functions of a commit whose hosting already went out.
  const newer = SHA.test(live ?? '') && live !== sha
    && isAncestor(cwd, sha, live) && isAncestor(cwd, live, mainRef);
  if (newer) return { sha, deploy: false, reason: `live ${live} is newer than ${sha}` };
  return { sha, deploy: true, reason: `deploying ${sha} (live: ${live || 'unreadable'})` };
}

async function retry(times, waitMs, action) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= times) throw error;
      await sleep(waitMs);
    }
  }
}

/** Head SHAs of successful Test push runs on main. Throws if GitHub can't be asked. */
function listTested(repo) {
  const path = `repos/${repo}/actions/workflows/test.yml/runs?branch=main&event=push&status=success&per_page=100`;
  return execFileSync('gh', ['api', path, '--jq', '.workflow_runs[].head_sha'], { encoding: 'utf8' })
    .split('\n').filter(Boolean);
}

async function readLive() {
  try {
    return await retry(3, 5000, async () => {
      const response = await fetch(`${LIVE_URL}?check=${Date.now()}`, {
        headers: { 'cache-control': 'no-cache' },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const found = (await response.text()).match(/name="transitstats-build" content="([0-9a-f]{40})"/);
      if (!found) throw new Error('no build tag');
      return found[1];
    });
  } catch (error) {
    console.log(`Could not read the live build: ${error.message}`);
    return null;
  }
}

export async function run({
  env, cwd = process.cwd(), tested = listTested, live = readLive, waitMs = 10000,
}) {
  const passed = await retry(3, waitMs, () => tested(env.GITHUB_REPOSITORY));
  // The run that triggered this one passed, even if the run list hasn't caught up.
  if (env.TRIGGER_SHA) passed.push(env.TRIGGER_SHA);

  const result = pickDeploy({ cwd, mainRef: env.MAIN_REF || 'origin/main', tested: passed, live: await live() });
  console.log(result.reason);

  // Set by the deploy jobs on a re-run, which can reuse an earlier attempt's choice.
  if (env.EXPECT_SHA && !(result.deploy && result.sha === env.EXPECT_SHA)) {
    throw new Error(`${env.EXPECT_SHA} is no longer the commit to deploy. Use "Re-run all jobs".`);
  }
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `sha=${result.sha}\ndeploy=${result.deploy}\n`);
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run({ env: process.env }).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
