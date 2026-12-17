import * as path from 'path';
import * as vscode from 'vscode';
import { discoverWorkspaces } from './cdk';
import { normalizePathSeparators, samePath } from './pathUtils';
import { ProjectConfig, Selection } from './types';

const configDirectory = '.vscode';
const configFileName = 'csky-cdk.json';

export function projectConfigUri(
    folder: vscode.WorkspaceFolder,
    workspace?: string,
): vscode.Uri {
    return vscode.Uri.file(path.join(
        workspace ? projectRoot(folder, workspace) : folder.uri.fsPath,
        configDirectory,
        configFileName,
    ));
}

// 多根工作区共用 workspaceState，每个 VS Code 文件夹独立记住当前工程。
function workspaceKey(folder: vscode.WorkspaceFolder): string {
    return `activeCdkWorkspace:${folder.uri.toString()}`;
}

/** 返回上次选择的 .cdkws 路径，不读取工程配置。 */
export function getActiveWorkspace(
    folder: vscode.WorkspaceFolder,
    state: vscode.Memento,
): string | undefined {
    return state.get<string>(workspaceKey(folder));
}

/** 仅在用户完成选择且配置保存成功后切换当前工程。 */
export async function setActiveWorkspace(
    folder: vscode.WorkspaceFolder,
    state: vscode.Memento,
    workspace: string,
): Promise<void> {
    await state.update(workspaceKey(folder), normalizePathSeparators(workspace));
}

/** 恢复当前工程。没有选择记录时，只自动使用唯一的 .cdkws。 */
export async function loadSelection(
    folder: vscode.WorkspaceFolder,
    state: vscode.Memento,
): Promise<Selection | undefined> {
    const active = getActiveWorkspace(folder, state);
    if (active) {
        try {
            await vscode.workspace.fs.stat(vscode.Uri.file(active));
        } catch (error) {
            if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
                return undefined;
            }
            throw error;
        }
        return loadWorkspaceSelection(folder, active);
    }

    const workspaces = await discoverWorkspaces(folder);
    return workspaces.length === 1
        ? loadWorkspaceSelection(folder, workspaces[0].fsPath)
        : undefined;
}

/** 同一目录可能有多个 .cdkws，只有路径匹配时才能沿用 Project、BuildSet 和工具路径。 */
export async function loadWorkspaceSelection(
    folder: vscode.WorkspaceFolder,
    workspace: string,
): Promise<Selection | undefined> {
    const uri = projectConfigUri(folder, workspace);
    let selection = await readSelection(folder, uri);
    // 旧版本将子工程的配置保存在 VS Code 文件夹根目录。
    const legacyUri = projectConfigUri(folder);
    if (!selection && !samePath(uri.fsPath, legacyUri.fsPath)) {
        selection = await readSelection(folder, legacyUri);
    }
    return selection && samePath(selection.workspace, workspace) ? selection : undefined;
}

export async function saveSelection(
    folder: vscode.WorkspaceFolder,
    selection: Selection,
): Promise<void> {
    const target = projectConfigUri(folder, selection.workspace);
    const directory = vscode.Uri.file(path.dirname(target.fsPath));
    const temporary = vscode.Uri.joinPath(directory, `${configFileName}.${process.pid}.tmp`);
    const config: ProjectConfig = {
        schemaVersion: 1,
        workspace: relativePath(target, selection.workspace),
        project: selection.project,
        buildConfig: selection.buildConfig,
        ...(selection.cdkMakePath ? { cdkMakePath: selection.cdkMakePath } : {}),
    };
    await vscode.workspace.fs.createDirectory(directory);
    await vscode.workspace.fs.writeFile(
        temporary,
        new TextEncoder().encode(`${JSON.stringify(config, undefined, 2)}\r\n`),
    );
    await vscode.workspace.fs.rename(temporary, target, { overwrite: true });
}

export function selectionsEqual(
    left: Selection | undefined,
    right: Selection | undefined,
): boolean {
    if (!left || !right) {
        return left === right;
    }
    return samePath(left.workspace, right.workspace) &&
        left.project === right.project &&
        left.buildConfig === right.buildConfig &&
        (left.cdkMakePath && right.cdkMakePath
            ? samePath(left.cdkMakePath, right.cdkMakePath)
            : left.cdkMakePath === right.cdkMakePath);
}

export function parseProjectConfig(text: string): ProjectConfig {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch (error) {
        throw new Error(`csky-cdk.json 不是有效 JSON: ${String(error)}`);
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('csky-cdk.json 必须是 JSON 对象');
    }
    const config = value as Record<string, unknown>;
    if (config.schemaVersion !== 1) {
        throw new Error(`不支持的 csky-cdk.json 版本: ${String(config.schemaVersion)}`);
    }
    if (config.projectFile !== undefined) {
        throw new Error('不支持独立 .cdkproj 配置，请设置 workspace');
    }
    const cdkMakePath = optionalNonEmptyString(config.cdkMakePath, 'cdkMakePath');
    return {
        schemaVersion: 1,
        workspace: requiredString(config.workspace, 'workspace'),
        project: requiredString(config.project, 'project'),
        buildConfig: requiredString(config.buildConfig, 'buildConfig'),
        ...(cdkMakePath ? { cdkMakePath } : {}),
    };
}

async function readSelection(
    folder: vscode.WorkspaceFolder,
    uri: vscode.Uri,
): Promise<Selection | undefined> {
    let bytes: Uint8Array;
    try {
        bytes = await vscode.workspace.fs.readFile(uri);
    } catch (error) {
        if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
            return undefined;
        }
        throw error;
    }
    const config = parseProjectConfig(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const root = path.dirname(path.dirname(uri.fsPath));
    const workspace = path.resolve(root, config.workspace);
    projectRoot(folder, workspace);
    if (path.extname(workspace).toLowerCase() !== '.cdkws') {
        throw new Error(`workspace 必须指向 .cdkws 文件: ${config.workspace}`);
    }
    return {
        workspace: normalizePathSeparators(workspace),
        project: config.project,
        buildConfig: config.buildConfig,
        cdkMakePath: config.cdkMakePath,
    };
}

function relativePath(
    target: vscode.Uri,
    absolutePath: string,
): string {
    const root = path.dirname(path.dirname(target.fsPath));
    const relative = path.relative(root, absolutePath);
    if (isOutside(relative)) {
        throw new Error(
            `配置路径不在项目目录中: ${normalizePathSeparators(absolutePath)}`,
        );
    }
    return normalizePathSeparators(relative);
}

function projectRoot(folder: vscode.WorkspaceFolder, workspace: string): string {
    const root = path.dirname(workspace);
    const relative = path.relative(folder.uri.fsPath, root);
    if (isOutside(relative)) {
        throw new Error(
            `CDK Workspace 不在 VS Code Workspace Folder 中: ${normalizePathSeparators(workspace)}`,
        );
    }
    return root;
}

function isOutside(relativePath: string): boolean {
    return relativePath === '..' ||
        relativePath.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relativePath);
}

function requiredString(value: unknown, name: string): string {
    const result = optionalString(value, name);
    if (!result?.trim()) {
        throw new Error(`${name} 必须是非空字符串`);
    }
    return result.trim();
}

function optionalString(value: unknown, name: string): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== 'string') {
        throw new Error(`${name} 必须是字符串`);
    }
    return value;
}

function optionalNonEmptyString(value: unknown, name: string): string | undefined {
    return value === undefined ? undefined : requiredString(value, name);
}
