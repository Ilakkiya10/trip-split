import { arrowPath, circleLayout, initials } from "../lib/graph";
import { formatINR } from "../lib/money";
import type { Balance, Transfer } from "../lib/types";

const SIZE = 360;
const NODE_R = 26;

/**
 * Directed graph of the settlement plan: nodes are people (green = gets money
 * back, red = owes), arrows are the payments to make.
 */
export function SettlementGraph({ balances, transfers }: { balances: Balance[]; transfers: Transfer[] }) {
  const points = circleLayout(balances.length, { x: SIZE / 2, y: SIZE / 2 }, SIZE / 2 - NODE_R - 24);
  const position = new Map(balances.map((b, i) => [b.member, points[i]!]));
  const description = transfers.length
    ? transfers.map((t) => `${t.from_name} pays ${t.to_name} ${formatINR(t.amount_paise)}`).join("; ")
    : "Everyone is settled up.";

  return (
    <figure className="mx-auto w-full max-w-md">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={`Settlement graph. ${description}`} className="w-full">
        <defs>
          <marker id="arrowhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="fill-slate-600" />
          </marker>
        </defs>

        {transfers.map((t) => {
          const from = position.get(t.from_member);
          const to = position.get(t.to_member);
          if (!from || !to) return null;
          const { d, label } = arrowPath(from, to, NODE_R);
          return (
            <g key={`${t.from_member}-${t.to_member}`} data-testid="transfer-edge">
              <path d={d} fill="none" className="stroke-slate-500" strokeWidth={2} markerEnd="url(#arrowhead)" />
              <rect x={label.x - 38} y={label.y - 11} width={76} height={22} rx={11} className="fill-white stroke-slate-200" />
              <text x={label.x} y={label.y + 4} textAnchor="middle" className="fill-slate-800 text-[11px] font-semibold">
                {formatINR(t.amount_paise)}
              </text>
            </g>
          );
        })}

        {balances.map((b) => {
          const p = position.get(b.member)!;
          const tone =
            b.net_paise > 0 ? "fill-emerald-100 stroke-emerald-600" : b.net_paise < 0 ? "fill-red-100 stroke-red-600" : "fill-slate-100 stroke-slate-400";
          return (
            <g key={b.member} data-testid="person-node">
              <circle cx={p.x} cy={p.y} r={NODE_R} strokeWidth={2} className={tone} />
              <text x={p.x} y={p.y + 4} textAnchor="middle" className="fill-slate-800 text-xs font-bold">
                {initials(b.name)}
              </text>
              {/* Name goes above nodes in the top half so incoming arrows don't cross it. */}
              <text
                x={p.x}
                y={p.y < SIZE / 2 - 1 ? p.y - NODE_R - 8 : p.y + NODE_R + 16}
                textAnchor="middle"
                className="fill-slate-600 text-[11px]"
              >
                {b.name}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex justify-center gap-4 text-xs text-slate-500">
        <span className="flex items-center gap-1">
          <span className="size-3 rounded-full bg-red-100 ring-2 ring-red-600" /> owes
        </span>
        <span className="flex items-center gap-1">
          <span className="size-3 rounded-full bg-emerald-100 ring-2 ring-emerald-600" /> gets back
        </span>
        <span>→ payment</span>
      </figcaption>
    </figure>
  );
}
