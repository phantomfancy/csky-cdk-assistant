import * as assert from 'assert';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
    loadSelection,
    loadWorkspaceSelection,
    parseProjectConfig,
    projectConfigUri,
    saveSelection,
    selectionsEqual,
    setActiveWorkspace,
} from '../core/projectConfig';
import { samePath } from '../core/pathUtils';
import { createWorkspaceState } from './workspaceState';

suite('C-SKY CDK project configuration', () => {
    test('parses workspace configuration', () => {
        assert.deepStrictEqual(
            parseProjectConfig(JSON.stringify({
                schemaVersion: 1,
                workspace: 'test/test.cdkws',
                project: 'app',
                buildConfig: 'BuildSet',
                cdkMakePath: 'D:/CDK/cdk-make.exe',
            })),
            {
                schemaVersion: 1,
                workspace: 'test/test.cdkws',
                project: 'app',
                buildConfig: 'BuildSet',
                cdkMakePath: 'D:/CDK/cdk-make.exe',
            },
        );
    });

    test('trims surrounding whitespace in string fields', () => {
        assert.deepStrictEqual(
            parseProjectConfig(JSON.stringify({
                schemaVersion: 1,
                workspace: '  test/test.cdkws  ',
                project: ' app ',
                buildConfig: ' BuildSet ',
                cdkMakePath: ' D:/CDK/cdk-make.exe ',
            })),
            {
                schemaVersion: 1,
                workspace: 'test/test.cdkws',
                project: 'app',
                buildConfig: 'BuildSet',
                cdkMakePath: 'D:/CDK/cdk-make.exe',
            },
        );
    });

    test('compares paths case-insensitively only on Windows', () => {
        assert.strictEqual(
            samePath('a/B.cdkws', 'a/b.cdkws'),
            process.platform === 'win32',
        );
    });

    test('rejects a standalone project configuration', () => {
        assert.throws(
            () => parseProjectConfig(JSON.stringify({
                schemaVersion: 1,
                projectFile: 'app.cdkproj',
                project: 'app',
                buildConfig: 'BuildSet',
            })),
            /不支持独立 .cdkproj/,
        );
    });

    test('stores project configuration beside its cdkws file', () => {
        const root = path.join(os.tmpdir(), 'csky-cdk-assistant-project-root');
        const folder: vscode.WorkspaceFolder = {
            uri: vscode.Uri.file(root),
            name: 'work',
            index: 0,
        };
        const uri = projectConfigUri(folder, path.join(root, 'firmware', 'app.cdkws'));

        assert.strictEqual(
            uri.fsPath.toLowerCase(),
            path.join(root, 'firmware', '.vscode', 'csky-cdk.json').toLowerCase(),
        );
    });

    test('rejects a cdkws outside the VS Code workspace folder', () => {
        const root = path.join(os.tmpdir(), 'csky-cdk-assistant-project-root');
        const folder: vscode.WorkspaceFolder = {
            uri: vscode.Uri.file(root),
            name: 'project',
            index: 0,
        };

        assert.throws(
            () => projectConfigUri(folder, path.join(os.tmpdir(), 'other-cdk-project', 'app.cdkws')),
            /不在 VS Code Workspace Folder 中/,
        );
    });

    test('prefers a config beside cdkws over its legacy root copy', async () => {
        const root = vscode.Uri.file(path.join(
            os.tmpdir(),
            `csky-cdk-assistant-config-${process.pid}-${Date.now()}`,
        ));
        const project = vscode.Uri.joinPath(root, 'firmware');
        const folder: vscode.WorkspaceFolder = {
            uri: root,
            name: 'work',
            index: 0,
        };
        try {
            await vscode.workspace.fs.createDirectory(
                vscode.Uri.joinPath(root, '.vscode'),
            );
            await vscode.workspace.fs.createDirectory(
                vscode.Uri.joinPath(project, '.vscode'),
            );
            await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(project, 'app.cdkws'), new Uint8Array());
            await writeJson(vscode.Uri.joinPath(root, '.vscode', 'csky-cdk.json'), {
                schemaVersion: 1,
                workspace: 'firmware/app.cdkws',
                project: 'app',
                buildConfig: 'Debug',
                cdkMakePath: 'D:/CDK/old/cdk-make.exe',
            });
            const state = createWorkspaceState();
            assert.strictEqual((await loadSelection(folder, state))?.buildConfig, 'Debug');

            await writeJson(vscode.Uri.joinPath(project, '.vscode', 'csky-cdk.json'), {
                schemaVersion: 1,
                workspace: 'app.cdkws',
                project: 'app',
                buildConfig: 'Release',
                cdkMakePath: 'D:/CDK/new/cdk-make.exe',
            });

            const selection = await loadSelection(folder, state);

            assert.strictEqual(selection?.buildConfig, 'Release');
            assert.strictEqual(selection?.cdkMakePath, 'D:/CDK/new/cdk-make.exe');
        } finally {
            await vscode.workspace.fs.delete(root, { recursive: true, useTrash: false });
        }
    });

    test('restores each workspace by path without reading sibling configurations', async () => {
        const root = vscode.Uri.file(path.join(os.tmpdir(), `cdk-switch-${process.pid}-${Date.now()}`));
        const folder = { uri: root, name: 'work', index: 0 };
        const state = createWorkspaceState();
        const app = vscode.Uri.joinPath(root, 'app', 'app.cdkws');
        const hwacc = vscode.Uri.joinPath(root, 'app-hwacc', 'app.cdkws');
        try {
            // 同名工程使用不同的 BuildSet 和工具链，只有 .cdkws 路径能够区分两者。
            for (const [uri, buildConfig] of [[app, 'Debug'], [hwacc, 'Release']] as const) {
                await saveSelection(folder, {
                    workspace: uri.fsPath,
                    project: 'app',
                    buildConfig,
                    cdkMakePath: `tools/${buildConfig}/cdk-make.exe`,
                });
                await vscode.workspace.fs.writeFile(uri, new Uint8Array());
            }
            assert.strictEqual(await loadSelection(folder, state), undefined);
            await setActiveWorkspace(folder, state, app.fsPath);
            assert.strictEqual((await loadSelection(folder, state))?.buildConfig, 'Debug');

            // 浏览另一工程的配置后取消，不应切换当前工程。
            const target = await loadWorkspaceSelection(folder, hwacc.fsPath);
            assert.strictEqual(target?.buildConfig, 'Release');
            assert.strictEqual(target?.cdkMakePath, 'tools/Release/cdk-make.exe');
            assert.strictEqual((await loadSelection(folder, state))?.buildConfig, 'Debug');

            await setActiveWorkspace(folder, state, hwacc.fsPath);
            await writeJson(projectConfigUri(folder, app.fsPath), {});
            assert.deepStrictEqual(await loadSelection(folder, state), target);
            await vscode.workspace.fs.delete(hwacc);
            assert.strictEqual(await loadSelection(folder, state), undefined);
        } finally {
            await vscode.workspace.fs.delete(root, { recursive: true, useTrash: false });
        }
    });

    test('does not reuse a sibling cdkws configuration in the same directory', async () => {
        const root = vscode.Uri.file(path.join(os.tmpdir(), `cdk-sibling-${process.pid}-${Date.now()}`));
        const folder = { uri: root, name: 'work', index: 0 };
        try {
            await saveSelection(folder, {
                workspace: vscode.Uri.joinPath(root, 'app.cdkws').fsPath,
                project: 'app',
                buildConfig: 'Debug',
            });
            const other = vscode.Uri.joinPath(root, 'test.cdkws');
            assert.strictEqual(await loadWorkspaceSelection(folder, other.fsPath), undefined);
        } finally {
            await vscode.workspace.fs.delete(root, { recursive: true, useTrash: false });
        }
    });

    test('compares selections with normalized path separators', () => {
        assert.strictEqual(
            selectionsEqual(
                {
                    workspace: String.raw`C:\work\test.cdkws`,
                    project: 'app',
                    buildConfig: 'BuildSet',
                },
                {
                    workspace: 'C:/work/test.cdkws',
                    project: 'app',
                    buildConfig: 'BuildSet',
                },
            ),
            true,
        );
        assert.strictEqual(
            selectionsEqual(
                {
                    workspace: 'C:/work/test.cdkws',
                    project: 'app',
                    buildConfig: 'BuildSet',
                    cdkMakePath: String.raw`D:\CDK\cdk-make.exe`,
                },
                {
                    workspace: 'C:/work/test.cdkws',
                    project: 'app2',
                    buildConfig: 'BuildSet',
                    cdkMakePath: 'D:/CDK/cdk-make.exe',
                },
            ),
            false,
        );
    });
});

async function writeJson(uri: vscode.Uri, value: unknown): Promise<void> {
    await vscode.workspace.fs.writeFile(
        uri,
        new TextEncoder().encode(JSON.stringify(value)),
    );
}

