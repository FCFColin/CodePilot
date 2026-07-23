# Changelog

All notable changes to CodePilot CLI are documented here.
Format based on [Keep a Changelog](https://keepachangelog.com/), adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed
- codebase-deep-slim-v4: systematic dead code removal, duplication merging, documentation cleanup (~15,000 LOC reduction)

## [0.1.0] - 2026-07-01
### Added
- Initial TypeScript implementation with Effect-TS 3.21, Drizzle ORM 0.45, OpenTUI 0.4, SolidJS 1.9
- 11-package monorepo: cli, core, db, desktop, llm, mcp, security, server, shared, tool, tui
- V2 SessionRunner as sole production path
- Catppuccin Mocha themed TUI with mouse selection and OSC52 clipboard
- Electron desktop app with 18-language i18n
