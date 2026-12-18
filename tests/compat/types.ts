export interface ParentChildInvariant {
    childId: string;
    parentId: string;
}

export interface LiveBindingCheck {
    module: string;
    exportName: string;
    contextKey: string;
}

export interface IntentionalExportRemoval {
    exports: string[];
    reason: string;
}

export interface PinnedExtensionBaseline {
    repo: string;
    commit: string;
}

export interface UpstreamCompatBaseline {
    schemaVersion: 1;
    generatedFrom: {
        upstreamRef: string;
        upstreamCommit: string;
    };
    summary: {
        upstreamModules: number;
        keptModules: number;
        requiredExports: number;
        contextKeys: number;
    };
    /**
     * Kept upstream ESM modules mapped to their required runtime named exports.
     * Generated from `upstream/release` minus `intentionallyRemoved`.
     */
    modules: Record<string, string[]>;
    /**
     * Standalone entry modules that execute page-specific top-level DOM side effects
     * and therefore are verified statically (source + dist) instead of dynamically imported on `/`.
     */
    runtimeImportSkip: string[];
    /**
     * Keys expected on `window.SillyTavern.getContext()`, derived from upstream `st-context.js`.
     */
    contextKeys: string[];
    /**
     * Global properties expected on `window` (supports dotted paths like `jQuery.fn.select2`).
     */
    windowGlobals: string[];
    /**
     * Host DOM element IDs and structural invariants expected by extensions.
     */
    domHosts: {
        staticHtmlIds: string[];
        runtimeIds: string[];
        parentChild: ParentChildInvariant[];
    };
    /**
     * Identity assertions proving dynamic `import(...)` and `SillyTavern.getContext()`
     * share the same live ESM module graph rather than duplicated copies.
     */
    liveBindingChecks: LiveBindingCheck[];
    /**
     * Pinned third-party extension baselines verified in CI.
     */
    pinnedExtensions: {
        jsSlashRunner: PinnedExtensionBaseline;
    };
    /**
     * Documented hard-fork removals excluded from the upstream API baseline.
     */
    intentionallyRemoved: {
        modules: Record<string, string>;
        exports: Record<string, IntentionalExportRemoval>;
    };
}
