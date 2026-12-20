# Deployment and Release

## GitHub Pages

`.github/workflows/pages.yml` checks pull requests without publishing. Pushes
to `main` and manual Pages runs on `main` deploy the validated site. The build job installs from the lockfile, audits
dependencies, runs unit and policy tests, performs strict TypeScript checking,
builds the production application, runs the Chromium acceptance suite, checks
the npm package contents, and verifies the local-only Content Security Policy.

Only the validated `dist` directory is uploaded as the Pages artifact. The
deploy job publishes that artifact to the `github-pages` environment, downloads
every public file, and compares it byte-for-byte with the retained build output.
The expected site is:

```text
https://pkistudio.github.io/keygadgets/
```

A version increase on `main` also publishes a GitHub Release after successful
verification of that exact commit. The same version deploys Pages only.
See [release instructions](#automatic-publication).

Pages uses GitHub's short-lived workflow token and OIDC, as required by
`actions/deploy-pages`; it does not use a long-lived personal access token.
Repository administrators must keep **Settings → Pages → Build and deployment →
Source** set to **GitHub Actions**. The `github-pages` environment must allow
`main` without reviewers, wait timers, or custom protection rules.

## GitHub authentication

Allow the GitHub-owned actions used by the workflows and the commit-pinned
`pkistudio/managedrules/actions/stage-pages` action and
`pkistudio/managedrules/.github/workflows/pages-release.yml` workflow.
Update both pins together after review. A PR can only build and package.
The deployment job needs `contents: read`, `pages: write` and `id-token: write`.
Only the release job uses `contents: write` to publish the tag and release.
The automatic path uses the job's scoped token and needs no personal access
token. The separate npm workflow uses OIDC for Trusted Publishing.

The separate npm workflow can still use the optional `KEYGADGETS_GH_TOKEN`
repository secret for GitHub access. A repository secret is never automatically
available to the local shell. Use `gh` with an authorized account when
dispatching recovery or npm publication. Keep credentials out of source control.

A GitHub token cannot authenticate to the npm registry. npm publication uses
Trusted Publishing through OIDC. A temporary npm publishing token stored as
`NPM_TOKEN` in the `npm` environment is reserved for an initial bootstrap when
Trusted Publishing has not been configured, and must be removed afterward.

## Version preparation

Version metadata must reach `main` through a normal pull request before a
Release is created. Substitute the next stable version for `X.Y.Z`.

```sh
npm run release:prepare -- X.Y.Z
npm test
npm run check
npm run build
npm run test:e2e
npm run pack:dry-run
```

The preparation command updates `package.json`, `package-lock.json`,
`src/version.ts`, and the README version marker together. Commit and merge those
changes, then wait for the Pages deployment of that exact commit to succeed.

## Automatic publication

**Pages and GitHub Release** (`pages.yml`) handles the complete sequence.

| Event | Result |
| --- | --- |
| Pull request to `main` | Validate the site and inspect the `pki-downloads-*` artifact. No publication. |
| Push to `main` with the same version | Deploy and verify Pages only. |
| Push to `main` with a higher stable version | Verify Pages, publish the GitHub Release and check the public downloads. |
| Manual run of `pages.yml` on `main` | Redeploy and verify Pages only. |

The build checks version markers against `package.json`. The workflow compares
that version with the version at the commit before the push. It rejects a
decrease. Keep the version unchanged for maintenance that needs no release.

The [shared workflow](https://github.com/pkistudio/managedrules/blob/main/docs/pages-release.md)
checks the current `main` tip before deployment and publication. It compares
the root URL and every public file with the tested build for the exact merged
commit in the `github-pages` environment. A mismatch blocks publication.

The Git tag and release title are the bare `X.Y.Z` version. The release includes
generated notes, a link to Pages, `Key-Gadgets-offline.zip` and `SHA256SUMS.txt`.
The ZIP preserves the site layout and includes a checksum manifest and
`README-offline.txt`. Extract it and follow the local server instructions.
The workflow checks the draft assets before publishing and downloads them again
to verify their bytes. npm publication remains a separate operation.

## Recovery

After correcting a failure, rerun failed jobs while the same commit is current.
If a later push superseded a version increase, check the new tip before retrying.
Use **Actions → Release → Run workflow** (`release.yml`) on `main` with the
exact committed `version` and confirmation `RELEASE`. With no explicit version,
`increment` selects `patch`, `minor` or `major` from the latest stable release.
The result must equal the committed version. Recovery uses the same build,
Pages verification and publication jobs.

A matching draft can resume missing uploads. A matching published release is
verified without edits. Conflicting tags, drafts, commits or assets stop the
run. Never move a published tag. Correct a published build with a new version.

## Publish to npm

Create an environment named `npm`. For the first publication, add a temporary
npm publishing token to that environment as `NPM_TOKEN`, then run **Actions →
Publish to npm → Run workflow** with:

- the published GitHub Release version, or leave it blank for the latest;
- authentication `token-bootstrap`;
- confirmation `NPM_RELEASE`.

After the package exists on npm, configure npm Trusted Publishing for:

- GitHub organization: `pkistudio`
- repository: `keygadgets`
- workflow: `npm-publish.yml`
- environment: `npm`

Remove `NPM_TOKEN` after bootstrap. Subsequent publications use authentication
`trusted`; GitHub exchanges the workflow's OIDC identity for short-lived npm
credentials. The workflow accepts only a published, stable GitHub Release,
checks package and lockfile versions, rejects an existing npm version, reruns
the complete validation suite, publishes, and verifies registry availability.

## Local verification

```sh
npm ci
npm run test:e2e:install
npm test
npm run check
npm run build
npm run test:e2e
npm run pack:dry-run
```

Relative Vite asset paths allow the same `dist` directory to run under the
repository subpath and in local preview.
