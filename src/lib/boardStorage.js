// Workload Board - API-version (Azure VM)
// Erstatter Supabase. Samme funktioner som før, så App.jsx ikke skal ændres.

import { getIdToken } from "../auth.js";

const API = "/api";

// Alle kald til API'et sender Microsoft-login-tokenet med
async function request(path, options = {}, retry = true) {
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

export const cloudEnabled = true;

export function assignmentId(person, category) {
  return `${person}-${category}`;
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

export async function saveBoardMeta(title, comments, emailCounts, oooStatus, workloadColor, coordinator) {
  await request("/meta", {
    method: "PUT",
    body: JSON.stringify({ title, comments, emailCounts, oooStatus, workloadColor, coordinator }),
  });
}

// Erstatter Supabase realtime: spørger serveren hvert 15. sekund
// og melder KUN det der faktisk har ændret sig. Så bliver en
// kommentar man er ved at skrive ikke overskrevet.
const POLL_MS = 15000;

export function subscribeBoard({ onAssignmentChange, onMetaChange }) {
  let stopped = false;
  let last = null;

  const metaKey = (s) =>
    JSON.stringify([s.comments, s.emailCounts, s.oooStatus, s.workloadColor, s.coordinator]);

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