import { describe, expect, it } from "vitest";
import { ReviewChart } from "./chart.js";

const PLAIN = {
    style: (_style: unknown, text: string) => text,
    width: 60,
};

describe("ReviewChart", () => {
    it("lines up each person's counts with what they authored against what they reviewed", () => {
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

        const result = ReviewChart.people(people, { ...PLAIN, width: 70 });

        expect(result).toEqual([
            "PERSON  REVIEWED  REQUESTED  AUTHORED  RECEIVED   AUTHORED REVIEWED",
            `grace   4         3          1         0         ${" ".repeat(7)}██│${"█".repeat(7)}▎`,
            `ada     0         0          5         4         ${"█".repeat(9)}│`,
        ]);
    });

    it("keeps room for the labels over each side on a narrow terminal", () => {
        const people = [
            {
                authored: 2,
                login: "ada",
                received: 0,
                requested: 0,
                reviewed: 2,
            },
        ];

        const result = ReviewChart.people(people, { ...PLAIN, width: 40 });

        expect(result).toEqual([
            "PERSON  REVIEWED  REQUESTED  AUTHORED  RECEIVED  AUTHORED REVIEWED",
            `ada     2         0          2         0         ${"█".repeat(8)}│${"█".repeat(8)}`,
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
