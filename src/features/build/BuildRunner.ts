import * as path from 'path';
import * as vscode from 'vscode';
import {
    buildArguments,
    resolveCdkMakePath,
    resolveWorkspaceMetadataFiles,
} from '../../core/cdk';
import { CdkFeatureHost, CdkFeaturePlugin } from '../../core/featurePlugin';
import { loadSelection } from '../../core/projectConfig';
import { BuildAction, Selection } from '../../core/types';

export const buildCommands: readonly [BuildAction, string, string, number][] = [
    ['build', '$(play)', 'C-SKY CDK: 生成当前项目', 99],
    ['rebuild', '$(sync)', 'C-SKY CDK: 重新生成当前项目', 98],
    ['clean', '$(trash)', 'C-SKY CDK: 清理当前项目', 97],
];

type ExecuteSelected = (action: BuildAction, all?: boolean) => Promise<void>;

export class BuildRunner implements CdkFeaturePlugin, vscode.TaskProvider {
    public constructor(
        private readonly executeSelected: ExecuteSelected,
        private readonly workspaceState: vscode.Memento,
        private readonly readOnlyModeOverride?: boolean,
    ) { }

    public activate(host: CdkFeatureHost): readonly vscode.Disposable[] {
        return [
            ...buildCommands.map(([action]) =>
                host.registerCommand(action, () => this.executeSelected(action))),
            host.registerCommand('buildAll', () => this.executeSelected('build', true)),
            host.registerTaskProvider('csky-cdk', this),
        ];
    }

    public async provideTasks(): Promise<vscode.Task[]> {
        const tasks: vscode.Task[] = [];
        for (const folder of vscode.workspace.workspaceFolders ?? []) {
            const selection = await loadSelection(folder, this.workspaceState);
            tasks.push(...selection
                ? buildCommands.map(([action]) =>
                    this.createTask(folder, selection, action))
                : []);
        }
        return tasks;
    }

    public async resolveTask(task: vscode.Task): Promise<vscode.Task | undefined> {
        const action = task.definition.action;
        if (!isBuildAction(action)) {
            return undefined;
        }
        const folder = taskFolder(task);
        if (!folder) {
            return undefined;
        }
        const selection = await loadSelection(folder, this.workspaceState);
        return selection && this.createTask(folder, selection, action);
    }

    public createTask(
        folder: vscode.WorkspaceFolder,
        selection: Selection,
        action: BuildAction,
        all = false,
    ): vscode.Task {
        const execution = this.createExecution(folder, selection, action, all);
        const task = new vscode.Task(
            { type: 'csky-cdk', action, folder: folder.name },
            folder,
            `C-SKY CDK ${action}${all ? ' all' : ''}`,
            'csky-cdk',
            execution,
            vscode.workspace
                .getConfiguration('csky-cdk-assistant', folder.uri)
                .get<string[]>('problemMatchers') ?? ['$gcc'],
        );
        if (action === 'build' && !all) {
            task.group = vscode.TaskGroup.Build;
        }
        task.presentationOptions = {
            reveal: vscode.TaskRevealKind.Always,
            panel: vscode.TaskPanelKind.Dedicated,
            clear: true,
        };
        return task;
    }

    public createExecution(
        folder: vscode.WorkspaceFolder,
        selection: Selection,
        action: BuildAction,
        all = false,
        additionalArgs: readonly string[] = [],
    ): vscode.ProcessExecution {
        const executable = resolveCdkMakePath(selection);
        const args = [...buildArguments(selection, action, all), ...additionalArgs];
        const readOnlyMode = this.readOnlyModeOverride ?? vscode.workspace
            .getConfiguration('csky-cdk-assistant', folder.uri)
            .get<boolean>('readOnlyMode', false);
        const readOnlyRunner = resolveReadOnlyRunnerPath();
        const environment = Object.fromEntries(
            Object.entries(process.env).filter(
                (entry): entry is [string, string] => entry[1] !== undefined,
            ),
        );
        const sshLoginFix = vscode.workspace
            .getConfiguration('csky-cdk-assistant', folder.uri)
            .get<boolean>('sshLoginFix', true);
        const remoteSshEnvironment = resolveRemoteSshEnvironment(sshLoginFix);
        Object.assign(environment, remoteSshEnvironment);
        environment.ELECTRON_RUN_AS_NODE = '1';
        return readOnlyMode
            ? new vscode.ProcessExecution(
                process.execPath,
                [
                    readOnlyRunner,
                    JSON.stringify(resolveWorkspaceMetadataFiles(selection.workspace)),
                    executable,
                    ...args,
                ],
                { cwd: folder.uri.fsPath, env: environment },
            )
            : new vscode.ProcessExecution(
                executable,
                args,
                { cwd: folder.uri.fsPath, env: remoteSshEnvironment },
            );
    }
}

export function resolveRemoteSshEnvironment(
    enabled = true,
    remoteName = vscode.env.remoteName,
    environment: NodeJS.ProcessEnv = process.env,
): { [key: string]: string } | undefined {
    const computerName = environment.COMPUTERNAME;
    if (
        !enabled ||
        remoteName !== 'ssh-remote' ||
        environment.LOGONSERVER ||
        !computerName
    ) {
        return undefined;
    }
    return { LOGONSERVER: `\\\\${computerName}` };
}

function resolveReadOnlyRunnerPath(): string {
    const outputRoot = path.basename(__dirname).toLowerCase() === 'build' &&
        path.basename(path.dirname(__dirname)).toLowerCase() === 'features'
        ? path.resolve(__dirname, '..', '..')
        : __dirname;
    return path.join(outputRoot, 'readOnlyCdkRunner.js');
}

function isBuildAction(value: unknown): value is BuildAction {
    return value === 'build' || value === 'rebuild' || value === 'clean';
}

function taskFolder(task: vscode.Task): vscode.WorkspaceFolder | undefined {
    const { scope } = task;
    if (typeof scope === 'object' && scope !== null && 'uri' in scope) {
        return scope;
    }
    return vscode.workspace.workspaceFolders?.find(
        (folder) => folder.name === task.definition.folder,
    );
}
