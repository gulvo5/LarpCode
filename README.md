<a id="top"></a>
<div align="center">

<br />

<img src=".github/assets/larpcode-logo.png" alt="LarpCode" width="540" />

<br /><br />

**Открытый AI-агент для программирования · Open-source AI coding agent**  
Terminal (TUI) · Desktop (Electron) · Web App · SDK

<br />

[![License: MIT](https://img.shields.io/badge/License-MIT-18181b.svg?style=flat-square)](LICENSE)
[![Runtime: Bun](https://img.shields.io/badge/Runtime-Bun_1.4+-18181b.svg?style=flat-square&logo=bun&logoColor=white)](package.json)
[![Language: TypeScript](https://img.shields.io/badge/TypeScript-Monorepo-18181b.svg?style=flat-square&logo=typescript&logoColor=white)](tsconfig.json)
[![Surfaces: TUI · Desktop · Web](https://img.shields.io/badge/Interfaces-TUI_%C2%B7_Desktop_%C2%B7_Web-18181b.svg?style=flat-square)](packages/app/package.json)

<br />

[🇷🇺 **Русский**](#ru) &nbsp;·&nbsp; [🇬🇧 **English**](#en)

</div>

---

<a id="ru"></a>

## 🇷🇺 Русский

**LarpCode** — модульная open-source платформа для AI-разработки на базе Bun, TypeScript и Effect. Единое ядро сессий, инструментов и провайдеров работает в терминале (**TUI**), нативном десктоп-клиенте (**Electron**), веб-приложении и программном **SDK**.

### ✨ Ключевые возможности

| Область | Возможности |
| :--- | :--- |
| 🎨 **Темы, фоны и шейдеры** | Живые ASCII-сцены (`black-prism`, `earthrise`, `planet-scale`, `salt-flat`), процедурные фоны (`aurora`, `mesh`, `grain`), 6 готовых пресетов, тонкая настройка палитры и скруглений, экспорт/импорт тем в `.json` |
| 🌗 **Умное оформление и Zen Mode** | Автоматическое переключение светлой/тёмной темы по расписанию, динамический `Status Accent` под фазу работы агента, режим фокуса **Zen Mode** (`Ctrl+Shift+Z` / `Cmd+Shift+Z`) и чистая заставка с часами |
| 🖥️ **Синхронизация Desktop ↔ TUI** | Единый стиль между приложением и терминалом: экспорт пользовательской темы в `themes/larpcode-custom.json`, синхронизация настроек `cli.json`, логотип `LARP CODE` и живые ASCII-баннеры в TUI |
| 📊 **HUD-телеметрия и голос** | Живой Braille-индикатор фазы агента в заголовке (`Thinking`, `Exploring`, `Editing`, `Running`, `Waiting`, `Failed`), компактный **Session Stats HUD** (модель, Git-ветка, токены, стоимость, файлы) и 12-полосный голосовой визуализатор |
| ⚡ **Сниппеты, чекпоинты и звук** | Библиотека промпт-сниппетов (`/snippets` и быстрая вставка `/s:<trigger>`), визуальный drawer чекпоинтов (`Revert`, `Fork`, `Redo`), а также 3 синтезируемых Web Audio звуковых пака (**Zen**, **Mech**, **Synth**) |

### 📦 Структура монорепозитория

| Пакет | Назначение |
| :--- | :--- |
| [`packages/cli`](packages/cli) | CLI-интерфейс и локальный оркестратор запуска |
| [`packages/tui`](packages/tui) | Терминальный клиент на `@opentui/solid` |
| [`packages/desktop`](packages/desktop) | Нативное Desktop-приложение на Electron и IPC |
| [`packages/app`](packages/app) | Веб-приложение и общий UI-клиент на SolidJS |
| [`packages/ui`](packages/ui) | Общая дизайн-система, темы, i18n и ASCII-движок |
| [`packages/core`](packages/core) | Ядро сессий, прав, инструментов, агентов и плагинов |
| [`packages/server`](packages/server) | HTTP / WebSocket API-сервер локаций и сессий |
| [`packages/protocol`](packages/protocol) & [`packages/schema`](packages/schema) | Контракты API, схемы данных и конфигурации |
| [`packages/client`](packages/client) & [`packages/sdk`](packages/sdk) | Типизированный клиент и SDK для интеграций |

### 🚀 Быстрый старт

> Требования: [Bun](https://bun.sh/) (`packageManager: bun@1.4.4`) и Node.js.

```bash
# Установка зависимостей
bun install

# Запуск CLI / TUI в режиме разработки
bun run dev

# Запуск Desktop-приложения (Electron)
bun run dev:desktop

# Запуск веб-клиента
bun run dev:web

# Проверка линтера и типов по всему монорепозиторию
bun run check
```

---

<a id="en"></a>

## 🇬🇧 English

**LarpCode** is a modular open-source AI software engineering platform powered by Bun, TypeScript, and Effect. A shared core runtime drives the Terminal UI (**TUI**), native **Desktop (Electron)** client, **Web** app, and programmable **SDK**.

### ✨ Key Features

| Area | Highlights |
| :--- | :--- |
| 🎨 **Themes, Scenes & Shaders** | Animated ASCII backgrounds (`black-prism`, `earthrise`, `planet-scale`, `salt-flat`), procedural CSS shaders (`aurora`, `mesh`, `grain`), 6 curated palette presets, radius & color overrides, and JSON theme bundle export/import |
| 🌗 **Adaptive Theme & Zen Mode** | Scheduled automatic light/dark switching, live **Status Accent** tinting driven by the active agent phase, collapsible **Zen Focus Mode** (`Ctrl+Shift+Z` / `Cmd+Shift+Z`), and pure Screen Saver clock view |
| 🖥️ **Desktop ↔ TUI Sync** | One-click export of custom themes to `themes/larpcode-custom.json` and `cli.json` settings sync, paired with the `LARP CODE` TUI logo and animated terminal banners |
| 📊 **Activity HUDs & Voice** | Real-time Braille titlebar status HUD (`Thinking`, `Exploring`, `Editing`, `Running`, `Waiting`, `Failed`), toggleable **Session Stats HUD** (model, git branch, tokens, cost, changed files), and a 12-band voice audio visualizer |
| ⚡ **Snippets, Checkpoints & Audio** | Reusable prompt snippets (`/snippets` manager & `/s:<trigger>` slash completion), visual session **Checkpoints Drawer** (`Revert`, `Fork`, `Redo`), and 3 synthesized Web Audio sound packs (**Zen**, **Mech**, **Synth**) |

### 📦 Monorepo Architecture

| Package | Role |
| :--- | :--- |
| [`packages/cli`](packages/cli) | Command-line entrypoint and local runtime orchestration |
| [`packages/tui`](packages/tui) | Terminal user interface built with `@opentui/solid` |
| [`packages/desktop`](packages/desktop) | Electron desktop shell, native windows, and IPC bridge |
| [`packages/app`](packages/app) | SolidJS web client and shared workspace application |
| [`packages/ui`](packages/ui) | Design system, theming engine, i18n, and ASCII/Shader components |
| [`packages/core`](packages/core) | Core session lifecycle, permissions, tool execution, and plugins |
| [`packages/server`](packages/server) | HTTP & WebSocket API server for workspaces and sessions |
| [`packages/protocol`](packages/protocol) & [`packages/schema`](packages/schema) | Public API contracts, data models, and configuration schemas |
| [`packages/client`](packages/client) & [`packages/sdk`](packages/sdk) | Generated API client and integration SDK |

### 🚀 Quick Start

> Prerequisites: [Bun](https://bun.sh/) (`packageManager: bun@1.4.4`) and Node.js.

```bash
# Install workspace dependencies
bun install

# Run CLI / TUI in development mode
bun run dev

# Launch the Electron desktop app
bun run dev:desktop

# Start the web UI dev server
bun run dev:web

# Run workspace lint and type-checks
bun run check
```

---

<a id="top"></a>
<div align="center">

Лицензия / License: **[MIT](LICENSE)**

[⬆ Наверх / Back to top](#top)

</div>
