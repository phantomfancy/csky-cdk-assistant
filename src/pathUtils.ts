export function normalizePathSeparators(filePath: string): string {
    return filePath.replace(/\\/g, '/');
}

export function samePath(left: string, right: string): boolean {
    return normalizePathSeparators(left).toLowerCase() ===
        normalizePathSeparators(right).toLowerCase();
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
