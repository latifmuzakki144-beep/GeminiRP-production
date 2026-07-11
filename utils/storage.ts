import { AppSettings, Character, DEFAULT_SETTINGS, Message } from "../types";
import localforage from "localforage";

// ── House key management ──────────────────────────────────────────────────

let activeHouseId: string | null = localStorage.getItem("grh_houseId") || null;

export const setHouseId = (id: string) => {
  activeHouseId = id;
  localStorage.setItem("grh_houseId", id);
};

export const getHouseId = () => activeHouseId;

export const logout = async () => {
  const keys = await localforage.keys();
  for (const key of keys) {
    if (key.startsWith(`${activeHouseId}_`)) {
      await localforage.removeItem(key);
    }
  }
  activeHouseId = null;
  localStorage.removeItem("grh_houseId");
};

const checkHouse = () => {
  if (!activeHouseId) throw new Error("Tidak ada kunci rumah yang aktif.");
};

// ── API helper (injects X-House-Key) ─────────────────────────────────────

async function api<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-House-Key": activeHouseId!,
    ...(opts.headers as Record<string, string> | undefined),
  };
  const res = await fetch(`/api/store${path}`, { ...opts, headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`API ${opts.method || "GET"} ${path} failed (${res.status}): ${body}`);
  }
  return res.json() as Promise<T>;
}

// ── ChatSummary type ──────────────────────────────────────────────────────

export interface ChatSummary {
  content: string;
  messageCount: number;
}

// ── Settings ──────────────────────────────────────────────────────────────

export const loadSettings = async (): Promise<AppSettings> => {
  checkHouse();
  try {
    const settings = await api<AppSettings | null>("/settings");
    if (settings) {
      const merged = { ...DEFAULT_SETTINGS, ...settings };
      await localforage.setItem(`${activeHouseId}_settings`, merged);
      return merged;
    }
  } catch (e) {
    console.warn("loadSettings: server unavailable, using cache", e);
  }
  const cached = await localforage.getItem<AppSettings>(`${activeHouseId}_settings`);
  return cached ? { ...DEFAULT_SETTINGS, ...cached } : DEFAULT_SETTINGS;
};

export const saveSettings = async (settings: AppSettings) => {
  checkHouse();
  await localforage.setItem(`${activeHouseId}_settings`, settings);
  try {
    await api("/settings", { method: "PUT", body: JSON.stringify(settings) });
  } catch (e) {
    console.warn("saveSettings: server write failed", e);
  }
};

// ── Characters ────────────────────────────────────────────────────────────

export const loadCharacters = async (): Promise<Character[]> => {
  checkHouse();
  try {
    const chars = await api<Character[]>("/characters");
    await localforage.setItem(`${activeHouseId}_characters`, chars);
    return chars;
  } catch (e) {
    console.warn("loadCharacters: server unavailable, using cache", e);
  }
  return (await localforage.getItem<Character[]>(`${activeHouseId}_characters`)) || [];
};

export const saveCharacters = async (characters: Character[]) => {
  checkHouse();
  await localforage.setItem(`${activeHouseId}_characters`, characters);
  try {
    await api("/characters", { method: "PUT", body: JSON.stringify(characters) });
  } catch (e) {
    console.warn("saveCharacters: server write failed", e);
  }
};

export const deleteCharacter = async (charId: string) => {
  checkHouse();
  // Update local cache
  const chars = await loadCharacters();
  const newChars = chars.filter((c) => c.id !== charId);
  await localforage.setItem(`${activeHouseId}_characters`, newChars);
  await localforage.removeItem(`${activeHouseId}_chat_${charId}`);
  await localforage.removeItem(`${activeHouseId}_summary_${charId}`);
  // Server-side delete (cascades chat + summary)
  try {
    await api(`/characters/${encodeURIComponent(charId)}`, { method: "DELETE" });
  } catch (e) {
    console.warn("deleteCharacter: server delete failed", e);
  }
};

// ── Chat messages ─────────────────────────────────────────────────────────

export const loadChat = async (charId: string): Promise<Message[]> => {
  checkHouse();
  try {
    const msgs = await api<Message[]>(`/chat/${encodeURIComponent(charId)}`);
    await localforage.setItem(`${activeHouseId}_chat_${charId}`, msgs);
    return msgs;
  } catch (e) {
    console.warn("loadChat: server unavailable, using cache", e);
  }
  return (await localforage.getItem<Message[]>(`${activeHouseId}_chat_${charId}`)) || [];
};

export const saveChat = async (charId: string, messages: Message[]) => {
  checkHouse();
  await localforage.setItem(`${activeHouseId}_chat_${charId}`, messages);
  try {
    await api(`/chat/${encodeURIComponent(charId)}`, { method: "PUT", body: JSON.stringify(messages) });
  } catch (e) {
    console.warn("saveChat: server write failed", e);
  }
};

export const deleteChat = async (charId: string) => {
  checkHouse();
  await localforage.removeItem(`${activeHouseId}_chat_${charId}`);
  await localforage.removeItem(`${activeHouseId}_summary_${charId}`);
  try {
    await api(`/chat/${encodeURIComponent(charId)}`, { method: "DELETE" });
  } catch (e) {
    console.warn("deleteChat: server delete failed", e);
  }
};

export const deleteMessage = async (charId: string, msgId: string) => {
  checkHouse();
  const msgs = await loadChat(charId);
  const newMsgs = msgs.filter((m) => m.id !== msgId);
  await saveChat(charId, newMsgs);
};

// ── Chat summaries ────────────────────────────────────────────────────────

export const loadChatSummary = async (charId: string): Promise<ChatSummary | null> => {
  checkHouse();
  try {
    const summary = await api<ChatSummary | null>(`/summary/${encodeURIComponent(charId)}`);
    if (summary) {
      await localforage.setItem(`${activeHouseId}_summary_${charId}`, summary);
    }
    return summary;
  } catch (e) {
    console.warn("loadChatSummary: server unavailable, using cache", e);
  }
  return await localforage.getItem<ChatSummary>(`${activeHouseId}_summary_${charId}`);
};

export const saveChatSummary = async (charId: string, summary: ChatSummary | null) => {
  checkHouse();
  if (summary) {
    await localforage.setItem(`${activeHouseId}_summary_${charId}`, summary);
    try {
      await api(`/summary/${encodeURIComponent(charId)}`, { method: "PUT", body: JSON.stringify(summary) });
    } catch (e) {
      console.warn("saveChatSummary: server write failed", e);
    }
  } else {
    await localforage.removeItem(`${activeHouseId}_summary_${charId}`);
    try {
      await api(`/summary/${encodeURIComponent(charId)}`, { method: "DELETE" });
    } catch (e) {
      console.warn("saveChatSummary: server delete failed", e);
    }
  }
};

// ── Sync helpers (replaces Firebase sync; primes cache from server) ───────

export const syncFromCloud = async (progress?: (msg: string) => void) => {
  checkHouse();
  try {
    if (progress) progress("Mengunduh dari server...");
    const data = await api<{ settings: AppSettings | null; characters: Character[] }>("/bootstrap");

    if (data.settings) {
      await localforage.setItem(`${activeHouseId}_settings`, { ...DEFAULT_SETTINGS, ...data.settings });
    }
    await localforage.setItem(`${activeHouseId}_characters`, data.characters);

    if (progress) progress("Mengunduh Obrolan...");
    for (const char of data.characters) {
      try {
        const msgs = await api<Message[]>(`/chat/${encodeURIComponent(char.id)}`);
        if (msgs.length > 0) {
          await localforage.setItem(`${activeHouseId}_chat_${char.id}`, msgs);
        }
      } catch {}
      try {
        const summary = await api<ChatSummary | null>(`/summary/${encodeURIComponent(char.id)}`);
        if (summary) {
          await localforage.setItem(`${activeHouseId}_summary_${char.id}`, summary);
        }
      } catch {}
    }
    if (progress) progress("Sinkronisasi Selesai.");
  } catch (e) {
    console.warn("syncFromCloud: server unavailable, working from cache", e);
    if (progress) progress("Server tidak tersedia, menggunakan cache lokal.");
  }
};

export const syncToCloud = async (progress?: (msg: string) => void) => {
  checkHouse();
  try {
    if (progress) progress("Menyimpan Pengaturan...");
    const settings = await localforage.getItem<AppSettings>(`${activeHouseId}_settings`);
    if (settings) {
      await api("/settings", { method: "PUT", body: JSON.stringify(settings) });
    }

    if (progress) progress("Menyimpan Karakter...");
    const characters = (await localforage.getItem<Character[]>(`${activeHouseId}_characters`)) || [];
    await api("/characters", { method: "PUT", body: JSON.stringify(characters) });

    let chatCount = 0;
    for (const char of characters) {
      if (progress) progress(`Menyimpan Obrolan... (${++chatCount}/${characters.length})`);
      const msgs = await localforage.getItem<Message[]>(`${activeHouseId}_chat_${char.id}`);
      if (msgs && msgs.length > 0) {
        await api(`/chat/${encodeURIComponent(char.id)}`, { method: "PUT", body: JSON.stringify(msgs) });
      }
      const summary = await localforage.getItem<ChatSummary>(`${activeHouseId}_summary_${char.id}`);
      if (summary) {
        await api(`/summary/${encodeURIComponent(char.id)}`, { method: "PUT", body: JSON.stringify(summary) });
      }
    }
    if (progress) progress("Sinkronisasi Selesai.");
  } catch (e) {
    console.warn("syncToCloud: server write failed", e);
    if (progress) progress("Gagal sinkron ke server.");
  }
};

// ── Full backup/restore ───────────────────────────────────────────────────

export interface BackupData {
  settings: AppSettings;
  characters: Character[];
  chats: Record<string, Message[]>;
}

export const exportAllData = async (): Promise<string> => {
  checkHouse();
  try {
    const data = await api<BackupData>("/export");
    return JSON.stringify(data, null, 2);
  } catch (e) {
    console.warn("exportAllData: server unavailable, exporting from cache", e);
  }
  const settings = await localforage.getItem<AppSettings>(`${activeHouseId}_settings`);
  const characters = (await localforage.getItem<Character[]>(`${activeHouseId}_characters`)) || [];
  const chats: Record<string, Message[]> = {};
  for (const char of characters) {
    chats[char.id] = (await localforage.getItem<Message[]>(`${activeHouseId}_chat_${char.id}`)) || [];
  }
  return JSON.stringify({ settings, characters, chats } as BackupData, null, 2);
};

export const importAllData = async (json: string): Promise<void> => {
  checkHouse();
  try {
    const data: BackupData = JSON.parse(json);

    if (data.settings) {
      await saveSettings(data.settings);
    }
    if (data.characters && Array.isArray(data.characters)) {
      await saveCharacters(data.characters);
    }
    if (data.chats) {
      for (const [charId, msgs] of Object.entries(data.chats)) {
        await saveChat(charId, msgs);
      }
    }

    // Also push everything to server import endpoint
    try {
      await api("/import", { method: "POST", body: JSON.stringify(data) });
    } catch (e) {
      console.warn("importAllData: server import failed, local data saved", e);
    }
  } catch (e) {
    throw new Error("Gagal membaca file backup. Format tidak valid.");
  }
};
