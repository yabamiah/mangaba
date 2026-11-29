<div align="center">
  <img src="./public/brand/mangaba-symbol.svg" alt="Mangaba" width="96" />
  <h1>Mangaba</h1>
  <p>
    <strong>A free and open-source manga reader for Desktop and Android, built with Tauri 2, React, and Rust.</strong>
  </p>
  <p>
    <img src="https://img.shields.io/badge/version-0.4.5-ae5941?style=flat-square" alt="Version 0.4.5" />
    <img src="https://img.shields.io/badge/Tauri-2.0-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Tauri 2" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/Rust-Backend-000000?style=flat-square&logo=rust&logoColor=white" alt="Rust" />
  </p>
</div>

---

## Features

- **MangaDex & Local Sources** — Search by title, genre, original language, status, content rating, or MangaDex URL/UUID, plus local CBZ/archive import.
- **Configurable Reader** — Single page, double page, and vertical webtoon scroll modes, LTR/RTL reading directions, border cropping, page prefetching, and color/brightness filters.
- **Library & Categories** — Organize followed manga into custom categories, track unread chapters, and resume from your last read page.
- **MyAnimeList & MangaDex Sync** — Connect your MangaDex personal client and MyAnimeList account to sync reading progress and library status.
- **Local-First Storage** — SQLite persistence, `sled` caching, global rate limiting (5 req/s), and encrypted credential storage.
- **Desktop & Mobile** — Native desktop app (macOS, Linux, Windows) and Android mobile UI.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, `@pequiplan/ui` (`packages/ui`)
- **Backend:** Tauri 2 (Rust), `reqwest`, `tokio`, `rusqlite`, `sled`, `governor`, `ts-rs`

---

## Getting Started

### Prerequisites

Install Git, Node.js (LTS) with `npm`, Rust (stable), and the [Tauri 2 system prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

### Run in Development

```sh
npm ci
npm run tauri:dev
```

### Build

- **Desktop installer:**
  ```sh
  npm run tauri:build
  ```
- **Android APK (`aarch64`):**
  ```sh
  npm run android:apk
  ```

---

## Account Setup

Open **Settings → Accounts** inside the app:

- **MangaDex:** Create a personal client on [MangaDex](https://api.mangadex.org/docs/02-authentication/personal-clients/) and enter your Client ID, Client Secret, username, and password.
- **MyAnimeList:** Register a public **other** app at [MyAnimeList API Config](https://myanimelist.net/apiconfig) with `http://localhost:8080/callback` as the redirect URL, then paste your Client ID.

For development environment variables, copy `env.example` to `.env` (keep credentials out of Git).