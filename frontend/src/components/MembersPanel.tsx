import { useState } from "react";
import { useForm } from "react-hook-form";
import { useAddMember, useRemoveMember } from "../lib/queries";
import type { Trip } from "../lib/types";
import { Avatar } from "./Avatar";
import { Button, ErrorMessage, Input } from "./ui";

/** Member list with an "add by email or as guest" form. */
export function MembersPanel({ trip }: { trip: Trip }) {
  const [mode, setMode] = useState<"guest" | "email">("guest");
  const addMember = useAddMember(trip.id);
  const removeMember = useRemoveMember(trip.id);
  const { register, handleSubmit, reset } = useForm<{ value: string }>();

  const onSubmit = handleSubmit(({ value }) => {
    const body = mode === "email" ? { email: value.trim() } : { name: value.trim() };
    addMember.mutate(body, { onSuccess: () => reset() });
  });

  return (
    <div>
      <h2 className="mb-3 font-semibold">Members</h2>
      <ul className="mb-4 space-y-2">
        {trip.members.map((m) => (
          <li key={m.id} className="flex items-center gap-3">
            <Avatar id={m.id} name={m.display_name} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {m.display_name}
                {m.id === trip.my_member_id && <span className="text-slate-500"> (you)</span>}
              </p>
              <p className="truncate text-xs text-slate-500">{m.is_guest ? "Guest" : m.email}</p>
            </div>
            {m.user !== trip.created_by && (
              <button
                type="button"
                className="rounded p-1 text-xs text-slate-400 hover:text-red-600"
                aria-label={`Remove ${m.display_name}`}
                onClick={() => removeMember.mutate(m.id)}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      <ErrorMessage error={removeMember.error} />

      <form onSubmit={onSubmit} className="space-y-2">
        <div role="radiogroup" aria-label="Member type" className="flex gap-1 rounded-lg bg-slate-100 p-1 text-xs">
          {(["guest", "email"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => setMode(m)}
              className={`flex-1 rounded-md px-2 py-1 ${mode === m ? "bg-white font-medium shadow-sm" : "text-slate-600"}`}
            >
              {m === "guest" ? "Guest by name" : "Registered user"}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <Input
            aria-label={mode === "email" ? "Member email" : "Guest name"}
            type={mode === "email" ? "email" : "text"}
            placeholder={mode === "email" ? "friend@example.com" : "e.g. Kavya"}
            {...register("value", { required: true })}
          />
          <Button type="submit" variant="secondary" loading={addMember.isPending}>
            Add
          </Button>
        </div>
        <ErrorMessage error={addMember.error} />
      </form>
    </div>
  );
}
