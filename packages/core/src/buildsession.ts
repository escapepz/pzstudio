/**
 * BuildSession — the Development Sync Engine.
 *
 * ONE engine drives `pzstudio build`, `pzstudio watch` and the VS Code
 * auto-sync: hosts watch their own filesystems (chokidar, FileSystemWatcher)
 * and feed file deltas into apply(); the session classifies them and keeps
 * the workshop outputs in sync with the smallest correct amount of work:
 *
 * - plain file deltas (CREATE/CHANGE/DELETE) are applied incrementally;
 * - anything with planner-level semantics (mod.info generation, ignore-rule
 *   files) falls back to a scoped rebuild of the affected mod;
 * - structural changes (project.json) trigger a full rebuild through the
 *   pure planner, exactly like `pzstudio build`.
 *
 * The session is host-agnostic: it plans and executes through the injected
 * ProjectFileSystem and asks the host for fresh plan inputs (config,
 * template dir, source snapshots) whenever it needs to re-read the world.
 */
import type { ProjectFileSystem } from '@pzstudio/platform';
import {
    collectIncludedModIds,
    FileOperation,
    joinPosix,
    modIdForVariant,
    PlanBuildInput,
    planModOperations,
    planBuild,
    resolveBuildOutputPath,
    workshopTextForVariant,
} from './buildplan';
import {
    decodeUtf8,
    encodeUtf8,
    executeFileOperations,
    isSourcePathIncluded,
    OperationLogLevel,
} from './execute';
import {
    assertNoAliasRoute,
    assertOwnedOrEmptyDestination,
    assertWritableOwnedOrEmptyDestination,
    isEmptyDestination,
} from './mutation-guard';
import { writeOutputMarker } from './output-marker';

export type BuildVariant = 'main' | 'development';

/**
 * One filesystem event, already resolved to an absolute path in the host's
 * path space. RENAME events are expressed by hosts as a delete of the old
 * path plus a create of the new one.
 */
export interface FileDelta {
    type: 'create' | 'change' | 'delete';
    path: string;
}

/** Normalizes a path for comparison (never for filesystem access). */
function normalizePath(path: string): string {
    return path.replace(/\\/g, '/').replace(/\/+$/, '');
}

function ownershipKey(path: string): string {
    return path.replace(/\\/g, '/').replace(/\/+$/, '');
}

/**
 * Collapses a burst of events so every path appears once with its final
 * state: create→change stays a create, any→delete stays a delete,
 * delete→create becomes a create. First-occurrence order is preserved.
 */
export function coalesceDeltas(deltas: FileDelta[]): FileDelta[] {
    const byPath = new Map<string, FileDelta>();
    const order: string[] = [];
    for (const delta of deltas) {
        const key = normalizePath(delta.path);
        const previous = byPath.get(key);
        if (!previous) {
            byPath.set(key, { ...delta });
            order.push(key);
            continue;
        }
        let type: FileDelta['type'];
        if (previous.type === 'delete' && delta.type === 'create') {
            type = 'create';
        } else if (delta.type === 'delete') {
            type = 'delete';
        } else if (previous.type === 'create') {
            type = 'create';
        } else {
            type = 'change';
        }
        byPath.set(key, { type, path: delta.path });
    }
    return order.map((key) => byPath.get(key)!);
}

function includedVariantsFor(
    config: PlanBuildInput['config'],
    modId: string,
): BuildVariant[] {
    return (['main', 'development'] as BuildVariant[]).filter((variant) =>
        collectIncludedModIds(config, variant).includes(modId),
    );
}

/**
 * What classifyDelta decided for one event. `mod-file` deltas carry the
 * variants the mod is currently included in; the session intersects that
 * with the variants the session was started for.
 */
export type DeltaClassification =
    | { kind: 'ignore'; reason: string }
    | { kind: 'full-rebuild'; reason: string }
    | { kind: 'workshop-text' }
    | { kind: 'workshop-preview' }
    | {
          kind: 'mod-file';
          modId: string;
          relativePath: string;
          variants: BuildVariant[];
          type: FileDelta['type'];
      }
    | {
          kind: 'mod-scoped';
          modId: string;
          reason: string;
          variants: BuildVariant[];
      };

/**
 * Classifies one delta against a plan input. Pure: the session and the CLI
 * can both use it, and tests can drive it without any filesystem.
 */
export function classifyDelta(
    delta: FileDelta,
    planInput: Omit<PlanBuildInput, 'variant'>,
): DeltaClassification {
    const config = planInput.config;
    const projectDir = normalizePath(planInput.projectDir);
    const path = normalizePath(delta.path);

    if (!path.startsWith(`${projectDir}/`)) {
        return { kind: 'ignore', reason: 'outside the project directory' };
    }
    const rel = path.slice(projectDir.length + 1);
    if (rel === '') {
        return { kind: 'ignore', reason: 'project directory itself' };
    }

    if (rel === 'project.json') {
        return {
            kind: 'full-rebuild',
            reason: 'project.json changed (structural)',
        };
    }

    const segments = rel.split('/');
    if (segments[0].startsWith('.')) {
        return { kind: 'ignore', reason: 'dot entry at project root' };
    }

    if (rel === 'workshop/description.txt') {
        return { kind: 'workshop-text' };
    }
    if (rel === 'workshop/preview.png') {
        return { kind: 'workshop-preview' };
    }
    if (segments[0] === 'workshop') {
        return { kind: 'ignore', reason: 'unused workshop file' };
    }

    const modId = segments[0];
    if (!config.mods[modId]) {
        return { kind: 'ignore', reason: `'${modId}' is not a configured mod` };
    }
    if ((config.excludes ?? []).includes(modId)) {
        return { kind: 'ignore', reason: `mod '${modId}' is excluded` };
    }

    const rest = segments.slice(1);
    if (rest.length === 0) {
        return { kind: 'ignore', reason: 'folder-level event on the mod root' };
    }

    const name = rest[rest.length - 1];
    if (name === 'mod.info') {
        return {
            kind: 'mod-scoped',
            modId,
            reason: 'mod.info changed (generation/patching semantics)',
            variants: includedVariantsFor(config, modId),
        };
    }
    if (name === '.pzstudioignore') {
        return {
            kind: 'mod-scoped',
            modId,
            reason: '.pzstudioignore changed (ignore rules)',
            variants: includedVariantsFor(config, modId),
        };
    }
    if (name === '.gitignore') {
        return {
            kind: 'mod-scoped',
            modId,
            reason: '.gitignore changed (ignore rules)',
            variants: includedVariantsFor(config, modId),
        };
    }

    if (rest.some((segment) => segment.startsWith('.'))) {
        return { kind: 'ignore', reason: 'dot entry inside the mod' };
    }

    const child = rest[0];
    if ((config.excludes ?? []).includes(child)) {
        return { kind: 'ignore', reason: `'${child}' is in excludes` };
    }

    const variants = includedVariantsFor(config, modId);
    if (variants.length === 0) {
        return { kind: 'ignore', reason: `mod '${modId}' is not built` };
    }
    return {
        kind: 'mod-file',
        modId,
        relativePath: rest.join('/'),
        variants,
        type: delta.type,
    };
}

/**
 * Plans the re-sync of ONE mod inside ONE variant's existing output: drop
 * the mod's output folder, then run the same per-mod plan a full build
 * would. workshop.txt is untouched (the mod set did not change).
 */
export function planScopedModRebuild(
    input: Omit<PlanBuildInput, 'variant'>,
    variant: BuildVariant,
    modId: string,
): FileOperation[] {
    const outPath = resolveBuildOutputPath(input.config, variant);
    const outModsPath = joinPosix(
        outPath,
        'Contents',
        'mods',
        modIdForVariant(modId, variant),
    );

    const operations: FileOperation[] = [];
    operations.push({
        type: 'log',
        level: 'info',
        message: `- Re-syncing mod '${modId}' (${variant})...`,
    });
    operations.push({ type: 'makeDir', path: outPath });
    operations.push({ type: 'removeDir', path: outModsPath });
    operations.push(
        ...planModOperations({ ...input, variant }, variant, modId),
    );
    return operations;
}

/** What apply() did with a batch of deltas. */
export interface SessionApplyResult {
    /** Number of files written or deleted incrementally. */
    incremental: number;
    /** Mods that went through a scoped rebuild, with their variants. */
    scoped: Array<{ modId: string; variants: BuildVariant[] }>;
    /** True when a structural change forced a full rebuild. */
    fullRebuild: boolean;
    /** Deltas that needed no action (dot entries, unknown folders, ...). */
    ignored: number;
    /** Error messages per failed action — apply() never throws. */
    errors: string[];
}

/**
 * One-line summary of an apply() result for hosts that surface sync
 * activity (CLI watch, the extension output channel). A successful sync
 * is otherwise silent — this line makes "nothing happened" unambiguous.
 * Returns '' when the batch did nothing worth announcing (only ignored
 * deltas and no errors).
 */
export function summarizeApplyResult(result: SessionApplyResult): string {
    const summary: string[] = [];
    if (result.incremental > 0) {
        summary.push(`${result.incremental} file(s) synced`);
    }
    if (result.scoped.length > 0) {
        summary.push(
            `re-synced mod(s): ${result.scoped.map((s) => s.modId).join(', ')}`,
        );
    }
    if (result.fullRebuild) {
        summary.push('full rebuild');
    }
    return summary.join('; ');
}

/**
 * The host side of a session: filesystem access plus fresh plan inputs.
 * getPlanInput() must re-read the config, resolve the workshop template,
 * snapshot every mod's source state and read the workshop metadata — it is
 * the same work `pzstudio build` does before planning.
 */
export interface BuildSessionHost {
    fs: ProjectFileSystem;
    getPlanInput(): Promise<Omit<PlanBuildInput, 'variant'>>;
    log?(level: OperationLogLevel, message: string): void;
    /**
     * The engine version recorded in the per-item output marker (the
     * browser-safe core cannot know the host package's version — the
     * caller supplies it). Absent hosts record 'unknown', which keeps the
     * marker valid: the field is informational and never matched by the
     * workshop link cascade's ownership check.
     */
    engineVersion?: string;
}

function isLockError(e: unknown): boolean {
    const code = (e as { code?: string } | undefined)?.code;
    return (
        code === 'ENOTEMPTY' ||
        code === 'EBUSY' ||
        code === 'EPERM' ||
        code === 'EACCES'
    );
}

/**
 * Whether a source read failed because the file is not there — Node's
 * ENOENT or the editor host's FileNotFound — as opposed to any other
 * failure (locked, unreadable, ...), which callers report instead.
 */
function isMissingSource(e: unknown): boolean {
    const err = e as { code?: string; message?: string } | undefined;
    return (
        err?.code === 'ENOENT' ||
        err?.code === 'FileNotFound' ||
        (err?.message ?? '').includes('ENOENT')
    );
}

function describeError(e: unknown): string {
    const message = e instanceof Error ? e.message : String(e);
    if (isLockError(e)) {
        return `${message} (the folder is in use by another program — the change will be re-applied on the next save or full rebuild)`;
    }
    return message;
}

export class BuildSession {
    private readonly host: BuildSessionHost;
    private planInput: Omit<PlanBuildInput, 'variant'> | undefined;
    private variants: BuildVariant[] = [];
    private stopped = false;
    /** Serializes apply()/rebuild() so overlapping saves cannot interleave. */
    private queue: Promise<unknown> = Promise.resolve();
    /**
     * Output subtrees this session has itself produced (variant roots and
     * mod folders it rebuilt) — the E1 ownership evidence. Destructive
     * rebuilds may replace content only inside these, or at destinations
     * that are verifiably empty; everything else fails closed. Scoped by
     * DEC-2=c (Owner, 2026-11-07) to destinations inside a configured
     * mod's source folder: an out-of-mod output root is adopted exactly
     * as `pzstudio build` always has.
     */
    private readonly ownedOutputPaths: Set<string> = new Set();
    /**
     * Variant roots whose last full rebuild failed. What is left there —
     * nothing, or half an item — must not be written into: every batch with
     * something to write rebuilds them first, and buildVariants claims them
     * again when a rebuild succeeds. The session keeps its claim on purpose:
     * it is what lets that rebuild replace the half item inside a mod's
     * source folder. Cleared when a full rebuild completes without error.
     */
    private readonly rootsNeedingRebuild: Set<string> = new Set();

    constructor(host: BuildSessionHost) {
        this.host = host;
    }

    private log(level: OperationLogLevel, message: string): void {
        this.host.log?.(level, message);
    }

    /**
     * The ownership key a successful write should claim for its variant
     * root, or undefined when the root is already owned (the steady state:
     * no scan, no behavior change for legitimate output).
     */
    private unclaimedRootKey(outPath: string): string | undefined {
        const key = ownershipKey(outPath);
        return this.ownedOutputPaths.has(key) ? undefined : key;
    }

    /**
     * DEC-2=c (Owner, 2026-11-07): the Stage-1 ownership boundary guards
     * only destinations inside a configured mod's source folder — the
     * case-6 layout (doc 15 §1) where an output root nested in the mod
     * source adopts and destroys user-placed content on the next build.
     * Destinations outside every mod folder keep the committed adoption
     * behavior: a fresh session may replace its configured output root
     * exactly as `pzstudio build` always has. This is a recorded,
     * temporary deviation from doc 18 B1-A (receipt-less content
     * preserved everywhere) until the receipt ledger (doc 18 §2–§9)
     * provides cross-session ownership evidence.
     */
    private guardsE1Territory(
        destination: string,
        planInput: Omit<PlanBuildInput, 'variant'>,
    ): boolean {
        const key = ownershipKey(destination);
        for (const modId of Object.keys(planInput.config.mods)) {
            const modRoot = normalizePath(
                joinPosix(planInput.projectDir, modId),
            );
            if (key === modRoot || key.startsWith(`${modRoot}/`)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Runs the initial full build for the given variants and remembers the
     * plan input as the sync baseline. Throws when a variant fails — the
     * host decides whether to abort startup.
     */
    async start(
        variants: BuildVariant[] = ['main', 'development'],
    ): Promise<void> {
        if (this.stopped) {
            throw new Error('The build session has been stopped.');
        }
        this.variants = [...variants];
        this.planInput = await this.host.getPlanInput();
        await this.buildVariants(this.variants);
        this.log(
            'info',
            `Watching for changes... (${this.variants.join(', ')})`,
        );
    }

    /**
     * Forces a full rebuild with a fresh plan input (fresh config, fresh
     * snapshots), then re-baselines the session.
     */
    async rebuild(): Promise<void> {
        return this.enqueue(async () => {
            this.planInput = await this.host.getPlanInput();
            await this.buildVariants(this.variants);
        });
    }

    /**
     * Applies a batch of deltas. Never throws: per-action failures are
     * collected in the result so a transient lock does not kill a watch.
     */
    apply(deltas: FileDelta[]): Promise<SessionApplyResult> {
        return this.enqueue(() => this.applyCoalesced(coalesceDeltas(deltas)));
    }

    /** Stops accepting work; pending queued work drains first. */
    async stop(): Promise<void> {
        this.stopped = true;
        await this.queue;
    }

    private enqueue<T>(work: () => Promise<T>): Promise<T> {
        const run = this.queue.then(work, work);
        this.queue = run.then(
            (): void => undefined,
            (): void => undefined,
        );
        return run;
    }

    private async buildVariants(variants: BuildVariant[]): Promise<void> {
        const planInput = this.planInput!;
        const errors: string[] = [];
        for (const variant of variants) {
            const included = collectIncludedModIds(planInput.config, variant);
            if (included.length === 0) {
                this.log(
                    'warn',
                    `All mods are excluded or dev-only — nothing to build for the ${
                        variant === 'main' ? 'main' : 'dev_branch'
                    } output.`,
                );
                continue;
            }
            const outPath = resolveBuildOutputPath(planInput.config, variant);
            try {
                if (this.guardsE1Territory(outPath, planInput)) {
                    await assertOwnedOrEmptyDestination(
                        this.host.fs,
                        'full rebuild removeDir',
                        outPath,
                        this.ownedOutputPaths,
                    );
                }
                await executeFileOperations(
                    this.host.fs,
                    planBuild({ ...planInput, variant }),
                    (level, message) => this.log(level, message),
                    { outputRoot: planInput.config.outdir },
                );
                this.ownedOutputPaths.add(ownershipKey(outPath));
                try {
                    await writeOutputMarker(this.host.fs, {
                        config: planInput.config,
                        variant,
                        projectDir: planInput.projectDir,
                        engineVersion: this.host.engineVersion,
                        outputRoot: planInput.config.outdir,
                    });
                } catch (e) {
                    this.log(
                        'warn',
                        `Output ownership marker for '${outPath}' failed: ${describeError(e)}`,
                    );
                }
            } catch (e) {
                errors.push(
                    `${variant === 'main' ? 'main' : 'dev_branch'}: ${describeError(e)}`,
                );
            }
        }
        if (errors.length > 0) {
            throw new Error(errors.join('\n'));
        }
        this.rootsNeedingRebuild.clear();
    }

    private async applyCoalesced(
        deltas: FileDelta[],
    ): Promise<SessionApplyResult> {
        const result: SessionApplyResult = {
            incremental: 0,
            scoped: [],
            fullRebuild: false,
            ignored: 0,
            errors: [],
        };
        if (this.stopped || !this.planInput) {
            return result;
        }

        const scopedByMod = new Map<string, Set<BuildVariant>>();
        const modFiles: Extract<DeltaClassification, { kind: 'mod-file' }>[] =
            [];
        let workshopTextNeeded = false;
        const previews: FileDelta[] = [];

        for (const delta of deltas) {
            const classification = classifyDelta(delta, this.planInput);
            switch (classification.kind) {
                case 'ignore':
                    result.ignored += 1;
                    this.log(
                        'verbose',
                        `Skipped ${delta.type} '${delta.path}': ${classification.reason}.`,
                    );
                    break;
                case 'full-rebuild':
                    this.log('info', `- ${classification.reason}.`);
                    await this.doFullRebuild(result);
                    return result;
                case 'workshop-text':
                    workshopTextNeeded = true;
                    break;
                case 'workshop-preview':
                    previews.push(delta);
                    break;
                case 'mod-scoped':
                    this.log(
                        'info',
                        `- ${classification.reason} — re-syncing mod '${classification.modId}'.`,
                    );
                    scopedByMod.set(
                        classification.modId,
                        new Set(classification.variants),
                    );
                    break;
                case 'mod-file':
                    modFiles.push(classification);
                    break;
            }
        }

        const reachesSession = (variants: Iterable<BuildVariant>): boolean =>
            [...variants].some((variant) => this.variants.includes(variant));
        const hasWrites =
            workshopTextNeeded ||
            previews.length > 0 ||
            modFiles.some((file) => reachesSession(file.variants)) ||
            [...scopedByMod.values()].some(reachesSession);
        if (hasWrites) {
            const healed = await this.healVanishedVariantRoots(result);
            if (healed && result.errors.length > 0) {
                return result;
            }
        }

        for (const file of modFiles) {
            const variants = file.variants.filter((variant) =>
                this.variants.includes(variant),
            );
            if (variants.length === 0) {
                continue;
            }
            await this.applyModFileIncremental(file, variants, result);
        }

        if (workshopTextNeeded) {
            await this.rewriteWorkshopText(result);
        }
        for (const preview of previews) {
            if (preview.type === 'delete') {
                await this.removePreview(result);
            } else {
                await this.copyPreview(preview, result);
            }
        }

        if (scopedByMod.size > 0) {
            let freshInput: Omit<PlanBuildInput, 'variant'>;
            try {
                freshInput = await this.host.getPlanInput();
            } catch (e) {
                result.errors.push(describeError(e));
                return result;
            }
            this.planInput = freshInput;
            for (const [modId, variantSet] of scopedByMod) {
                const variants = [...variantSet].filter((variant) =>
                    this.variants.includes(variant),
                );
                for (const variant of variants) {
                    const outPath = resolveBuildOutputPath(
                        freshInput.config,
                        variant,
                    );
                    const outModsPath = joinPosix(
                        outPath,
                        'Contents',
                        'mods',
                        modIdForVariant(modId, variant),
                    );
                    try {
                        const guarded = this.guardsE1Territory(
                            outModsPath,
                            freshInput,
                        );
                        if (guarded) {
                            await assertOwnedOrEmptyDestination(
                                this.host.fs,
                                'scoped rebuild removeDir',
                                outModsPath,
                                this.ownedOutputPaths,
                            );
                        }
                        const adoptsRoot =
                            guarded &&
                            !this.ownedOutputPaths.has(ownershipKey(outPath)) &&
                            (await isEmptyDestination(
                                this.host.fs,
                                'scoped rebuild removeDir',
                                outPath,
                            ));
                        await executeFileOperations(
                            this.host.fs,
                            planScopedModRebuild(freshInput, variant, modId),
                            (level, message) => this.log(level, message),
                            { outputRoot: freshInput.config.outdir },
                        );
                        this.ownedOutputPaths.add(ownershipKey(outModsPath));
                        if (adoptsRoot) {
                            this.ownedOutputPaths.add(ownershipKey(outPath));
                        }
                    } catch (e) {
                        result.errors.push(describeError(e));
                    }
                }
                result.scoped.push({ modId, variants });
            }
        }

        return result;
    }

    /**
     * A variant root this session produced can disappear while the session
     * is running (`pzstudio clean` in another terminal, a manual delete);
     * writing into it incrementally would re-create a partial item, so the
     * batch is preceded by a full rebuild — through doFullRebuild, which
     * keeps the E1 and alias guards. A root whose last rebuild failed is
     * rebuilt again whether or not it exists. Only a not-found answer heals:
     * a root the probe cannot read is left to the batch's own guards, and an
     * unclaimed root is not this session's to rebuild. Returns true when a
     * rebuild ran; its outcome is in `result` (`fullRebuild`, `errors`).
     */
    private async healVanishedVariantRoots(
        result: SessionApplyResult,
    ): Promise<boolean> {
        const planInput = this.planInput!;
        const heal = async (root: string, why: string): Promise<true> => {
            this.log(
                'info',
                `- The output folder '${root}' ${why} — running a full rebuild before applying the change.`,
            );
            await this.doFullRebuild(result);
            if (!result.fullRebuild) {
                for (const variant of this.variants) {
                    const key = ownershipKey(
                        resolveBuildOutputPath(this.planInput!.config, variant),
                    );
                    this.rootsNeedingRebuild.add(key);
                }
            }
            return true;
        };
        const roots = this.variants.map((variant) =>
            resolveBuildOutputPath(planInput.config, variant),
        );
        const untrusted = roots.find((root) =>
            this.rootsNeedingRebuild.has(ownershipKey(root)),
        );
        if (untrusted !== undefined) {
            return heal(untrusted, 'was not rebuilt completely last time');
        }
        for (const root of roots) {
            if (!this.ownedOutputPaths.has(ownershipKey(root))) {
                continue;
            }
            try {
                await this.host.fs.stat(root);
            } catch (e) {
                if (isMissingSource(e)) {
                    return heal(root, 'is gone');
                }
                return false;
            }
        }
        return false;
    }

    private async doFullRebuild(result: SessionApplyResult): Promise<void> {
        try {
            this.planInput = await this.host.getPlanInput();
            await this.buildVariants(this.variants);
            result.fullRebuild = true;
        } catch (e) {
            result.errors.push(describeError(e));
        }
    }

    private async applyModFileIncremental(
        file: Extract<DeltaClassification, { kind: 'mod-file' }>,
        variants: BuildVariant[],
        result: SessionApplyResult,
    ): Promise<void> {
        const planInput = this.planInput!;
        const sourceRoot = joinPosix(planInput.projectDir, file.modId);
        const modSource = joinPosix(
            sourceRoot,
            ...file.relativePath.split('/'),
        );

        try {
            if (file.type !== 'delete') {
                try {
                    const stat = await this.host.fs.stat(modSource);
                    if (stat.type === 'directory') {
                        result.ignored += 1;
                        this.log(
                            'verbose',
                            `Skipped '${modSource}': directory event.`,
                        );
                        return;
                    }
                } catch {}
            }

            let content: Uint8Array | undefined;
            if (file.type !== 'delete') {
                try {
                    content = await this.host.fs.read(modSource);
                } catch (e) {
                    if (isMissingSource(e)) {
                        result.ignored += 1;
                        this.log(
                            'verbose',
                            `Skipped ${file.type} '${modSource}': the source vanished before the sync.`,
                        );
                        return;
                    }
                    result.errors.push(describeError(e));
                    return;
                }
            }

            const included = await isSourcePathIncluded(
                this.host.fs,
                sourceRoot,
                file.relativePath,
                { excludeIgnoreFile: true, ignoreDotFiles: true },
            );
            if (!included) {
                result.ignored += 1;
                this.log(
                    'verbose',
                    `Skipped '${modSource}': excluded by ignore rules.`,
                );
                return;
            }

            const errors = new Set<string>();
            for (const variant of variants) {
                const outPath = resolveBuildOutputPath(
                    planInput.config,
                    variant,
                );
                const modDestination = joinPosix(
                    outPath,
                    'Contents',
                    'mods',
                    modIdForVariant(file.modId, variant),
                    ...file.relativePath.split('/'),
                );
                const claimsRoot = this.unclaimedRootKey(outPath);
                const guarded = this.guardsE1Territory(outPath, planInput);
                try {
                    await assertNoAliasRoute(
                        this.host.fs,
                        planInput.config.outdir,
                        modDestination,
                        file.type === 'delete' ? 'delete' : 'write',
                        file.type === 'delete'
                            ? `incremental delete '${modDestination}'`
                            : `incremental write '${modDestination}'`,
                    );
                    if (file.type === 'delete') {
                        if (guarded) {
                            await assertOwnedOrEmptyDestination(
                                this.host.fs,
                                'incremental delete',
                                modDestination,
                                this.ownedOutputPaths,
                            );
                        }
                        await this.host.fs.delete(modDestination, {
                            recursive: true,
                        });
                    } else {
                        if (claimsRoot && guarded) {
                            await assertWritableOwnedOrEmptyDestination(
                                this.host.fs,
                                `incremental write '${modDestination}'`,
                                outPath,
                                this.ownedOutputPaths,
                            );
                        }
                        await this.host.fs.write(modDestination, content!);
                        if (claimsRoot) {
                            this.ownedOutputPaths.add(claimsRoot);
                        }
                    }
                    result.incremental += 1;
                } catch (e) {
                    errors.add(describeError(e));
                }
            }
            result.errors.push(...errors);
        } catch (e) {
            result.errors.push(describeError(e));
        }
    }

    private async rewriteWorkshopText(
        result: SessionApplyResult,
    ): Promise<void> {
        const planInput = this.planInput!;
        const descriptionPath = joinPosix(
            planInput.projectDir,
            'workshop',
            'description.txt',
        );
        let descriptionLines: string[] = [];
        try {
            const raw = await this.host.fs.read(descriptionPath);
            descriptionLines = decodeUtf8(raw).split(/\r?\n/);
        } catch (e) {
            // A missing file clears the description, as a full build does;
            // any other read failure leaves both outputs untouched.
            if (!isMissingSource(e)) {
                result.errors.push(
                    `workshop.txt not rewritten: reading '${descriptionPath}' failed (${describeError(
                        e,
                    )}) — the outputs keep their previous description.`,
                );
                return;
            }
        }
        for (const variant of this.variants) {
            try {
                const outPath = resolveBuildOutputPath(
                    planInput.config,
                    variant,
                );
                const target = joinPosix(outPath, 'workshop.txt');
                const claimsRoot = this.unclaimedRootKey(outPath);
                await assertNoAliasRoute(
                    this.host.fs,
                    planInput.config.outdir,
                    target,
                    'write',
                    `workshop.txt rewrite '${target}'`,
                );
                if (claimsRoot && this.guardsE1Territory(outPath, planInput)) {
                    await assertWritableOwnedOrEmptyDestination(
                        this.host.fs,
                        `workshop.txt rewrite into '${target}'`,
                        outPath,
                        this.ownedOutputPaths,
                    );
                }
                await this.host.fs.write(
                    target,
                    encodeUtf8(
                        workshopTextForVariant(
                            planInput.config,
                            variant,
                            descriptionLines,
                        ),
                    ),
                );
                if (claimsRoot) {
                    this.ownedOutputPaths.add(claimsRoot);
                }
                result.incremental += 1;
            } catch (e) {
                result.errors.push(describeError(e));
            }
        }
    }

    private async copyPreview(
        delta: FileDelta,
        result: SessionApplyResult,
    ): Promise<void> {
        for (const variant of this.variants) {
            try {
                await this.writePreview(variant, 'copy', () =>
                    this.host.fs.read(delta.path),
                );
                result.incremental += 1;
            } catch (e) {
                result.errors.push(describeError(e));
            }
        }
    }

    private async removePreview(result: SessionApplyResult): Promise<void> {
        const planInput = this.planInput!;
        const templatePreviewPath = joinPosix(
            planInput.workshopTemplateDir,
            'preview.png',
        );
        let templatePreview: Uint8Array | undefined;
        try {
            templatePreview = await this.host.fs.read(templatePreviewPath);
        } catch (e) {
            if (!isMissingSource(e)) {
                result.errors.push(
                    `preview.png not removed: reading '${templatePreviewPath}' failed (${describeError(
                        e,
                    )}) — the outputs keep their previous preview.`,
                );
                return;
            }
        }
        for (const variant of this.variants) {
            try {
                if (templatePreview) {
                    // A full build leaves the template's preview in place
                    // when the project has none.
                    await this.writePreview(
                        variant,
                        'delete',
                        async () => templatePreview,
                        true,
                    );
                } else {
                    const outPath = resolveBuildOutputPath(
                        planInput.config,
                        variant,
                    );
                    const target = joinPosix(outPath, 'preview.png');
                    await assertNoAliasRoute(
                        this.host.fs,
                        planInput.config.outdir,
                        target,
                        'delete',
                        `preview.png delete '${target}'`,
                    );
                    await this.assertPreviewOwnedOrEmpty(outPath, target);
                    await this.host.fs.delete(target, { recursive: true });
                }
                result.incremental += 1;
            } catch (e) {
                result.errors.push(describeError(e));
            }
        }
    }

    /**
     * Writes one variant's `preview.png` behind the write-side guards: the
     * route check in write mode, because a write follows a link at the leaf,
     * and, for a guarded unclaimed root, the write boundary. `read` runs only
     * once the guards passed, so a refused variant never reads its source.
     *
     * `requireOwnedLeaf` is the restore's extra guard: it replaces the
     * project's preview, so what sits at the leaf must be owned or empty too.
     */
    private async writePreview(
        variant: BuildVariant,
        action: 'copy' | 'delete',
        read: () => Promise<Uint8Array>,
        requireOwnedLeaf = false,
    ): Promise<void> {
        const planInput = this.planInput!;
        const outPath = resolveBuildOutputPath(planInput.config, variant);
        const target = joinPosix(outPath, 'preview.png');
        await assertNoAliasRoute(
            this.host.fs,
            planInput.config.outdir,
            target,
            'write',
            `preview.png ${action} '${target}'`,
        );
        if (requireOwnedLeaf) {
            await this.assertPreviewOwnedOrEmpty(outPath, target);
        }
        const claimsRoot = this.unclaimedRootKey(outPath);
        if (claimsRoot && this.guardsE1Territory(outPath, planInput)) {
            await assertWritableOwnedOrEmptyDestination(
                this.host.fs,
                `preview.png ${action} into '${target}'`,
                outPath,
                this.ownedOutputPaths,
            );
        }
        await this.host.fs.write(target, await read());
        if (claimsRoot) {
            this.ownedOutputPaths.add(claimsRoot);
        }
    }

    private async assertPreviewOwnedOrEmpty(
        outPath: string,
        target: string,
    ): Promise<void> {
        if (this.guardsE1Territory(outPath, this.planInput!)) {
            await assertOwnedOrEmptyDestination(
                this.host.fs,
                'preview.png delete',
                target,
                this.ownedOutputPaths,
            );
        }
    }
}
