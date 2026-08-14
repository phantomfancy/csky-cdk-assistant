import type * as vscode from 'vscode';

export interface CdkFeatureHost {
    registerCommand(
        command: string,
        handler: (...args: unknown[]) => unknown,
    ): vscode.Disposable;
    registerTaskProvider(
        type: string,
        provider: vscode.TaskProvider,
    ): vscode.Disposable;
}

export interface CdkFeaturePlugin {
    activate(host: CdkFeatureHost): readonly vscode.Disposable[];
}
