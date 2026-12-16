import { useEffect, useRef, useState } from "react";
import { PEOPLE } from "./lib/constants.js";
import { formatDay } from "./lib/absence.js";

const withYear = { day: "numeric", month: "short", year: "numeric" };

// onAdd(person, { from, to }) og onRemove(person, period) returnerer true, når det er gemt
export default function AbsenceDialog({ planned, today, person: initialPerson, canEdit, onAdd, onRemove, onClose }) {
  const dialogRef = useRef(null);
  const [person, setPerson] = useState(initialPerson || "");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog.open) dialog.showModal();
  }, []);

  const entries = PEOPLE
    .flatMap(name => (planned[name] || []).map(period => ({ name, period })))
    .filter(({ period }) => period.to >= today)
    .sort((a, b) => a.period.from.localeCompare(b.period.from));

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    const ok = await onAdd(person, { from, to });
    setSaving(false);
    if (ok) {
      setPerson("");
      setTo("");
    }
  }

  return (
    <dialog ref={dialogRef} className="absence-dialog" aria-labelledby="absence-title" onClose={onClose}>
      <header>
        <h2 id="absence-title">✈️ Planned absence</h2>
        <button type="button" onClick={() => dialogRef.current.close()}>Close</button>
      </header>

      {canEdit && (
        <form onSubmit={submit}>
          <label>
            Who
            <select value={person} onChange={e => setPerson(e.target.value)} required>
              <option value="">Choose…</option>
              {PEOPLE.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label>
            First day away
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} required />
          </label>
          <label>
            Last day away
            <input type="date" value={to} min={from > today ? from : today} onChange={e => setTo(e.target.value)} required />
          </label>
          <button type="submit" className="primary" disabled={saving}>{saving ? "Saving…" : "Add"}</button>
        </form>
      )}

      {entries.length === 0 ? <p>No planned absence.</p> : (
        <ul>
          {entries.map(({ name, period }) => (
            <li key={`${name}-${period.from}`}>
              <span>
                <strong>{name}</strong>{" "}
                {period.from === period.to
                  ? formatDay(period.from, withYear)
                  : `${formatDay(period.from, withYear)} – ${formatDay(period.to, withYear)}`}
                {period.from <= today && <em>Away now</em>}
              </span>
              {canEdit && (
                <button type="button" onClick={() => onRemove(name, period)} aria-label={`Remove ${name} ${formatDay(period.from)}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}
