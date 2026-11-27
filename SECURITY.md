# Security Policy

## Scope & Threat Model

Home Cockpit is designed as a **local-first single-user workstation tool**:

- The HTTP server binds strictly to `127.0.0.1`.
- Mutating (`POST`) endpoints verify matching `Origin`/`Host` headers and a per-session `X-Cockpit-Token`.
- File previews, archive actions, and terminal/editor launches validate canonical path containment within configured workspace and repository roots.
- External binaries (`git`, `gh`, `glab`, editors, terminals, OS pickers) are executed directly without shell interpolation.

## Reporting a Vulnerability

If you discover a security vulnerability (such as path traversal, CSRF bypass, command injection, or unintended data exposure), please **do not** open a public issue with exploit details.

Instead, report it privately via [GitHub Security Advisories](https://github.com/xpelch/home-cockpit/security/advisories/new) on this repository with:

1. A clear description of the vulnerability and affected component/file.
2. Steps or a minimal proof of concept to reproduce.
3. Suggested remediation, if you have one.
