<div align="center">

# ✨ GeminiRP Production

### AI Roleplay & Chat Platform — Powered by Google Gemini

A full-featured, self-hosted roleplay chat application built with **React + TypeScript + Express**, featuring streaming responses, SillyTavern-inspired preset system, lorebook AI, extension support, and modern glassmorphism UI.

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-green.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/typescript-5.8-blue.svg)](https://www.typescriptlang.org)

</div>

---

## 🎯 What is GeminiRP?

GeminiRP is a **web-based AI roleplay platform** that connects to Google Gemini and other OpenAI-compatible API providers. It's designed for immersive character-based conversations with advanced prompt engineering, lorebook management, and a plugin/extension system — inspired by SillyTavern but running entirely in the browser.

---

## ⚡ Features

### 🎭 Character System
- **Create & manage characters** with avatars, descriptions, personality, and first messages
- **Character cards** with rich metadata and persistent chat histories
- **Multiple characters** in a single workspace

### 💬 Chat Engine
- **Real-time streaming** — token-by-token rendering with frame-limiter (SillyTavern Stopwatch pattern)
- **Stop generation** (Esc key) to halt mid-stream
- **Smart auto-scroll** — pauses when user scrolls up, resumes on scroll-to-bottom
- **Markdown rendering** with syntax highlighting for code blocks
- **Quick prompt templates** and keyboard shortcuts

### 🧠 Prompt & Preset System (SillyTavern-Inspired)
- **Structured presets** with `prompts[]` + `prompt_order[]`
- **Marker slots**: `{{charDescription}}`, `{{worldInfoBefore}}`, `{{chatHistory}}`, `{{jailbreak}}`
- **Anti-refusal mode** — off / light / strict strategies
- **Macro engine**: `{{random}}`, `{{pick}}`, `{{roll}}`, `{{lastMessage}}`, `{{user}}`, `{{char}}`, and more
- **Token counter** for tracking context window usage

### 📚 Lorebook v2
- **Smart keyword matching** with selective logic: `AND_ANY`, `NOT_ALL`, `NOT_ANY`, `AND_ALL`
- **3 injection positions**: `BEFORE_CHAR`, `AFTER_CHAR`, `AT_DEPTH`
- **Per-entry controls**: `order`, `probability`, `depth`, `role`
- **Recursive scanning** up to 3 levels
- **Regex support** and whole-word matching

### 🔌 Extension System
- **Third-party extensions** loaded from `public/extensions/third-party/`
- **Extension API** with event bus for custom integrations
- **Manage extensions** via built-in Extensions modal

### 🌐 Multi-Provider Support
- **Google Gemini** (native SDK)
- **OpenAI-compatible endpoints** (SillyTavern API, OpenRouter, etc.)
- **Bridge mode** for connecting to remote SillyTavern-compatible backends

### 🎨 Modern UI
- **Glassmorphism design** with aurora gradients and floating particles
- **Dark theme** optimized for long sessions
- **Responsive layout** — sidebar on desktop, bottom nav on mobile
- **Micro-interactions** powered by Motion (Framer Motion)

### 💾 Storage
- **Local-first** with `localforage` (IndexedDB)
- **Firebase/Firestore** optional cloud sync
- **Import/Export** characters and settings

---

## 🚀 Quick Start

### Prerequisites
- **Node.js** ≥ 18
- **npm** or **yarn**
- A **Google Gemini API key** ([Get one here](https://aistudio.google.com/apikey))

### Installation

```bash
# Clone the repo
git clone https://github.com/latifmuzakki144-beep/GeminiRP-production.git
cd GeminiRP-production

# Install dependencies
npm install

# Create your .env.local file
cp .env.example .env.local
# Edit .env.local and add your GEMINI_API_KEY

# Start development server
npm run dev
```

The app will be available at **http://localhost:3002**

### Production Build

```bash
# Build frontend + backend
npm run build

# Start production server
npm start
```

---

## 🔑 Configuration

### Environment Variables

Create `.env.local` in the project root:

```env
# Server-side Gemini API key (optional — users can enter their own in the UI)
GEMINI_API_KEY=your-gemini-api-key-here

# Optional: Client-side fallback API keys
VITE_SUMOPOD_API_KEY=your-key
VITE_GLM_API_KEY=your-key
VITE_NVIDIA_API_KEY=your-key
```

> **Note:** Users can configure their own API keys directly in the Settings modal. The server-side key is optional.

### Provider Setup

1. Open **Settings** (gear icon)
2. Enter your **Gemini API key** or configure an OpenAI-compatible endpoint
3. Click **Validate Connection** to test
4. Start chatting!

---

## 📁 Project Structure

```
GeminiRP-production/
├── App.tsx                    # Main app with routing
├── server.ts                  # Express server (API + Vite dev)
├── index.html                 # Entry HTML
├── index.css                  # Global styles (Tailwind)
├── package.json               # Dependencies & scripts
├── tsconfig.json              # TypeScript config
├── vite.config.ts             # Vite bundler config
│
├── pages/
│   ├── LoginScreen.tsx        # Login/auth screen
│   ├── ChatPage.tsx           # Main chat interface
│   └── CharacterCreator.tsx   # Character creation form
│
├── components/
│   ├── SettingsModal.tsx      # API keys, model, preset settings
│   ├── CharacterCard.tsx      # Character display card
│   ├── LorebookModal.tsx      # Lorebook editor
│   ├── AdvancedPromptManager.tsx  # Preset/prompt builder
│   ├── BridgeManager.tsx      # Remote backend connections
│   ├── ExtensionsModal.tsx    # Extension management
│   └── CollaborativeBridge.tsx    # Real-time collab features
│
├── utils/
│   ├── storage.ts             # localforage + Firebase storage
│   ├── firebase.ts            # Firebase init & validation
│   ├── geminiService.ts       # Gemini SDK + OpenAI-compat client
│   ├── promptUtils.ts         # Macro engine & prompt assembly
│   ├── loreUtils.ts           # Lorebook scanning & injection
│   ├── parsers.ts             # Message/Markdown parsers
│   ├── eventBus.ts            # Extension event system
│   ├── extensionLoader.ts     # Dynamic extension loader
│   ├── presetManager.ts       # Preset CRUD & defaults
│   └── imageUtils.ts          # Avatar/image processing
│
├── public/
│   ├── extensions/            # Third-party extensions directory
│   └── scripts/               # Client-side utility scripts
│
├── .env.example               # Environment variable template
├── PATCH_NOTES.md             # Detailed changelog
└── firestore.rules            # Firebase security rules
```

---

## 🛠 Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, TypeScript 5.8, Tailwind CSS |
| Bundler | Vite 6 |
| Backend | Express 5 (Node.js) |
| AI SDK | @google/genai (Gemini) |
| Animation | Motion (Framer Motion) |
| Storage | localforage (IndexedDB), Firebase (optional) |
| Icons | Lucide React, Font Awesome |

---

## 📋 Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start development server (Vite + Express) |
| `npm run build` | Build for production (Vite + esbuild) |
| `npm start` | Run production build |
| `npm run lint` | TypeScript type checking |

---

## 🧩 Extensions

GeminiRP supports third-party extensions. Place extension folders in:

```
public/extensions/third-party/<extension-name>/
```

Each extension should have an `index.js` that registers with the extension API. See the Extensions modal in the app for management.

---

## 🔄 Migration from v1.2

GeminiRP v1.3 **auto-migrates** v1.2 storage format on first load. No manual migration needed. Your characters, settings, and chat histories will be preserved.

---

## 📝 Patch Notes

See [PATCH_NOTES.md](PATCH_NOTES.md) for the full changelog covering:
- v1.3.1 Hotfix (critical streaming & CORS fixes)
- v1.3 Major Update (UI overhaul, preset system, lorebook v2, streaming)
- Detailed technical explanations for each change

---

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

---

## 📄 License

This project is licensed under the MIT License.

---

## 🙏 Acknowledgments

- [SillyTavern](https://github.com/SillyTavern/SillyTavern) — Preset system & lorebook architecture inspiration
- [Google Gemini](https://ai.google.dev/) — AI model powering the conversations
- Built with ❤️ by [latifmuzakki144-beep](https://github.com/latifmuzakki144-beep)

---

<div align="center">

**[⬆ Back to Top](#-geminiRP-production)**

</div>
