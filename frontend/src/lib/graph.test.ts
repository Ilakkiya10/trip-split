import { arrowPath, circleLayout, initials } from "./graph";

describe("graph helpers", () => {
  it("lays nodes on a circle starting at the top", () => {
    const [top, right] = circleLayout(4, { x: 100, y: 100 }, 50);
    expect(top!.x).toBeCloseTo(100);
    expect(top!.y).toBeCloseTo(50);
    expect(right!.x).toBeCloseTo(150);
    expect(circleLayout(1, { x: 5, y: 5 }, 50)).toEqual([{ x: 5, y: 5 }]);
  });

  it("starts arrows on the edge of the source node", () => {
    const { d } = arrowPath({ x: 0, y: 0 }, { x: 100, y: 0 }, 10);
    expect(d.startsWith("M 10.0 0.0")).toBe(true);
  });

  it("builds initials", () => {
    expect(initials("Kavya Raman")).toBe("KR");
    expect(initials("ravi")).toBe("RA");
    expect(initials("  ")).toBe("?");
  });
});
