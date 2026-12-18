import { describe, expect, it } from "vitest";
import { BarChart } from "./bar-chart.js";

describe("BarChart", () => {
    it("scales to the max and ends with a partial block", () => {
        expect(BarChart.bar(10, 10, 4)).toBe("████");
        expect(BarChart.bar(5, 10, 3)).toBe("█▌");
        expect(BarChart.bar(0, 10, 4)).toBe("");
    });

    it("grows a reversed bar leftward, ending with a half block", () => {
        expect(BarChart.reversedBar(10, 10, 4)).toBe("████");
        expect(BarChart.reversedBar(5, 10, 3)).toBe("▐█");
        expect(BarChart.reversedBar(0, 10, 4)).toBe("");
    });
});
