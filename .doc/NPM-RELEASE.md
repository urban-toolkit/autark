# npm release procedure

## Current safety state

Publication is disabled unless the GitHub repository variable `NPM_RELEASE_ENABLED` is exactly `true`. Keep it absent or `false` outside an explicitly authorized release. Neither CI nor `release:prepare` publishes or submits stages. The coordinated 4.1.1 release is public, its six Git tags are finalized, and `NPM_RELEASE_ENABLED` is restored to `false`. See the [completed release verification](RELEASE-4.1.1.md#release-verification).

This procedure uses staged publishing, not direct publishing. GitHub only submits artifacts; a maintainer approves them on npm with 2FA. Git tags are created in a separate workflow after all selected versions are public and their integrity has been verified.

## One-time setup

1. In GitHub **Settings → Environments**, create `npm-release` and configure required reviewers. Protect deployments so only `main` is eligible. The approval controls submission to npm staging, not final publication.
2. In **Settings → Secrets and variables → Actions → Variables**, keep `NPM_RELEASE_ENABLED=false` until an explicitly authorized release.
3. On each npm package (`autk-core`, `autk-map`, `autk-db`, `autk-plot`, `autk-compute`, `autk-ui`, `autk`), configure a Trusted Publisher:
   - Owner: `urban-toolkit`
   - Repository: `autark`
   - Workflow filename: `publish.yml`
   - Environment: `npm-release`
   - Direct publishing: disabled
   - Manage dist-tags: disabled
   - Staged publishing: allowed by npm
4. Enable 2FA on the maintainer's npm account. Prefer package publishing access that requires 2FA and disallows tokens. Workflows do not use `NPM_TOKEN`; after the first successful OIDC release, remove unused token secrets and revoke obsolete tokens.
5. Configure Trusted Publishers close to the release. New configurations expire if not validated within two days; recreate expired configurations rather than publishing prematurely.

CI and release workflows pin Node 26.11.1 and npm 12.2.0. The root tooling override pins `shell-quote` to 1.12.0 to avoid known command-injection advisories in `concurrently`'s bundled dependency. Staged publishing requires npm >=11.15.0 and Node >=22.14.0. The separate tag workflow has no npm OIDC publishing permission.

Official references: [Trusted Publishers](https://docs.npmjs.com/trusted-publishers), [staged publishing](https://docs.npmjs.com/staged-publishing), [npm stage](https://docs.npmjs.com/cli/v11/commands/npm-stage).

## Prepare a release (local, no npm mutation)

Only after integrating the agreed PRs and approving the release contents. Choose a canonical SemVer version greater than the current one—either a stable version (e.g. `5.0.0`, published under npm dist-tag `latest`) or a prerelease version (e.g. `5.0.0-rc.1`, published under npm dist-tag `next` without promoting `latest`):

```bash
npm ci
npm run release:prepare -- 5.0.0-rc.1
npm run check:release
```

`release:prepare` raises all seven versions together, updates internal references in libraries/gallery/usecases, and refreshes the root lockfile without running install scripts. It does not create Git tags, commits, pushes, stages or public versions. Non-canonical SemVer strings (such as leading zeros like `5.0.0-rc.01`) are rejected.

Review the generated manifest/lockfile changes and write `.doc/RELEASE-${version}.md` before pushing; [4.0.0](RELEASE-4.0.0.md) is a completed example. The staging script validates that `.doc/RELEASE-${version}.md` exists and is non-empty before submitting any package to npm staging. Visually inspect the gallery and run hardware WebGPU checks locally. Run `npm run check:release` on the final candidate before pushing. The [local verification](../test/README.md#verify-before-pushing) uses a temporary checkout and never publishes. Pushes to main always use selective checks. Enabling publication has no effect on the local pre-push profile or the ordinary CI workflow.

Commit and push only when authorized, using a message such as `chore(release): prepare 5.0.0-rc.1`. Do not merge another version bump while this release is pending.

## Verification and staging

1. After the candidate reaches main and passes ordinary CI, confirm the intended SHA at the tip of main. For an authorized release, set `NPM_RELEASE_ENABLED=true` and select **Actions → Verify npm release → Run workflow** on `main`. Confirm the SHA on the resulting run. Keep its numeric run ID for finalization. Running **CI** manually performs selective checks only.
2. [Verify npm release](../.github/workflows/verify-release.yml) runs `check:release` with full coverage, the Compute release benchmark, npm browser and Vite deployment checks, and isolated pnpm consumers. It tests the actual seven tarballs and uploads `npm-packages-<run-id>-<attempt>` only after success. The manifest identifies the tested commit and attempt. Artifacts are retained for 90 days.
3. `Publish to npm` listens only for completed **Verify npm release** executions on main. It requires a successful manual dispatch from this repository, the same SHA and attempt, and an enabled release setting. Release detection compares the tested commit against the highest prior remote release tags on `origin` (falling back to `HEAD^` only when no prior tags exist), so multi-commit pushes to `main` and finalization retries are handled reliably. A release must increase all seven packages to the same version; partial or divergent version bumps are rejected. When releases are disabled, it does nothing.
4. The candidate and finalization jobs confirm that the tested commit belongs to main history and that every [required release step](../.github/scripts/release.mjs) succeeded on the same SHA, run ID and attempt as the uploaded archives. A successful selective run cannot qualify. The staging job waits for approval of `npm-release`, checks out the tested SHA and downloads only that CI attempt's artifact.
5. Before any staging call, the script validates `.doc/RELEASE-${version}.md`, verifies all tarball hashes and packed manifests, checks published versions and remote tags, and enforces monotonicity against `latest` (and `next` for prereleases). Registry/network/authentication failures abort; they are not interpreted as missing versions.
6. The script submits selected packages in order: core → map → db → plot → compute → ui → umbrella. It sets the npm subprocess's provenance source SHA to the tested commit, since a `workflow_run` execution's default SHA may refer to a newer main commit. It uses `npm stage publish <tarball> --access=public --tag=<dist-tag> --provenance --ignore-scripts`, where `<dist-tag>` is `latest` for stable releases and `next` for prereleases. It never approves a stage or publishes directly.

The browser ES modules for `autk-map` and `autk-db` ship with sibling JavaScript chunks to stay within the isolated consumer's 500 kB per-chunk budget. npm imports are unchanged. When serving these builds directly instead of using a bundler, keep the sibling chunks and other assets alongside the entry file. The map UMD and database Node builds retain their existing layout.

The workflow shares a non-cancelling concurrency group with finalization. It rejects versions behind registry `latest` (and behind `next` for prereleases), prereleases tagged as `latest`, integrity mismatches and conflicting tags. GitHub concurrency does not guarantee FIFO ordering; registry checks are still necessary. Do not cancel an in-progress release or rerun its CI attempt after staging, since recovery must use the original artifacts.

## Review and approve on npm

On npmjs.com, review the **Staged Packages** tab for all selected packages. Confirm versions, contents, intended dist-tag (`latest` for stable releases, `next` for prereleases), provenance and commit. You may download each stage for comparison with the CI tarball. Approve with 2FA in dependency order, leaving the umbrella package last.

Alternatively, from a maintainer's authenticated machine with npm >=11.15.0:

```bash
npm stage list @urban-toolkit/autk-core
npm stage view <stage-id>
npm stage download <stage-id>
npm stage approve <stage-id>
```

Repeat for the other packages. OIDC is not a substitute for maintainer approval and cannot list/view/approve pending stages. `npm whoami` or a workflow that skips already-public versions does not validate OIDC staging authorization.

These seven approvals are not atomic. Some versions may become public before others; do not announce the release until every selected package is approved.

## Finalize Git tags

After all selected versions are public:

1. Run **Actions → Finalize npm release → Run workflow** on `main`.
2. Enter the original successful **Verify npm release** run ID in `ci_run_id`. This is the numeric ID in that verification run’s Actions URL.
3. Approve the `npm-release` environment again.
4. The workflow retrieves the original artifacts and verifies that each public version has identical integrity and matches its expected dist-tag (`latest` for stable releases, `next` for prereleases, while ensuring prereleases never occupy `latest`). Only then does it create missing `${package-name}@${version}` tags pointing to the tested commit, using one atomic Git push. Matching existing tags are left intact; conflicts fail.
5. Every coordinated npm publication must also have a GitHub Release. Finalization automatically creates `Autark ${version}` using the umbrella tag `@urban-toolkit/autk@${version}` and migration notes from `.doc/RELEASE-${version}.md`. Stable releases are published with `prerelease: false` and marked **Latest**; prereleases are published with `prerelease: true` and `make_latest: 'false'` so stable **Latest** is never replaced. Promoting a prerelease to a stable version (for example, `5.0.0-rc.1` → `5.0.0`) requires a separately prepared and authorized stable release. Candidate status and pending verification checklists are omitted from the public release body. On retries, an existing matching public release keeps its maintainer notes; drafts or stable/prerelease mismatches fail for manual review.
6. Inspect both workflow summaries and verify a clean external installation of the released umbrella version (for example, `npm install @urban-toolkit/autk@4.1.1` or `npm install @urban-toolkit/autk@next`), package versions, dist-tags, provenance and the GitHub Release.
7. Set `NPM_RELEASE_ENABLED=false` again.

Finalization never stages, approves or republishes npm packages.

## Recovery

- **Registry/network/authentication error before staging:** resolve the error and rerun the original staging workflow; no tags have been created.
- **Partially staged release:** inspect stages on npm. Approve existing stages only after verifying their contents/integrity; rerun the original staging workflow. Public versions with matching integrity are skipped. Pending stages cannot be silently skipped because OIDC cannot inspect them. A stage/version conflict aborts with instructions to inspect and approve or reject with 2FA.
- **Wrong staged contents or tag:** reject the stage with npm 2FA before submitting the corrected stage. Never approve unknown contents. Changed artifacts require a new tested release candidate, not an unchecked local substitution.
- **Partially approved release:** approve the remaining stages. Finalization refuses to create any new tags until all selected packages are public and intact.
- **Git push or GitHub Release failure:** rerun finalization with the same original **Verify npm release** run ID. The tag push is atomic and existing matching tags are verified. A missing GitHub Release is created even if all tags already exist; an existing public stable release keeps its maintainer-edited notes.
- **Different registry integrity or conflicting remote tag:** stop and investigate. The workflow never overwrites a published version, moves a tag or treats a conflict as success.
- **Expired CI artifacts:** restore the original verified artifacts through an explicitly reviewed recovery process. Do not substitute a new build silently. Artifact retention is not a permanent release archive.

A public npm version is immutable. There is no destructive rollback automation and no automatic unpublish. Repair a published regression with a new reviewed version.
