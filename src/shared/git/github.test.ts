import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandError, Exec } from "../exec.js";
import { GitHub } from "./github.js";

describe("GitHub.parseOrgRepos", () => {
    it("maps the REST repos across every slurped page", () => {
        const output = JSON.stringify([
            [
                {
                    archived: false,
                    default_branch: "main",
                    fork: true,
                    html_url: "https://github.com/acme/widget",
                    name: "widget",
                    ssh_url: "git@github.com:acme/widget.git",
                },
            ],
            [
                {
                    archived: true,
                    default_branch: null,
                    fork: false,
                    html_url: "https://github.com/acme/empty",
                    name: "empty",
                    ssh_url: "git@github.com:acme/empty.git",
                },
            ],
        ]);

        const result = GitHub.parseOrgRepos(output);

        expect(result).toEqual([
            {
                defaultBranch: "main",
                isArchived: false,
                isFork: true,
                name: "widget",
                sshUrl: "git@github.com:acme/widget.git",
                url: "https://github.com/acme/widget",
            },
            {
                defaultBranch: null,
                isArchived: true,
                isFork: false,
                name: "empty",
                sshUrl: "git@github.com:acme/empty.git",
                url: "https://github.com/acme/empty",
            },
        ]);
    });

    it("refuses output that isn't a list", () => {
        expect(() => GitHub.parseOrgRepos('{"message":"Not Found"}')).toThrow(
            CommandError
        );
    });

    it("refuses a list that isn't pages of repos", () => {
        expect(() => GitHub.parseOrgRepos('[{"name":"widget"}]')).toThrow(
            CommandError
        );
    });
});

describe("GitHub.listOrgRepos", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each([
        ["an org", "acme", "Organization", "orgs/acme/repos?per_page=100"],
        [
            "the signed-in user, private repos included",
            "Ada",
            "User",
            "user/repos?affiliation=owner&per_page=100",
        ],
        ["another user", "bob", "User", "users/bob/repos?per_page=100"],
    ])("lists the repos of %s", async (_, name, type, endpoint) => {
        const run = vi
            .spyOn(Exec, "run")
            .mockImplementation(async (_command, args) => {
                if (args[1] === `users/${name}`) {
                    return type;
                }
                return args[1] === "user" ? "ada" : "[[]]";
            });

        await GitHub.listOrgRepos(name, "ghe.example.com");

        expect(run).toHaveBeenLastCalledWith(
            "gh",
            ["api", "--paginate", "--slurp", endpoint],
            { env: { GH_HOST: "ghe.example.com" } }
        );
    });
});

describe("GitHub.parseBranchPullRequest", () => {
    function pullRequest(
        number: number,
        state: string,
        isCrossRepository = false
    ) {
        return {
            isCrossRepository,
            isDraft: false,
            number,
            state,
            url: `https://github.com/acme/widget/pull/${number}`,
        };
    }

    it("picks the open pull request over newer closed ones", () => {
        const output = JSON.stringify([
            pullRequest(9, "CLOSED"),
            pullRequest(7, "OPEN"),
            pullRequest(3, "MERGED"),
        ]);

        const result = GitHub.parseBranchPullRequest(output);

        expect(result?.number).toBe(7);
    });

    it("picks the newest when none are open", () => {
        const output = JSON.stringify([
            pullRequest(3, "MERGED"),
            pullRequest(9, "CLOSED"),
        ]);

        const result = GitHub.parseBranchPullRequest(output);

        expect(result?.number).toBe(9);
    });

    it("leaves out pull requests from forks", () => {
        const output = JSON.stringify([pullRequest(5, "OPEN", true)]);

        const result = GitHub.parseBranchPullRequest(output);

        expect(result).toBeNull();
    });

    it("returns null when the branch has none", () => {
        const result = GitHub.parseBranchPullRequest("[]");

        expect(result).toBeNull();
    });

    it("refuses output that isn't a list", () => {
        expect(() =>
            GitHub.parseBranchPullRequest('{"message":"Not Found"}')
        ).toThrow(CommandError);
    });
});

describe("GitHub.parsePullRequestDetails", () => {
    it("combines comments, reviews and review comments, and names each check's state", () => {
        const output = JSON.stringify({
            author: { login: "ada" },
            baseRefName: "main",
            body: "Adds a widget",
            comments: [{ author: { login: "bob" }, body: "Nice" }],
            headRefName: "widget",
            headRefOid: "abc123",
            isCrossRepository: false,
            isDraft: false,
            labels: [{ name: "feature" }],
            number: 7,
            reviews: [
                { author: null, body: "One thing" },
                { author: { login: "bob" }, body: "" },
            ],
            state: "OPEN",
            statusCheckRollup: [
                { conclusion: "SUCCESS", name: "test", status: "COMPLETED" },
                { conclusion: "", name: "lint", status: "IN_PROGRESS" },
                { context: "deploy", state: "PENDING" },
            ],
            title: "Add widget",
            url: "https://github.com/acme/app/pull/7",
        });
        const reviewComments = JSON.stringify([
            [
                {
                    body: "Rename this",
                    line: null,
                    original_line: 4,
                    path: "app.ts",
                    user: { login: "bob" },
                },
            ],
        ]);

        const result = GitHub.parsePullRequestDetails(output, reviewComments);

        expect(result).toEqual({
            author: "ada",
            baseRefName: "main",
            body: "Adds a widget",
            checks: ["test: success", "lint: in_progress", "deploy: pending"],
            comments: [
                { author: "bob", body: "Nice", location: null },
                { author: null, body: "One thing", location: null },
                { author: "bob", body: "Rename this", location: "app.ts:4" },
            ],
            headRefName: "widget",
            headSha: "abc123",
            isDraft: false,
            isFork: false,
            labels: ["feature"],
            number: 7,
            state: "OPEN",
            title: "Add widget",
            url: "https://github.com/acme/app/pull/7",
        });
    });
});

describe("GitHub.parsePullRequestSearch", () => {
    it("maps the pull requests across every slurped page", () => {
        const output = JSON.stringify([
            {
                items: [
                    {
                        created_at: "2024-06-01T12:00:00Z",
                        html_url: "https://github.com/acme/widget/pull/7",
                        number: 7,
                        repository_url:
                            "https://api.github.com/repos/acme/widget",
                        updated_at: "2024-06-03T12:00:00Z",
                        user: { login: "ada", type: "User" },
                    },
                ],
                total_count: 2,
            },
            {
                items: [
                    {
                        created_at: "2024-06-02T12:00:00Z",
                        html_url: "https://ghe.example.com/acme/gadget/pull/3",
                        number: 3,
                        repository_url:
                            "https://ghe.example.com/api/v3/repos/acme/gadget",
                        updated_at: "2024-06-04T12:00:00Z",
                        user: null,
                    },
                ],
                total_count: 2,
            },
        ]);

        const result = GitHub.parsePullRequestSearch(output);

        expect(result).toEqual([
            {
                author: { isBot: false, login: "ada" },
                createdAt: "2024-06-01T12:00:00Z",
                number: 7,
                repo: "widget",
                updatedAt: "2024-06-03T12:00:00Z",
                url: "https://github.com/acme/widget/pull/7",
            },
            {
                author: { isBot: false, login: "ghost" },
                createdAt: "2024-06-02T12:00:00Z",
                number: 3,
                repo: "gadget",
                updatedAt: "2024-06-04T12:00:00Z",
                url: "https://ghe.example.com/acme/gadget/pull/3",
            },
        ]);
    });

    it("refuses output that isn't a list", () => {
        expect(() =>
            GitHub.parsePullRequestSearch('{"message":"Validation Failed"}')
        ).toThrow(CommandError);
    });
});

describe("GitHub.parseReviewEvents", () => {
    it("keeps reviews and requests for people, across every slurped page", () => {
        const output = JSON.stringify([
            [
                { event: "committed", sha: "abc" },
                {
                    created_at: "2024-06-01T12:00:00Z",
                    event: "review_requested",
                    requested_reviewer: { login: "grace", type: "User" },
                },
                {
                    created_at: "2024-06-01T12:00:00Z",
                    event: "review_requested",
                    requested_team: { slug: "platform" },
                },
            ],
            [
                {
                    event: "reviewed",
                    state: "approved",
                    submitted_at: "2024-06-02T12:00:00Z",
                    user: { login: "copilot", type: "Bot" },
                },
                {
                    event: "reviewed",
                    state: "pending",
                    submitted_at: null,
                    user: { login: "grace", type: "User" },
                },
                {
                    event: "reviewed",
                    state: "commented",
                    submitted_at: "2024-06-03T12:00:00Z",
                    user: null,
                },
            ],
        ]);

        const result = GitHub.parseReviewEvents(output);

        expect(result).toEqual([
            {
                at: "2024-06-01T12:00:00Z",
                kind: "requested",
                reviewer: { isBot: false, login: "grace" },
            },
            {
                at: "2024-06-02T12:00:00Z",
                kind: "reviewed",
                reviewer: { isBot: true, login: "copilot" },
            },
        ]);
    });

    it("refuses a list that isn't pages of events", () => {
        expect(() =>
            GitHub.parseReviewEvents('[{"event":"reviewed"}]')
        ).toThrow(CommandError);
    });
});

describe("GitHub.isRateLimited", () => {
    it("knows gh failing on a rate limit", () => {
        const testCases = [
            {
                error: new CommandError(
                    "gh: API rate limit exceeded for user ID 1. (HTTP 403)"
                ),
                expected: true,
                name: "primary limit",
            },
            {
                error: new CommandError(
                    "gh: You have exceeded a secondary rate limit. (HTTP 403)"
                ),
                expected: true,
                name: "secondary limit",
            },
            {
                error: new CommandError("gh: Not Found (HTTP 404)"),
                expected: false,
                name: "another failure",
            },
            {
                error: new Error("rate limit exceeded"),
                expected: false,
                name: "not from a command",
            },
        ];

        for (const testCase of testCases) {
            expect(GitHub.isRateLimited(testCase.error), testCase.name).toBe(
                testCase.expected
            );
        }
    });
});

describe("GitHub.parseViewedFiles", () => {
    it("joins every page of files", () => {
        const output = JSON.stringify(
            [
                { path: "a.ts", viewerViewedState: "VIEWED" },
                { path: "b.ts", viewerViewedState: "DISMISSED" },
            ].map((file) => ({
                data: {
                    repository: {
                        pullRequest: {
                            files: { nodes: [file] },
                            headRefOid: "abc",
                            id: "PR_1",
                        },
                    },
                },
            }))
        );

        expect(GitHub.parseViewedFiles(output)).toEqual({
            headSha: "abc",
            id: "PR_1",
            states: new Map([
                ["a.ts", "VIEWED"],
                ["b.ts", "DISMISSED"],
            ]),
        });
    });
});

describe("GitHub.parseOwnPullRequests", () => {
    it("reads the repo from each pull request's URL across every page", () => {
        const output = JSON.stringify([
            {
                items: [
                    {
                        created_at: "2026-12-01T00:00:00Z",
                        draft: true,
                        html_url: "https://github.com/acme/widget/pull/7",
                        number: 7,
                        repository_url:
                            "https://api.github.com/repos/acme/widget",
                        title: "Add widgets",
                        updated_at: "2026-12-02T00:00:00Z",
                        user: { login: "me", type: "User" },
                    },
                ],
            },
            {
                items: [
                    {
                        created_at: "2026-12-03T00:00:00Z",
                        html_url: "https://ghe.acme.dev/tools/cli/pull/2",
                        number: 2,
                        repository_url:
                            "https://ghe.acme.dev/api/v3/repos/tools/cli",
                        title: "Fix the CLI",
                        updated_at: "2026-12-04T00:00:00Z",
                        user: null,
                    },
                ],
            },
        ]);

        const result = GitHub.parseOwnPullRequests(output);

        expect(result).toEqual([
            {
                author: "me",
                createdAt: "2026-12-01T00:00:00Z",
                isDraft: true,
                number: 7,
                repo: { host: "github.com", name: "widget", owner: "acme" },
                title: "Add widgets",
                updatedAt: "2026-12-02T00:00:00Z",
                url: "https://github.com/acme/widget/pull/7",
            },
            {
                author: "ghost",
                createdAt: "2026-12-03T00:00:00Z",
                isDraft: false,
                number: 2,
                repo: { host: "ghe.acme.dev", name: "cli", owner: "tools" },
                title: "Fix the CLI",
                updatedAt: "2026-12-04T00:00:00Z",
                url: "https://ghe.acme.dev/tools/cli/pull/2",
            },
        ]);
    });
});

describe("GitHub.parsePullRequestState", () => {
    it("names requested teams with an @", () => {
        const output = JSON.stringify({
            head: { sha: "abc" },
            mergeable_state: "blocked",
            requested_reviewers: [{ login: "alice", type: "User" }],
            requested_teams: [{ slug: "security" }],
        });

        const result = GitHub.parsePullRequestState(output);

        expect(result).toEqual({
            headSha: "abc",
            mergeableState: "blocked",
            requestedReviewers: ["alice", "@security"],
        });
    });
});

describe("GitHub.parseReviewActivity", () => {
    it("keeps when it was marked ready, review requests and reviews", () => {
        const output = JSON.stringify([
            [
                { created_at: "2026-12-01T00:00:00Z", event: "committed" },
                {
                    created_at: "2026-12-02T00:00:00Z",
                    event: "ready_for_review",
                },
                {
                    created_at: "2026-12-03T00:00:00Z",
                    event: "review_requested",
                    requested_reviewer: { login: "alice", type: "User" },
                },
            ],
            [
                {
                    created_at: "2026-12-03T00:00:00Z",
                    event: "review_requested",
                    requested_team: { slug: "security" },
                },
                {
                    event: "reviewed",
                    state: "changes_requested",
                    submitted_at: "2026-12-04T00:00:00Z",
                    user: { login: "alice", type: "User" },
                },
                {
                    event: "reviewed",
                    state: "pending",
                    submitted_at: null,
                    user: { login: "bob", type: "User" },
                },
            ],
        ]);

        const result = GitHub.parseReviewActivity(output);

        expect(result).toEqual([
            { at: "2026-12-02T00:00:00Z", kind: "ready" },
            {
                at: "2026-12-03T00:00:00Z",
                kind: "requested",
                reviewer: "alice",
            },
            {
                at: "2026-12-03T00:00:00Z",
                kind: "requested",
                reviewer: "@security",
            },
            {
                at: "2026-12-04T00:00:00Z",
                kind: "reviewed",
                reviewer: { isBot: false, login: "alice" },
                state: "changes_requested",
            },
        ]);
    });
});

describe("GitHub.parseCommitChecks", () => {
    it("counts check runs and commit statuses, leaving out skipped ones", () => {
        const checkRuns = JSON.stringify([
            {
                check_runs: [
                    { conclusion: "success", status: "completed" },
                    { conclusion: "neutral", status: "completed" },
                    { conclusion: "skipped", status: "completed" },
                    { conclusion: "failure", status: "completed" },
                ],
            },
            {
                check_runs: [
                    { conclusion: "cancelled", status: "completed" },
                    { conclusion: null, status: "in_progress" },
                ],
            },
        ]);
        const status = JSON.stringify({
            statuses: [
                { state: "success" },
                { state: "pending" },
                { state: "error" },
            ],
        });

        const result = GitHub.parseCommitChecks(checkRuns, status);

        expect(result).toEqual({ failing: 3, passing: 3, pending: 2 });
    });
});
