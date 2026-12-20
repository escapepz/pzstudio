import type {
    DirectoryEntry,
    FileStat,
    ProjectFileSystem,
} from '@pzstudio/platform';

export type MutationLeafMode = 'write' | 'delete';

export interface MutationRouteOptions {
    outputRoot?: string;
}

function pathSegments(path: string): string[] {
    return path
        .replace(/\\/g, '/')
        .split('/')
        .filter((segment) => segment !== '');
}

function normalizeRoute(path: string): string {
    const segments = pathSegments(path);
    const absolute = path.replace(/\\/g, '/').startsWith('/');
    return segments.length
        ? `${absolute ? '/' : ''}${segments.join('/')}`
        : '/';
}

function joinRoute(...parts: string[]): string {
    const joined = parts
        .map((part) => part.replace(/\\/g, '/'))
        .filter((part) => part !== '')
        .join('/');
    return joined.replace(/\/{2,}/g, '/');
}

function segmentsBelow(root: string, candidate: string): string[] | null {
    const rootSegments = pathSegments(root);
    const candidateSegments = pathSegments(candidate);
    if (candidateSegments.length <= rootSegments.length) {
        return null;
    }
    for (let i = 0; i < rootSegments.length; i += 1) {
        const rootSegment = rootSegments[i];
        const candidateSegment = candidateSegments[i];
        const equal =
            i === 0 && /^[a-zA-Z]:$/.test(rootSegment)
                ? rootSegment.toLowerCase() === candidateSegment.toLowerCase()
                : rootSegment === candidateSegment;
        if (!equal) {
            return null;
        }
    }
    return candidateSegments.slice(rootSegments.length);
}

function isNoSuchEntryError(e: unknown): boolean {
    const err = e as { code?: string; message?: string } | undefined;
    return (
        err?.code === 'ENOENT' ||
        (err?.message ?? '').includes('ENOENT') ||
        (err?.message ?? '').includes('no such file or directory')
    );
}

export async function listRouteDirectory(
    fs: ProjectFileSystem,
    operation: string,
    targetPath: string,
    dirUri: string,
): Promise<DirectoryEntry[] | null> {
    try {
        return await fs.list(dirUri);
    } catch (e) {
        if (isNoSuchEntryError(e)) {
            return null;
        }
        throw new Error(
            `Cannot authorize ${operation} '${targetPath}': listing '${dirUri}' failed (${
                e instanceof Error ? e.message : String(e)
            }) — the route below the build output root could not be verified.`,
            { cause: e },
        );
    }
}

export async function lookupRouteEntry(
    fs: ProjectFileSystem,
    parentUri: string,
    entries: DirectoryEntry[],
    name: string,
): Promise<DirectoryEntry | null> {
    const exact = entries.find((entry) => entry.name === name);
    if (exact) {
        return exact;
    }
    const lower = name.toLowerCase();
    const variants = entries.filter(
        (entry) => entry.name.toLowerCase() === lower,
    );
    if (variants.length !== 1) {
        return null;
    }
    try {
        await fs.stat(joinRoute(parentUri, name));
    } catch {
        return null;
    }
    return variants[0];
}

export function aliasRouteError(
    operation: string,
    targetPath: string,
    outputRoot: string,
    componentName: string,
): Error {
    return new Error(
        `Refusing ${operation} '${targetPath}': '${componentName}' on the route below the build output root '${outputRoot}' is a symbolic link, so the mutation would apply to content outside the generated output. Remove the link or correct the build's output configuration.`,
    );
}

export async function assertNoAliasRoute(
    fs: ProjectFileSystem,
    outputRoot: string | undefined,
    targetPath: string,
    leafMode: MutationLeafMode,
    operation: string,
): Promise<void> {
    if (!outputRoot) {
        return;
    }
    const below = segmentsBelow(outputRoot, targetPath);
    if (!below) {
        throw new Error(
            `Refusing ${operation} '${targetPath}': the target is not inside the configured build output root '${outputRoot}'.`,
        );
    }
    let current = normalizeRoute(outputRoot);
    for (let i = 0; i < below.length; i += 1) {
        const name = below[i];
        const isLeaf = i === below.length - 1;
        if (isLeaf && leafMode === 'delete') {
            return;
        }
        const entries = await listRouteDirectory(
            fs,
            operation,
            targetPath,
            current,
        );
        if (entries === null) {
            return;
        }
        const entry = await lookupRouteEntry(fs, current, entries, name);
        if (!entry) {
            return;
        }
        if (entry.type === 'symbolicLink') {
            throw aliasRouteError(
                operation,
                targetPath,
                outputRoot,
                entry.name,
            );
        }
        if (isLeaf || entry.type !== 'directory') {
            return;
        }
        current = joinRoute(current, entry.name);
    }
}

export async function assertOwnedOrEmptyDestination(
    fs: ProjectFileSystem,
    operation: string,
    destination: string,
    ownedSubtrees: ReadonlySet<string>,
): Promise<void> {
    if (
        (await destinationOwnership(
            fs,
            operation,
            destination,
            ownedSubtrees,
        )) !== 'unproven'
    ) {
        return;
    }
    throw unownedDestinationError(operation, destination);
}

export async function assertWritableOwnedOrEmptyDestination(
    fs: ProjectFileSystem,
    operation: string,
    destination: string,
    ownedSubtrees: ReadonlySet<string>,
): Promise<void> {
    if (
        (await destinationOwnership(
            fs,
            operation,
            destination,
            ownedSubtrees,
        )) !== 'unproven'
    ) {
        return;
    }
    throw unownedWriteDestinationError(operation, destination);
}

async function destinationOwnership(
    fs: ProjectFileSystem,
    operation: string,
    destination: string,
    ownedSubtrees: ReadonlySet<string>,
): Promise<'owned' | 'empty' | 'unproven'> {
    for (const owned of ownedSubtrees) {
        if (await resolvesInsideRoot(fs, owned, destination)) {
            return 'owned';
        }
    }
    return (await isEmptyDestination(fs, operation, destination))
        ? 'empty'
        : 'unproven';
}

async function resolvesInsideRoot(
    fs: ProjectFileSystem,
    root: string,
    candidate: string,
): Promise<boolean> {
    const rootSegments = pathSegments(root);
    const candidateSegments = pathSegments(candidate);
    if (candidateSegments.length < rootSegments.length) {
        return false;
    }
    let caseVariant = false;
    for (let i = 0; i < rootSegments.length; i += 1) {
        const rootSegment = rootSegments[i];
        const candidateSegment = candidateSegments[i];
        if (rootSegment === candidateSegment) {
            continue;
        }
        if (rootSegment.toLowerCase() !== candidateSegment.toLowerCase()) {
            return false;
        }
        caseVariant = true;
    }
    if (!caseVariant) {
        return true;
    }
    try {
        await fs.stat(candidate);
        return true;
    } catch {
        return false;
    }
}

export async function isEmptyDestination(
    fs: ProjectFileSystem,
    operation: string,
    destination: string,
): Promise<boolean> {
    let stat: FileStat;
    try {
        stat = await fs.stat(destination);
    } catch (e) {
        if (isNoSuchEntryError(e)) {
            return true;
        }
        throw unverifiableDestinationError(operation, destination, e);
    }
    if (stat.type !== 'directory') {
        return false;
    }
    const entries = await listRouteDirectory(
        fs,
        operation,
        destination,
        destination,
    );
    return entries === null || entries.length === 0;
}

export function unownedDestinationError(
    operation: string,
    destination: string,
): Error {
    return new Error(
        `Refusing ${operation}: '${destination}' is not empty and is not output this session generated, so its content cannot be proven safe to delete. Move the folder's contents elsewhere (or delete the folder) and retry.`,
    );
}

export function unownedWriteDestinationError(
    operation: string,
    destination: string,
): Error {
    return new Error(
        `Refusing ${operation}: '${destination}' is not empty and is not output this session generated, so writing there could overwrite content the engine cannot prove its own. Move the folder's contents elsewhere (or delete the folder) and retry.`,
    );
}

export function unverifiableDestinationError(
    operation: string,
    destination: string,
    cause: unknown,
): Error {
    return new Error(
        `Refusing ${operation}: the state of '${destination}' could not be read (${
            cause instanceof Error ? cause.message : String(cause)
        }) — the destination's safety cannot be verified.`,
        { cause },
    );
}
