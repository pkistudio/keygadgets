import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import test from 'node:test';

const execFileAsync = promisify(execFile);
const root = new URL('../', import.meta.url);
const releaseScript = new URL('scripts/prepare-release.mjs', root);

test('resolves stable release versions without a v prefix', async () => {
  assert.equal(await resolveVersion(), '0.1.0');
  assert.equal(await resolveVersion('--latest', '1.2.3', '--increment', 'patch'), '1.2.4');
  assert.equal(await resolveVersion('--latest', '1.2.3', '--increment', 'minor'), '1.3.0');
  assert.equal(await resolveVersion('--latest', '1.2.3', '--increment', 'major'), '2.0.0');
  assert.equal(await resolveVersion('--latest', '1.2.3', '--version', '1.4.0'), '1.4.0');
  await assert.rejects(resolveVersion('--latest', '1.2.3', '--version', '1.2.3'), /must be newer/);
  await assert.rejects(resolveVersion('--version', 'v1.2.3'), /without a v prefix/);
});

test('requires confirmation and the committed version before retrying through Pages', async () => {
  const workflow = await readFile(new URL('.github/workflows/release.yml', root), 'utf8');
  assert.match(workflow, /^  workflow_dispatch:$/m);
  assert.doesNotMatch(workflow, /^  (push|pull_request|release|schedule):/m);
  assert.match(workflow, /github\.event\.repository\.default_branch/);
  assert.match(workflow, /"\$CONFIRMATION" != "RELEASE"/);
  assert.match(workflow, /prepare-release\.mjs resolve --latest "\$latest" --increment "\$INCREMENT"/);
  assert.match(workflow, /"\$version" != "\$current"/);
  assert.match(workflow, /needs: resolve/);
  assert.match(workflow, /uses: \.\/\.github\/workflows\/pages\.yml/);
  assert.match(workflow, /release_version: \$\{\{ needs\.resolve\.outputs\.version \}\}/);
  assert.doesNotMatch(workflow, /gh release create|git (tag|commit|push)|npm publish|secrets\./);
});

test('publishes the staged npm artifact only after verified delivery or confirmed recovery', async () => {
  const workflow = await readFile(new URL('.github/workflows/npm-publish.yml', root), 'utf8');
  const pages = await readFile(new URL('.github/workflows/pages.yml', root), 'utf8');
  const [setup, publish] = workflow.split('\n  publish:\n');
  assert.ok(setup && publish);
  assert.match(setup, /^  push:\n    branches: \[main\]$/m);
  assert.match(setup, /^  pull_request:\n    branches: \[main\]$/m);
  assert.doesNotMatch(workflow, /^  (release|pull_request_target|workflow_run|schedule):/m);
  assert.match(setup, /uses: \.\/\.github\/workflows\/pages\.yml\n    with:\n      release_version: ''/);
  assert.match(setup, /cancel-in-progress: false/);
  assert.match(setup, /^  workflow_dispatch:$/m);
  const recovery = setup.split('\n  recover:\n')[1];
  assert.ok(recovery);
  assert.doesNotMatch(recovery, /: write|environment:/);
  assert.match(recovery, /"\$CONFIRMATION" != "NPM_RELEASE"/);
  assert.match(recovery, /"\$AUTHENTICATION" != "trusted"/);
  assert.match(recovery, /gh release view/);
  assert.match(recovery, /\.isDraft == false and \.isPrerelease == false/);
  assert.match(recovery, /ref: refs\/tags\/\$\{\{ steps\.release\.outputs\.version \}\}/);
  assert.match(recovery, /persist-credentials: false/);
  assert.match(recovery, /npm ci[\s\S]+npm test[\s\S]+npm run check/);
  assert.match(publish, /needs: \[delivery, recover\]/);
  assert.match(publish, /!cancelled\(\)/);
  assert.match(publish, /github\.repository == 'pkistudio\/keygadgets'/);
  assert.match(publish, /github\.ref == 'refs\/heads\/main'/);
  assert.match(publish, /github\.event_name == 'push' && needs\.delivery\.result == 'success'/);
  assert.match(publish, /needs\.delivery\.outputs\.release-url != ''/);
  assert.match(publish, /needs\.delivery\.outputs\.commit == github\.sha/);
  assert.match(publish, /needs\.delivery\.outputs\.previous != needs\.delivery\.outputs\.version/);
  assert.match(publish, /github\.event_name == 'workflow_dispatch' && needs\.recover\.result == 'success'/);
  assert.match(publish, /inputs\.confirmation == 'NPM_RELEASE'/);
  assert.match(publish, /contents: read\n      id-token: write/);
  assert.match(publish, /environment:\n      name: npm/);
  assert.match(publish, /https:\/\/www\.npmjs\.com\/package\/@pkistudio\/keygadgets/);
  assert.doesNotMatch(publish, /checkout|contents: write|run:|npm ci/);
  assert.doesNotMatch(workflow, /secrets\.|token-bootstrap|NPM_TOKEN|NODE_AUTH_TOKEN|npm publish|git (commit|tag|push)/);
  const stage = pages.match(/uses: pkistudio\/managedrules\/actions\/stage-pages@([a-f0-9]{40})$/m);
  assert.ok(stage && stage[1]);
  assert.ok(pages.includes('actions/stage-npm@' + stage[1] + '\n'));
  assert.ok(recovery.includes('actions/stage-npm@' + stage[1] + '\n'));
  assert.ok(publish.includes('actions/publish-npm@' + stage[1] + '\n'));
  for (const output of ['version', 'release-url', 'npm-id', 'integrity', 'commit']) {
    assert.ok(publish.includes('needs.delivery.outputs.' + output + ' || needs.recover.outputs.' + output));
  }
});

test('stages the checked site and delegates publication to one pinned workflow', async () => {
  const workflow = await readFile(new URL('.github/workflows/pages.yml', root), 'utf8');
  const [build, publish] = workflow.split('\n  publish:\n');
  assert.ok(build && publish, 'The build and publish jobs must be separate');
  assert.doesNotMatch(build, /^  (push|pull_request):/m);
  assert.match(build, /value: \$\{\{ jobs\.publish\.outputs\.release-url \}\}/);
  assert.match(build, /npm-id: \$\{\{ steps\.npm\.outputs\.artifact-id \}\}/);
  assert.match(build, /integrity: \$\{\{ steps\.npm\.outputs\.integrity \}\}/);
  assert.match(build, /commit: \$\{\{ steps\.npm\.outputs\.commit \}\}/);
  assert.match(build, /if: github\.event_name == 'push' \|\| github\.event_name == 'pull_request'/);
  assert.match(build, /^  workflow_dispatch:$/m);
  assert.match(build, /^  workflow_call:$/m);
  assert.match(build, /github\.event\.repository\.default_branch/);
  assert.match(build, /contents: read/);
  assert.doesNotMatch(build, /: write/);
  assert.match(build, /fetch-depth: 0/);
  assert.match(build, /persist-credentials: false/);
  assert.match(build, /github\.event\.before \|\| github\.event\.pull_request\.base\.sha/);
  const stage = build.match(/uses: pkistudio\/managedrules\/actions\/stage-pages@([a-f0-9]{40})$/m);
  assert.ok(stage && stage[1]);
  assert.ok(build.includes('site: dist\n'));
  for (const command of [
    'node scripts/prepare-release.mjs apply "$version"', 'npm ci', 'npm test', 'npm run check',
    'npm audit --audit-level=high', 'npm run build', 'npm run test:e2e', 'npm run pack:dry-run',
    "connect-src 'none'", 'git diff --check', 'git diff --exit-code'
  ]) {
    assert.ok(build.slice(0, build.indexOf(stage[0])).includes(command), command);
  }
  assert.match(publish, /needs: build/);
  assert.match(publish, /contents: write/);
  assert.match(publish, /pages: write/);
  assert.match(publish, /id-token: write/);
  assert.ok(publish.includes('uses: pkistudio/managedrules/.github/workflows/pages-release.yml@' + stage[1] + '\n'));
  assert.match(publish, /product: Key-Gadgets$/m);
  assert.match(publish, /tag-prefix: ''$/m);
  assert.match(publish, /standalone: false/);
  assert.match(publish, /version: \$\{\{ needs\.build\.outputs\.version \}\}/);
  assert.match(publish, /previous-version: \$\{\{ needs\.build\.outputs\.previous \}\}/);
  assert.match(publish, /requested-version: \$\{\{ inputs\.release_version \|\| '' \}\}/);
  assert.match(publish, /index-sha256: \$\{\{ needs\.build\.outputs\.sha \}\}/);
  assert.match(publish, /artifact-id: \$\{\{ needs\.build\.outputs\.id \}\}/);
  assert.doesNotMatch(workflow, /gh release create|git (tag|push)|npm publish|secrets\.|pull_request_target/);
  assert.doesNotMatch(workflow, /KEYGADGETS_GH_TOKEN/);
});

test('version preparation synchronizes all package version markers', async () => {
  const script = await readFile(releaseScript, 'utf8');
  assert.match(script, /packageJson\.version = normalized/);
  assert.match(script, /packageLock\.version = normalized/);
  assert.match(script, /packageLock\.packages\[''\]\.version = normalized/);
  assert.match(script, /src\/version\.ts/);
  assert.match(script, /README\.md/);

  const packageJson = JSON.parse(await readFile(new URL('package.json', root), 'utf8')) as {
    version: string;
    publishConfig: { access: string; registry: string };
  };
  const packageLock = JSON.parse(await readFile(new URL('package-lock.json', root), 'utf8')) as {
    version: string;
    packages: Record<string, { version?: string }>;
  };
  const versionSource = await readFile(new URL('src/version.ts', root), 'utf8');
  const readme = await readFile(new URL('README.md', root), 'utf8');
  assert.equal(packageLock.version, packageJson.version);
  assert.equal(packageLock.packages['']?.version, packageJson.version);
  assert.deepEqual(packageJson.publishConfig, {
    access: 'public',
    registry: 'https://registry.npmjs.org/'
  });
  assert.match(versionSource, new RegExp(`: '${escapeRegExp(packageJson.version)}';`));
  assert.match(readme, new RegExp(`^Current version: ${escapeRegExp(packageJson.version)}$`, 'm'));
});

async function resolveVersion(...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(process.execPath, [releaseScript.pathname, 'resolve', ...args], {
    cwd: new URL('.', root)
  });
  return stdout;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
