# 🌌 UR_SPACE

> **The Infinite Visual Desktop & Spatial Second Brain for Students & Developers.**  
> Free-form infinite canvas, local document linking, daily habit streaks with celebration confetti, interactive checklists, Excalidraw whiteboard, and Google Gemini AI spatial navigation.

---

## 💡 The Origin Story: From Paper to Production

`UR_SPACE` was born out of a real daily struggle: current productivity tools like Notion, Miro, or Obsidian are either rigid, locked into paid cloud subscriptions, or don't integrate with local desktop files. 

We started with a handwritten blueprint sketched on a piece of graph paper:

<p align="center">
  <img src="docs/original_sketch.jpg" alt="Original UR_SPACE Sketch" width="550" />
</p>

Within 48 hours, that drawing was turned into a fully functional, local-first spatial operating system.

---

## ✨ Features

- 🪐 **Infinite Free-Form Canvas:** Pan, zoom, and arrange cards anywhere without rigid grid constraints.
- 📐 **Dynamic Resizing on Every Card:** Click any card to reveal drag handles on all 4 corners and borders to shrink or expand notes, to-do lists, and year containers.
- 🎓 **Semester & College Group Zones:** Visual boundaries (e.g. *"2nd Year"*, *"Semester 4"*) to group subjects, labs, and assignments.
- 📝 **Color-Coded Sticky Notes:** Quick notepad with 5 vibrant color palettes for formulas, reminders, and thoughts.
- ✅ **Interactive To-Do Lists:** Live progress bar, task completion tracking, and keyboard support.
- 🔥 **7-Day Habit Consistency Tracker:** Daily streak tracking with celebration confetti animations on completion!
- 📁 **Personal Storage Shortcuts:** Pinned cards for local PDFs, Word documents, and code files. Click *"Open / Locate File"* to launch directly in your PC's native software (Adobe Acrobat, MS Word, VS Code).
- 🎨 **Built-In Excalidraw / Sketch Pad:** Dedicated whiteboard pad with color brushes, eraser, stroke thickness controls, and 1-click PNG export.
- 🤖 **Gemini 3.8 Flash Spatial Co-Pilot:**
  - **Spatial Search ("Guide Where It Is"):** Ask *"Where is my habit tracker?"* and the camera smoothly glides and zooms straight to that card.
  - **1-Click Workspace Generator:** Tell Gemini to *"Generate Exam Prep Sprint"* and it automatically spawns study cards, tasks, and habit trackers onto your board!
  - **Dynamic Model Auto-Discovery:** Seamlessly discovers and connects to the active Gemini model for your Google AI Studio key.
- ↩️ **Full History Stack (Undo / Redo):** Accidentally deleted a card? Hit `Ctrl + Z` to instantly bring it back, or `Ctrl + Y` to redo.
- 🛡️ **Delete Confirmation Modal:** Protects against accidental one-click card removals.
- 🌓 **Seamless Light & Dark Mode:** Hand-crafted high-contrast dark theme and clean light theme.
- 🔒 **100% Local-First & Private:** All notes, positions, and habits are auto-saved locally in `localStorage`. Zero telemetry, zero cloud lock-in.

---

## 🛠️ Tech Stack

- **Frontend:** React 19, TypeScript, Vite
- **Canvas Physics:** `@xyflow/react` (React Flow)
- **Styling:** Tailwind CSS v4, Lucide React
- **Desktop Runtime:** Electron
- **AI Engine:** Google Gemini 3.8 Flash API
- **Effects:** Canvas Confetti

---

## 🚀 Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (v18 or higher recommended)
- Git

### 1. Clone the repository
```bash
git clone https://github.com/patricxGavkare/ur-space.git
cd ur-space
```

### 2. Install dependencies
```bash
npm install
```

### 3. Start the Web App
```bash
npm run dev
```
Open [http://localhost:5173](http://localhost:5173) in your browser.

### 4. Run as Native Windows Desktop App
```bash
npm run desktop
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

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

Developed with ❤️ by [Pratik Gavkare](https://github.com/patricxGavkare).
