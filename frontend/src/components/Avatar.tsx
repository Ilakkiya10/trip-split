import { initials } from "../lib/graph";

// Deterministic pastel colour per member so people are recognisable across screens.
const palette = [
  "bg-teal-100 text-teal-800",
  "bg-amber-100 text-amber-800",
  "bg-sky-100 text-sky-800",
  "bg-rose-100 text-rose-800",
  "bg-violet-100 text-violet-800",
  "bg-lime-100 text-lime-800",
  "bg-orange-100 text-orange-800",
  "bg-indigo-100 text-indigo-800",
];

function avatarColor(id: number) {
  return palette[Math.abs(id) % palette.length]!;
}

export function Avatar({ id, name, size = "md" }: { id: number; name: string; size?: "sm" | "md" }) {
  const dims = size === "sm" ? "size-6 text-[10px]" : "size-9 text-xs";
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${dims} ${avatarColor(id)}`}
    >
      {initials(name)}
    </span>
  );
}
