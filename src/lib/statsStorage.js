// Datakilde til statistiksiden. Adgangen håndhæves i API'et ud fra
// Microsoft-loginet og app-indstillingen STATS_VIEWERS.
import { request } from "./boardStorage.js";

export async function canViewStats() {
  try {
    return (await request("/me")).canViewStats === true;
  } catch (err) {
    console.error("Stats access check failed:", err);
    return false;
  }
}

// Én række pr. arbejdsdag, ældste først
export async function loadWorkloadLog() {
  return request("/stats");
}

// Optællinger kl. 9 og 12:15 med antal personer pr. indbakke, uden navne
export async function loadInboxSnapshots() {
  return request("/stats/inboxes");
}
