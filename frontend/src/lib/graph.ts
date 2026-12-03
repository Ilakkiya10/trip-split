// Geometry for the Settle Up SVG graph: pure functions so they are easy to test.

export interface Point {
  x: number;
  y: number;
}

/** Place `count` nodes evenly on a circle, starting at the top (12 o'clock). */
export function circleLayout(count: number, center: Point, radius: number): Point[] {
  if (count === 1) return [center];
  return Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / count;
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  });
}

/**
 * A gently curved arrow path from `from` to `to` that starts and ends on the
 * edge of each node circle (so the arrowhead isn't hidden under the node).
 * Returns the SVG path and the midpoint where the amount label goes.
 */
export function arrowPath(from: Point, to: Point, nodeRadius: number, curvature = 0.15) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;

  const start = { x: from.x + ux * nodeRadius, y: from.y + uy * nodeRadius };
  const end = { x: to.x - ux * (nodeRadius + 4), y: to.y - uy * (nodeRadius + 4) };
  // Control point pushed sideways (perpendicular) so A→B and B→A don't overlap.
  const control = {
    x: (start.x + end.x) / 2 - uy * length * curvature,
    y: (start.y + end.y) / 2 + ux * length * curvature,
  };
  const label = {
    x: 0.25 * start.x + 0.5 * control.x + 0.25 * end.x,
    y: 0.25 * start.y + 0.5 * control.y + 0.25 * end.y,
  };
  const d = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${control.x.toFixed(1)} ${control.y.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  return { d, label };
}

/** "Kavya Raman" -> "KR", "ravi" -> "RA". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}
