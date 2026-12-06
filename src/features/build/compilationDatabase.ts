import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { normalizePathSeparators } from '../../core/pathUtils';

interface CompileCommand {
    directory: string;
    file: string;
    arguments: string[];
}

const makeDirectory = /^make(?:\[(\d+)\])?: (Entering|Leaving) directory [`'](.+)'$/;
const compilerName = /(?:^|-)(?:gcc|g\+\+|clang(?:\+\+)?|cc|c\+\+)(?:-\d+(?:\.\d+)*)?(?:\.exe)?$/i;
const sourceExtension = /\.(?:c|cc|cpp|cxx|c\+\+|cp|s|sx|asm|i|ii|m|mm)$/i;
const optionsWithValue = new Set([
    '-o', '-I', '-D', '-U', '-include', '-imacros', '-isystem', '-iquote',
    '-idirafter', '-MF', '-MT', '-MQ', '-x', '--sysroot', '-isysroot',
    '-Xassembler', '-Xclang', '-Xpreprocessor',
]);

export async function generateCompilationDatabase(
    folder: vscode.WorkspaceFolder,
    workspace: string,
    execution: vscode.ProcessExecution,
    output: vscode.OutputChannel,
): Promise<number> {
    const stdout = await runRebuild(execution, output);
    const commands = parseCompilationCommands(stdout, path.dirname(workspace));
    if (!commands.length) {
        throw new Error('CDK 重建未输出可用于生成 compile_commands.json 的编译命令');
    }

    const target = path.join(folder.uri.fsPath, 'compile_commands.json');
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
        await writeFile(temporary, `${JSON.stringify(commands, undefined, 2)}\n`, {
            encoding: 'utf8',
            flag: 'wx',
        });
        await rename(temporary, target);
    } finally {
        await rm(temporary, { force: true });
    }
    return commands.length;
}

function runRebuild(
    execution: vscode.ProcessExecution,
    output: vscode.OutputChannel,
): Promise<string> {
    const child = spawn(execution.process, execution.args, {
        cwd: execution.options?.cwd,
        env: { ...process.env, ...execution.options?.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
    });
    const stdout: string[] = [];
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout.push(chunk);
        output.append(chunk);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => output.append(chunk));
    return new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => {
            if (code === 0) {
                resolve(stdout.join(''));
            } else {
                reject(new Error(`CDK 重建失败（${signal ?? `退出码 ${code}`}），详见 C-SKY CDK 输出`));
            }
        });
    });
}

export function parseCompilationCommands(
    log: string,
    workspaceDirectory: string,
): CompileCommand[] {
    const commands: CompileCommand[] = [];
    const directories: { level: number; directory: string }[] = [];
    for (const line of log.split(/\r?\n/)) {
        const marker = makeDirectory.exec(line.trim());
        if (marker) {
            const [, depth, action, directory] = marker;
            const level = Number(depth ?? 0);
            const current = directories.at(-1);
            if (action === 'Entering' && (!current || current.level < level)) {
                directories.push({ level, directory });
            } else if (action === 'Leaving' &&
                current?.level === level && current.directory === directory) {
                directories.pop();
            } else {
                throw new Error(`无法从 CDK 重建输出确定编译工作目录: ${line}`);
            }
            continue;
        }

        const first = /^\s*(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(line);
        const executable = first && (first[1] ?? first[2] ?? first[3]);
        if (!executable || !compilerName.test(path.win32.basename(executable)) ||
            !/(?:^|\s)-c(?:\s|$)/.test(line)) {
            continue;
        }
        const args = splitCompilerCommand(line);
        if (!args.includes('-c')) {
            continue;
        }
        const sources = [];
        for (let index = 1; index < args.length; index++) {
            const arg = args[index];
            if (optionsWithValue.has(arg)) {
                index++;
            } else if (!arg.startsWith('-') && !arg.startsWith('@') && sourceExtension.test(arg)) {
                sources.push(arg);
            }
        }
        if (sources.length !== 1) {
            throw new Error(`无法从 CDK 重建输出确定唯一源文件: ${line}`);
        }
        const currentDirectory = directories.at(-1)?.directory ?? workspaceDirectory;
        const pathStyle = /^[a-z]:[\\/]|^\\\\/i.test(currentDirectory) ? path.win32 : path;
        const directory = pathStyle.resolve(workspaceDirectory, currentDirectory);
        commands.push({
            directory: normalizePathSeparators(directory),
            file: normalizePathSeparators(pathStyle.resolve(directory, sources[0])),
            arguments: args,
        });
    }
    return commands;
}

function splitCompilerCommand(line: string): string[] {
    const args: string[] = [];
    let argument = '';
    let inArgument = false;
    let quote = '';
    for (let index = 0; index < line.length; index++) {
        const char = line[index];
        if (char === quote) {
            quote = '';
        } else if (!quote && (char === '"' || char === "'")) {
            quote = char;
            inArgument = true;
        } else if (!quote && /\s/.test(char)) {
            if (inArgument) {
                args.push(argument);
                argument = '';
                inArgument = false;
            }
        } else {
            const next = line[index + 1];
            if (char === '\\' && next !== undefined &&
                (!quote || (quote === '"' && '"\\$`'.includes(next)))) {
                argument += next;
                index++;
            } else {
                if ((!quote && /[|&;<>]/.test(char)) ||
                    (quote !== "'" && /[$`]/.test(char))) {
                    throw new Error(`CDK 编译命令包含无法直接导出的 Shell 表达式: ${line}`);
                }
                argument += char;
            }
            inArgument = true;
        }
    }
    if (quote) {
        throw new Error(`CDK 编译命令的引号未闭合: ${line}`);
    }
    if (inArgument) {
        args.push(argument);
    }
    return args;
}
