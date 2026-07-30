import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');
const options = {
    entryPoints: [
        'src/extensionMain.ts',
        'src/readOnlyCdkRunner.ts',
    ],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'es2022',
    external: ['vscode'],
    sourcemap: !production,
    minify: production,
    outdir: 'out',
    entryNames: '[name]',
    logLevel: 'info',
};

if (watch) {
    const context = await esbuild.context(options);
    await context.watch();
} else {
    await esbuild.build(options);
}
