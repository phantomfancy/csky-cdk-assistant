import { normalizePathSeparators } from './pathUtils';
import { WorkspaceInfo } from './types';

export function workspaceQuickPickItems(workspaces: readonly WorkspaceInfo[]) {
    const groups = new Map<string, string[][]>();
    const entries = workspaces.map((item) => {
        const parts = normalizePathSeparators(item.path).split('/');
        const group = groups.get(item.name) ?? [];
        group.push(parts);
        groups.set(item.name, group);
        return { item, parts, group };
    });

    return entries.map(({ item, parts, group }) => ({
        label: item.name,
        description: workspaceDescription(item.name, parts, group),
        item,
    }));
}

function workspaceDescription(name: string, parts: string[], group: string[][]): string {
    const fileIndex = parts.length - 1;
    const description: string[] = [];
    let previous = -1;
    function append(index: number): void {
        if (previous >= 0 && index > previous + 1) {
            description.push('…');
        }
        description.push(parts[index]);
        previous = index;
    }

    // 同名工作区只保留路径分叉处的目录。
    let candidates = group;
    for (let i = 0; i < fileIndex && candidates.length > 1; i++) {
        const matches = candidates.filter((other) => other[i] === parts[i]);
        if (matches.length !== candidates.length) {
            append(i);
        }
        candidates = matches;
    }

    const sharedDirectory = candidates.some((other) =>
        other !== parts && other.length === parts.length);
    const needsContext = group.length > 1 && description.length === 0;
    if (sharedDirectory || needsContext || parts[fileIndex] !== `${name}.cdkws`) {
        append(fileIndex);
    }
    return description.join('/');
}
