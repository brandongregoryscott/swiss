import {
    chunk,
    compact,
    first,
    isArray,
    isEmpty,
    last,
    orderBy,
} from "lodash-es";
import { CommandError, Exec } from "../exec.js";

type OrgRepo = {
    defaultBranch: null | string;
    isArchived: boolean;
    isFork: boolean;
    name: string;
    sshUrl: string;
    url: string;
};

type OwnedRepo = {
    description: string;
    isArchived: boolean;
    isFork: boolean;
    isPrivate: boolean;
    name: string;
    nameWithOwner: string;
    pushedAt: string;
};

// A repo on GitHub, or a GitHub Enterprise host.
type GitHubRepo = {
    host: string;
    name: string;
    owner: string;
};

type GhRestRepo = {
    archived: boolean;
    default_branch: null | string;
    fork: boolean;
    html_url: string;
    name: string;
    ssh_url: string;
};

type GitHubUser = {
    isBot: boolean;
    login: string;
};

type PullRequestSummary = {
    author: GitHubUser;
    createdAt: string;
    number: number;
    repo: string;
    updatedAt: string;
    url: string;
};

// A pull request opened from a branch, as gh pr list prints it.
type BranchPullRequest = {
    isCrossRepository: boolean;
    isDraft: boolean;
    number: number;
    state: "CLOSED" | "MERGED" | "OPEN";
    url: string;
};

type NumberedPullRequest = {
    headRefName: string;
    isCrossRepository: boolean;
    number: number;
    state: "CLOSED" | "MERGED" | "OPEN";
};

type PullRequestComment = {
    author: null | string;
    body: string;
    location: null | string;
};

type PullRequestDetails = {
    author: string;
    baseRefName: string;
    body: string;
    checks: string[];
    comments: PullRequestComment[];
    headRefName: string;
    headSha: string;
    isDraft: boolean;
    // Its branch is in another repo.
    isFork: boolean;
    labels: string[];
    number: number;
    state: "CLOSED" | "MERGED" | "OPEN";
    title: string;
    url: string;
};

type GhCheck = {
    conclusion?: null | string;
    context?: string;
    name?: string;
    state?: string;
    status?: string;
};

type GhPullRequestDetails = {
    author: { login: string };
    baseRefName: string;
    body: string;
    comments: Array<{ author: { login: string } | null; body: string }>;
    headRefName: string;
    headRefOid: string;
    isCrossRepository: boolean;
    isDraft: boolean;
    labels: Array<{ name: string }>;
    number: number;
    reviews: Array<{
        author: { login: string } | null;
        body: string;
        state: string;
    }>;
    state: "CLOSED" | "MERGED" | "OPEN";
    statusCheckRollup: GhCheck[] | null;
    title: string;
    url: string;
};

type GhReviewComment = {
    body: string;
    line: null | number;
    original_line: null | number;
    path: string;
    user: GhRestUser | null;
};

// DISMISSED is a file that changed since you viewed it.
type FileViewedState = "DISMISSED" | "UNVIEWED" | "VIEWED";

type ViewedFiles = {
    headSha: string;
    id: string;
    states: Map<string, FileViewedState>;
};

type FileViewedChange = {
    isViewed: boolean;
    path: string;
};

type GhViewedFilesPage = {
    data: {
        repository: {
            pullRequest: {
                files: {
                    nodes: Array<{
                        path: string;
                        viewerViewedState: FileViewedState;
                    }>;
                } | null;
                headRefOid: string;
                id: string;
            };
        };
    };
};

type PullRequestReviewEvent = "APPROVE" | "COMMENT" | "REQUEST_CHANGES";

type PullRequestReview = {
    body: string;
    comments: Array<{
        body: string;
        line: number;
        path: string;
        side: "new" | "old";
    }>;
    commitSha: string;
    event: PullRequestReviewEvent;
};

type LabelChanges = {
    add: string[];
    remove: string[];
};

type ReviewEvent =
    | { at: string; kind: "requested"; reviewer: GitHubUser }
    | { at: string; kind: "reviewed"; reviewer: GitHubUser };

type OwnPullRequest = {
    author: string;
    createdAt: string;
    isDraft: boolean;
    number: number;
    repo: GitHubRepo;
    title: string;
    updatedAt: string;
    url: string;
};

type PullRequestState = {
    headSha: string;
    mergeableState: string;
    requestedReviewers: string[];
};

type ReviewState = "approved" | "changes_requested" | "commented" | "dismissed";

type ReviewActivity =
    | { at: string; kind: "ready" }
    | { at: string; kind: "requested"; reviewer: string }
    | {
          at: string;
          kind: "reviewed";
          reviewer: GitHubUser;
          state: ReviewState;
      };

type CheckCounts = {
    failing: number;
    passing: number;
    pending: number;
};

type RateLimitResource = "core" | "search";

type RateLimit = {
    remaining: number;
    reset: Date;
};

type GhRestUser = {
    login: string;
    type: string;
};

type GhSearchPage = {
    items: Array<{
        created_at: string;
        draft?: boolean;
        html_url: string;
        number: number;
        repository_url: string;
        title: string;
        updated_at: string;
        user: GhRestUser | null;
    }>;
};

type GhTimelineEvent = {
    created_at?: string;
    event: string;
    requested_reviewer?: GhRestUser | null;
    requested_team?: { slug: string } | null;
    state?: string;
    submitted_at?: null | string;
    user?: GhRestUser | null;
};

type GhRestPullRequest = {
    head: { sha: string };
    mergeable_state: string;
    requested_reviewers: GhRestUser[];
    requested_teams: Array<{ slug: string }>;
};

type GhCheckRunsPage = {
    check_runs: Array<{ conclusion: null | string; status: string }>;
};

type GhCombinedStatus = {
    statuses: Array<{ state: string }>;
};

type CommitSummary = {
    sha: string;
    subject: string;
};

type Comparison = {
    commits: CommitSummary[];
    earliestDate: null | string;
};

type CommitsTouchingOptions = {
    directory: string;
    head: string;
    repo: GitHubRepo;
    since: string;
};

type CompareOptions = {
    base: string;
    head: string;
    repo: GitHubRepo;
};

type PullRequestOptions = {
    base: string;
    bodyFile: string;
    draft: boolean;
    head: string;
    repo: GitHubRepo;
    title: string;
};

type GhCommitLookup = {
    data: {
        repository: null | Record<
            string,
            { author?: { user: { login: string } | null } | null } | null
        >;
    };
};

// Commits looked up per GraphQL request, well under GitHub's node limit.
const COMMIT_LOOKUP_BATCH = 100;

// Files marked or unmarked as viewed per GraphQL request.
const VIEWED_BATCH = 50;

const VIEWED_FILES_QUERY = `query($owner: String!, $name: String!, $number: Int!, $endCursor: String) {
    repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
            files(first: 100, after: $endCursor) {
                nodes { path viewerViewedState }
                pageInfo { endCursor hasNextPage }
            }
            headRefOid
            id
        }
    }
}`;

const GHOST: GitHubUser = { isBot: false, login: "ghost" };

const FAILED_CHECK_CONCLUSIONS = new Set([
    "action_required",
    "cancelled",
    "failure",
    "startup_failure",
    "timed_out",
]);

const PASSED_CHECK_CONCLUSIONS = new Set(["neutral", "success"]);

const REVIEW_STATES = new Set<string>([
    "approved",
    "changes_requested",
    "commented",
    "dismissed",
]);

class GitHub {
    static readonly REPO_LIST_LIMIT = 1000;

    // Archives a repo given as OWNER/NAME, making it read-only.
    static async archiveRepo(nameWithOwner: string): Promise<void> {
        await Exec.run("gh", ["repo", "archive", nameWithOwner, "--yes"]);
    }

    // The GitHub login each commit's author is linked to, for the commits GitHub has and whose
    // author email belongs to an account. Commits that were never pushed are left out.
    static async canPush(repo: GitHubRepo): Promise<boolean> {
        const output = await Exec.run(
            "gh",
            [
                "api",
                `repos/${repo.owner}/${repo.name}`,
                "--jq",
                ".permissions.push == true",
            ],
            { env: { GH_HOST: repo.host } }
        );
        return output === "true";
    }

    static async commitAuthorLogins(
        repo: GitHubRepo,
        shas: string[]
    ): Promise<Map<string, string>> {
        const logins = new Map<string, string>();
        for (const batch of chunk(shas, COMMIT_LOOKUP_BATCH)) {
            const fields = batch
                .map(
                    (sha, index) =>
                        `c${index}: object(oid: "${sha}") { ... on Commit { author { user { login } } } }`
                )
                .join("\n");
            const output = await Exec.run(
                "gh",
                [
                    "api",
                    "graphql",
                    "-f",
                    `query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`,
                    "-f",
                    `owner=${repo.owner}`,
                    "-f",
                    `name=${repo.name}`,
                ],
                { env: { GH_HOST: repo.host } }
            );
            const response = JSON.parse(output) as GhCommitLookup;
            for (const [index, sha] of batch.entries()) {
                const login =
                    response.data.repository?.[`c${index}`]?.author?.user
                        ?.login;
                if (login != null) {
                    logins.set(sha, login);
                }
            }
        }
        return logins;
    }

    static async commitChecks(
        repo: GitHubRepo,
        sha: string
    ): Promise<CheckCounts> {
        const env = { GH_HOST: repo.host };
        const [checkRuns, status] = await Promise.all([
            Exec.run(
                "gh",
                [
                    "api",
                    "--paginate",
                    "--slurp",
                    `repos/${repo.owner}/${repo.name}/commits/${sha}/check-runs?per_page=100`,
                ],
                { env }
            ),
            Exec.run(
                "gh",
                [
                    "api",
                    `repos/${repo.owner}/${repo.name}/commits/${sha}/status`,
                ],
                { env }
            ),
        ]);
        return GitHub.parseCommitChecks(checkRuns, status);
    }

    static async commitsTouching(
        options: CommitsTouchingOptions
    ): Promise<Set<string>> {
        const { directory, head, repo, since } = options;
        const query = new URLSearchParams({
            path: directory,
            per_page: "100",
            sha: head,
            since,
        });
        const output = await Exec.run(
            "gh",
            [
                "api",
                "--paginate",
                `repos/${repo.owner}/${repo.name}/commits?${query.toString()}`,
                "--jq",
                ".[].sha",
            ],
            { env: { GH_HOST: repo.host } }
        );
        return new Set(compact(output.split("\n")));
    }

    static async compareCommits(options: CompareOptions): Promise<Comparison> {
        const { base, head, repo } = options;
        const output = await Exec.run(
            "gh",
            [
                "api",
                `repos/${repo.owner}/${repo.name}/compare/${base}...${head}`,
                "--jq",
                '{commits: [.commits[] | {sha, subject: (.commit.message | split("\\n")[0])}], earliestDate: ([.commits[].commit.committer.date] | min)}',
            ],
            { env: { GH_HOST: repo.host } }
        );
        return JSON.parse(output) as Comparison;
    }

    static async countOrgPullRequests(
        org: string,
        scmHost: string,
        updated: string
    ): Promise<number> {
        const output = await Exec.run(
            "gh",
            [
                "api",
                `search/issues?${pullRequestQuery(org, updated, 1)}`,
                "--jq",
                ".total_count",
            ],
            { env: { GH_HOST: scmHost } }
        );
        return Number(output);
    }

    static async createPullRequest(
        options: PullRequestOptions
    ): Promise<string> {
        const { repo } = options;
        return Exec.run(
            "gh",
            [
                "pr",
                "create",
                "--repo",
                `${repo.owner}/${repo.name}`,
                "--base",
                options.base,
                "--head",
                options.head,
                "--title",
                options.title,
                "--body-file",
                options.bodyFile,
                "--assignee",
                "@me",
                ...(options.draft ? ["--draft"] : []),
            ],
            { env: { GH_HOST: repo.host } }
        );
    }

    static async createReview(
        repo: GitHubRepo,
        number: number,
        review: PullRequestReview
    ): Promise<void> {
        const { body, comments, commitSha, event } = review;
        try {
            await Exec.run(
                "gh",
                [
                    "api",
                    "--method",
                    "POST",
                    `repos/${repo.owner}/${repo.name}/pulls/${number}/reviews`,
                    "--input",
                    "-",
                ],
                {
                    env: { GH_HOST: repo.host },
                    input: JSON.stringify({
                        body,
                        comments: comments.map((comment) => ({
                            ...comment,
                            side: comment.side === "new" ? "RIGHT" : "LEFT",
                        })),
                        commit_id: commitSha,
                        event,
                    }),
                }
            );
        } catch (error) {
            if (
                error instanceof CommandError &&
                error.message.includes("HTTP 422")
            ) {
                throw new CommandError(
                    `GitHub refused the review. If you've started one on the pull request's page, submit or discard it first (${error.message})`
                );
            }
            throw error;
        }
    }

    static async editPullRequestBody(
        repo: GitHubRepo,
        number: number,
        body: string
    ): Promise<void> {
        await Exec.run(
            "gh",
            [
                "pr",
                "edit",
                String(number),
                "--repo",
                `${repo.owner}/${repo.name}`,
                "--body-file",
                "-",
            ],
            { env: { GH_HOST: repo.host }, input: body }
        );
    }

    static async editPullRequestLabels(
        repo: GitHubRepo,
        number: number,
        changes: LabelChanges
    ): Promise<void> {
        await Exec.run(
            "gh",
            [
                "pr",
                "edit",
                String(number),
                "--repo",
                `${repo.owner}/${repo.name}`,
                ...changes.add.flatMap((label) => ["--add-label", label]),
                ...changes.remove.flatMap((label) => ["--remove-label", label]),
            ],
            { env: { GH_HOST: repo.host } }
        );
    }

    // The pull request from branch in repo itself, not a fork, or null when there's none.
    static async findPullRequest(
        repo: GitHubRepo,
        branch: string
    ): Promise<BranchPullRequest | null> {
        const output = await Exec.run(
            "gh",
            [
                "pr",
                "list",
                "--repo",
                `${repo.owner}/${repo.name}`,
                "--head",
                branch,
                "--state",
                "all",
                "--json",
                "isCrossRepository,isDraft,number,state,url",
            ],
            { env: { GH_HOST: repo.host } }
        );
        return GitHub.parseBranchPullRequest(output);
    }

    static isRateLimited(error: unknown): boolean {
        return (
            error instanceof CommandError && /rate limit/i.test(error.message)
        );
    }

    static async listLabels(repo: GitHubRepo): Promise<string[]> {
        const output = await Exec.run(
            "gh",
            [
                "label",
                "list",
                "--repo",
                `${repo.owner}/${repo.name}`,
                "--limit",
                "500",
                "--json",
                "name",
            ],
            { env: { GH_HOST: repo.host } }
        );
        return (JSON.parse(output) as Array<{ name: string }>).map(
            ({ name }) => name
        );
    }

    static async listOrgRepos(
        org: string,
        scmHost: string
    ): Promise<OrgRepo[]> {
        const endpoint = await GitHub.#repoListEndpoint(org, scmHost);
        const output = await Exec.run(
            "gh",
            ["api", "--paginate", "--slurp", `${endpoint}per_page=100`],
            { env: { GH_HOST: scmHost } }
        );
        return GitHub.parseOrgRepos(output);
    }

    // The repos an account or org owns, or the signed-in account's when no owner is given.
    static async listOwnedRepos(owner?: string): Promise<OwnedRepo[]> {
        const output = await Exec.run("gh", [
            "repo",
            "list",
            ...(owner == null ? [] : [owner]),
            "--limit",
            String(GitHub.REPO_LIST_LIMIT),
            "--json",
            "name,nameWithOwner,description,isArchived,isFork,isPrivate,pushedAt",
        ]);
        return JSON.parse(output) as OwnedRepo[];
    }

    // The open pull request in gh pr list's output, or else the newest, leaving out ones from
    // forks that happen to use the same branch name.
    static parseBranchPullRequest(output: string): BranchPullRequest | null {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed)) {
            throw new CommandError(
                "gh pr list didn't return a list of pull requests; is gh up to date?"
            );
        }
        const pullRequests = orderBy(
            (parsed as BranchPullRequest[]).filter(
                (pullRequest) => !pullRequest.isCrossRepository
            ),
            (pullRequest) => pullRequest.number,
            "desc"
        );
        return (
            pullRequests.find((pullRequest) => pullRequest.state === "OPEN") ??
            first(pullRequests) ??
            null
        );
    }

    static parseCommitChecks(
        checkRunsOutput: string,
        statusOutput: string
    ): CheckCounts {
        const checkRuns = (
            JSON.parse(checkRunsOutput) as GhCheckRunsPage[]
        ).flatMap((page) => page.check_runs);
        const { statuses } = JSON.parse(statusOutput) as GhCombinedStatus;
        const counts: CheckCounts = { failing: 0, passing: 0, pending: 0 };
        for (const run of checkRuns) {
            if (run.status !== "completed") {
                counts.pending++;
            } else if (FAILED_CHECK_CONCLUSIONS.has(run.conclusion ?? "")) {
                counts.failing++;
            } else if (PASSED_CHECK_CONCLUSIONS.has(run.conclusion ?? "")) {
                counts.passing++;
            }
        }
        for (const { state } of statuses) {
            if (state === "pending") {
                counts.pending++;
            } else if (state === "success") {
                counts.passing++;
            } else {
                counts.failing++;
            }
        }
        return counts;
    }

    // The repos in gh api's slurped pages of an org's or user's repos.
    static parseOrgRepos(output: string): OrgRepo[] {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed) || !parsed.every(isArray)) {
            throw new CommandError(
                "gh api didn't return pages of repos; is gh up to date?"
            );
        }
        return (parsed as GhRestRepo[][]).flat().map((repo) => ({
            defaultBranch: repo.default_branch,
            isArchived: repo.archived,
            isFork: repo.fork,
            name: repo.name,
            sshUrl: repo.ssh_url,
            url: repo.html_url,
        }));
    }

    static parseOwnPullRequests(output: string): OwnPullRequest[] {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed)) {
            throw new CommandError(
                "gh api didn't return pages of search results; is gh up to date?"
            );
        }
        return (parsed as GhSearchPage[]).flatMap((page) =>
            page.items.map((item) => {
                const url = new URL(item.html_url);
                const [owner, name] = compact(url.pathname.split("/"));
                return {
                    author: item.user?.login ?? GHOST.login,
                    createdAt: item.created_at,
                    isDraft: item.draft === true,
                    number: item.number,
                    repo: { host: url.host, name: name!, owner: owner! },
                    title: item.title,
                    updatedAt: item.updated_at,
                    url: item.html_url,
                };
            })
        );
    }

    static parsePullRequestDetails(
        output: string,
        reviewCommentsOutput: string
    ): PullRequestDetails {
        const details = JSON.parse(output) as GhPullRequestDetails;
        const reviewComments = (
            JSON.parse(reviewCommentsOutput) as GhReviewComment[][]
        ).flat();
        return {
            author: details.author.login,
            baseRefName: details.baseRefName,
            body: details.body,
            checks: (details.statusCheckRollup ?? []).map(
                (check) =>
                    `${check.name ?? check.context ?? "check"}: ${checkState(check)}`
            ),
            comments: [
                ...details.comments.map((comment) => ({
                    author: comment.author?.login ?? null,
                    body: comment.body,
                    location: null,
                })),
                ...details.reviews
                    .filter(({ body }) => !isEmpty(body))
                    .map((review) => ({
                        author: review.author?.login ?? null,
                        body: review.body,
                        location: null,
                    })),
                ...reviewComments.map((comment) => ({
                    author: comment.user?.login ?? null,
                    body: comment.body,
                    location: `${comment.path}:${comment.line ?? comment.original_line ?? "?"}`,
                })),
            ],
            headRefName: details.headRefName,
            headSha: details.headRefOid,
            isDraft: details.isDraft,
            isFork: details.isCrossRepository,
            labels: details.labels.map(({ name }) => name),
            number: details.number,
            state: details.state,
            title: details.title,
            url: details.url,
        };
    }

    static parsePullRequestSearch(output: string): PullRequestSummary[] {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed)) {
            throw new CommandError(
                "gh api didn't return pages of search results; is gh up to date?"
            );
        }
        return (parsed as GhSearchPage[]).flatMap((page) =>
            page.items.map((item) => ({
                author: toUser(item.user) ?? GHOST,
                createdAt: item.created_at,
                number: item.number,
                repo: last(item.repository_url.split("/"))!,
                updatedAt: item.updated_at,
                url: item.html_url,
            }))
        );
    }

    static parsePullRequestState(output: string): PullRequestState {
        const pullRequest = JSON.parse(output) as GhRestPullRequest;
        return {
            headSha: pullRequest.head.sha,
            mergeableState: pullRequest.mergeable_state,
            requestedReviewers: [
                ...pullRequest.requested_reviewers.map(({ login }) => login),
                ...pullRequest.requested_teams.map(({ slug }) => `@${slug}`),
            ],
        };
    }

    static parseReviewActivity(output: string): ReviewActivity[] {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed) || !parsed.every(isArray)) {
            throw new CommandError(
                "gh api didn't return pages of timeline events; is gh up to date?"
            );
        }
        return (parsed as GhTimelineEvent[][])
            .flat()
            .flatMap((event): ReviewActivity[] => {
                if (event.event === "ready_for_review") {
                    return event.created_at == null
                        ? []
                        : [{ at: event.created_at, kind: "ready" }];
                }
                if (event.event === "review_requested") {
                    const reviewer =
                        event.requested_reviewer?.login ??
                        (event.requested_team == null
                            ? null
                            : `@${event.requested_team.slug}`);
                    return reviewer == null || event.created_at == null
                        ? []
                        : [
                              {
                                  at: event.created_at,
                                  kind: "requested",
                                  reviewer,
                              },
                          ];
                }
                if (event.event === "reviewed") {
                    const reviewer = toUser(event.user);
                    return reviewer == null ||
                        event.submitted_at == null ||
                        !REVIEW_STATES.has(event.state ?? "")
                        ? []
                        : [
                              {
                                  at: event.submitted_at,
                                  kind: "reviewed",
                                  reviewer,
                                  state: event.state as ReviewState,
                              },
                          ];
                }
                return [];
            });
    }

    static parseReviewEvents(output: string): ReviewEvent[] {
        const parsed: unknown = JSON.parse(output);
        if (!isArray(parsed) || !parsed.every(isArray)) {
            throw new CommandError(
                "gh api didn't return pages of timeline events; is gh up to date?"
            );
        }
        return (parsed as GhTimelineEvent[][])
            .flat()
            .flatMap((event): ReviewEvent[] => {
                if (event.event === "reviewed") {
                    const reviewer = toUser(event.user);
                    return reviewer == null || event.submitted_at == null
                        ? []
                        : [
                              {
                                  at: event.submitted_at,
                                  kind: "reviewed",
                                  reviewer,
                              },
                          ];
                }
                if (event.event === "review_requested") {
                    const reviewer = toUser(event.requested_reviewer);
                    return reviewer == null || event.created_at == null
                        ? []
                        : [
                              {
                                  at: event.created_at,
                                  kind: "requested",
                                  reviewer,
                              },
                          ];
                }
                return [];
            });
    }

    static parseViewedFiles(output: string): ViewedFiles {
        const pages = (JSON.parse(output) as GhViewedFilesPage[]).map(
            ({ data }) => data.repository.pullRequest
        );
        const { headRefOid, id } = last(pages)!;
        return {
            headSha: headRefOid,
            id,
            states: new Map(
                pages
                    .flatMap(({ files }) => files?.nodes ?? [])
                    .map(({ path, viewerViewedState }) => [
                        path,
                        viewerViewedState,
                    ])
            ),
        };
    }

    static async pullRequest(
        repo: GitHubRepo,
        number: number
    ): Promise<null | NumberedPullRequest> {
        try {
            const output = await Exec.run(
                "gh",
                [
                    "pr",
                    "view",
                    String(number),
                    "--repo",
                    `${repo.owner}/${repo.name}`,
                    "--json",
                    "headRefName,isCrossRepository,number,state",
                ],
                { env: { GH_HOST: repo.host } }
            );
            return JSON.parse(output) as NumberedPullRequest;
        } catch (error) {
            if (
                error instanceof CommandError &&
                /could not resolve to a pullrequest/i.test(error.message)
            ) {
                return null;
            }
            throw error;
        }
    }

    static async pullRequestBody(
        repo: GitHubRepo,
        number: number
    ): Promise<string> {
        const output = await Exec.run(
            "gh",
            [
                "pr",
                "view",
                String(number),
                "--repo",
                `${repo.owner}/${repo.name}`,
                "--json",
                "body",
            ],
            { env: { GH_HOST: repo.host } }
        );
        return (JSON.parse(output) as Pick<GhPullRequestDetails, "body">).body;
    }

    static async pullRequestDetails(
        repo: GitHubRepo,
        number: number
    ): Promise<PullRequestDetails> {
        const env = { GH_HOST: repo.host };
        const [details, reviewComments] = await Promise.all([
            Exec.run(
                "gh",
                [
                    "pr",
                    "view",
                    String(number),
                    "--repo",
                    `${repo.owner}/${repo.name}`,
                    "--json",
                    "author,baseRefName,body,comments,headRefName,headRefOid,isCrossRepository,isDraft,labels,number,reviews,state,statusCheckRollup,title,url",
                ],
                { env }
            ),
            Exec.run(
                "gh",
                [
                    "api",
                    "--paginate",
                    "--slurp",
                    `repos/${repo.owner}/${repo.name}/pulls/${number}/comments?per_page=100`,
                ],
                { env }
            ),
        ]);
        return GitHub.parsePullRequestDetails(details, reviewComments);
    }

    static async pullRequestHead(
        repo: GitHubRepo,
        number: number
    ): Promise<string> {
        return Exec.run(
            "gh",
            [
                "api",
                `repos/${repo.owner}/${repo.name}/pulls/${number}`,
                "--jq",
                ".head.sha",
            ],
            { env: { GH_HOST: repo.host } }
        );
    }

    static async pullRequestState(
        repo: GitHubRepo,
        number: number
    ): Promise<PullRequestState> {
        const output = await Exec.run(
            "gh",
            ["api", `repos/${repo.owner}/${repo.name}/pulls/${number}`],
            { env: { GH_HOST: repo.host } }
        );
        return GitHub.parsePullRequestState(output);
    }

    static async rateLimit(
        scmHost: string,
        resource: RateLimitResource = "core"
    ): Promise<null | RateLimit> {
        try {
            const output = await Exec.run(
                "gh",
                [
                    "api",
                    "rate_limit",
                    "--jq",
                    `[.resources.${resource}.remaining, .resources.${resource}.reset] | @tsv`,
                ],
                { env: { GH_HOST: scmHost } }
            );
            const [remaining, reset] = output.split("\t").map(Number);
            return { remaining: remaining!, reset: new Date(reset! * 1000) };
        } catch (error) {
            if (error instanceof CommandError) {
                return null;
            }
            throw error;
        }
    }

    // Renames a repo given as OWNER/NAME. GitHub redirects the old name to the new one.
    static async renameRepo(
        nameWithOwner: string,
        newName: string
    ): Promise<void> {
        await Exec.run("gh", [
            "repo",
            "rename",
            newName,
            "--repo",
            nameWithOwner,
            "--yes",
        ]);
    }

    static async reviewActivity(
        repo: GitHubRepo,
        number: number
    ): Promise<ReviewActivity[]> {
        const output = await Exec.run(
            "gh",
            [
                "api",
                "--paginate",
                "--slurp",
                `repos/${repo.owner}/${repo.name}/issues/${number}/timeline?per_page=100`,
            ],
            { env: { GH_HOST: repo.host } }
        );
        return GitHub.parseReviewActivity(output);
    }

    static async reviewEvents(
        repo: GitHubRepo,
        number: number
    ): Promise<ReviewEvent[]> {
        const output = await Exec.run(
            "gh",
            [
                "api",
                "--paginate",
                "--slurp",
                `repos/${repo.owner}/${repo.name}/issues/${number}/timeline?per_page=100`,
            ],
            { env: { GH_HOST: repo.host } }
        );
        return GitHub.parseReviewEvents(output);
    }

    static async searchOrgPullRequests(
        org: string,
        scmHost: string,
        updated: string
    ): Promise<PullRequestSummary[]> {
        const output = await Exec.run(
            "gh",
            [
                "api",
                "--paginate",
                "--slurp",
                `search/issues?${pullRequestQuery(org, updated, 100)}`,
            ],
            { env: { GH_HOST: scmHost } }
        );
        return GitHub.parsePullRequestSearch(output);
    }

    static async searchOwnPullRequests(
        scmHost: string
    ): Promise<OwnPullRequest[]> {
        const query = new URLSearchParams({
            per_page: "100",
            q: "is:pr is:open author:@me archived:false",
        });
        const output = await Exec.run(
            "gh",
            [
                "api",
                "--paginate",
                "--slurp",
                `search/issues?${query.toString()}`,
            ],
            { env: { GH_HOST: scmHost } }
        );
        return GitHub.parseOwnPullRequests(output);
    }

    // Marks or unmarks files as viewed by you, on the pull request with this GraphQL ID.
    static async setFilesViewed(
        repo: GitHubRepo,
        pullRequestId: string,
        changes: FileViewedChange[]
    ): Promise<void> {
        for (const batch of chunk(changes, VIEWED_BATCH)) {
            const variables = batch.map((_, index) => `$p${index}: String!`);
            const mutations = batch.map(
                ({ isViewed }, index) =>
                    `m${index}: ${isViewed ? "markFileAsViewed" : "unmarkFileAsViewed"}(input: { pullRequestId: $id, path: $p${index} }) { clientMutationId }`
            );
            await Exec.run(
                "gh",
                [
                    "api",
                    "graphql",
                    "-f",
                    `query=mutation($id: ID!, ${variables.join(", ")}) { ${mutations.join("\n")} }`,
                    "-f",
                    `id=${pullRequestId}`,
                    ...batch.flatMap(({ path }, index) => [
                        "-f",
                        `p${index}=${path}`,
                    ]),
                ],
                { env: { GH_HOST: repo.host } }
            );
        }
    }

    static async tagCommit(repo: GitHubRepo, tag: string): Promise<string> {
        const ref = encodeURIComponent(`refs/tags/${tag}`);
        return Exec.run(
            "gh",
            [
                "api",
                `repos/${repo.owner}/${repo.name}/commits/${ref}`,
                "--jq",
                ".sha",
            ],
            { env: { GH_HOST: repo.host } }
        );
    }

    static async token(scmHost: string): Promise<string> {
        return Exec.run("gh", ["auth", "token", "--hostname", scmHost]);
    }

    static async viewedFiles(
        repo: GitHubRepo,
        number: number
    ): Promise<ViewedFiles> {
        const output = await Exec.run(
            "gh",
            [
                "api",
                "graphql",
                "--paginate",
                "--slurp",
                "-f",
                `query=${VIEWED_FILES_QUERY}`,
                "-f",
                `owner=${repo.owner}`,
                "-f",
                `name=${repo.name}`,
                "-F",
                `number=${number}`,
            ],
            { env: { GH_HOST: repo.host } }
        );
        return GitHub.parseViewedFiles(output);
    }

    static async viewer(scmHost: string): Promise<string> {
        return Exec.run("gh", ["api", "user", "--jq", ".login"], {
            env: { GH_HOST: scmHost },
        });
    }

    static webUrl(repo: GitHubRepo): string {
        return `https://${repo.host}/${repo.owner}/${repo.name}`;
    }

    // Where REST lists an account's repos, ready for more query parameters. Orgs and users have
    // their own endpoints, and only the signed-in user's includes their private repos.
    static async #repoListEndpoint(
        name: string,
        scmHost: string
    ): Promise<string> {
        const get = (path: string, field: string): Promise<string> =>
            Exec.run("gh", ["api", path, "--jq", field], {
                env: { GH_HOST: scmHost },
            });
        if ((await get(`users/${name}`, ".type")) === "Organization") {
            return `orgs/${name}/repos?`;
        }
        const login = await get("user", ".login");
        return login.toLowerCase() === name.toLowerCase()
            ? "user/repos?affiliation=owner&"
            : `users/${name}/repos?`;
    }
}

function pullRequestQuery(
    org: string,
    updated: string,
    perPage: number
): string {
    return new URLSearchParams({
        per_page: String(perPage),
        q: `org:${org} is:pr updated:${updated}`,
    }).toString();
}

function checkState(check: GhCheck): string {
    const state = [check.conclusion, check.state, check.status].find(
        (candidate) => candidate != null && !isEmpty(candidate)
    );
    return (state ?? "pending").toLowerCase();
}

function toUser(user: GhRestUser | null | undefined): GitHubUser | null {
    return user == null
        ? null
        : { isBot: user.type === "Bot", login: user.login };
}

export type {
    BranchPullRequest,
    CheckCounts,
    CommitsTouchingOptions,
    CommitSummary,
    CompareOptions,
    Comparison,
    FileViewedState,
    GitHubRepo,
    GitHubUser,
    NumberedPullRequest,
    OrgRepo,
    OwnedRepo,
    OwnPullRequest,
    PullRequestComment,
    PullRequestDetails,
    PullRequestOptions,
    PullRequestReview,
    PullRequestReviewEvent,
    PullRequestState,
    PullRequestSummary,
    RateLimit,
    ReviewActivity,
    ReviewEvent,
    ReviewState,
};
export { GitHub };
