import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { XMLParser } from 'fast-xml-parser';
import { errorMessage, normalizePathSeparators } from './pathUtils';
import {
    BuildAction,
    DiscoveryIssue,
    DiscoveryReport,
    ProjectInfo,
    Selection,
    WorkspaceInfo,
} from './types';

const defaultCdkMakePath = 'C:/Program Files/C-Sky/CDK/cdk-make.exe';
const defaultExcludePattern = '**/{.git,node_modules,target,dist,out}/**';
const xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseAttributeValue: false,
    trimValues: true,
});

type XmlObject = Record<string, unknown>;

export function resolveCdkMakePath(selection?: Selection): string {
    const configured = vscode.workspace
        .getConfiguration('csky-cdk-assistant')
        .get<string>('cdkMakePath')
        ?.trim();
    const selected = selection?.cdkMakePath?.trim();
    const executable = normalizePathSeparators(
        selected && selection && !path.isAbsolute(selected)
            ? path.resolve(path.dirname(selection.workspace), selected)
            : selected || configured || defaultCdkMakePath,
    );
    let stat: fs.Stats;
    try {
        stat = fs.statSync(executable);
    } catch {
        throw new Error(
            `找不到 cdk-make.exe: ${executable}。请设置项目 csky-cdk.json 或全局 csky-cdk-assistant.cdkMakePath`,
        );
    }
    if (!stat.isFile()) {
        throw new Error(`cdk-make.exe 不是文件: ${executable}`);
    }
    return executable;
}

export function inspectCdkMake(executable: string): {
    size: number;
    modified: Date;
} {
    const stat = fs.statSync(executable);
    if (!stat.isFile()) {
        throw new Error(`cdk-make.exe 不是文件: ${executable}`);
    }
    const { size, mtime: modified } = stat;
    return { size, modified };
}

export async function discoverProjects(
    folder: vscode.WorkspaceFolder,
): Promise<DiscoveryReport> {
    const workspaceUris = await discoverWorkspaces(folder);
    const workspaceResults = await Promise.all(workspaceUris.map(async (uri): Promise<{
        workspace?: WorkspaceInfo;
        issues: DiscoveryIssue[];
    }> => {
        try {
            return await parseWorkspaceFile(uri);
        } catch (error) {
            return {
                issues: [{
                    path: normalizePathSeparators(uri.fsPath),
                    message: errorMessage(error),
                }],
            };
        }
    }));
    return {
        root: normalizePathSeparators(folder.uri.fsPath),
        workspaces: workspaceResults
            .flatMap((result) => result.workspace ? [result.workspace] : [])
            .sort((left, right) => left.path.localeCompare(right.path)),
        issues: workspaceResults.flatMap((result) => result.issues),
    };
}

export function parseProjectXml(
    xml: string,
    projectPath: string,
    defaultBuildConfig?: string,
): ProjectInfo {
    const document = object(xmlParser.parse(xml), 'XML document');
    const project = object(document.Project, 'Project');
    const buildConfigs = values(optionalObject(project.BuildConfigs)?.BuildConfig)
        .map((value) => attribute(object(value, 'BuildConfig'), 'Name'));
    const validDefault = buildConfigs.includes(defaultBuildConfig ?? '')
        ? defaultBuildConfig
        : buildConfigs.length === 1
            ? buildConfigs[0]
            : undefined;

    return {
        name: attribute(project, 'Name'),
        path: normalizePathSeparators(projectPath),
        language: optionalAttribute(project, 'Language'),
        projectType: optionalAttribute(project, 'Type'),
        buildConfigs,
        defaultBuildConfig: validDefault,
    };
}

export function buildArguments(
    selection: Selection,
    action: BuildAction,
    all = false,
): string[] {
    return [
        '-w',
        normalizePathSeparators(selection.workspace),
        ...(all ? ['-a'] : ['-p', selection.project, '-c', selection.buildConfig]),
        '-d',
        action,
    ];
}

export function resolveWorkspaceMetadataFiles(workspacePath: string): string[] {
    const resolvedWorkspace = path.resolve(workspacePath);
    const document = object(
        xmlParser.parse(decodeXmlBytes(fs.readFileSync(resolvedWorkspace))),
        'XML document',
    );
    const workspace = object(document.CDK_Workspace, 'CDK_Workspace');
    const projectPaths = values(workspace.Project).map((value) =>
        path.resolve(
            path.dirname(resolvedWorkspace),
            attribute(object(value, 'Project'), 'Path'),
        ));
    return uniquePaths([resolvedWorkspace, ...projectPaths]);
}

async function parseWorkspaceFile(uri: vscode.Uri): Promise<{
    workspace: WorkspaceInfo;
    issues: DiscoveryIssue[];
}> {
    const document = object(xmlParser.parse(await readText(uri)), 'XML document');
    const workspace = object(document.CDK_Workspace, 'CDK_Workspace');
    const projectNodes = values(workspace.Project).map((value) =>
        object(value, 'Project'));
    const defaults = workspaceDefaults(workspace);
    const projectResults = await Promise.all(projectNodes.map(async (projectNode) => {
        let projectPath: string | undefined;
        try {
            const name = attribute(projectNode, 'Name');
            const relativePath = attribute(projectNode, 'Path');
            projectPath = path.resolve(path.dirname(uri.fsPath), relativePath);
            return {
                project: await parseProjectFile(
                    vscode.Uri.file(projectPath),
                    defaults.get(name),
                ),
            };
        } catch (error) {
            return {
                issue: {
                    path: normalizePathSeparators(projectPath ?? uri.fsPath),
                    message: errorMessage(error),
                },
            };
        }
    }));
    const projects = projectResults.flatMap((result) =>
        result.project ? [result.project] : []);
    const activeProject = projectNodes
        .find((project) => optionalAttribute(project, 'Active')?.toLowerCase() === 'yes');

    return {
        workspace: {
            name: attribute(workspace, 'Name'),
            path: normalizePathSeparators(uri.fsPath),
            activeProject: activeProject && attribute(activeProject, 'Name'),
            projects,
        },
        issues: projectResults.flatMap((result) => result.issue ? [result.issue] : []),
    };
}

async function parseProjectFile(
    uri: vscode.Uri,
    defaultBuildConfig?: string,
): Promise<ProjectInfo> {
    try {
        return parseProjectXml(await readText(uri), uri.fsPath, defaultBuildConfig);
    } catch (error) {
        throw new Error(
            `无法解析 ${normalizePathSeparators(uri.fsPath)}: ${errorMessage(error)}`,
        );
    }
}

function workspaceDefaults(workspace: XmlObject): Map<string, string> {
    const configurations = values(
        optionalObject(workspace.BuildMatrix)?.WorkspaceConfiguration,
    )
        .map((value) => object(value, 'WorkspaceConfiguration'));
    const selected = configurations.find(
        (configuration) =>
            optionalAttribute(configuration, 'Selected')?.toLowerCase() === 'yes',
    ) ?? configurations[0];
    if (!selected) {
        return new Map();
    }
    return new Map(
        values(selected.Project).map((value) => {
            const project = object(value, 'BuildMatrix Project');
            return [attribute(project, 'Name'), attribute(project, 'ConfigName')];
        }),
    );
}

/** 按项目扫描的相同规则查找 .cdkws，无需解析工程文件。 */
export async function discoverWorkspaces(
    folder: vscode.WorkspaceFolder,
): Promise<vscode.Uri[]> {
    const entries = await vscode.workspace.fs.readDirectory(folder.uri);
    const immediate = entries
        .filter(([name, type]) =>
            type === vscode.FileType.File &&
            name.toLowerCase().endsWith('.cdkws'))
        .map(([name]) => vscode.Uri.joinPath(folder.uri, name));
    const found = immediate.length
        ? immediate
        : await vscode.workspace.findFiles(
            new vscode.RelativePattern(folder, '**/*.cdkws'),
            discoveryExcludePattern(folder),
        );
    return found.sort(compareUris);
}

function compareUris(left: vscode.Uri, right: vscode.Uri): number {
    return normalizePathSeparators(left.fsPath)
        .localeCompare(normalizePathSeparators(right.fsPath));
}

function uniquePaths(filePaths: readonly string[]): string[] {
    const seen = new Set<string>();
    return filePaths.filter((filePath) => {
        const key = process.platform === 'win32'
            ? filePath.toLowerCase()
            : filePath;
        const unique = !seen.has(key);
        seen.add(key);
        return unique;
    });
}

function discoveryExcludePattern(folder: vscode.WorkspaceFolder): string {
    return vscode.workspace
        .getConfiguration('csky-cdk-assistant', folder.uri)
        .get<string>('discoveryExclude')
        ?.trim() || defaultExcludePattern;
}

async function readText(uri: vscode.Uri): Promise<string> {
    try {
        return decodeXmlBytes(await vscode.workspace.fs.readFile(uri));
    } catch (error) {
        throw new Error(
            `无法读取 ${normalizePathSeparators(uri.fsPath)}: ${errorMessage(error)}`,
        );
    }
}

function decodeXmlBytes(bytes: Uint8Array): string {
    // BOM 优先级最高：UTF-16LE / UTF-16BE / UTF-8。
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        return new TextDecoder('utf-16le', { fatal: true }).decode(bytes.subarray(2));
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        return new TextDecoder('utf-16be', { fatal: true }).decode(bytes.subarray(2));
    }
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(3));
    }
    // 无 BOM 时遵循 XML 声明中的 encoding，仅在没有声明时才默认 UTF-8。
    const encoding = declaredXmlEncoding(bytes) ?? 'utf-8';
    try {
        return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch (error) {
        throw new Error(`无法以 ${encoding} 编码解码 XML: ${errorMessage(error)}`);
    }
}

function declaredXmlEncoding(bytes: Uint8Array): string | undefined {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
    const match = /<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(head);
    return match?.[1]?.trim();
}

function object(value: unknown, name: string): XmlObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`缺少或无效的 ${name} 节点`);
    }
    return value as XmlObject;
}

function optionalObject(value: unknown): XmlObject | undefined {
    return value === undefined ? undefined : object(value, 'XML');
}

function values(value: unknown): unknown[] {
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function attribute(value: XmlObject, name: string): string {
    const result = optionalAttribute(value, name);
    if (!result) {
        throw new Error(`缺少 XML 属性 ${name}`);
    }
    return result;
}

function optionalAttribute(value: XmlObject, name: string): string | undefined {
    const attributeValue = value[`@_${name}`];
    return typeof attributeValue === 'string' ? attributeValue : undefined;
}
