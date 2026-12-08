import { compact, first, isEmpty, max } from "lodash-es";
import { setTimeout as sleep } from "node:timers/promises";
import { CommandError, Exec } from "../../shared/exec.js";
import { Files } from "../../shared/files.js";

type TiltBuild = {
    error: null | string;
    startTime: Date;
};

type TiltResource = {
    auto: boolean;
    building: boolean;
    disabled: boolean;
    lastBuild: null | TiltBuild;
    lastEventTime: Date | null;
    name: string;
    paths: string[];
    pending: boolean;
    runtime: TiltRuntime;
};

type TiltRuntime =
    | "error"
    | "none"
    | "not_applicable"
    | "ok"
    | "pending"
    | "unknown";

type TiltActivity = "building" | "queued" | "starting";

type TiltState =
    | "build failed"
    | "needs trigger"
    | "runtime error"
    | TiltActivity;

type TiltProgressOptions = {
    noticeBy?: Date;
    now: Date;
    resources: TiltResource[];
    since: Date;
};

type TiltProgress = {
    activity: Array<[TiltActivity, TiltResource]>;
    failed: TiltResource[];
    rebuilt: TiltResource[];
    settled: boolean;
};

type TiltWait =
    | {
          kind: "settled" | "timed out";
          progress: TiltProgress;
          resources: TiltResource[];
      }
    | { kind: "unavailable" };

type TiltClock = {
    now(): Date;
    sleep(ms: number): Promise<unknown>;
};

type TiltWaitOptions = {
    checkouts: string[];
    clock?: TiltClock;
    deadline: Date;
    load?: () => Promise<null | TiltResource[]>;
    onProgress?: (progress: TiltProgress) => void;
    since: Date;
};

type TiltList = {
    items?: TiltObject[];
};

type TiltObject = {
    kind?: string;
    metadata?: { annotations?: Record<string, string>; name?: string };
    spec?: { watchedPaths?: string[] };
    status?: {
        buildHistory?: Array<{ error?: string; startTime?: string }>;
        currentBuild?: { startTime?: string };
        disableStatus?: { state?: string };
        lastEventTime?: string;
        pendingBuildSince?: null | string;
        runtimeStatus?: TiltRuntime;
        triggerMode?: number;
    };
};

type ActivityOfParams = {
    now: Date;
    resource: TiltResource;
    since: Date;
};

const AUTO_TRIGGER_MODES = [0, 1];

const NOTICE_MS = 5000;

const POLL_MS = 1000;

const RESOURCE_ANNOTATION = "tilt.dev/resource";

const SETTLED_POLLS = 2;

const TILT_GET_TIMEOUT_MS = 10_000;

const REAL_CLOCK: TiltClock = {
    now: () => new Date(),
    sleep: (ms) => sleep(ms),
};

class Tilt {
    static describe(resources: TiltResource[]): string {
        if (isEmpty(resources)) {
            return "not watched";
        }
        const states = resources.flatMap((resource) => {
            const state = stateOf(resource);
            return state == null ? [] : [[state, resource] as const];
        });
        return isEmpty(states) ? "live" : describeGroups(states);
    }

    static describeActivity(progress: TiltProgress): null | string {
        return isEmpty(progress.activity)
            ? null
            : describeGroups(progress.activity);
    }

    static describeFailure(resource: TiltResource): string {
        const error = resource.lastBuild?.error;
        if (error == null) {
            return `${resource.name} rebuilt, then failed at runtime`;
        }
        const line = error.split("\n").find((each) => !isEmpty(each.trim()));
        return `${resource.name} failed to build: ${line?.trim() ?? "no error given"}`;
    }

    static parse(list: TiltList): TiltResource[] {
        const items = list.items ?? [];
        const watches = items.filter((item) => item.kind === "FileWatch");
        return items
            .filter((item) => item.kind === "UIResource")
            .map((item) => {
                const name = item.metadata?.name ?? "";
                const status = item.status ?? {};
                const resourceWatches = watches.filter(
                    (watch) =>
                        watch.metadata?.annotations?.[RESOURCE_ANNOTATION] ===
                        name
                );
                const lastBuild = first(status.buildHistory);
                const lastEventTime = max(
                    compact(
                        resourceWatches.map(
                            (watch) => watch.status?.lastEventTime
                        )
                    ).map((time) => new Date(time))
                );
                return {
                    auto: AUTO_TRIGGER_MODES.includes(status.triggerMode ?? 0),
                    building: status.currentBuild?.startTime != null,
                    disabled: status.disableStatus?.state === "Disabled",
                    lastBuild:
                        lastBuild?.startTime == null
                            ? null
                            : {
                                  error: lastBuild.error ?? null,
                                  startTime: new Date(lastBuild.startTime),
                              },
                    lastEventTime: lastEventTime ?? null,
                    name,
                    paths: resourceWatches.flatMap(
                        (watch) => watch.spec?.watchedPaths ?? []
                    ),
                    pending: status.pendingBuildSince != null,
                    runtime: status.runtimeStatus ?? "unknown",
                };
            });
    }

    static progress(options: TiltProgressOptions): TiltProgress {
        const { noticeBy, now, resources, since } = options;

        const noticeDeadline =
            noticeBy ?? new Date(since.getTime() + NOTICE_MS);
        const activity = resources.flatMap((resource) => {
            const current = activityOf({ now, resource, since });
            return current == null
                ? []
                : [[current, resource] as [TiltActivity, TiltResource]];
        });
        const rebuilt = resources.filter(
            (resource) => buildSince(resource, since) != null
        );
        const noticed = resources.some(
            (resource) =>
                resource.lastEventTime != null &&
                resource.lastEventTime >= since
        );
        return {
            activity,
            failed: rebuilt.filter(
                (resource) =>
                    resource.lastBuild?.error != null ||
                    resource.runtime === "error"
            ),
            rebuilt,
            settled:
                isEmpty(activity) &&
                (noticed || !isEmpty(rebuilt) || now >= noticeDeadline),
        };
    }

    static async resources(): Promise<null | TiltResource[]> {
        let output: string;
        try {
            output = await Exec.run(
                "tilt",
                ["get", "filewatch,uiresource", "--output", "json"],
                { timeoutMs: TILT_GET_TIMEOUT_MS }
            );
        } catch (error) {
            if (error instanceof CommandError) {
                return null;
            }
            throw error;
        }
        try {
            return Tilt.parse(JSON.parse(output) as TiltList);
        } catch (error) {
            if (error instanceof SyntaxError) {
                return null;
            }
            throw error;
        }
    }

    static async wait(options: TiltWaitOptions): Promise<TiltWait> {
        const { clock = REAL_CLOCK, load = Tilt.resources } = options;
        const noticeBy = new Date(clock.now().getTime() + NOTICE_MS);
        let settledPolls = 0;
        for (;;) {
            const resources = await load();
            if (resources == null) {
                return { kind: "unavailable" };
            }
            const watching = Tilt.watching(resources, options.checkouts);
            const now = clock.now();
            const progress = Tilt.progress({
                noticeBy,
                now,
                resources: watching,
                since: options.since,
            });
            if (isEmpty(watching)) {
                return { kind: "settled", progress, resources };
            }
            options.onProgress?.(progress);
            settledPolls = progress.settled ? settledPolls + 1 : 0;
            if (settledPolls >= SETTLED_POLLS) {
                return { kind: "settled", progress, resources };
            }
            if (now >= options.deadline) {
                return { kind: "timed out", progress, resources };
            }
            await clock.sleep(POLL_MS);
        }
    }

    static watching(
        resources: TiltResource[],
        checkouts: string[]
    ): TiltResource[] {
        return resources.filter(
            (resource) =>
                !resource.disabled &&
                resource.paths.some((watched) =>
                    checkouts.some((checkout) =>
                        Files.isInside(checkout, watched)
                    )
                )
        );
    }
}

function activityOf(options: ActivityOfParams): null | TiltActivity {
    const { now, resource, since } = options;

    const state = stateOf(resource);
    if (state === "building" || state === "queued") {
        return state;
    }
    if (!resource.auto) {
        return null;
    }
    const change = unbuiltChange(resource);
    if (
        change != null &&
        change >= since &&
        now.getTime() - change.getTime() < NOTICE_MS
    ) {
        return "queued";
    }
    if (state === "starting" && buildSince(resource, since) != null) {
        return "starting";
    }
    return null;
}

function buildSince(resource: TiltResource, since: Date): null | TiltBuild {
    const build = resource.lastBuild;
    return build != null && build.startTime >= since ? build : null;
}

function describeGroups(
    states: ReadonlyArray<readonly [TiltState, TiltResource]>
): string {
    const groups = new Map<TiltState, string[]>();
    for (const [state, resource] of states) {
        groups.set(state, [...(groups.get(state) ?? []), resource.name]);
    }
    return [...groups]
        .map(([state, names]) => `${state} ${names.join(", ")}`)
        .join("; ");
}

function stateOf(resource: TiltResource): null | TiltState {
    if (resource.building) {
        return "building";
    }
    if (resource.auto && resource.pending) {
        return "queued";
    }
    if (resource.lastBuild?.error != null) {
        return "build failed";
    }
    if (resource.runtime === "error") {
        return "runtime error";
    }
    if (!resource.auto && unbuiltChange(resource) != null) {
        return "needs trigger";
    }
    if (resource.runtime === "pending") {
        return "starting";
    }
    return null;
}

function unbuiltChange(resource: TiltResource): Date | null {
    const { lastBuild, lastEventTime } = resource;
    return lastEventTime != null &&
        (lastBuild == null || lastBuild.startTime < lastEventTime)
        ? lastEventTime
        : null;
}

export type { TiltProgress, TiltResource, TiltWait };
export { Tilt };
