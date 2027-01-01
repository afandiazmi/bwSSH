# Contributing to bwSSH

Thanks for taking the time to help. Bug reports, fixes, new protocol work, UI polish and documentation improvements are all welcome.

## Good first steps

- Look for issues labelled `good first issue` or `help wanted`.
- Comment on the issue before starting so nobody duplicates the work.
- Small, focused pull requests are easier to review and land faster than large rewrites.

## Development setup

Prerequisites:

- Rust 1.90 or newer
- Node.js 22 or newer
- Platform webview dependencies:
  - **Windows:** MSVC build tools and WebView2 (included with current Windows)
  - **macOS:** Xcode Command Line Tools
  - **Linux (Debian/Ubuntu):** `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libudev-dev patchelf build-essential`

Clone and run:

```powershell
npm install
npm run tauri dev
```

The dev server runs on `http://127.0.0.1:1420` and the Tauri window loads it.

## Tests and checks

Run these before opening a pull request:

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --manifest-path src-tauri/Cargo.toml
npm run build
```

The Rust tests cover Telnet negotiation, SFTP path safety, upload planning, folder ZIP creation, remote stats parsing, OpenSSH config parsing, key generation, app-lock hashing and RDP value sanitising. New behaviour in those areas should come with a test.

## Code style

- **Rust owns connections and secrets.** Network protocols, credentials and file access live in `src-tauri/src`. The webview receives terminal bytes and metadata, never passwords.
- Keep new Tauri commands typed in `src-tauri/src/commands.rs` and mirrored in `src/lib/api.ts` with a browser-preview fallback where one exists.
- Format Rust with `cargo fmt`. Keep functions focused; prefer small helpers over long match arms.
- Frontend is TypeScript + React. Match the existing component patterns and CSS classes in `src/styles.css`; avoid new global styles when a scoped class will do.
- Do not add telemetry, cloud sync, remote assets or analytics.
- No third-party branding references in code, docs or screenshots.
- Keep user-facing strings clear and direct.

## Pull requests

1. Fork the repository and create a branch from `main`:
   ```powershell
   git checkout -b fix/sftp-refresh
   ```
2. Make the change, add tests where it makes sense, and run the checks above.
3. Write a commit message that says what changed and why, for example:
   `fix(sftp): refresh the listing after a queued upload completes`
4. Open the pull request against `main`. Describe the problem, the approach, and how you tested it. Include screenshots for UI changes.
5. Link the issue it fixes, if any (`Fixes #12`).

A maintainer will review as soon as possible. Review comments are about the code, not the person.

## Reporting bugs and requesting features

Use the issue templates. For bugs, include:

- bwSSH version and operating system
- protocol involved (SSH, SFTP, Telnet, serial, local, WSL, RDP, VNC)
- steps to reproduce, expected result and actual result
- logs or screenshots if available — remove passwords, hostnames and keys first

For security issues, do **not** open a public issue. Follow [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
