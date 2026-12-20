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

test('npm workflow publishes only stable GitHub Releases with bootstrap or OIDC', async () => {
  const workflow = await readFile(new URL('.github/workflows/npm-publish.yml', root), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /id-token: write/);
  assert.match(workflow, /name: npm/);
  assert.match(workflow, /npm@11\.19\.0/);
  assert.match(workflow, /Only a published stable GitHub Release/);
  assert.match(workflow, /@pkistudio\/keygadgets/);
  assert.match(workflow, /secrets\.KEYGADGETS_GH_TOKEN/g);
  assert.match(workflow, /secrets\.KEYGADGETS_GH_TOKEN \|\| github\.token/g);
  assert.match(workflow, /inputs\.authentication == 'trusted'/);
  assert.match(workflow, /inputs\.authentication == 'token-bootstrap'/);
  assert.match(workflow, /secrets\.NPM_TOKEN/);
  assert.match(workflow, /npm publish --access public/g);
});

test('stages the checked site and delegates publication to one pinned workflow', async () => {
  const workflow = await readFile(new URL('.github/workflows/pages.yml', root), 'utf8');
  const [build, publish] = workflow.split('\n  publish:\n');
  assert.ok(build && publish, 'The build and publish jobs must be separate');
  assert.match(build, /push:\n\s+branches:\n\s+- main/);
  assert.match(build, /pull_request:\n\s+branches:\n\s+- main/);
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
