export function normalizePathSeparators(filePath: string): string {
    return filePath.replace(/\\/g, '/');
}

export function samePath(left: string, right: string): boolean {
    const normalizedLeft = normalizePathSeparators(left);
    const normalizedRight = normalizePathSeparators(right);
    return process.platform === 'win32'
        ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
        : normalizedLeft === normalizedRight;
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
