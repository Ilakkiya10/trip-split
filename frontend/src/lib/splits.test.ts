import { allocateProportionally, exactDifference, splitEqual, SplitError, splitItemised, splitShares } from "./splits";

const sum = (xs: Iterable<number>) => [...xs].reduce((a, b) => a + b, 0);

describe("allocateProportionally (matches the Python backend)", () => {
  it("gives leftover paise to the earliest members on ties", () => {
    expect(allocateProportionally(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateProportionally(200, [1, 1, 1])).toEqual([67, 67, 66]);
  });

  it("gives leftovers to the largest remainder", () => {
    expect(allocateProportionally(10, [1, 2, 3])).toEqual([2, 3, 5]);
  });

  it("always sums to the total", () => {
    for (const total of [1, 7, 99, 1001, 123457]) {
      for (const weights of [[1], [1, 1], [3, 1, 1], [7, 11, 13, 17]]) {
        expect(sum(allocateProportionally(total, weights))).toBe(total);
      }
    }
  });

  it("rejects invalid weights", () => {
    expect(() => allocateProportionally(100, [])).toThrow(SplitError);
    expect(() => allocateProportionally(100, [0, 0])).toThrow(SplitError);
    expect(() => allocateProportionally(100, [-1, 2])).toThrow(SplitError);
  });
});

describe("split modes", () => {
  it("splits equally", () => {
    expect([...splitEqual(1000, [1, 2, 3])]).toEqual([
      [1, 334],
      [2, 333],
      [3, 333],
    ]);
  });

  it("splits by shares", () => {
    expect(Object.fromEntries(splitShares(9000, new Map([[1, 2], [2, 1]])))).toEqual({ 1: 6000, 2: 3000 });
    expect(() => splitShares(100, new Map([[1, 0]]))).toThrow(SplitError);
  });

  it("reports how far exact amounts are from the total", () => {
    expect(exactDifference(1000, new Map([[1, 600], [2, 300]]))).toBe(100);
    expect(exactDifference(1000, new Map([[1, 600], [2, 400]]))).toBe(0);
  });
});

describe("splitItemised", () => {
  it("splits items then shares tax proportionally to subtotals", () => {
    const result = splitItemised(
      [
        { totalPaise: 30000, assignedTo: [1] },
        { totalPaise: 10000, assignedTo: [2] },
        { totalPaise: 20000, assignedTo: [1, 2] },
      ],
      3000,
      0,
    );
    expect(Object.fromEntries(result.subtotals)).toEqual({ 1: 40000, 2: 20000 });
    expect(Object.fromEntries(result.owed)).toEqual({ 1: 42000, 2: 21000 });
    expect(result.amount).toBe(63000);
  });

  it("keeps the grand total exact with awkward rounding", () => {
    const result = splitItemised(
      [
        { totalPaise: 100, assignedTo: [1, 2, 3] },
        { totalPaise: 1, assignedTo: [2] },
      ],
      7,
      3,
    );
    expect(sum(result.owed.values())).toBe(111);
  });

  it("reports unassigned items instead of failing (for live previews)", () => {
    const result = splitItemised(
      [
        { totalPaise: 500, assignedTo: [] },
        { totalPaise: 1000, assignedTo: [1] },
      ],
      100,
      0,
    );
    expect(result.unassignedPaise).toBe(500);
    expect(result.owed.get(1)).toBe(1100);
  });
});
