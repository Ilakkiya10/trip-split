import { formatINR, formatSignedINR } from "../lib/money";
import type { Balance } from "../lib/types";
import { Avatar } from "./Avatar";

/** Paid vs owed per member, with a bar showing who is up or down. */
export function BalancesPanel({ balances }: { balances: Balance[] }) {
  const max = Math.max(1, ...balances.map((b) => Math.abs(b.net_paise)));
  return (
    <ul className="space-y-4">
      {balances.map((b) => {
        const width = `${(Math.abs(b.net_paise) / max) * 50}%`;
        const status = b.net_paise > 0 ? "gets back" : b.net_paise < 0 ? "owes" : "is settled up";
        return (
          <li key={b.member}>
            <div className="flex items-center gap-3">
              <Avatar id={b.member} name={b.name} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {b.name} <span className="font-normal text-slate-500">{status}</span>
                </p>
                <p className="text-xs text-slate-500">
                  Paid {formatINR(b.paid_paise)} · Share {formatINR(b.owed_paise)}
                  {(b.payments_sent_paise > 0 || b.payments_received_paise > 0) &&
                    ` · Settled ${formatINR(b.payments_sent_paise)} sent / ${formatINR(b.payments_received_paise)} received`}
                </p>
              </div>
              <span
                className={`font-semibold tabular-nums ${b.net_paise > 0 ? "text-owed" : b.net_paise < 0 ? "text-owe" : "text-slate-500"}`}
              >
                {formatSignedINR(b.net_paise)}
              </span>
            </div>
            {/* Centre-anchored bar: green grows right, red grows left. */}
            <div className="relative mt-2 h-1.5 rounded-full bg-slate-100" aria-hidden>
              <div
                className={`absolute top-0 h-full rounded-full ${b.net_paise >= 0 ? "left-1/2 bg-owed" : "right-1/2 bg-owe"}`}
                style={{ width }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
