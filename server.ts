import express from "express";
import path from "path";
import fs from "fs";
import crypto from "node:crypto";
import { exec } from "child_process";
import { DatabaseSync } from "node:sqlite";
import { createServer as createViteServer } from "vite";

// ── SQLite setup ──────────────────────────────────────────────────────────
const DATA_DIR = process.env.GRH_DB_PATH
  ? path.dirname(process.env.GRH_DB_PATH)
  : path.join(process.cwd(), "data");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.GRH_DB_PATH || path.join(DATA_DIR, "grh.db");
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode=WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  house TEXT PRIMARY KEY,
  data  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS characters (
  house      TEXT NOT NULL,
  id         TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (house, id)
);
CREATE TABLE IF NOT EXISTS chats (
  house    TEXT NOT NULL,
  char_id  TEXT NOT NULL,
  data     TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (house, char_id)
);
CREATE TABLE IF NOT EXISTS summaries (
  house   TEXT NOT NULL,
  char_id TEXT NOT NULL,
  data    TEXT NOT NULL,
  PRIMARY KEY (house, char_id)
);
`);

// ── Admin token (generate once, persist to disk) ──────────────────────────
const ADMIN_TOKEN_FILE = path.join(DATA_DIR, ".admin_token");
let ADMIN_TOKEN: string;
if (process.env.GRH_ADMIN_TOKEN) {
  ADMIN_TOKEN = process.env.GRH_ADMIN_TOKEN;
} else if (fs.existsSync(ADMIN_TOKEN_FILE)) {
  ADMIN_TOKEN = fs.readFileSync(ADMIN_TOKEN_FILE, "utf-8").trim();
} else {
  ADMIN_TOKEN = crypto.randomBytes(24).toString("hex");
  fs.writeFileSync(ADMIN_TOKEN_FILE, ADMIN_TOKEN, { mode: 0o600 });
}
console.log(`[admin] panel token: ${ADMIN_TOKEN}`);

// ── Express setup ─────────────────────────────────────────────────────────
const app = express();
const PORT = 3002;

app.use(express.json({ limit: "50mb" }));

// ── CORS Proxy for LLM API calls ───────────────────────────────────────
// Frontend sends API requests here; server forwards them server-side
// to avoid browser CORS restrictions on external LLM providers.
app.all("/api/proxy", async (req, res) => {
  const { url, method = "POST", headers: customHeaders = {}, body: customBody } = req.body || {};

  if (!url) {
    return res.status(400).json({ error: "Missing 'url' in proxy request body" });
  }

  // Validate URL: only allow http/https
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return res.status(400).json({ error: "Only http/https URLs allowed" });
    }
  } catch {
    return res.status(400).json({ error: "Invalid URL" });
  }

  try {
    const fetchHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...customHeaders,
    };

    const fetchOptions: RequestInit = {
      method,
      headers: fetchHeaders,
    };

    if (customBody && method !== "GET") {
      fetchOptions.body = typeof customBody === "string" ? customBody : JSON.stringify(customBody);
    }

    const response = await fetch(url, fetchOptions);
    const contentType = response.headers.get("content-type") || "";

    // Pass through status code
    res.status(response.status);

    // Streaming: if response is SSE, pipe it through
    if (contentType.includes("text/event-stream") && response.body) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const reader = (response.body as any).getReader?.();
      if (reader) {
        const decoder = new TextDecoder();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(decoder.decode(value, { stream: true }));
          }
        } catch (e) {
          // Client disconnected
        }
        res.end();
      } else {
        // Fallback: pipe the raw body
        const text = await response.text();
        res.send(text);
      }
    } else {
      // Non-streaming: forward JSON response
      const data = await response.json();
      res.json(data);
    }
  } catch (error: any) {
    console.error("[proxy] error:", error.message);
    res.status(502).json({ error: `Proxy error: ${error.message}` });
  }
});

// ── House-key validation ──────────────────────────────────────────────────
const HOUSE_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function getHouse(req: express.Request): string | null {
  const h = req.headers["x-house-key"];
  if (typeof h !== "string" || !HOUSE_RE.test(h)) return null;
  return h;
}

// ── Store API ─────────────────────────────────────────────────────────────

// Bootstrap: settings + characters in one call
app.get("/api/store/bootstrap", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });

  const sRow = db.prepare("SELECT data FROM settings WHERE house = ?").get(house) as { data: string } | undefined;
  const settings = sRow ? JSON.parse(sRow.data) : null;

  const cRows = db.prepare("SELECT data FROM characters WHERE house = ?").all(house) as { data: string }[];
  const characters = cRows.map((r) => JSON.parse(r.data));

  res.json({ settings, characters });
});

// Settings
app.get("/api/store/settings", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  const row = db.prepare("SELECT data FROM settings WHERE house = ?").get(house) as { data: string } | undefined;
  res.json(row ? JSON.parse(row.data) : null);
});

app.put("/api/store/settings", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  db.prepare("INSERT OR REPLACE INTO settings (house, data) VALUES (?, ?)").run(house, JSON.stringify(req.body));
  res.json({ ok: true });
});

// Characters
app.get("/api/store/characters", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  const rows = db.prepare("SELECT data FROM characters WHERE house = ?").all(house) as { data: string }[];
  res.json(rows.map((r) => JSON.parse(r.data)));
});

app.put("/api/store/characters", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  const characters: any[] = req.body;
  // Full replace for this house
  db.prepare("DELETE FROM characters WHERE house = ?").run(house);
  const ins = db.prepare("INSERT INTO characters (house, id, data, updated_at) VALUES (?, ?, ?, ?)");
  const now = Date.now();
  for (const char of characters) {
    ins.run(house, char.id, JSON.stringify(char), now);
  }
  res.json({ ok: true });
});

app.delete("/api/store/characters/:id", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  const charId = req.params.id;
  db.prepare("DELETE FROM characters WHERE house = ? AND id = ?").run(house, charId);
  db.prepare("DELETE FROM chats WHERE house = ? AND char_id = ?").run(house, charId);
  db.prepare("DELETE FROM summaries WHERE house = ? AND char_id = ?").run(house, charId);
  res.json({ ok: true });
});

// Chats
app.get("/api/store/chat/:charId", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  const row = db.prepare("SELECT data FROM chats WHERE house = ? AND char_id = ?").get(house, req.params.charId) as { data: string } | undefined;
  res.json(row ? JSON.parse(row.data) : []);
});

app.put("/api/store/chat/:charId", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  db.prepare("INSERT OR REPLACE INTO chats (house, char_id, data, updated_at) VALUES (?, ?, ?, ?)").run(
    house, req.params.charId, JSON.stringify(req.body), Date.now()
  );
  res.json({ ok: true });
});

app.delete("/api/store/chat/:charId", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  db.prepare("DELETE FROM chats WHERE house = ? AND char_id = ?").run(house, req.params.charId);
  db.prepare("DELETE FROM summaries WHERE house = ? AND char_id = ?").run(house, req.params.charId);
  res.json({ ok: true });
});

// Summaries
app.get("/api/store/summary/:charId", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  const row = db.prepare("SELECT data FROM summaries WHERE house = ? AND char_id = ?").get(house, req.params.charId) as { data: string } | undefined;
  res.json(row ? JSON.parse(row.data) : null);
});

app.put("/api/store/summary/:charId", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  db.prepare("INSERT OR REPLACE INTO summaries (house, char_id, data) VALUES (?, ?, ?)").run(
    house, req.params.charId, JSON.stringify(req.body)
  );
  res.json({ ok: true });
});

app.delete("/api/store/summary/:charId", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });
  db.prepare("DELETE FROM summaries WHERE house = ? AND char_id = ?").run(house, req.params.charId);
  res.json({ ok: true });
});

// Export / Import
app.get("/api/store/export", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });

  const sRow = db.prepare("SELECT data FROM settings WHERE house = ?").get(house) as { data: string } | undefined;
  const settings = sRow ? JSON.parse(sRow.data) : null;

  const cRows = db.prepare("SELECT data FROM characters WHERE house = ?").all(house) as { data: string }[];
  const characters = cRows.map((r) => JSON.parse(r.data));

  const chatRows = db.prepare("SELECT char_id, data FROM chats WHERE house = ?").all(house) as { char_id: string; data: string }[];
  const chats: Record<string, any[]> = {};
  for (const r of chatRows) {
    chats[r.char_id] = JSON.parse(r.data);
  }

  res.json({ settings, characters, chats });
});

app.post("/api/store/import", (req, res) => {
  const house = getHouse(req);
  if (!house) return res.status(400).json({ error: "Missing or invalid X-House-Key header" });

  const { settings, characters, chats } = req.body;

  if (settings) {
    db.prepare("INSERT OR REPLACE INTO settings (house, data) VALUES (?, ?)").run(house, JSON.stringify(settings));
  }

  if (Array.isArray(characters)) {
    db.prepare("DELETE FROM characters WHERE house = ?").run(house);
    const ins = db.prepare("INSERT INTO characters (house, id, data, updated_at) VALUES (?, ?, ?, ?)");
    const now = Date.now();
    for (const char of characters) {
      ins.run(house, char.id, JSON.stringify(char), now);
    }
  }

  if (chats && typeof chats === "object") {
    db.prepare("DELETE FROM chats WHERE house = ?").run(house);
    const ins = db.prepare("INSERT INTO chats (house, char_id, data, updated_at) VALUES (?, ?, ?, ?)");
    const now = Date.now();
    for (const [charId, msgs] of Object.entries(chats)) {
      ins.run(house, charId, JSON.stringify(msgs), now);
    }
  }

  res.json({ ok: true });
});

// Ping endpoint (for validateConnection)
app.get("/api/store/ping", (_req, res) => {
  res.json({ ok: true });
});

// ── Admin API (token-protected; reads ALL houses) ────────────────────────
function requireAdmin(req: express.Request, res: express.Response): boolean {
  const h = req.headers["x-admin-token"];
  const token = typeof h === "string" ? h : "";
  // constant-time compare to avoid timing leaks
  const a = Buffer.from(token);
  const b = Buffer.from(ADMIN_TOKEN);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: "Unauthorized" });
    return false;
  }
  return true;
}

// List every house key with counts (the "doors")
app.get("/api/admin/houses", (req, res) => {
  if (!requireAdmin(req, res)) return;
  const houses = new Map<string, { key: string; characters: number; chats: number; hasSettings: boolean }>();
  const ensure = (k: string) => {
    if (!houses.has(k)) houses.set(k, { key: k, characters: 0, chats: 0, hasSettings: false });
    return houses.get(k)!;
  };
  for (const r of db.prepare("SELECT house, COUNT(*) n FROM characters GROUP BY house").all() as { house: string; n: number }[]) {
    ensure(r.house).characters = r.n;
  }
  for (const r of db.prepare("SELECT house, COUNT(*) n FROM chats GROUP BY house").all() as { house: string; n: number }[]) {
    ensure(r.house).chats = r.n;
  }
  for (const r of db.prepare("SELECT house FROM settings").all() as { house: string }[]) {
    ensure(r.house).hasSettings = true;
  }
  res.json(Array.from(houses.values()).sort((a, b) => a.key.localeCompare(b.key)));
});

// Characters for a specific house (with message counts per char)
app.get("/api/admin/houses/:house/characters", (req, res) => {
  if (!requireAdmin(req, res)) return;
  const house = req.params.house;
  const rows = db.prepare("SELECT data FROM characters WHERE house = ?").all(house) as { data: string }[];
  const chars = rows.map((r) => JSON.parse(r.data));
  const counts = new Map<string, number>();
  for (const r of db.prepare("SELECT char_id, data FROM chats WHERE house = ?").all(house) as { char_id: string; data: string }[]) {
    try { counts.set(r.char_id, JSON.parse(r.data).length); } catch { counts.set(r.char_id, 0); }
  }
  res.json(chars.map((c: any) => ({ ...c, _messageCount: counts.get(c.id) || 0 })));
});

// Chat messages for a specific house+character
app.get("/api/admin/houses/:house/chat/:charId", (req, res) => {
  if (!requireAdmin(req, res)) return;
  const row = db.prepare("SELECT data FROM chats WHERE house = ? AND char_id = ?").get(req.params.house, req.params.charId) as { data: string } | undefined;
  res.json(row ? JSON.parse(row.data) : []);
});

// Serve the admin panel HTML, with server-side token validation + injection.
// Open /admin?token=XXX -> if valid, the real token is injected and the
// dashboard loads directly (no login screen, no typing on mobile).
app.get("/admin", (req, res) => {
  const provided = typeof req.query.token === "string" ? req.query.token.trim() : "";
  let injected = "";
  if (provided) {
    const a = Buffer.from(provided);
    const b = Buffer.from(ADMIN_TOKEN);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) injected = ADMIN_TOKEN;
  }
  let html = fs.readFileSync(path.join(process.cwd(), "public", "admin.html"), "utf-8");
  html = html.replace("__ADMIN_TOKEN_INJECT__", injected);
  res.type("html").send(html);
});

// ── Existing extension endpoints (unchanged) ─────────────────────────────
const USER_EXT_DIR = path.join(process.cwd(), "public", "extensions", "third-party");

if (!fs.existsSync(USER_EXT_DIR)) {
  fs.mkdirSync(USER_EXT_DIR, { recursive: true });
}

app.use("/extensions/third-party", express.static(USER_EXT_DIR));
app.use("/scripts/extensions/third-party", express.static(USER_EXT_DIR));

// 1. Endpoint lists extensions
app.get("/api/extensions/list", (req, res) => {
  try {
    if (!fs.existsSync(USER_EXT_DIR)) {
      return res.json([]);
    }

    const folders = fs.readdirSync(USER_EXT_DIR);
    const list = [];

    for (const folder of folders) {
      const folderPath = path.join(USER_EXT_DIR, folder);
      if (fs.statSync(folderPath).isDirectory()) {
        const manifestPath = path.join(folderPath, "manifest.json");
        if (fs.existsSync(manifestPath)) {
          try {
            const manifestStr = fs.readFileSync(manifestPath, "utf-8");
            const cleanStr = manifestStr.replace(/^\uFEFF/, "");
            const manifest = JSON.parse(cleanStr);

            if (!manifest.name) manifest.name = manifest.displayName || manifest.title || folder;
            if (!manifest.version) manifest.version = "1.0.0";
            if (!manifest.description) manifest.description = "SillyTavern Extension.";
            if (!manifest.author) manifest.author = "Unknown";
            if (!manifest.js) manifest.js = "index.js";

            list.push({
              name: folder,
              manifest,
              active: true,
            });
          } catch (e) {
            console.error(`Invalid manifest in ${folder}:`, e);
          }
        }
      }
    }

    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

const ALLOWED_GIT_HOSTS = ["github.com", "gitlab.com", "bitbucket.org", "codeberg.org"];

const isValidGitUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    // Allow well-known git hosts
    if (ALLOWED_GIT_HOSTS.includes(parsed.hostname)) return true;
    // Allow custom/self-hosted git servers (any HTTPS URL ending with .git or containing common git paths)
    if (parsed.pathname.endsWith(".git") || parsed.pathname.includes("/-/tree/") || parsed.pathname.includes("/releases")) return true;
    return false;
  } catch (e) {
    return false;
  }
};

const validateManifest = (manifest: any): void => {
  if (!manifest.name) {
    throw new Error("Manifest must include a name!");
  }
  if (!manifest.js) {
    throw new Error("Manifest must specify a main 'js' file!");
  }
};

// 2. Endpoint installs extension via git clone
app.post("/api/extensions/install", async (req, res) => {
  const { repoUrl, branch = "main" } = req.body;

  if (!repoUrl) {
    return res.status(400).json({ error: "Repository URL is required" });
  }

  if (!isValidGitUrl(repoUrl)) {
    return res.status(400).json({ error: "Invalid repository URL. Only HTTPS URLs for GitHub or GitLab are allowed." });
  }

  let cleanUrl = repoUrl;
  try {
    const parsed = new URL(repoUrl);
    parsed.hash = "";
    parsed.search = "";
    cleanUrl = parsed.toString();
  } catch (e) {}

  let extName = path.basename(cleanUrl, ".git");
  if (!extName || extName === "/") {
    extName = `ext-${Date.now()}`;
  }

  extName = extName.replace(/[^a-zA-Z0-9-_]/g, "-").replace(/^-+|-+$/g, "");

  const targetDir = path.join(USER_EXT_DIR, extName);

  if (fs.existsSync(targetDir)) {
    try {
      fs.rmSync(targetDir, { recursive: true, force: true });
    } catch (_) {}
  }

  const safeBranch = branch.replace(/[^a-zA-Z0-9-_.]/g, "");

  // Helper: perform the actual clone, with auto-branch fallback
  const doClone = async (): Promise<{ success: boolean; stderr?: string; err?: Error }> => {
    // First try: user-specified branch (default "main")
    return new Promise((resolve) => {
      exec(`git clone "${cleanUrl}" "${targetDir}" --branch "${safeBranch}" --depth 1`, (err, stdout, stderr) => {
        if (!err) return resolve({ success: true });

        // Branch fallback: try "master" if user specified "main" (default)
        if (safeBranch === "main") {
          exec(`git clone "${cleanUrl}" "${targetDir}" --branch "master" --depth 1`, (err2, stdout2, stderr2) => {
            if (!err2) return resolve({ success: true });
            // Last resort: clone without specifying branch (use default)
            exec(`git clone "${cleanUrl}" "${targetDir}" --depth 1`, (err3, stdout3, stderr3) => {
              if (!err3) return resolve({ success: true });
              resolve({ success: false, stderr: stderr3 || stderr2 || stderr, err: err3 || err2 || err });
            });
          });
        } else {
          // For non-default branches, try without branch flag as fallback
          exec(`git clone "${cleanUrl}" "${targetDir}" --depth 1`, (err2, stdout2, stderr2) => {
            if (!err2) return resolve({ success: true });
            resolve({ success: false, stderr: stderr2 || stderr, err: err2 || err });
          });
        }
      });
    });
  };

  // Helper: auto-detect main JS file in a cloned repo
  const detectMainJs = (dir: string): string | null => {
    const candidates = ["index.js", "main.js", "script.js", "extension.js"];
    for (const c of candidates) {
      if (fs.existsSync(path.join(dir, c))) return c;
    }
    // Scan for any .js file in root (non-recursively)
    try {
      const files = fs.readdirSync(dir).filter(f => f.endsWith(".js") && !f.endsWith(".min.js"));
      if (files.length > 0) return files[0];
    } catch (_) {}
    // Recursively look one level deep
    try {
      const dirs = fs.readdirSync(dir).filter(f => {
        const fp = path.join(dir, f);
        return fs.statSync(fp).isDirectory() && f !== ".git" && f !== "node_modules";
      });
      for (const sub of dirs) {
        const subPath = path.join(dir, sub);
        for (const c of candidates) {
          if (fs.existsSync(path.join(subPath, c))) return `${sub}/${c}`;
        }
      }
    } catch (_) {}
    return null;
  };

  const cloneResult = await doClone();

  if (!cloneResult.success) {
    console.warn("Git clone failed with all fallbacks:", cloneResult.stderr);

    const githubMatch = cleanUrl.match(/github\.com\/([^/]+)\/([^/.]+)/);
    if (githubMatch) {
      const owner = githubMatch[1];
      const repo = githubMatch[2].replace(/\.git$/, "");
      const zipUrl = `https://github.com/${owner}/${repo}/archive/refs/heads/${safeBranch}.zip`;

      return res.status(500).json({
        error: `Gagal mengklon dari ${cleanUrl}. Error: ${cloneResult.err?.message}. Anda bisa coba download zip: ${zipUrl}`,
        details: cloneResult.stderr,
      });
    }

    return res.status(500).json({ error: `Gagal mengklon repositori: ${cloneResult.err?.message}`, details: cloneResult.stderr });
  }

  // Clone succeeded — now check/build manifest
  const manifestPath = path.join(targetDir, "manifest.json");
  let manifest: any;

  if (fs.existsSync(manifestPath)) {
    // Existing manifest — validate and fix
    try {
      const manifestStr = fs.readFileSync(manifestPath, "utf-8");
      const cleanStr = manifestStr.replace(/^\uFEFF/, "");
      try {
        manifest = JSON.parse(cleanStr);
      } catch (parseErr: any) {
        throw new Error(`Format JSON manifest.json tidak valid: ${parseErr.message}`);
      }
    } catch (e: any) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      return res.status(400).json({ error: `Manifest tidak valid: ${e.message}` });
    }
  } else {
    // No manifest — auto-generate one (SillyTavern-style repo compatibility)
    const detectedJs = detectMainJs(targetDir);
    const detectedCss = fs.existsSync(path.join(targetDir, "style.css")) ? "style.css"
      : fs.existsSync(path.join(targetDir, "index.css")) ? "index.css" : undefined;

    if (!detectedJs) {
      // Check if it's a presets-only repo (like Megumin-Suite)
      const topLevel = fs.readdirSync(targetDir).filter(f => f !== ".git");
      fs.rmSync(targetDir, { recursive: true, force: true });
      return res.status(400).json({
        error: `Repo tidak memiliki file JavaScript atau manifest.json. Ini mungkin repo Preset/Theme (bukan ekstensi). Konten: ${topLevel.join(", ")}`,
      });
    }

    // Read README for description if available
    let description = `Auto-generated from git clone: ${extName}`;
    const readmePath = path.join(targetDir, "README.md");
    if (fs.existsSync(readmePath)) {
      try {
        const readme = fs.readFileSync(readmePath, "utf-8").slice(0, 500);
        const firstLine = readme.split("\n").find(l => l.trim() && !l.startsWith("#"));
        if (firstLine) description = firstLine.trim().slice(0, 200);
      } catch (_) {}
    }

    manifest = {
      name: extName,
      version: "1.0.0",
      description,
      author: "Community",
      js: detectedJs,
      css: detectedCss,
      loading_order: 10,
    };

    try {
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    } catch (_) {}
  }

  if (typeof manifest !== "object" || manifest === null) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    return res.status(400).json({ error: "Manifest harus berupa objek JSON." });
  }

  if (!manifest.name) manifest.name = manifest.displayName || manifest.title || extName;
  if (!manifest.js) {
    const detected = detectMainJs(targetDir);
    if (detected) {
      manifest.js = detected;
    } else {
      fs.rmSync(targetDir, { recursive: true, force: true });
      return res.status(400).json({ error: "Manifest tidak mendefinisikan file 'js', dan tidak ditemukan file JS utama di repo." });
    }
  }

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  res.json({ success: true, name: extName, manifest });
});

// 3. Endpoint creates a custom extension
app.post("/api/extensions/create", (req, res) => {
  const { name, displayName, description, author, version = "1.0.0", code, cssCode } = req.body;

  if (!name) {
    return res.status(400).json({ error: "Nama folder ekstensi wajib diisi" });
  }

  const cleanFolderName = name.toLowerCase().replace(/[^a-z0-9-_]/g, "-");
  const targetDir = path.join(USER_EXT_DIR, cleanFolderName);

  try {
    if (fs.existsSync(targetDir)) {
      return res.status(400).json({ error: `Ekstensi dengan folder bernama '${cleanFolderName}' sudah ada` });
    }

    fs.mkdirSync(targetDir, { recursive: true });

    const manifest = {
      name: displayName || name,
      version,
      description: description || "Custom user-generated extension",
      author: author || "You",
      js: "index.js",
      css: cssCode ? "style.css" : undefined,
      loading_order: 10,
    };

    const defaultCode =
      code ||
      `// Custom Extension: ${displayName || name}
const { eventSource, event_types } = window.MyApp.getContext();

export function activate() {
  console.log("${displayName || name} activated!");
  
  eventSource.on(event_types.MESSAGE_RECEIVED, (msg) => {
    console.log("Custom extension received response:", msg);
  });
}
`;

    fs.writeFileSync(path.join(targetDir, "manifest.json"), JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.join(targetDir, "index.js"), defaultCode);
    if (cssCode) {
      fs.writeFileSync(path.join(targetDir, "style.css"), cssCode);
    }

    res.json({ success: true, name: cleanFolderName, manifest });
  } catch (error: any) {
    res.status(500).json({ error: `Gagal membuat ekstensi: ${error.message}` });
  }
});

// 4. Endpoint deletes an extension
app.delete("/api/extensions/delete/:name", (req, res) => {
  const { name } = req.params;
  const targetDir = path.join(USER_EXT_DIR, name);

  if (!fs.existsSync(targetDir)) {
    return res.status(404).json({ error: "Ekstensi tidak ditemukan" });
  }

  try {
    fs.rmSync(targetDir, { recursive: true, force: true });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: `Gagal menghapus ekstensi: ${error.message}` });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true as any },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("{*path}", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
