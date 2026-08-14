import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';

const releaseWorkflow = 'release-linux.yml';
const releaseFiles = ['package.json', 'package-lock.json', 'CHANGELOG.md'];

function command(command, args, options = {}) {
    const capture = options.capture ?? false;
    const useCommandShell = process.platform === 'win32' &&
        ['code', 'npm'].includes(command);
    if (useCommandShell &&
        [command, ...args].some((value) => !/^[\w@./:=-]+$/.test(value))) {
        throw new Error(`Unsafe ${command} argument.`);
    }
    const executable = useCommandShell ? (process.env.ComSpec ?? 'cmd.exe') : command;
    const commandArgs = useCommandShell
        ? ['/d', '/s', '/c', [command, ...args].join(' ')]
        : args;
    const result = spawnSync(executable, commandArgs, {
        cwd: process.cwd(),
        encoding: 'utf8',
        env: options.env ?? process.env,
        stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    if (result.error) {
        throw new Error(`Cannot run ${command}: ${result.error.message}`);
    }
    if (result.status !== 0 && !options.allowFailure) {
        const detail = capture ? (result.stderr || result.stdout).trim() : '';
        throw new Error(
            `${command} ${args.join(' ')} failed${detail ? `: ${detail}` : ''}`,
        );
    }
    return capture ? (result.stdout ?? '').trim() : result.status;
}

function git(args, options = {}) {
    return command('git', args, options);
}

function json(path) {
    return JSON.parse(readFileSync(path, 'utf8'));
}

function parseVersion(value) {
    const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
    if (!match) {
        throw new Error(`Version '${value}' must match X.Y.Z.`);
    }
    return match.slice(1).map(Number);
}

function compareVersions(left, right) {
    for (let index = 0; index < left.length; index += 1) {
        if (left[index] !== right[index]) {
            return left[index] - right[index];
        }
    }
    return 0;
}

function requireCleanTrackedFiles() {
    if (git(['diff', '--quiet', '--'], { allowFailure: true }) !== 0 ||
        git(['diff', '--cached', '--quiet', '--'], { allowFailure: true }) !== 0) {
        throw new Error('Tracked files must be clean before preparing a release.');
    }

    const untracked = git(
        ['ls-files', '--others', '--exclude-standard'],
        { capture: true },
    );
    if (untracked) {
        console.warn(`Untracked files will not be released:\n${untracked}`);
    }
}

function packageVersions() {
    const packageJson = json('package.json');
    const packageLock = json('package-lock.json');
    return {
        packageJson,
        versions: [
            packageJson.version,
            packageLock.version,
            packageLock.packages?.['']?.version,
        ],
    };
}

function requireMatchingVersions(expected) {
    const { versions } = packageVersions();
    if (versions.some((version) => version !== expected)) {
        throw new Error(
            `package.json and package-lock.json must all use version ${expected}.`,
        );
    }
}

function repositoryUrl(packageJson) {
    const value = typeof packageJson.repository === 'string'
        ? packageJson.repository
        : packageJson.repository?.url;
    if (!value) {
        throw new Error('package.json must define repository.url.');
    }
    return value.replace(/^git\+/, '').replace(/\.git$/, '');
}

function localDate() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function normalizePlatformEol(path) {
    const eol = process.platform === 'win32' ? '\r\n' : '\n';
    const content = readFileSync(path, 'utf8').replace(/\r\n?|\n/g, '\n');
    writeFileSync(path, content.replaceAll('\n', eol), 'utf8');
}

function prepareChangelog(version, previousVersion, baseUrl) {
    const path = 'CHANGELOG.md';
    const original = readFileSync(path, 'utf8');
    const eol = original.includes('\r\n') ? '\r\n' : '\n';
    const heading = `## [${version}] - ${localDate()}`;
    const marker = '<!-- Fill in the release notes and remove this comment. -->';
    const link = `[${version}]: ${baseUrl}/compare/v${previousVersion}...v${version}`;

    if (original.includes(`## [${version}]`) ||
        original.includes(`[${version}]:`)) {
        throw new Error(`CHANGELOG.md already contains version ${version}.`);
    }

    const firstVersion = original.search(/^## \[/m);
    if (firstVersion < 0) {
        throw new Error('CHANGELOG.md has no version section.');
    }
    let updated = `${original.slice(0, firstVersion)}${heading}${eol}${eol}` +
        `${marker}${eol}${eol}${original.slice(firstVersion)}`;
    const firstLink = updated.search(/^\[[^\]]+\]:\s/m);
    updated = firstLink < 0
        ? `${updated.trimEnd()}${eol}${eol}${link}${eol}`
        : `${updated.slice(0, firstLink)}${link}${eol}${updated.slice(firstLink)}`;
    writeFileSync(path, updated, 'utf8');
    return { heading, link, marker };
}

function changelogProblems({ heading, link, marker }) {
    const content = readFileSync('CHANGELOG.md', 'utf8');
    const lines = content.split(/\r?\n/);
    const start = lines.indexOf(heading);
    const next = lines.findIndex(
        (line, index) => index > start && line.startsWith('## ['),
    );
    const body = start < 0 ? [] : lines.slice(start + 1, next < 0 ? undefined : next);
    const problems = [];
    if (lines.filter((line) => line === heading).length !== 1) {
        problems.push(`Keep exactly one '${heading}' heading.`);
    }
    if (content.includes(marker)) {
        problems.push('Remove the release-note placeholder comment.');
    }
    if (!body.some((line) => /^-\s+\S/.test(line))) {
        problems.push('Add at least one Markdown list item to the new section.');
    }
    if (!lines.includes(link)) {
        problems.push(`Keep the comparison link '${link}'.`);
    }
    return problems;
}

async function confirm(message) {
    const input = createInterface({ input: process.stdin, output: process.stdout });
    try {
        return /^(?:y|yes)$/i.test((await input.question(`${message} [y/N] `)).trim());
    } finally {
        input.close();
    }
}

async function editChangelog(state) {
    for (;;) {
        command('code', ['--wait', 'CHANGELOG.md']);
        const problems = changelogProblems(state);
        if (problems.length === 0) {
            return;
        }
        console.error(`CHANGELOG.md is not ready:\n- ${problems.join('\n- ')}`);
        if (!await confirm('Open CHANGELOG.md again?')) {
            throw new Error('Release stopped before CHANGELOG.md was completed.');
        }
    }
}

function changedTrackedFiles() {
    return git(['diff', '--name-only', '--'], { capture: true })
        .split(/\r?\n/)
        .filter(Boolean)
        .sort();
}

function requireExpectedChanges() {
    const actual = changedTrackedFiles();
    const expected = [...releaseFiles].sort();
    if (actual.length !== expected.length ||
        actual.some((path, index) => path !== expected[index])) {
        throw new Error(
            `Release must change only ${expected.join(', ')}; found ` +
            `${actual.join(', ') || 'no changes'}.`,
        );
    }
}

async function findWorkflowRun(commit) {
    for (let attempt = 0; attempt < 24; attempt += 1) {
        const output = command('gh', [
            'run', 'list', '--workflow', releaseWorkflow,
            '--event', 'push', '--commit', commit, '--limit', '10',
            '--json', 'databaseId,headBranch,headSha,url',
        ], { capture: true });
        const run = JSON.parse(output).find((candidate) =>
            candidate.headSha === commit && candidate.headBranch.startsWith('v'));
        if (run) {
            return run;
        }
        await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    throw new Error(`Timed out waiting for ${releaseWorkflow} to start.`);
}

async function verifyRemoteRelease(tag, commit, vsix) {
    const run = await findWorkflowRun(commit);
    console.log(`Watching ${run.url}`);
    command('gh', [
        'run', 'watch', String(run.databaseId), '--compact',
        '--exit-status', '--interval', '5',
    ]);
    const release = JSON.parse(command(
        'gh', ['release', 'view', tag, '--json', 'assets,url'],
        { capture: true },
    ));
    if (!release.assets.some((asset) => asset.name === vsix)) {
        throw new Error(`GitHub Release does not contain ${vsix}.`);
    }
    console.log(`Published ${release.url}`);
}

async function main() {
    const args = process.argv.slice(2);
    if (args.length !== 1) {
        throw new Error('Usage: npm run release -- X.Y.Z');
    }
    const version = args[0];
    const parsedVersion = parseVersion(version);
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error('Release must run in an interactive terminal.');
    }

    const root = git(['rev-parse', '--show-toplevel'], { capture: true });
    process.chdir(root);
    if (git(['branch', '--show-current'], { capture: true }) !== 'main') {
        throw new Error('Releases must be prepared from the main branch.');
    }
    requireCleanTrackedFiles();

    git(['fetch', '--tags', 'origin', 'main']);
    if (git(['merge-base', '--is-ancestor', 'origin/main', 'HEAD'], {
        allowFailure: true,
    }) !== 0) {
        throw new Error('Local main is behind or diverged from origin/main.');
    }

    const { packageJson, versions } = packageVersions();
    const currentVersion = versions[0];
    requireMatchingVersions(currentVersion);
    if (compareVersions(parsedVersion, parseVersion(currentVersion)) <= 0) {
        throw new Error(`Version ${version} must be greater than ${currentVersion}.`);
    }

    const currentTag = `v${currentVersion}`;
    const tag = `v${version}`;
    if (git(['rev-parse', '--verify', '--quiet', `refs/tags/${currentTag}`], {
        allowFailure: true,
    }) !== 0 || git(['merge-base', '--is-ancestor', currentTag, 'HEAD'], {
        allowFailure: true,
    }) !== 0) {
        throw new Error(`${currentTag} must exist in the current history.`);
    }
    if (git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], {
        allowFailure: true,
    }) === 0) {
        throw new Error(`${tag} already exists.`);
    }

    command('gh', ['auth', 'status'], { capture: true });
    const workflow = JSON.parse(command(
        'gh', ['workflow', 'list', '--all', '--json', 'path,state'],
        { capture: true },
    )).find((candidate) => candidate.path.endsWith(`/${releaseWorkflow}`));
    if (workflow?.state !== 'active') {
        throw new Error(`${releaseWorkflow} is not active.`);
    }
    command('code', ['--version'], { capture: true });

    command('npm', ['ci', '--no-audit', '--no-fund']);
    for (const vscodeVersion of ['1.125.0', 'stable']) {
        console.log(`Testing with VS Code ${vscodeVersion}`);
        command('npm', ['test'], {
            env: { ...process.env, VSCODE_VERSION: vscodeVersion },
        });
    }

    const packageBackup = readFileSync('package.json', 'utf8');
    const lockBackup = readFileSync('package-lock.json', 'utf8');
    let changelogStarted = false;
    try {
        command('npm', ['version', version, '--no-git-tag-version']);
        normalizePlatformEol('package.json');
        normalizePlatformEol('package-lock.json');
        requireMatchingVersions(version);

        const vsix = `csky-cdk-assistant-${version}.vsix`;
        command('npm', ['run', 'package', '--', '--out', vsix]);
        command('npm', ['run', 'verify:package']);

        const changelogState = prepareChangelog(
            version,
            currentVersion,
            repositoryUrl(packageJson),
        );
        changelogStarted = true;
        await editChangelog(changelogState);
        requireExpectedChanges();
        requireMatchingVersions(version);
        git(['diff', '--check']);

        git(['add', '--', ...releaseFiles]);
        git(['diff', '--cached', '--check']);
        git(['commit', '-m', `release: version ${version}`]);
        git(['tag', '-a', tag, '-m', `release: ${tag}`]);

        console.log('Commits to publish:');
        console.log(git(['log', '--oneline', 'origin/main..HEAD'], { capture: true }));
        if (!await confirm(`Push main and ${tag} to origin?`)) {
            console.log('Release remains local. Push it later with:');
            console.log(`git push --atomic origin HEAD:main refs/tags/${tag}`);
            return;
        }

        git(['push', '--atomic', 'origin', 'HEAD:main', `refs/tags/${tag}`]);
        const commit = git(['rev-parse', 'HEAD'], { capture: true });
        await verifyRemoteRelease(tag, commit, vsix);
    } catch (error) {
        if (!changelogStarted &&
            git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], {
                allowFailure: true,
            }) !== 0) {
            writeFileSync('package.json', packageBackup, 'utf8');
            writeFileSync('package-lock.json', lockBackup, 'utf8');
        }
        throw error;
    }
}

main().catch((error) => {
    console.error(`Release failed: ${error.message}`);
    process.exitCode = 1;
});
