# Development

## build and run

Install the locked dependencies:

```powershell
npm ci
```

Run the full compile, lint, and Extension Host test sequence:

```powershell
npm test
```

Run individual checks when iterating:

```powershell
npm run compile
npm run lint
```

Use watch mode to run TypeScript checking and esbuild bundling together:

```powershell
npm run watch
```

The compile and watch commands clean `out` before their initial build so deleted
sources or tests cannot leave stale JavaScript behind.

To verify the minimum supported VS Code version locally on Windows:

```powershell
$env:VSCODE_VERSION = '1.125.0'
npm test
Remove-Item Env:VSCODE_VERSION
```

Package the extension as a VSIX and verify its contents:

```powershell
npm run package -- --out csky-cdk-assistant-local.vsix
npm run verify:package
```

Install the verified package locally with:

```powershell
code --install-extension ./csky-cdk-assistant-local.vsix
```

## release

Prepare and publish an exact stable version from `main` with:

```powershell
npm run release -- 0.x.x
```

The interactive script requires Git, GitHub CLI (`gh`), npm, and the VS Code
`code` command. It requires matching `package.json` and `package-lock.json`
versions, a clean tracked worktree, an authenticated GitHub CLI session, and an
existing tag for the current version. Untracked files are reported but are never
included in the release commit.

The script installs locked dependencies, tests VS Code 1.125.0 and stable,
updates both package versions, packages and verifies the versioned VSIX, and
opens `CHANGELOG.md` for editing. It then creates a `release: version X.Y.Z`
commit and an annotated `vX.Y.Z` tag. After final confirmation, the commit and
tag are pushed atomically. The script waits for the GitHub Release workflow and
verifies that the release contains the expected VSIX. It does not publish to the
VS Code Marketplace.

If the script stops before creating a commit, inspect and preserve any release
notes in `CHANGELOG.md`, then either finish the three release files manually or
restore `package.json`, `package-lock.json`, and `CHANGELOG.md` before retrying.
If the local commit and tag were created but not pushed, use the exact atomic
push command printed by the script.

If npm cannot write to the default user cache directory on Windows, use a workspace-local temporary cache:

```powershell
npm ci --cache ./.npm-cache
npm run package
```

Pull requests and pushes to `main` run the Extension Host tests on Linux against
VS Code 1.125.0 and stable. The stable job also packages the VSIX and enforces
the same content checks used above.

## Known Issues

- VS Code Web, WSL, flashing, and embedded-target debugging are not supported. Remote - SSH is supported when the remote extension host is Windows and CDK is installed there.
- Malformed Workspace or project XML is reported and skipped without hiding other valid projects.
- Projects without any BuildSet cannot be selected for a build.
- Only the first workspace folder is shown in the status bar; commands prompt for a folder in multi-root workspaces.
