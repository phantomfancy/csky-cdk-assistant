import * as vscode from 'vscode';
import {
    discoverProjects,
    inspectCdkMake,
    resolveCdkMakePath,
} from './cdk';
import {
    buildCommands,
    BuildRunner,
} from '../features/build';
import { generateCompilationDatabase } from '../features/build/compilationDatabase';
import {
    CdkFeatureHost,
} from './featurePlugin';
import { errorMessage, normalizePathSeparators, samePath } from './pathUtils';
import { workspaceQuickPickItems } from './workspacePicker';
import {
    getActiveWorkspace,
    loadSelection,
    loadWorkspaceSelection,
    projectConfigUri,
    saveSelection,
    selectionsEqual,
    setActiveWorkspace,
} from './projectConfig';
import {
    BuildAction,
    DiscoveryReport,
    ProjectInfo,
    Selection,
    WorkspaceInfo,
} from './types';

type SelectionMode = 'workspace' | 'project' | 'buildConfig' | 'refresh';

const commandPrefix = 'csky-cdk-assistant';
interface StatusBarControls {
    selection: vscode.StatusBarItem;
    actions: vscode.StatusBarItem[];
}

interface ExtensionState {
    status: StatusBarControls;
    workspaceState: vscode.Memento;
}

export function activate(context: vscode.ExtensionContext): void {
    const status = createStatusBarControls();
    const state = { status, workspaceState: context.workspaceState };
    const output = vscode.window.createOutputChannel('C-SKY CDK');
    context.subscriptions.push(status.selection, ...status.actions, output);
    const featureHost: CdkFeatureHost = {
        registerCommand: (id, handler) =>
            vscode.commands.registerCommand(commandId(id), handler),
        registerTaskProvider: (type, provider) =>
            vscode.tasks.registerTaskProvider(type, provider),
    };
    const register = (id: string, handler: () => unknown): void =>
        void context.subscriptions.push(featureHost.registerCommand(id, handler));

    register('configureCdkMake', () => configureCdkMake(state));
    register('selectWorkspace', () => selectConfiguration(state, 'workspace'));
    register('selectProject', () => selectConfiguration(state, 'project'));
    register('selectBuildSet', () => selectConfiguration(state, 'buildConfig'));
    register('refresh', () => selectConfiguration(state, 'refresh'));
    register('openConfiguration', () => openConfiguration(context.workspaceState));
    register('doctor', () => runDoctor(output, context.workspaceState));
    register('showHelp', showHelp);
    const buildRunner: BuildRunner = new BuildRunner(
        (action, all) => runSelected(state, buildRunner, action, all),
        context.workspaceState,
    );
    const exportingFolders = new Set<string>();
    register('generateCompileCommands', () => withSelected(state, async (folder, selection) => {
        const key = folder.uri.toString();
        if (exportingFolders.has(key)) {
            throw new Error('当前工作区正在生成 compile_commands.json');
        }
        const execution = buildRunner.createExecution(
            folder, selection, 'rebuild', false, ['--verbose'],
        );
        exportingFolders.add(key);
        try {
            const count = await vscode.window.withProgress(
                {
                    location: vscode.ProgressLocation.Notification,
                    title: '正在重建 CDK 项目并生成 compile_commands.json',
                },
                () => generateCompilationDatabase(folder, selection.workspace, execution, output),
            );
            void vscode.window.showInformationMessage(
                `已生成 compile_commands.json（${count} 条编译命令）`,
            );
        } catch (error) {
            output.show(true);
            throw error;
        } finally {
            exportingFolders.delete(key);
        }
    }));
    const plugins = [buildRunner];
    context.subscriptions.push(
        ...plugins.flatMap((plugin) => plugin.activate(featureHost)),
    );
    void refreshStatus(state);
}

async function configureCdkMake(state: ExtensionState): Promise<void> {
    await withFolder(async (folder) => {
        const selection = await loadSelection(folder, state.workspaceState)
            ?? (await chooseSelection(folder))?.selection;
        if (!selection) {
            return;
        }
        const selected = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectFolders: false,
            canSelectMany: false,
            filters: { Executable: ['exe'] },
            openLabel: '选择 cdk-make.exe',
        });
        if (!selected?.[0]) {
            return;
        }
        selection.cdkMakePath = normalizePathSeparators(selected[0].fsPath);
        resolveCdkMakePath(selection);
        await saveSelection(folder, selection);
        await setActiveWorkspace(folder, state.workspaceState, selection.workspace);
        updateStatus(state.status.selection, selection);
        void vscode.window.showInformationMessage(
            `已保存 cdk-make.exe 路径到 ${projectConfigUri(folder, selection.workspace).fsPath}`,
        );
    });
}

async function runSelected(
    state: ExtensionState,
    runner: BuildRunner,
    action: BuildAction,
    all = false,
): Promise<void> {
    await withSelected(state, async (folder, selection) => {
        await vscode.tasks.executeTask(runner.createTask(folder, selection, action, all));
    });
}

async function withSelected(
    state: ExtensionState,
    action: (folder: vscode.WorkspaceFolder, selection: Selection) => Promise<void>,
): Promise<void> {
    await withFolder(async (folder) => {
        let selection = await loadSelection(folder, state.workspaceState);
        if (!selection) {
            const choice = await chooseSelection(folder);
            if (!choice) {
                return;
            }
            await applySelection(state, folder, choice);
            selection = choice.selection;
        }
        await action(folder, selection);
    });
}

async function selectConfiguration(
    state: ExtensionState,
    mode: SelectionMode,
): Promise<void> {
    await withFolder(async (folder) => {
        const report = await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Window,
                title: '正在扫描 C-SKY CDK 项目',
            },
            () => discoverProjects(folder),
        );
        if (report.issues.length > 0) {
            void vscode.window.showWarningMessage(
                `C-SKY CDK: 扫描时发现 ${report.issues.length} 个配置问题，可运行 Doctor 查看详情。`,
            );
        }
        // 已经扫描过工作区，直接在本次结果中定位工程，避免再次遍历目录。
        const active = getActiveWorkspace(folder, state.workspaceState);
        const choice = await chooseFromReport(folder, report, active, mode);
        if (choice) {
            await applySelection(state, folder, choice);
        }
    });
}

interface SelectionChoice {
    selection: Selection;
    previous: Selection | undefined;
}

/** 切回已有工程时只更新当前路径，不重写没有变化的配置。 */
async function applySelection(
    state: ExtensionState,
    folder: vscode.WorkspaceFolder,
    { selection, previous }: SelectionChoice,
): Promise<void> {
    if (!selectionsEqual(previous, selection)) {
        await saveSelection(folder, selection);
    }
    await setActiveWorkspace(folder, state.workspaceState, selection.workspace);
    updateStatus(state.status.selection, selection);
    setActionButtonsVisible(state.status, true);
}

async function chooseSelection(
    folder: vscode.WorkspaceFolder,
): Promise<SelectionChoice | undefined> {
    return chooseFromReport(folder, await discoverProjects(folder), undefined, 'workspace');
}

async function chooseFromReport(
    folder: vscode.WorkspaceFolder,
    report: DiscoveryReport,
    active: string | undefined,
    mode: SelectionMode,
): Promise<SelectionChoice | undefined> {
    if (report.workspaces.length === 0) {
        const issueSummary = report.issues.length > 0
            ? `，并发现 ${report.issues.length} 个无效配置`
            : '';
        throw new Error(`当前目录中没有找到可用的 .cdkws${issueSummary}`);
    }

    let workspace: WorkspaceInfo | undefined;
    if (mode !== 'workspace') {
        if (active) {
            workspace = report.workspaces.find((item) => samePath(item.path, active));
        } else if (report.workspaces.length === 1) {
            workspace = report.workspaces[0];
        }
    }
    if (!workspace) {
        workspace = (await vscode.window.showQuickPick(
            workspaceQuickPickItems(report.workspaces),
            { placeHolder: '选择 CDK Workspace', matchOnDescription: true },
        ))?.item;
        if (!workspace) {
            return undefined;
        }
    }

    // 先确定 .cdkws，再读取它自己的项目、BuildSet 和工具链配置。
    const current = await loadWorkspaceSelection(folder, workspace.path);
    let project = workspace.projects.find((item) => item.name === current?.project);
    if (!project || mode === 'workspace' || mode === 'project') {
        project = await pickProject(workspace);
    }
    if (!project) {
        return undefined;
    }
    const buildConfig = await pickBuildConfig(project, current, mode);
    if (!buildConfig) {
        return undefined;
    }
    const selection: Selection = {
        workspace: workspace.path,
        project: project.name,
        buildConfig,
        ...(current?.cdkMakePath ? { cdkMakePath: current.cdkMakePath } : {}),
    };
    return { selection, previous: current };
}

async function pickProject(
    workspace: WorkspaceInfo,
): Promise<ProjectInfo | undefined> {
    const { projects } = workspace;
    return projects.length === 1
        ? projects[0]
        : pickItem(
            projects,
            '选择 CDK 项目',
            (item) => item.name,
            projects.find((project) => project.name === workspace.activeProject),
        );
}

async function pickBuildConfig(
    project: ProjectInfo,
    current: Selection | undefined,
    mode: SelectionMode,
): Promise<string | undefined> {
    if (project.buildConfigs.length === 0) {
        throw new Error(`项目 ${project.name} 没有可用的 BuildSet`);
    }
    if (
        mode !== 'buildConfig' &&
        current?.project === project.name &&
        project.buildConfigs.includes(current.buildConfig)
    ) {
        return current.buildConfig;
    }
    if (project.buildConfigs.length === 1) {
        return project.buildConfigs[0];
    }
    const preferred = project.defaultBuildConfig ?? project.buildConfigs[0];
    return pickItem(project.buildConfigs, '选择 BuildSet', (item) => item, preferred);
}

async function pickItem<T>(
    items: readonly T[],
    placeHolder: string,
    label: (item: T) => string,
    preferred?: T,
): Promise<T | undefined> {
    if (items.length === 0) {
        return undefined;
    }
    return (await vscode.window.showQuickPick(
        items.map((item) => ({ label: label(item), item, picked: preferred === item })),
        { placeHolder },
    ))?.item;
}

async function chooseFolder(): Promise<vscode.WorkspaceFolder | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (!folders.length) {
        throw new Error('请先打开一个包含 CDK 项目的文件夹');
    }
    return folders.length === 1
        ? folders[0]
        : pickItem(folders, '选择 VS Code Workspace Folder', (folder) => folder.name);
}

async function openConfiguration(workspaceState: vscode.Memento): Promise<void> {
    await withFolder(async (folder) => {
        const selection = await loadSelection(folder, workspaceState);
        if (!selection) {
            throw new Error('项目尚未配置，请先运行 “C-SKY CDK: Select Project”');
        }
        let uri = projectConfigUri(folder, selection.workspace);
        try {
            await vscode.workspace.fs.stat(uri);
        } catch {
            const legacyUri = projectConfigUri(folder);
            if (legacyUri.fsPath === uri.fsPath) {
                throw new Error('项目配置文件不存在，请重新选择项目');
            }
            await vscode.workspace.fs.stat(legacyUri);
            uri = legacyUri;
        }
        await vscode.window.showTextDocument(uri);
    });
}

async function showHelp(): Promise<void> {
    await vscode.env.openExternal(
        vscode.Uri.parse('https://github.com/phantomfancy/csky-cdk-assistant/blob/main/doc/help.md'),
    );
}

async function runDoctor(output: vscode.OutputChannel, workspaceState: vscode.Memento): Promise<void> {
    await withFolder(async (folder) => {
        const selection = await loadSelection(folder, workspaceState);
        const executable = resolveCdkMakePath(selection);
        const executableInfo = inspectCdkMake(executable);
        const report = await discoverProjects(folder);
        const projects = report.workspaces.reduce(
            (total, workspace) => total + workspace.projects.length,
            0,
        );
        output.clear();
        output.appendLine('C-SKY CDK Doctor');
        output.appendLine(`workspace folder: ${normalizePathSeparators(folder.uri.fsPath)}`);
        output.appendLine(`cdk-make: ${executable}`);
        output.appendLine(`size: ${executableInfo.size} bytes`);
        output.appendLine(`modified: ${executableInfo.modified.toISOString()}`);
        output.appendLine(
            `discovered: ${report.workspaces.length} Workspace, ${projects} Project`,
        );
        if (report.issues.length > 0) {
            output.appendLine(`discovery issues: ${report.issues.length}`);
            for (const issue of report.issues) {
                output.appendLine(`- ${issue.path}: ${issue.message}`);
            }
            output.show(true);
            void vscode.window.showWarningMessage(
                `C-SKY CDK: 发现 ${report.issues.length} 个项目配置问题，详见输出。`,
            );
            return;
        }
        output.appendLine('result: OK');
        void vscode.window.showInformationMessage(
            `C-SKY CDK OK: ${report.workspaces.length} Workspace，${projects} Project`,
        );
    });
}

function createStatusBarControls(): StatusBarControls {
    const selection = vscode.window.createStatusBarItem(
        vscode.StatusBarAlignment.Left,
        100,
    );
    selection.command = commandId('selectWorkspace');
    selection.tooltip = '选择 C-SKY CDK 项目和 BuildSet';

    const actions = buildCommands.map(([command, text, tooltip, priority]) => {
        const item = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Left,
            priority,
        );
        Object.assign(item, { text, command: commandId(command), tooltip });
        return item;
    });

    return { selection, actions };
}

async function refreshStatus({ status, workspaceState }: ExtensionState): Promise<void> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
        status.selection.hide();
        setActionButtonsVisible(status, false);
        return;
    }
    setActionButtonsVisible(status, true);
    try {
        const selection = await loadSelection(folder, workspaceState);
        if (selection) {
            updateStatus(status.selection, selection);
            return;
        }
    } catch (error) {
        status.selection.tooltip = errorMessage(error);
    }
    status.selection.text = '$(tools) C-SKY CDK: 选择项目';
    status.selection.show();
}

function updateStatus(status: vscode.StatusBarItem, selection: Selection): void {
    status.text = `$(tools) ${selection.project} [${selection.buildConfig}]`;
    status.show();
}

function setActionButtonsVisible(
    status: StatusBarControls,
    visible: boolean,
): void {
    for (const item of status.actions) {
        item[visible ? 'show' : 'hide']();
    }
}

async function withFolder(
    action: (folder: vscode.WorkspaceFolder) => Promise<void>,
): Promise<void> {
    try {
        const folder = await chooseFolder();
        if (folder) {
            await action(folder);
        }
    } catch (error) {
        void vscode.window.showErrorMessage(errorMessage(error));
    }
}

function commandId(command: string): string {
    return `${commandPrefix}.${command}`;
}
