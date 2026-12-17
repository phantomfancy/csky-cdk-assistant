import type * as vscode from 'vscode';

/** 在内存中模拟 workspaceState，避免测试改变用户的工程选择。 */
export function createWorkspaceState(): vscode.Memento {
    const values = new Map<string, unknown>();
    return {
        keys: () => [...values.keys()],
        get<T>(key: string, fallback?: T) {
            return values.has(key) ? values.get(key) as T : fallback;
        },
        async update(key, value) {
            values.set(key, value);
        },
    };
}
