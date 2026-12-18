import { describe, expect, it } from "vitest";
import { ReviewChart } from "./chart.js";

const PLAIN = {
    style: (_style: unknown, text: string) => text,
    width: 60,
};

describe("ReviewChart", () => {
    it("lines up each person's counts with a bar for what they reviewed", () => {
        const people = [
            {
                authored: 1,
                login: "grace",
                received: 0,
                requested: 3,
                reviewed: 4,
            },
            {
                authored: 5,
                login: "ada",
                received: 4,
                requested: 0,
                reviewed: 0,
            },
        ];

        const result = ReviewChart.people(people, PLAIN);

        expect(result).toEqual([
            "PERSON  REVIEWED  REQUESTED  AUTHORED  RECEIVED",
            `grace   4         3          1         0         ${"█".repeat(10)}`,
            "ada     0         0          5         4",
        ]);
    });

    it("scales each pair's bar to the busiest pair", () => {
        const pairs = [
            { author: "ada", pullRequests: 4, reviewer: "grace" },
            { author: "grace", pullRequests: 2, reviewer: "ada" },
        ];

        const result = ReviewChart.pairs(pairs, PLAIN);

        expect(result).toEqual([
            "REVIEWER  AUTHOR  PRS",
            `grace     ada     4    ${"█".repeat(36)}`,
            `ada       grace   2    ${"█".repeat(18)}`,
        ]);
    });
});
