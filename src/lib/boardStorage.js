// Workload Board - API-version (Azure App Service). Erstatter Supabase.

import { getIdToken } from "../auth.js";

const API = "/api";

// Alle kald til API'et sender Microsoft-login-tokenet med
export async function request(path, options = {}, retry = true) {
  const token = await getIdToken();
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });

  // Udløbet token: hent et nyt og prøv én gang til
  if (res.status === 401 && retry) {
    await getIdToken(true);
    return request(path, options, false);
  }

  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  return res.json();
}

// Nulstilling og logning sker nu på serveren
export async function loadBoard() {
  return request("/board");
}

export async function upsertAssignment(person, category, active) {
  await request("/assignments", {
    method: "PUT",
    body: JSON.stringify({ person, category, active }),
  });
}

// Gemmer enkeltfelter, fx { coordinator: "Claus" } eller { workloadColor }
export async function saveMeta(patch) {
  await request("/meta", { method: "PATCH", body: JSON.stringify(patch) });
}

// Gemmer én værdi i comments, emailCounts, oooStatus eller plannedOoo. Databasen
// fletter den ind, så kollegers ændringer aldrig overskrives.
export async function saveMetaEntry(field, key, value) {
  await request(`/meta/${field}/${encodeURIComponent(key)}`, {
    method: "PUT",
    body: JSON.stringify({ value }),
  });
}

// Nulstiller alle opgaver og mailtal i ét kald
export async function resetAll() {
  await request("/reset", { method: "POST" });
}

// Erstatter Supabase realtime: spørger serveren hvert 15. sekund
// og melder KUN det der faktisk har ændret sig. Så bliver en
// kommentar man er ved at skrive ikke overskrevet.
const POLL_MS = 15000;

export function subscribeBoard({ onAssignmentChange, onMetaChange }) {
  let stopped = false;
  let last = null;

  const metaKey = (s) =>
    JSON.stringify([s.comments, s.emailCounts, s.oooStatus, s.plannedOoo, s.workloadColor, s.coordinator]);

  async function tick() {
    try {
      const state = await loadBoard();
      if (stopped) return;

      if (last) {
        for (const [person, cats] of Object.entries(state.assignments)) {
          for (const [category, active] of Object.entries(cats)) {
            if (last.assignments?.[person]?.[category] !== active) {
              onAssignmentChange({ person, category, active });
            }
          }
        }
        if (metaKey(state) !== last.metaKey) {
          onMetaChange({
            comments: state.comments,
            emailCounts: state.emailCounts,
            oooStatus: state.oooStatus,
            plannedOoo: state.plannedOoo,
            workloadColor: state.workloadColor,
            coordinator: state.coordinator,
          });
        }
      }

      last = { assignments: state.assignments, metaKey: metaKey(state) };
    } catch (err) {
      console.error("Poll failed:", err);
    }
  }

  tick();
  const id = setInterval(tick, POLL_MS);
  return () => {
    stopped = true;
    clearInterval(id);
  };
}