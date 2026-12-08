import { describe, expect, it } from "vitest";
import type { TiltResource } from "./tilt.js";
import { Tilt } from "./tilt.js";

const CHECKOUT = "/deploy/app";
const SINCE = new Date("2026-01-01T12:00:00Z");

describe("Tilt.parse", () => {
    it("joins each resource to the paths its file watches cover and their latest event", () => {
        const result = Tilt.parse({
            items: [
                {
                    kind: "UIResource",
                    metadata: { name: "web" },
                    status: {
                        buildHistory: [
                            {
                                error: "exit 1",
                                startTime: "2026-01-01T12:00:05.123456Z",
                            },
                            { startTime: "2026-01-01T11:00:00Z" },
                        ],
                        currentBuild: { startTime: "2026-01-01T12:01:00Z" },
                        pendingBuildSince: null,
                        runtimeStatus: "ok",
                    },
                },
                {
                    kind: "FileWatch",
                    metadata: {
                        annotations: { "tilt.dev/resource": "web" },
                        name: "image:web",
                    },
                    spec: { watchedPaths: ["/deploy/app/web"] },
                    status: { lastEventTime: "2026-01-01T12:00:01Z" },
                },
                {
                    kind: "FileWatch",
                    metadata: {
                        annotations: { "tilt.dev/resource": "web" },
                        name: "local:web",
                    },
                    spec: { watchedPaths: ["/deploy/app/package.json"] },
                    status: { lastEventTime: "2026-01-01T12:00:02Z" },
                },
                {
                    kind: "FileWatch",
                    metadata: {
                        annotations: { "tilt.dev/resource": "other" },
                        name: "image:other",
                    },
                    spec: { watchedPaths: ["/elsewhere"] },
                },
            ],
        });

        expect(result).toEqual([
            {
                auto: true,
                building: true,
                disabled: false,
                lastBuild: {
                    error: "exit 1",
                    startTime: new Date("2026-01-01T12:00:05.123Z"),
                },
                lastEventTime: new Date("2026-01-01T12:00:02Z"),
                name: "web",
                paths: ["/deploy/app/web", "/deploy/app/package.json"],
                pending: false,
                runtime: "ok",
            },
        ]);
    });

    it("treats manual trigger modes as not rebuilding on their own", () => {
        const testCases = [
            { auto: true, triggerMode: 0 },
            { auto: true, triggerMode: 1 },
            { auto: false, triggerMode: 2 },
            { auto: false, triggerMode: 3 },
        ];

        for (const { auto, triggerMode } of testCases) {
            const [result] = Tilt.parse({
                items: [
                    {
                        kind: "UIResource",
                        metadata: { name: "web" },
                        status: { triggerMode },
                    },
                ],
            });

            expect(result?.auto, `trigger mode ${triggerMode}`).toBe(auto);
        }
    });
});

describe("Tilt.watching", () => {
    it("picks the resources watching files inside a checkout", () => {
        const inside = resource({ name: "web", paths: ["/deploy/app/web"] });
        const whole = resource({ name: "api", paths: [CHECKOUT] });
        const sibling = resource({ name: "app-2", paths: ["/deploy/app-2"] });
        const parent = resource({ name: "all", paths: ["/deploy"] });

        const result = Tilt.watching(
            [inside, whole, sibling, parent],
            [CHECKOUT]
        );

        expect(result).toEqual([inside, whole]);
    });

    it("leaves out disabled resources", () => {
        const disabled = resource({ disabled: true });

        const result = Tilt.watching([disabled], [CHECKOUT]);

        expect(result).toEqual([]);
    });
});

describe("Tilt.progress", () => {
    it("is busy while a resource builds", () => {
        const building = resource({ building: true, lastEventTime: at(1) });

        const result = Tilt.progress({
            now: at(30),
            resources: [building],
            since: SINCE,
        });

        expect(result).toMatchObject({
            activity: [["building", building]],
            settled: false,
        });
    });

    it("counts a change Tilt has noticed but not queued yet as queued", () => {
        const noticed = resource({ lastEventTime: at(1) });

        const result = Tilt.progress({
            now: at(2),
            resources: [noticed],
            since: SINCE,
        });

        expect(result).toMatchObject({
            activity: [["queued", noticed]],
            settled: false,
        });
    });

    it("settles once a rebuild started since the deploy has finished", () => {
        const rebuilt = resource({
            lastBuild: { error: null, startTime: at(2) },
            lastEventTime: at(1),
        });

        const result = Tilt.progress({
            now: at(30),
            resources: [rebuilt],
            since: SINCE,
        });

        expect(result).toEqual({
            activity: [],
            failed: [],
            rebuilt: [rebuilt],
            settled: true,
        });
    });

    it("waits for a rebuilt resource to start running", () => {
        const starting = resource({
            lastBuild: { error: null, startTime: at(2) },
            lastEventTime: at(1),
            runtime: "pending",
        });

        const result = Tilt.progress({
            now: at(30),
            resources: [starting],
            since: SINCE,
        });

        expect(result).toMatchObject({
            activity: [["starting", starting]],
            settled: false,
        });
    });

    it("fails a rebuild that errored", () => {
        const broken = resource({
            lastBuild: { error: "exit 1", startTime: at(2) },
            lastEventTime: at(1),
        });

        const result = Tilt.progress({
            now: at(30),
            resources: [broken],
            since: SINCE,
        });

        expect(result).toMatchObject({ failed: [broken], settled: true });
    });

    it("doesn't blame the deploy for a build that failed before it", () => {
        const broken = resource({
            lastBuild: { error: "exit 1", startTime: at(-60) },
        });

        const result = Tilt.progress({
            now: at(30),
            resources: [broken],
            since: SINCE,
        });

        expect(result).toMatchObject({ failed: [], rebuilt: [] });
    });

    it("gives Tilt a moment to notice a change before settling without one", () => {
        const idle = resource({});

        const early = Tilt.progress({
            now: at(1),
            resources: [idle],
            since: SINCE,
        });
        const late = Tilt.progress({
            now: at(10),
            resources: [idle],
            since: SINCE,
        });

        expect(early.settled).toBe(false);
        expect(late.settled).toBe(true);
    });

    it("doesn't wait for a manual resource's pending changes", () => {
        const manual = resource({
            auto: false,
            lastEventTime: at(1),
            pending: true,
        });

        const result = Tilt.progress({
            now: at(2),
            resources: [manual],
            since: SINCE,
        });

        expect(result).toMatchObject({ activity: [], settled: true });
    });
});

describe("Tilt.describe", () => {
    it("says live when every resource is built and running", () => {
        const result = Tilt.describe([resource({ name: "web" })]);

        expect(result).toBe("live");
    });

    it("groups resources by what Tilt is doing with them", () => {
        const result = Tilt.describe([
            resource({ building: true, name: "web" }),
            resource({ name: "api", pending: true }),
            resource({ building: true, name: "worker" }),
            resource({
                lastBuild: { error: "exit 1", startTime: at(0) },
                name: "migrate",
            }),
        ]);

        expect(result).toBe(
            "building web, worker; queued api; build failed migrate"
        );
    });

    it("says a manual resource with unbuilt changes needs a trigger", () => {
        const result = Tilt.describe([
            resource({
                auto: false,
                lastBuild: { error: null, startTime: at(0) },
                lastEventTime: at(1),
                name: "seed",
            }),
        ]);

        expect(result).toBe("needs trigger seed");
    });

    it("says not watched when no resource watches the checkout", () => {
        const result = Tilt.describe([]);

        expect(result).toBe("not watched");
    });
});

describe("Tilt.wait", () => {
    it("is unavailable when Tilt can't be reached", async () => {
        const result = await Tilt.wait({
            checkouts: [CHECKOUT],
            clock: fakeClock(),
            deadline: at(600),
            load: async () => null,
            since: SINCE,
        });

        expect(result).toEqual({ kind: "unavailable" });
    });

    it("polls until the rebuild finishes and stays finished", async () => {
        const clock = fakeClock();
        const snapshots = [
            [resource({ lastEventTime: at(0.5) })],
            [resource({ building: true, lastEventTime: at(0.5) })],
            [built()],
            [built()],
        ];
        const shown: Array<null | string> = [];

        const result = await Tilt.wait({
            checkouts: [CHECKOUT],
            clock,
            deadline: at(600),
            load: async () => snapshots.shift() ?? [built()],
            onProgress: (progress) =>
                shown.push(Tilt.describeActivity(progress)),
            since: SINCE,
        });

        expect(result).toMatchObject({
            kind: "settled",
            progress: { failed: [], rebuilt: [built()] },
        });
        expect(shown).toEqual(["queued web", "building web", null, null]);
    });

    it("times out when Tilt is still building at the deadline", async () => {
        const result = await Tilt.wait({
            checkouts: [CHECKOUT],
            clock: fakeClock(),
            deadline: at(3),
            load: async () => [resource({ building: true })],
            since: SINCE,
        });

        expect(result).toMatchObject({
            kind: "timed out",
            progress: {
                activity: [["building", resource({ building: true })]],
            },
        });
    });

    it("doesn't wait when nothing watches the checkouts", async () => {
        const clock = fakeClock();
        const elsewhere = resource({ paths: ["/elsewhere"] });

        const result = await Tilt.wait({
            checkouts: [CHECKOUT],
            clock,
            deadline: at(600),
            load: async () => [elsewhere],
            since: SINCE,
        });

        expect(result).toMatchObject({
            kind: "settled",
            resources: [elsewhere],
        });
        expect(clock.now()).toEqual(SINCE);
    });
});

function at(seconds: number): Date {
    return new Date(SINCE.getTime() + seconds * 1000);
}

function built(): TiltResource {
    return resource({
        lastBuild: { error: null, startTime: at(1) },
        lastEventTime: at(0.5),
    });
}

function fakeClock() {
    let now = SINCE;
    return {
        now: () => now,
        sleep: async (ms: number) => {
            now = new Date(now.getTime() + ms);
        },
    };
}

function resource(overrides: Partial<TiltResource>): TiltResource {
    return {
        auto: true,
        building: false,
        disabled: false,
        lastBuild: null,
        lastEventTime: null,
        name: "web",
        paths: [`${CHECKOUT}/web`],
        pending: false,
        runtime: "ok",
        ...overrides,
    };
}
