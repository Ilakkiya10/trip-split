import { useState } from "react";
import { paiseToRupeesInput, rupeesToPaise } from "../lib/money";
import { Input } from "./ui";

interface Props {
  valuePaise: number;
  onChangePaise: (paise: number) => void;
  label: string;
  id?: string;
  className?: string;
}

/**
 * Rupee text box that reports integer paise. Keeps the raw text locally so
 * half-typed values like "12." don't get reformatted under the user's cursor.
 */
export function MoneyInput({ valuePaise, onChangePaise, label, id, className = "" }: Props) {
  const [text, setText] = useState(() => paiseToRupeesInput(valuePaise));
  const invalid = rupeesToPaise(text) === null;
  return (
    <div className={`relative ${className}`}>
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-sm text-slate-400">
        ₹
      </span>
      <Input
        id={id}
        aria-label={label}
        aria-invalid={invalid}
        inputMode="decimal"
        className="pl-6 text-right tabular-nums"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const paise = rupeesToPaise(e.target.value);
          if (paise !== null) onChangePaise(paise);
        }}
      />
    </div>
  );
}
