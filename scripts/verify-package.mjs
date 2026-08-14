import { listFiles, PackageManager } from '@vscode/vsce';

const files = (await listFiles({
    cwd: process.cwd(),
    packageManager: PackageManager.None,
})).map((file) => file.replaceAll('\\', '/'));
const forbidden = files.filter((file) =>
    /^(?:\.github|\.npm-cache|\.vscode(?:-test)?|node_modules|scripts|src|temp)\//i
        .test(file) ||
    /\.(?:map|ts|vsix)$/i.test(file));
if (forbidden.length > 0) {
    throw new Error(`VSIX contains forbidden files:\n${forbidden.join('\n')}`);
}

const expectedRuntimeFiles = [
    'out/extensionMain.js',
    'out/readOnlyCdkRunner.js',
];
const runtimeFiles = files.filter((file) => file.startsWith('out/')).sort();
if (
    runtimeFiles.length !== expectedRuntimeFiles.length ||
    runtimeFiles.some((file, index) => file !== expectedRuntimeFiles[index])
) {
    throw new Error(
        `Unexpected runtime files:\n${runtimeFiles.join('\n') || '(none)'}`,
    );
}

console.log(`Verified ${files.length} packaged files.`);
