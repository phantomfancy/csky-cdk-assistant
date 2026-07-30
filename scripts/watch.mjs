import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const packageBin = (packageName, executable) => {
    const manifestPath = require.resolve(`${packageName}/package.json`);
    const manifest = require(manifestPath);
    const relativePath = typeof manifest.bin === 'string'
        ? manifest.bin
        : manifest.bin[executable];
    return path.resolve(path.dirname(manifestPath), relativePath);
};

rmSync(path.join(root, 'out'), { recursive: true, force: true });

const children = [
    spawn(
        process.execPath,
        [
            packageBin('typescript', 'tsc'),
            '--watch',
            '-p',
            './',
            '--preserveWatchOutput',
        ],
        { cwd: root, stdio: 'inherit' },
    ),
    spawn(
        process.execPath,
        [path.join(root, 'scripts', 'esbuild.mjs'), '--watch'],
        { cwd: root, stdio: 'inherit' },
    ),
];

let requestedSignal;
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
        requestedSignal = signal;
        for (const child of children) {
            child.kill(signal);
        }
    });
}

const childResult = (child) => new Promise((resolve) => {
    child.once('error', () => resolve({ code: 1 }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
});
const first = await Promise.race(children.map(childResult));

for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
        child.kill();
    }
}

process.exitCode = requestedSignal === 'SIGINT'
    ? 130
    : requestedSignal === 'SIGTERM'
        ? 143
        : first.code || 1;
