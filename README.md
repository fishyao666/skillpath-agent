# SkillPath

Adaptive learning and knowledge assessment agent.

## Project Overview

SkillPath is a browser-based learning prototype that schedules practice from learner progress and estimates topic mastery. It includes a static client and an optional Node.js service for model-backed assistance and retrieval. The single-file HTML build is a distributable demo; maintained source is split across `src/`, `server/`, and `assets/`.

## Core Features

- Topic planning and adaptive review scheduling.
- Bayesian Knowledge Tracing (BKT) mastery estimates.
- Learner progress metrics and local data handling (repetition measured from real
  verification attempts; duplicate task submissions rejected to prevent gaming).
- Optional provider-backed AI and retrieval service with citation grounding
  (hallucinated `[n]` markers and undeclared sources are filtered out).
- Hardened iframe sandbox: random challenge token and origin/source checks.
- Standalone HTML build workflow.

## Tech Stack

Vanilla JavaScript, HTML, CSS, Node.js server modules, and browser storage. The core client has no package manifest; the optional service uses Node.js built-ins.

## System Architecture

The browser client (`src/`) manages learning sessions, planning, metrics, and BKT updates. `server/` provides optional provider and retrieval endpoints. `tools/build-standalone.js` assembles the standalone HTML artifact. AI access is optional and configured on the server.

## Project Structure

```text
assets/       Shared styles
docs/         Design and AI integration notes
server/       Optional Node.js API, provider, and retrieval modules
src/          Learning engine, planner, BKT, metrics, and UI logic
tests/        Node smoke and regression checks
tools/        Standalone build utility
index.html    Main browser application
```

## Installation

Use a current Node.js LTS release. No third-party packages are required for the static client and built-in smoke checks.

```sh
node --version
node tests/run.js
node tests/server-smoke.js
```

## Configuration

Copy `.env.example` to `.env.local` for optional server configuration. Never commit `.env.local`. Provider credentials belong only in local environment variables.

## Quick Start

Open `index.html` in a modern browser for the client prototype. To run the optional service:

```sh
node server/index.js
```

## API Documentation

The optional service exposes provider and retrieval functionality. Its implementation is in `server/index.js`, `server/provider.js`, and `server/rag.js`; see `docs/03-AI服务接入说明.md` for current routes and configuration. The browser application can be used without this service.

## Testing

Run `node tests/run.js` and `node tests/server-smoke.js`. `tests/browser-smoke.js` is an additional browser-oriented check and may require its documented browser tooling. No pytest suite is present.

## Limitations

This is a prototype, not a validated educational assessment product. Mastery estimates and review schedules are algorithmic estimates; effectiveness has not been established through controlled learner studies. Provider-backed features require a configured compatible service. Review authentication and deployment hardening before exposing the optional server publicly.
