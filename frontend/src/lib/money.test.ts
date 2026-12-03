import { formatINR, formatSignedINR, paiseToRupeesInput, rupeesToPaise } from "./money";

describe("formatINR", () => {
  it("uses Indian digit grouping and two decimals", () => {
    expect(formatINR(12345678)).toBe("₹1,23,456.78");
    expect(formatINR(5)).toBe("₹0.05");
    expect(formatINR(0)).toBe("₹0.00");
  });

  it("adds an explicit sign for balances", () => {
    expect(formatSignedINR(5000)).toBe("+₹50.00");
    expect(formatSignedINR(-5000)).toBe("−₹50.00");
    expect(formatSignedINR(0)).toBe("₹0.00");
  });
});

describe("rupeesToPaise", () => {
  it.each([
    ["1250", 125000],
    ["1,250.5", 125050],
    ["0.05", 5],
    ["1.005", null], // more than 2 decimals is rejected, never silently rounded
    ["12.", 1200],
    ["  99.99 ", 9999],
    ["-5", null],
    ["abc", null],
    ["", null],
  ])("parses %j as %j", (input, expected) => {
    expect(rupeesToPaise(input)).toBe(expected);
  });

  it("avoids floating point errors that Math.round(x * 100) has", () => {
    // 1.15 * 100 === 114.99999999999999 in IEEE 754
    expect(rupeesToPaise("1.15")).toBe(115);
    expect(rupeesToPaise("4.35")).toBe(435);
  });

  it("round-trips with paiseToRupeesInput", () => {
    for (const paise of [0, 1, 99, 100, 123456]) {
      expect(rupeesToPaise(paiseToRupeesInput(paise))).toBe(paise);
    }
  });
});
