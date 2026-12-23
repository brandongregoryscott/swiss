import { afterEach, describe, expect, it, vi } from "vitest";
import type { PullRequestDetails } from "../../shared/git/github.js";
import { GitHub } from "../../shared/git/github.js";
import { PullRequestEdits } from "./pull-request-edit.js";

const REPO = { host: "github.com", name: "app", owner: "acme" };

afterEach(() => {
    vi.restoreAllMocks();
});

describe("PullRequestEdits.apply", () => {
    it("changes nothing on someone else's pull request", async () => {
        const { editBody, editLabels } = stubGitHub("Risk: ?");

        const result = PullRequestEdits.apply(options({ viewer: "someone" }));

        await expect(result).rejects.toThrow("Left #7 as it is");
        expect(editBody).not.toHaveBeenCalled();
        expect(editLabels).not.toHaveBeenCalled();
    });

    it("edits the current description and only labels the repo has", async () => {
        const { editBody, editLabels } = stubGitHub("Edited since\n\nRisk: ?");

        await PullRequestEdits.apply(options());

        expect(editBody).toHaveBeenCalledWith(
            REPO,
            7,
            "Edited since\n\nRisk: 2"
        );
        expect(editLabels).toHaveBeenCalledWith(REPO, 7, {
            add: ["risk: low"],
            remove: ["risk: high"],
        });
    });

    it("leaves the description alone when there's nothing to write", async () => {
        const { editBody, editLabels } = stubGitHub("Risk: ?");

        await PullRequestEdits.apply(
            options({
                edit: {
                    addLabels: [],
                    find: "",
                    removeLabels: [],
                    replace: "",
                },
            })
        );

        expect(editBody).not.toHaveBeenCalled();
        expect(editLabels).not.toHaveBeenCalled();
    });
});

describe("PullRequestEdits.edited", () => {
    it("adds to the end when there's nothing to find", () => {
        const result = PullRequestEdits.edited("Body\n", {
            find: "",
            replace: "Risk: 2",
        });

        expect(result).toBe("Body\n\nRisk: 2");
    });

    it("keeps Windows line endings", () => {
        const result = PullRequestEdits.edited("One\r\nRisk: ?\r\nTwo", {
            find: "One\nRisk: ?",
            replace: "One\nRisk: 2",
        });

        expect(result).toBe("One\r\nRisk: 2\r\nTwo");
    });

    it("refuses text that's there more than once", () => {
        const edit = () =>
            PullRequestEdits.edited("Risk Risk", {
                find: "Risk",
                replace: "2",
            });

        expect(edit).toThrow("2 times");
    });

    it("refuses text that isn't there", () => {
        const edit = () =>
            PullRequestEdits.edited("Body", { find: "Risk", replace: "2" });

        expect(edit).toThrow("0 times");
    });
});

function stubGitHub(body: string) {
    vi.spyOn(GitHub, "pullRequestBody").mockResolvedValue(body);
    return {
        editBody: vi.spyOn(GitHub, "editPullRequestBody").mockResolvedValue(),
        editLabels: vi
            .spyOn(GitHub, "editPullRequestLabels")
            .mockResolvedValue(),
    };
}

function options(
    fields: Partial<Parameters<typeof PullRequestEdits.apply>[0]> = {}
): Parameters<typeof PullRequestEdits.apply>[0] {
    return {
        edit: {
            addLabels: ["risk: low", "invented"],
            find: "Risk: ?",
            removeLabels: ["risk: high", "risk: medium"],
            replace: "Risk: 2",
        },
        labels: ["risk: low", "risk: medium", "risk: high"],
        pullRequest: {
            author: "me",
            labels: ["risk: high"],
            number: 7,
        } as PullRequestDetails,
        repo: REPO,
        viewer: "me",
        ...fields,
    };
}
