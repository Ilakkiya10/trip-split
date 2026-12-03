// Client-side split maths for live previews. Mirrors backend/trips/services/splits.py
// exactly (largest remainder method) so what the user sees is what gets saved.
// The server recomputes and validates everything; this is never trusted.

export class SplitError extends Error {}

/**
 * Split `total` paise in proportion to integer `weights`, guaranteeing the
 * parts add up to `total`. Leftover paise go to the largest fractional
 * remainders (ties: earlier index).
 *
 * Note: `total * weight` stays well below Number.MAX_SAFE_INTEGER for any
 * realistic expense (₹1 crore × 1,000 shares ≈ 10^12).
 */
export function allocateProportionally(total: number, weights: number[]): number[] {
  if (total < 0) throw new SplitError("Total cannot be negative");
  if (weights.length === 0) throw new SplitError("At least one participant is required");
  if (weights.some((w) => w < 0)) throw new SplitError("Weights cannot be negative");
  const weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum === 0) throw new SplitError("Weights must not all be zero");

  const shares = weights.map((w) => Math.floor((total * w) / weightSum));
  const remainders = weights.map((w) => (total * w) % weightSum);
  let leftover = total - shares.reduce((a, b) => a + b, 0);

  const order = weights.map((_, i) => i).sort((a, b) => remainders[b]! - remainders[a]! || a - b);
  for (const i of order) {
    if (leftover-- <= 0) break;
    shares[i]! += 1;
  }
  return shares;
}

export type Owed = Map<number, number>; // memberId -> paise (insertion ordered)

export function splitEqual(amount: number, members: number[]): Owed {
  if (new Set(members).size !== members.length) throw new SplitError("A member can only appear once");
  const parts = allocateProportionally(amount, members.map(() => 1));
  return new Map(members.map((m, i) => [m, parts[i]!]));
}

export function splitShares(amount: number, shares: Map<number, number>): Owed {
  if ([...shares.values()].some((s) => !Number.isInteger(s) || s <= 0)) {
    throw new SplitError("Each share must be a positive whole number");
  }
  const members = [...shares.keys()];
  const parts = allocateProportionally(amount, members.map((m) => shares.get(m)!));
  return new Map(members.map((m, i) => [m, parts[i]!]));
}

/** Returns how far the exact amounts are from the total (0 means valid). */
export function exactDifference(amount: number, exact: Map<number, number>): number {
  return amount - [...exact.values()].reduce((a, b) => a + b, 0);
}

export interface ItemInput {
  totalPaise: number;
  assignedTo: number[];
}

export interface ItemisedResult {
  owed: Owed;
  subtotals: Owed;
  charges: Owed;
  amount: number;
  unassignedPaise: number;
}

/**
 * Itemised split: each item is split equally between its assignees, then
 * tax + service charge are shared in proportion to each person's subtotal.
 * Unassigned items are skipped (and reported) so the UI can preview while the
 * user is still assigning.
 */
export function splitItemised(items: ItemInput[], taxPaise: number, servicePaise: number): ItemisedResult {
  const subtotals: Owed = new Map();
  let unassignedPaise = 0;
  for (const item of items) {
    if (item.assignedTo.length === 0) {
      unassignedPaise += item.totalPaise;
      continue;
    }
    for (const [member, share] of splitEqual(item.totalPaise, item.assignedTo)) {
      subtotals.set(member, (subtotals.get(member) ?? 0) + share);
    }
  }

  const members = [...subtotals.keys()];
  const itemsTotal = [...subtotals.values()].reduce((a, b) => a + b, 0);
  const chargesTotal = taxPaise + servicePaise;
  const chargeParts =
    chargesTotal > 0 && itemsTotal > 0
      ? allocateProportionally(chargesTotal, members.map((m) => subtotals.get(m)!))
      : members.map(() => 0);

  const charges: Owed = new Map(members.map((m, i) => [m, chargeParts[i]!]));
  const owed: Owed = new Map(members.map((m) => [m, subtotals.get(m)! + charges.get(m)!]));
  const allocatedCharges = chargeParts.reduce((a, b) => a + b, 0);
  return { owed, subtotals, charges, amount: itemsTotal + allocatedCharges, unassignedPaise };
}
