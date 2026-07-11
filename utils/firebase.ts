// Firebase replaced by server-side SQLite storage.
// This module now just pings the server to validate connectivity.

export const firebaseEnabled = false;
export const db = null as any;
export const auth = null as any;

export const validateConnection = async () => {
  try {
    const res = await fetch('/api/store/ping');
    if (res.ok) {
      console.log("Server storage connected.");
    }
  } catch {
    console.warn("Server storage unreachable — running in offline cache mode.");
  }
};
