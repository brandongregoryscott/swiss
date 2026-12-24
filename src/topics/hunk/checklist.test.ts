import { describe, expect, it } from "vitest";
import { Checklist } from "./checklist.js";

const ITEMS = ["a", "b", "c", "d", "e"];

describe("Checklist", () => {
    it("keeps the cursor and scroll position when ticking", () => {
        const list = new Checklist(ITEMS, ITEMS);
        list.move(3);
        const before = list.visible(3).map(({ item }) => item);

        list.toggle();

        expect(before).toEqual(["b", "c", "d"]);
        expect(list.visible(3)).toEqual([
            { isCurrent: false, isTicked: true, item: "b" },
            { isCurrent: false, isTicked: true, item: "c" },
            { isCurrent: true, isTicked: false, item: "d" },
        ]);
        expect(list.ticked).toEqual(["a", "b", "c", "e"]);
    });

    it("scrolls back only when the cursor passes the top row", () => {
        const list = new Checklist(ITEMS, []);
        list.move(10);
        list.visible(3);

        list.move(-2);
        const same = list.visible(3).map(({ item }) => item);
        list.move(-1);

        expect(same).toEqual(["c", "d", "e"]);
        expect(list.visible(3).map(({ item }) => item)).toEqual([
            "b",
            "c",
            "d",
        ]);
    });

    it("ticks everything, or nothing when everything is ticked", () => {
        const list = new Checklist(ITEMS, ["b"]);

        list.toggleAll();
        const all = list.ticked;
        list.toggleAll();

        expect(all).toEqual(ITEMS);
        expect(list.ticked).toEqual([]);
    });
});
