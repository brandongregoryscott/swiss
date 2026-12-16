import { describe, expect, it } from "vitest";
import { CommandError } from "../exec.js";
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
