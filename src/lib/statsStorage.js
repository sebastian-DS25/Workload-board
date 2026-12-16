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
