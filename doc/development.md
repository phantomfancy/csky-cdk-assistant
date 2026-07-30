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

If npm cannot write to the default user cache directory on Windows, use a workspace-local temporary cache:

```powershell
npm ci --cache ./.npm-cache
npm run package
```

Pull requests and pushes to `main` run the Extension Host tests on Linux against
VS Code 1.125.0 and stable. The stable job also packages the VSIX and enforces
the same content checks used above.

## Known Issues

- VS Code Web, WSL, Remote SSH, flashing, and embedded-target debugging are not supported. The extension only wraps local Windows CDK build operations.
- Malformed Workspace or project XML is reported and skipped without hiding other valid projects.
- Projects without any BuildSet cannot be selected for a build.
- Only the first workspace folder is shown in the status bar; commands prompt for a folder in multi-root workspaces.
