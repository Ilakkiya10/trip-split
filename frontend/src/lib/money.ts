// Money helpers. All arithmetic happens on integer paise; we only convert to
// rupees for display, so floating point rounding can never lose a paisa.

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/** 123456 -> "₹1,234.56" (Indian digit grouping: ₹1,00,000.00). */
export function formatINR(paise: number): string {
  return inr.format(paise / 100);
}

/** Signed variant used for balances: "+₹50.00" / "−₹50.00". */
export function formatSignedINR(paise: number): string {
  if (paise === 0) return formatINR(0);
  return `${paise > 0 ? "+" : "−"}${formatINR(Math.abs(paise))}`;
}

const RUPEES_PATTERN = /^\s*(\d{1,9})(?:\.(\d{0,2}))?\s*$/;

/**
 * Parse what a user typed ("1,234.5", "99", "0.05") into paise without using
 * floats. Returns null for anything that isn't a valid non-negative amount
 * with at most two decimal places.
 */
export function rupeesToPaise(input: string): number | null {
  const match = RUPEES_PATTERN.exec(input.replaceAll(",", ""));
  if (!match) return null;
  const rupees = Number(match[1]);
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return rupees * 100 + Number(fraction);
}

/** 12345 -> "123.45" for pre-filling inputs. */
export function paiseToRupeesInput(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
