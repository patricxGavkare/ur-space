# 🌌 UR_SPACE

<p align="left">
  <a href="https://github.com/patricxGavkare/ur-space/actions/workflows/ci.yml"><img src="https://github.com/patricxGavkare/ur-space/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5%2B-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white" alt="Electron" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License" /></a>
</p>

> **The Infinite Visual Desktop & Spatial Second Brain for Students & Developers.**  
> Local-first infinite canvas combining React Flow spatial workspaces, daily to-do & habit streaks, sleep/journal/DSA analytics, native file linking & smart relinking, Excalidraw-style sketching, multi-format report exports, and Gemini AI spatial navigation.

---

## 💡 The Origin Story: From Paper to Production

`UR_SPACE` was born out of a real daily struggle: existing tools like Notion, Miro, or Obsidian are either rigid, locked into cloud subscriptions, or disconnected from local desktop files.

It started with a handwritten blueprint sketched on a piece of graph paper:

<p align="center">
  <img src="docs/original_sketch.jpg" alt="Original UR_SPACE Sketch" width="550" />
</p>

From that sketch, it evolved into a hardened, local-first Electron + React TypeScript desktop operating system verified by **13 automated Node check suites** and **Oxlint**.

---

## 🖼️ Product Tour

| Spatial Canvas & Habit Tracker | Full Workspace (DSA Journal, Sleep & Energy, Checklists) |
| :---: | :---: |
| ![UR_SPACE Spatial Canvas](docs/preview-dark.png) | ![UR_SPACE Analytics & Tracking Cards](docs/preview-workspace-cards.png) |

---

## ✨ Core Features

### 🪐 Spatial Canvas & Visual Organization
- **Infinite Free-Form Canvas (`@xyflow/react`):** Smooth panning, zooming, zone containment, smart free-spot placement, and collision-free auto-arrangement.
- **Dynamic Resizing & Card Position Locking:** Corner/edge resize handles on cards, individual or global position locks, and 30-card image grid tidying inside group zones.
- **Semester & Project Group Zones:** Visual boundaries (e.g., *"2nd Year"*, *"Semester 4"*) to organize subjects, labs, and project sprints.
- **Canvas Annotations & Sketch Pad:** Freehand/shape/text annotations (`WhiteboardModal` + `SketchNode`) with Shift axis constraints, selection/resize, and PNG export.
- **Color-Coded Sticky Notes & To-Do Lists:** Multi-palette quick notes and interactive checklists with live progress bars.

### 📊 Student & Developer Tracking + Analytics
- **Daily To-Do List (`DailyChecklistNode`):** Journal date capsule, starter bundles, task priorities, weekday rollover/carry-over, automatic DSA/habit link evaluation, and a read-only **History Modal** with a 30-day heat strip & streaks.
- **DSA Tracker (`DsaNode`):** Log problem-solving progress and inspect multi-phase DSA analytics (`DsaHistoryModal`).
- **7-Day Habit Tracker (`HabitTrackerNode`):** Consistency tracking, streak freezes, target counts, heatmap history, and celebration confetti.
- **Sleep & Journal Analytics (`SleepNode`, `JournalNode`):** Sleep Score v2, regularity & social jetlag tracking, 7-day sleep debt recovery, keyword/mood journal analytics, and history modals.

### 🤖 AI, Exports & Local-First Desktop Security
- **Gemini Spatial Co-Pilot (`src/services/gemini.ts`):**
  - **Spatial Search:** Ask *"Where is my habit tracker?"* and the viewport smoothly glides to that card.
  - **1-Click Workspace Generator:** Generate structured study cards, checklists, and habit trackers from a natural-language prompt.
  - **Dynamic Model Auto-Discovery:** Queries Gemini `v1beta/models` to select an active Flash model automatically with timeout & fallback handling.
- **Multi-Format Statement Exporter (`src/export/`):** Export Daily Checklist, DSA, Sleep, Habit, and Journal statements to **CSV**, **Excel (`.xlsx` via ExcelJS)**, **PDF**, and **Markdown**, complete with `shareSafe` redaction and SHA-256 integrity checks.
- **Personal Storage Shortcuts & Smart Relinking (`electron/fileRelink.cjs`):** Pin local PDFs, documents, and code files to launch natively—and automatically resolve moved/renamed files via OS file identity matching.
- **Hardened Local Persistence (`electron/storeManager.cjs` & `main.cjs`):**
  - `contextIsolation: true`, `nodeIntegration: false`, and OS-level `safeStorage` encryption for API keys.
  - Atomic JSON writes, mtime stale-write conflict guards, 10-backup rolling recovery, 14-day log pruning, and full JSON backup/restore.
- **Full History Stack & Themes:** `Ctrl + Z` / `Ctrl + Y` undo/redo, delete confirmation modal, and seamless Light & Dark modes.

---

## 🏗️ Architecture & Verification

```text
ur-space/
├── electron/               # Hardened Electron main process, preload, OS safeStorage, atomic store & file relinking
├── src/
│   ├── components/         # TopBar, AiAssistant, History modals, ExportStatementDialog & 10+ canvas node types
│   ├── export/             # CSV, ExcelJS (.xlsx), PDF HTML, and Markdown statement builders
│   ├── services/           # Gemini client, storage managers, backup/restore & relink queue
│   ├── types/              # Strict TypeScript definitions
│   └── utils/              # Deterministic canvas layout engine, zone containment & analytics helpers
├── scripts/                # 13 standalone automated verification suites (check-*.mjs)
└── .github/workflows/      # GitHub Actions CI (Oxlint + 13 check suites + tsc + Vite build)
```

---

## 🛠️ Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide React
- **Canvas Engine:** `@xyflow/react` (React Flow)
- **Desktop Runtime:** Electron 45 (IPC preload bridge, `safeStorage`, native file launch)
- **Exports & Effects:** ExcelJS, Canvas Confetti
- **AI Integration:** Google Gemini API (`generateContent` + model discovery)
- **Quality & Tooling:** Oxlint, TypeScript `tsc -b`, Node verification suites (`scripts/check-*.mjs`)

---

## 🚀 Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (v20+ recommended)
- Git

### 1. Clone & install
```bash
git clone https://github.com/patricxGavkare/ur-space.git
cd ur-space
npm install
```

### 2. Run in Web Mode
```bash
npm run dev
```
Open [http://localhost:5173](http://localhost:5173) in your browser.

### 3. Run as Native Desktop App (Electron)
```bash
npm run desktop
```

### 4. Run Lint, Verification Suites & Build
```bash
npm run lint     # Oxlint across all TypeScript/React files
npm run check    # Runs all 13 automated resilience, layout, analytics & export suites
npm run build    # TypeScript check (tsc -b) + Vite production bundle
```

---

## 🗺️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + Z` | Undo last action (card move, edit, or delete) |
| `Ctrl + Y` / `Ctrl + Shift + Z` | Redo action |
| `Click on any card` | Reveal corner/edge resize handles |
| `Scroll Wheel` | Zoom in / Zoom out |
| `Click & Drag Canvas` | Pan across infinite space |

---

## 🤝 Contributing

Contributions, issues, and feature requests are welcome! Feel free to check the [issues page](https://github.com/patricxGavkare/ur-space/issues).

---

## 📄 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.

Developed by [Pratik Gavkare](https://github.com/patricxGavkare).
