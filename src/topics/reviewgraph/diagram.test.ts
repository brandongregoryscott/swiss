import { describe, expect, it } from "vitest";
import { ReviewDiagram } from "./diagram.js";

describe("ReviewDiagram.mermaid", () => {
    it("draws an arrow from each reviewer to each author, thicker the more they reviewed", () => {
        const graph = {
            pairs: [
                { author: "ada", pullRequests: 5, reviewer: "grace" },
                { author: "grace", pullRequests: 3, reviewer: "ada" },
                { author: "ada", pullRequests: 1, reviewer: "linus" },
            ],
            people: [
                stats("grace", 5, 3),
                stats("ada", 3, 6),
                stats("linus", 1, 0),
            ],
        };

        const result = ReviewDiagram.mermaid(graph);

        expect(result).toBe(
            [
                "flowchart LR",
                '    p0["grace<br/>reviewed 5 · received 3"]',
                '    p1["ada<br/>reviewed 3 · received 6"]',
                '    p2["linus<br/>reviewed 1 · received 0"]',
                "    p0 -->|5| p1",
                "    p1 -->|3| p0",
                "    p2 -->|1| p1",
                "    linkStyle 0 stroke-width:8px",
                "    linkStyle 1 stroke-width:5px",
                "    linkStyle 2 stroke-width:1px",
            ].join("\n")
        );
    });

    it("draws nothing when nobody reviewed anything", () => {
        const graph = { pairs: [], people: [stats("ada", 0, 0)] };

        const result = ReviewDiagram.mermaid(graph);

        expect(result).toBe("");
    });
});

function stats(login: string, reviewed: number, received: number) {
    return { authored: 0, login, received, requested: 0, reviewed };
}
