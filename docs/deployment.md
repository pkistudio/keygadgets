# Deployment and Release

## GitHub Pages

`npm-publish.yml` calls `pages.yml` to validate pull requests without publishing. Pushes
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

After verifying that exact commit, a version increase on `main` publishes
the GitHub Release, verifies its downloads and publishes the tested npm
package. The same version deploys Pages only.
See [release instructions](#automatic-publication).

Pages uses GitHub's short-lived workflow token and OIDC, as required by
`actions/deploy-pages`; it does not use a long-lived personal access token.
Repository administrators must keep **Settings → Pages → Build and deployment →
Source** set to **GitHub Actions**. The `github-pages` environment must allow
`main` without reviewers, wait timers, or custom protection rules.

## GitHub authentication

Allow the GitHub-owned actions and the commit-pinned `pkistudio/managedrules`
workflow `.github/workflows/pages-release.yml` and actions `stage-pages`,
`stage-npm` and `publish-npm`. Review and update all pins together.
Pull requests can only validate and package. The Pages job uses `pages: write`
and OIDC. Only the GitHub Release job uses `contents: write`. The npm job has
`contents: read` and `id-token: write`, runs in the `npm` environment, and
uses Trusted Publishing. The automatic path needs no personal access token.

Use `gh` with an authorized account for manual recovery. Keep credentials
out of source control. The npm registry authenticates through OIDC.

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

**Pages, GitHub Release and npm** (`npm-publish.yml`) calls `pages.yml` and
continues to npm after successful verification.

| Event | Result |
| --- | --- |
| Pull request to `main` | Validate the site and inspect `pki-downloads-*` and `npm-package-*`. No publication. |
| Push to `main` with the same version | Deploy and verify Pages only. |
| Push to `main` with a higher stable version | Verify Pages, publish and verify the GitHub Release, then publish and verify npm. |
| Manual run of `pages.yml` on `main` | Redeploy and verify Pages only. |
| Manual run of `npm-publish.yml` on `main` | Confirm `NPM_RELEASE` for npm-only recovery of an existing release. |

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
to verify their bytes. Only then can the npm job publish the staged tarball.
It checks the registry integrity, public download and `latest` tag.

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

## npm publishing

The existing public package `@pkistudio/keygadgets` uses
[Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) through GitHub
Actions. Review the package settings as an npm maintainer before the next
version increase.

| Trusted publisher setting | Value |
| --- | --- |
| Provider | GitHub Actions |
| Organization or user | `pkistudio` |
| Repository | `keygadgets` |
| Workflow filename | `npm-publish.yml` |
| Environment name | `npm` |
| Allowed action | `npm publish` |

In GitHub, open **Settings → Environments → npm → Deployment branches and
tags**. Select **Selected branches and tags** and add only the **Branch**
`main`. Leave tag rules empty. Keep the environment free of manual gates for
unattended delivery. Both automatic and recovery jobs run from `main`.

Use a GitHub-hosted runner and OIDC. No npm secret is required. Revoke obsolete
bootstrap credentials after confirming the trusted publisher. When adding a
new publisher, check npm's activation deadline and make the first authorized
publication within that window. npm automatically generates provenance for
eligible public repositories. For a private repository, provenance is not generated.

### Automatic publication

Merge the reviewed, synchronized `X.Y.Z` increase into `main`. The product's
`npm-publish.yml` calls `pages.yml`. The read-only build tests and packs the
product once for delivery, retaining the tarball as `npm-package-*`. Pull
requests only validate artifacts. An unchanged version updates Pages only.

After verifying Pages, the release tag and the public downloads, the same run
starts a separate job in the `npm` environment. This job verifies the exact
release commit, package name, version, repository and SHA-512. It publishes
the staged tarball with lifecycle scripts disabled and compares the public
package download, registry integrity and `latest` tag with the tested build.
See the [shared actions](https://github.com/pkistudio/managedrules/blob/main/docs/npm-release.md).

### npm-only recovery

A failed npm job leaves the existing Pages deployment and GitHub Release
intact. Correct the cause and retry failed jobs while the artifact is available
(seven days). For an existing, stable GitHub Release, an authorized maintainer
can instead choose **Actions → Pages, GitHub Release and npm → Run workflow**
on `main`. Enter the bare version (or leave blank for the latest release),
select `trusted` and type `NPM_RELEASE` exactly.

```sh
gh workflow run npm-publish.yml --repo pkistudio/keygadgets --ref main \
  -f version=X.Y.Z -f authentication=trusted -f confirmation=NPM_RELEASE
```

Replace `X.Y.Z` with the published tag. Recovery verifies and rebuilds that
tag in a read-only job before the privileged job runs. It does not change
Pages, tags or GitHub Releases. A matching version already at `latest` is
verified without a second upload. A conflicting tarball, a newer published
version or an unexpected dist-tag requires investigation. Never overwrite an
existing version. Check the workflow summary and verify the public metadata.

```sh
npm view @pkistudio/keygadgets@latest version dist.integrity --registry=https://registry.npmjs.org/
```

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
