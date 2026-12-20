export { runCLI, RunCLIOptions } from './lib/cli';
export { createPzStudio } from './lib/studio';
export type {
    PzStudio,
    PzStudioOptions,
    PzRunOptions,
    PzStudioLogger,
    PzStudioHostSettings,
    PzStudioSettingsLayer,
    PzStudioSettingsContext,
    PzStudioSettingsProvider,
} from './lib/studio';
export { setLogger, ILogger } from './lib/logger';
export {
    rawLog as log,
    rawInfo as info,
    rawWarn as warn,
    rawVerbose as verbose,
} from './lib/logger';
export { resolveModInfoTargets } from './lib/helper';
export { setProjectDir } from './lib/helper';
export { setVsCodeSettings } from './lib/helper';
export {
    collectIncludedModIds,
    planBuild,
    resolveBuildOutputPath,
    sanitizeFolderName,
} from '@pzstudio/core';
export type {
    FileOperation,
    ModSourceState,
    PlanBuildInput,
} from '@pzstudio/core';
export { patchModInfoId } from '@pzstudio/core';
export { matchBuildCompatibility, runDoctor } from '@pzstudio/core';
export { summarizeApplyResult } from '@pzstudio/core';
export { readIgnoreRulesForDir, createIgnoreMatcher } from '@pzstudio/core';
export type {
    Diagnostic,
    DiagnosticModule,
    DiagnosticSeverity,
    DoctorInput,
    DoctorReport,
} from '@pzstudio/core';
export type { IgnoreRuleSet } from '@pzstudio/core';
export { runProjectDoctor } from './lib/doctor';
export type { ProjectDoctorOptions } from './lib/doctor';
export {
    resolveTemplateDir,
    cloneRemoteTemplate,
    scaffoldProject,
} from './lib/templateManager';
export { createDevSync } from './lib/devsync';
export type {
    DevSyncOptions,
    BuildSession,
    BuildVariant,
    FileDelta,
    SessionApplyResult,
} from './lib/devsync';
export {
    resolveWatchVariants,
    isWatchPathIgnored,
    WATCH_DEBOUNCE_MS,
} from './lib/watch-shared';
export {
    setTemplateTransport,
    TemplateTransport,
    GitTransport,
    FetchTransport,
} from './lib/transport';
export { analyzeConsoleLog } from '@pzstudio/core';
export type {
    ConsoleLogReport,
    ConsoleLogFinding,
    ConsoleLogCategory,
    ConsoleLogProjectContext,
    ConsoleLogModContext,
    AnalyzeConsoleLogOptions,
} from '@pzstudio/core';
export { analyzeGameLogFile, buildProjectContext } from './lib/consoleLogHost';
