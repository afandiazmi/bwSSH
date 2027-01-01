# bwSSH

**Every connection. One calm workspace.**

[![Release](https://github.com/afandiazmi/bwSSH/actions/workflows/release.yml/badge.svg)](https://github.com/afandiazmi/bwSSH/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/afandiazmi/bwSSH)](https://github.com/afandiazmi/bwSSH/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)](#download)

bwSSH (BitWise SSH) is a desktop multi-protocol workspace by [BitWise Technology Solutions](https://bitwise.edu.my). It brings SSH, SFTP, Telnet, serial consoles, local/WSL shells and remote desktops into one focused window — with native file drag-and-drop, a proper terminal, and credentials kept in the operating system vault.

Built with a **Rust + Tauri** core and a React/xterm.js interface.

![bwSSH workspace](docs/screenshots/welcome.png)

![SSH connection banner](docs/screenshots/connection-banner.png)

![Interface text size in Appearance settings](docs/screenshots/appearance.png)

## Download

Prebuilt installers are attached to [GitHub Releases](https://github.com/afandiazmi/bwSSH/releases):

- **Windows:** `.msi` installer or `.exe` setup (x64)
- **macOS:** `.dmg` for Apple Silicon and Intel
- **Linux:** `.deb`, `.rpm` and `.AppImage` (x64)

Builds are produced automatically by GitHub Actions whenever a version tag such as `v0.4.14` is pushed. macOS builds are not notarised, so the first launch needs right-click → Open.

## What works

| Capability | Status |
| --- | --- |
| SSH terminal | Native (russh) |
| SFTP browser + transfers | Native |
| SSH port forwarding | Native local, remote and SOCKS5 rules |
| OpenSSH config import | Native, including one-hop ProxyJump |
| Telnet | Native with IAC negotiation and window resize |
| Serial console | Native (all COM settings) |
| Local shell | Native (PowerShell 7 / Windows PowerShell / cmd) |
| WSL | Native via `wsl.exe` |
| RDP | Opens Microsoft Remote Desktop |
| VNC | Opens the installed TigerVNC / RealVNC / UltraVNC viewer |
| Browser profile | Opens the default browser |
| Local folder profile | Opens Windows File Explorer |
| FTP, Mosh, Rsh, XDMCP, S3 | On the roadmap (visible but disabled in the connection picker) |

The support level is always shown in the interface. We do not present an external bridge as if it were a native embedded protocol.

### Core workflows

- **Session catalog** with folders, favourites, search and recent connections.
- **Multi-tab workspace** with live status and per-protocol icons.
- **Quick connect** using `user@host`, `host:port`, `ssh://…` or a URL.
- **SSH host-key verification** on first connection and a loud warning if a trusted key changes.
- **Credential vault** backed by Windows Credential Manager (Keychain / Secret Service on other platforms).
- **Private keys** in OpenSSH and PuTTY `.ppk` format, including encrypted keys and saved passphrases.
- **SSH key generator** for Ed25519, RSA and ECDSA keys, with optional passphrase encryption.
- **Integrated SFTP pane** with breadcrumbs, dotfile toggle, upload, download, rename, recursive delete, folder creation, filtering, persistent column sorting, and columns for modified time, owner, group and Unix access mode.
- **Safe replacement on upload**: dropping a file that already exists asks before overwriting, so an updated local copy can replace the remote one in one step.
- **Copy paths** for the current folder or any selected file/folder, with the full remote path placed on the system clipboard.
- **Context menus that fit the surface:** right-click a connection, session, tab, SFTP pane or text field for actions that belong there, and never the browser's own menu.
- **Resizable SFTP panel:** drag the divider between the terminal and files to give either side more room; double-click resets it.
- **Background transfer queue** for multi-file uploads and downloads, with pause, retry and replace-on-conflict. The browser refreshes automatically when a queued upload finishes.
- **Smart folder uploads:** bwSSH detects `node_modules`, `.git`, build output, `.env` files and other generated or secret-bearing items, lets you skip them, and shows one overall progress percentage for the whole folder.
- **Fast folder uploads:** up to four files upload concurrently while SFTP browsing stays responsive, so large uploads no longer block folder listings.
- **Real transfer control:** pause resumes from the same byte, and cancel stops the active upload instead of only removing it from the list.
- **Fast recursive delete** on SSH sessions using a safely quoted `rm -rf --`, with SFTP fallback.
- **Separate multi-tab editor window** for remote text files. Open several files, switch tabs, and type in the terminal while the editor stays open.
- **Preview-only tabs** for images (PNG, JPEG, GIF, WebP, SVG and more), PDF documents, audio and video. Binary files never open in the text editor, and unsupported formats such as Office documents and archives get a clear explanation.
- **Unix permissions and SHA-256 checksums** from the SFTP context menu.
- **SSH port forwarding** with local, remote and SOCKS5 rules managed per session.
- **OpenSSH config import** with `IdentityFile` and one-hop `ProxyJump` support. Jump hosts must be opened once so their fingerprints can be pinned.
- **Follow the terminal folder in SFTP**: opt-in, off by default, using an OSC 7 prompt hook in bash/zsh.
- **Remote monitoring footer** for SSH: hostname, CPU, RAM, disk, upload/download rates, uptime and signed-in users.
- **Open terminal here** from the current SFTP folder, with the current path kept in the terminal footer.
- **Session restore**, off by default. bwSSH starts on Home; enable reopen-on-launch if you prefer your previous terminal tabs to return.
- **Optional software password** at launch. The password is verified with Argon2id and only a one-way verifier is stored locally.
- **Press R to reconnect** a disconnected terminal without leaving the keyboard.
- **Split screen** and **move to new window** for parallel work.
- **Snippets and broadcast input** for repeatable commands and deliberate multi-host typing.
- **Drag & drop** files from Explorer onto any SSH tab to upload into the current remote folder.
- **Terminal clipboard that behaves like a terminal**: selected text is copied automatically and a right-click pastes.
- **Editable multi-line paste preview** with a confirm step, so long scripts arrive as one block without an accidental Enter.
- **A clear connection banner** on every SSH session with the target, authentication, encryption and available bwSSH features.
- **AI access via MCP**: a local, token-protected MCP bridge lets any MCP-capable AI client inspect open sessions read-only, or optionally control terminals and remote files. See [docs/MCP.md](docs/MCP.md).
- **Terminal design studio** with six themes, font, size, line height, cursor, scrollback and clipboard preferences.
- **Command palette** (`Ctrl+Shift+P`) for sessions, tabs and app actions.
- **Light and dark** interface themes.
- **Secure-by-design details**: no telemetry, no cloud sync, no remote assets, credentials never written to the profile database.

The deep dive for all of the above is in [docs/POWER_WORKSPACE.md](docs/POWER_WORKSPACE.md).

![Terminal, remote monitoring and integrated files](docs/screenshots/terminal-and-files.png)

![Remote text editor](docs/screenshots/remote-editor.png)

![Image and PDF previews in the editor window](docs/screenshots/file-preview.png)

![SSH port forwarding](docs/screenshots/tunnels.png)

![Background transfer queue](docs/screenshots/transfer-queue.png)

![Split screen](docs/screenshots/split.png)

![AI access over MCP](docs/screenshots/ai-access.png)

![Optional app password lock screen](docs/screenshots/lock-screen.png)

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Command palette | `Ctrl+Shift+P` |
| New connection | `Ctrl+Shift+N` |
| Close active tab | `Ctrl+Shift+W` |
| Find in terminal | `Ctrl+F` |
| Copy / paste in terminal | `Ctrl+Shift+C` / `Ctrl+Shift+V`, or select to copy / right-click to paste |
| Reconnect a disconnected terminal | `R` |
| Next/previous match | `Enter` / `Shift+Enter` in find bar |
| Save in the remote editor | `Ctrl+S` |

Terminal-critical keys such as `Ctrl+C`, `Ctrl+W` and `Ctrl+N` are left to the remote shell. That is why the app shortcuts use `Ctrl+Shift`.

## Run it

Prerequisites: Rust 1.90+, Node.js 22+, and the platform webview toolchain. On Windows that is the MSVC toolchain and WebView2 (included with current Windows). On macOS install Xcode Command Line Tools. On Debian/Ubuntu install `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libxdo-dev`, `libudev-dev` and `patchelf`.

```powershell
npm install
npm run tauri dev
```

Production build:

```powershell
npm run build
npm run tauri build
```

The current Windows build outputs:

- `src-tauri/target/release/bwssh.exe`
- `src-tauri/target/release/bundle/msi/bwSSH_0.4.14_x64_en-US.msi`
- `src-tauri/target/release/bundle/nsis/bwSSH_0.4.14_x64-setup.exe`

The Rust test suite covers Telnet negotiation, SFTP filename safety, folder ZIP creation, remote stats parsing, terminal capture, OpenSSH config parsing, key generation and RDP hand-off sanitisation:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml
```

## Architecture

```text
src/                         React interface
  components/                Workspace, terminal, files, dialogs
  store/                     Session state, preferences, notifications
  lib/api.ts                 Typed Tauri command bridge (+ browser preview)
  lib/sessionBus.ts          Lossless event buffering between Rust and xterm
src-tauri/src/
  commands.rs                Tauri command surface
  ssh.rs                     russh client, jump hosts, host keys, auth, PTY + stats
  sftp.rs                    SftpSession worker, editor, checksums and transfer pipeline
  tunnels.rs                 Local, remote and SOCKS5 forwarding manager
  local.rs                   ConPTY / portable PTY sessions
  telnet.rs                  Telnet option negotiation
  serial.rs                  Serial port sessions
  external.rs                RDP / VNC / browser / folder bridges
  keys.rs                    OpenSSH key generation
  mcp.rs                     Local MCP Streamable HTTP bridge
  secrets.rs                 OS credential vault
  db.rs                      SQLite profiles and known hosts
  state.rs                   Session registry, output capture and typed events
```

The Rust side owns every network connection and every credential. The webview receives terminal bytes as base64 and renders them with xterm.js; it never receives a password.

### Data locations

- SQLite profiles and pinned host keys: `%APPDATA%\com.bitwise.bwssh\bwssh.db`
- Credentials: Windows Credential Manager under the service `bwSSH by BitWise`
- Preferences: the app's local webview storage
- RDP hand-off files: `%APPDATA%\bwSSH\rdp`

## Security model

- Profiles are stored without passwords or passphrases. Only boolean “has secret” flags are persisted.
- Connection secrets are read from the operating system vault at connection time.
- The optional software password stores only an Argon2id verifier in the local database; the password itself is never stored. There is no recovery if it is forgotten.
- SSH host keys use trust-on-first-use with explicit confirmation. A changed key blocks the connection until the user reviews the old and new SHA256 fingerprints.
- RSA, ECDSA and Ed25519 host keys are supported through russh.
- Local shell, serial and Telnet are labelled unencrypted. RDP/VNC/browser sessions are labelled as external apps.
- File transfers stay on the existing encrypted SSH transport for SSH/SFTP sessions.
- The webview runs under a restrictive Content Security Policy: no remote scripts, frames or connections.
- The app has no telemetry and makes no background network requests.

### Current limitations

- No X11 forwarding or embedded X server.
- No SSH agent forwarding yet. PuTTY Pageant integration is planned.
- Follow-the-terminal-folder uses an injected OSC 7 hook and is intended for bash and zsh. Restricted appliance shells may ignore it; it is off by default.
- ProxyJump supports one hop. Nested jump chains are rejected.
- Remote forwarding depends on server policy; hardened servers may refuse it.
- Remote monitoring currently targets Linux `/proc`-style hosts. A restricted shell shows "Monitoring unavailable".
- The built-in editor handles UTF-8 text up to 5 MB; it has no syntax highlighting yet.
- RDP and VNC are handed to system applications; they are not embedded.
- FTP, Mosh, Rsh, XDMCP and S3 are not implemented yet.

## Design

The visual language is derived from the BitWise owl mark: deep iris, soft lilac, warm paper and a green “connection is healthy” accent. Interface copy is deliberately plain. Every destructive action says what will happen, and every protocol explains where it runs.

## Release notes — 0.4.14

- **Fixed “The server took too long to list this folder” during uploads.** Uploads and downloads now run in their own SFTP tasks while the control worker keeps handling listings, so browsing and refreshing the SFTP pane no longer waits behind a large upload.
- **Faster folder uploads.** Up to four files are uploaded concurrently instead of one at a time, which hides round-trip latency for folders with many small files. Large files use 256 KiB local reads.
- **Replace is not slower.** Overwriting uses the same transfer path as a new file; when replacing an existing folder, bwSSH now checks whether each directory already exists first instead of trying and failing a create call.
- Progress remains overall for the folder, with cancel and pause still active during concurrent uploads.

## Release notes — 0.4.13

- **Multi-line paste now opens an editable preview.** Pasting two or more lines shows a **Paste preview** dialog with the full text in a textarea. Edit it, then choose **Paste into terminal**.
- Confirming inserts the text **without pressing Enter**. With bracketed paste enabled by the shell, the whole block lands at the prompt ready to review and run.
- The dialog shows line/character counts and whether the shell has bracketed paste enabled. If it is off, bwSSH warns that newlines may execute immediately.
- Single-line paste still goes straight into the terminal without a dialog.
- Right-click paste, `Ctrl+Shift+V` and normal `Ctrl+V`/`Shift+Insert` all use the preview path.

## Release notes — 0.4.12

- **Long scripts paste correctly now.** Terminal paste uses xterm's native paste pipeline, which normalizes Windows `CRLF` line endings and honours the shell's bracketed-paste mode. A multi-line script arrives as one block instead of one line at a time with blank prompts; press Enter to run it.
- Right-click paste and `Ctrl+Shift+V` both use the same corrected path.
- This also prevents the extra blank commands that appeared when pasting `\r\n` text into bash.

## Release notes — 0.4.11

- **The “Cancel upload” action disappears when an upload finishes.** Completed transfer toasts now clear the cancel action, so they auto-dismiss normally instead of staying on screen with a stale cancel button.
- Error transfer toasts also clear the progress bar and cancel action.

## Release notes — 0.4.10

- **Fixed skipped folders and files still being uploaded.** The skip selection was carried by the queue but dropped from the final `sftp_upload` request; it is now passed to the backend. Checked `node_modules`, `dist`, `.env` and other items are actually excluded.
- **`.env` files are now detected as skip candidates**, not just folders. `.env`, `.env.local` and similar secrets appear in the checklist; `.env.example`, `.env.sample` and `.env.template` are left alone.
- **Pause and cancel now stop the active upload.** Pause takes effect at the next chunk, resume continues from the same byte, and **Cancel upload** aborts it from the queue or the progress toast.
- **Fixed false delete errors.** Fast `rm -rf` now confirms success with a marker before returning; an already-deleted path is treated as success instead of a failed SFTP inspection.

## Release notes — 0.4.9

- **`.env` files are now offered in the upload skip checklist.** The scan now covers individual secret-bearing files as well as folders; `.env`, `.env.local`, `.env.production`, `.DS_Store` and `Thumbs.db` appear as items you can skip or include. `.env.example`, `.env.sample` and `.env.template` are not flagged.
- **Pause and cancel now actually stop an upload.** Pause takes effect at the next chunk and resumes from the same place. Running uploads have a **Cancel upload** button in the queue and a **Cancel upload** action on the progress toast. Closing the transfer window or dismissing the toast no longer looks like a cancel but leaves the upload running.
- **Fixed the false “File action failed” after a successful delete.** The fast `rm -rf` path now confirms completion with a remote marker before reporting success, so it no longer falls back to SFTP and tries to inspect a file that was already deleted.
- **The upload skip checklist now labels files and folders separately.**
- **Fixed skipped items still being uploaded.** The selected skip list is now passed through the queue to the backend; previously the queue carried it but the final upload call dropped it, so everything was copied.

## Release notes — 0.4.8

- **Folder uploads now ask before including common generated folders.** A checklist detects `node_modules`, `.git`, `vendor`, `target`, `dist`, `build`, Python virtual environments and other usual suspects, with file counts and sizes. Checked folders are skipped by default; **Upload everything** includes them.
- **One progress percentage for the whole folder upload.** A large folder no longer produces one notification per file. The toast and transfer queue show a single job with overall bytes and percentage, plus the current file in the queue.
- **Faster folder deletion.** On SSH sessions bwSSH now uses a safely quoted `rm -rf --` through an SSH exec channel, falling back to recursive SFTP deletion if the command is unavailable. Large folders delete in one remote operation instead of many round trips.
- Upload exclusions are carried through retries and the queue's replace action.

## Release notes — 0.4.7

- **A bwSSH connection banner now appears when an SSH session opens**, before the server's MOTD. It shows the session target, authentication method, encryption, SFTP browser, port forwarding and remote monitoring.
- **Removed the legacy recent-host importer** and every related prompt, command-palette action and document. The only import that remains is **Import ~/.ssh/config**.
- The banner is printed by bwSSH and stays in terminal scrollback; it does not send anything to the server.

## Release notes — 0.4.6

- Removed the pale 1px separator lines that appeared around the resizable SFTP divider in the light theme. The dark terminal now meets the SFTP panel cleanly.
- The terminal scrollbar now uses a dark track with a soft light thumb, so it no longer shows a white vertical band beside the terminal.
- The resize grip is subtler when idle and highlights in the brand colour on hover or while dragging.

## Release notes — 0.4.5

- **The SFTP side panel is now resizable.** Drag the divider between the terminal and SFTP to choose how much space each side gets. The width is remembered across sessions.
- Double-click the divider to reset it to the default width, or focus it and use the left/right arrow keys.
- Dragging is clamped so the terminal never collapses completely, and the SFTP columns scroll horizontally when the panel is narrow.
- Fixed the SFTP side panel being stuck at a fixed width.

## Release notes — 0.4.4

- **Uploads now replace updated files after confirmation.** Dropping a local `ABC` onto a folder that already contains `ABC` opens a clear replacement prompt; **Replace & upload** overwrites the server copy with your updated local version. The same check applies to the Upload and Upload folder buttons. The transfer queue's **Replace** action remains available for conflicts the browser cannot see in advance.
- **SFTP columns now show Modified, Owner, Group and Access** in both the side panel and the full SFTP view. Modified is sortable and shows the time for files from the current year; Owner and Group fall back to numeric IDs when the server does not expose names; Access shows the Unix mode such as `drwxr-xr-x`.
- SFTP header columns are clickable for sorting by modified time, owner, group or access.
- The SFTP side panel is wider so the new columns stay readable, with horizontal scrolling on narrow windows.

## Release notes — 0.4.3

- **Right-click now shows only bwSSH actions**, never the webview's Back, Reload, Save as or Inspect menu.
- **Connection menu:** connect, edit, favorite, copy address, close open sessions and delete.
- **Session menu:** reconnect, copy details, duplicate, snippets, port forwarding, split screen and close.
- **Tab menu:** reconnect, copy address, open in a new window and close.
- **SFTP menu:** upload files or a folder, new folder, refresh, filter, dot files, copy current path and open a terminal here.
- **Text fields:** undo, redo, cut, copy, paste and select all. Password fields hide cut and copy.
- The workspace background offers new connection, command palette, home, theme, settings and **Lock now** when an app password is enabled.
- Menus stay inside the window and close with Escape, scrolling or a click elsewhere.

## Release notes — 0.4.2

- Fixed password and confirmation fields sitting at different heights in two-column forms. The app-password form now aligns both inputs and labels exactly.
- The same alignment fix applies to other two-column fields throughout bwSSH.

## Release notes — 0.4.1

- **Copied paths are now quoted strings**, for example `"/root/leak-2026-10/package.json"`, ready to paste into terminal commands or scripts.
- Multiple selected paths are copied one quoted path per line.

## Release notes — 0.4.0

- **bwSSH now starts on Home.** Session restore is off by default, so a previous tab never opens unless you explicitly enable **Reopen sessions on launch**.
- **Optional software password** in **Settings → Security**. On the next launch a lock screen protects the workspace; passwords are checked with Argon2id and only a one-way verifier is stored locally. A 12-character minimum and mixed character classes are required.
- **Higher-contrast secondary text** in both light and dark themes, so captions and descriptions stay readable for older eyes.
- **Copy selected path:** selecting a file or folder makes the path-bar copy button copy its full remote path (for example `/root/leak-2026-10/abc.txt`). The SFTP menu and selection bar also offer **Copy selected path**; multi-selection copies one path per line.
- Improved Settings modal focus handling and scroll stability.

## Release notes — 0.3.5

- **Copy current path** button beside the SFTP breadcrumbs, plus **Copy current path** in the SFTP menu.
- **Copy file path** and **Copy folder path** for the selected item, with the exact remote path copied and shown in a confirmation toast.
- Path copy actions use the operating-system clipboard, so they work with Windows, terminal paste and other apps.

## Release notes — 0.3.4

- **Settings now uses one fixed modal size for every tab** from Appearance through About. The navigation stays put and only the content pane scrolls.
- **Fixed the Terminal settings scroll jump.** Re-rendering no longer steals focus or resets the scroll position while changing terminal options.
- Terminal preview and live terminal padding now follow the same fit calculation, avoiding clipped final rows.

## Release notes — 0.3.3

- **File preview tabs** in the editor window: images, PDF documents (with page navigation and zoom), audio and video render in-app as preview-only tabs.
- **File-type classification** across the SFTP browser: text/code opens in the editor, images/PDF/media preview, and Office documents, archives, installers, fonts and other binaries show a clear "no preview" tab with a download hint.
- PDF rendering runs locally through PDF.js; nothing is uploaded to a service.
- The SFTP file menu now says **Edit file**, **Preview image/PDF/audio/video**, or **File details** according to the file type.
- Preview size limit is 32 MB per file.

## Release notes — 0.3.2

- **The remote editor is now a separate, movable window** with tabs for multiple open files. Switch between files, keep editing while using the terminal, and get an unsaved-changes prompt when closing a tab or the window.
- **SFTP column sorting** by Name, Size or Modified. The chosen column and direction are remembered on the next launch.
- **Automatic SFTP refresh after a queued upload completes**, and after saving from the editor window.
- **Press R** in a disconnected or closed terminal to reconnect.
- Fixed the terminal's final row being clipped at the bottom of the viewport.
- Interface text size from 0.3.1 remains available in Appearance.

## Release notes — 0.3.1

- **Interface text size** in **Settings → Appearance**: a live 90–140% slider with presets, so menus, labels and settings can be made larger without changing the terminal font. The new default is 115%.
- Sidebar width now grows gently with interface text size so primary controls stay readable at larger settings.

## Release notes — 0.3.0

- **SSH port forwarding** with local, remote and SOCKS5 rules, a per-session manager, and clear server-refusal errors.
- **OpenSSH config import**, including identity files and one-hop ProxyJump. Jump hosts must be opened once so their fingerprints can be pinned.
- **Background transfer queue** for multi-file uploads and downloads: progress, pause/resume between items, retry, and replace-on-conflict.
- **Session restore** for SSH, SFTP, local, WSL, Telnet and serial tabs, with a setting to turn it off.
- **Follow the terminal folder** in the SFTP pane. Opt-in and off by default; uses an OSC 7 prompt hook in bash/zsh.
- **Snippets** with an editable command library, plus **broadcast input** across every connected terminal.
- **Split screen** and **move a session to its own window**.
- **Unix permissions** and **SHA-256 checksums** in the SFTP context menu.
- Kept the 0.2 monitoring footer, in-place editor, folder ZIP downloads, MCP bridge, key generator, clipboard behaviour and fixed home workspace.
- OS-vault credentials, SSH host-key pinning, PuTTY `.ppk` and OpenSSH keys.
- Light/dark interface and a strict webview CSP.

## Release notes — 0.2.0

- **Remote monitoring footer** for SSH sessions: hostname, CPU, RAM, storage, upload/download rates, uptime and current users.
- **In-place remote file editor** with UTF-8/binary detection, Ctrl+S, optimistic conflict detection and reload/overwrite choices.
- **Folder downloads are ZIP archives**; files download individually only when you choose Download.
- **Terminal here** from the current SFTP path, plus current-path context in the terminal footer.
- **Terminal-native clipboard**: select to copy (on by default), right-click to paste.
- **AI access via MCP** with a local token-protected streamable HTTP bridge, read-only by default and explicit control opt-in.
- **SSH key generator** for Ed25519, RSA 3072 and ECDSA P-256 with optional passphrase encryption.
- **Fixed the home workspace hit-box**: the empty tab stack was intercepting clicks.
- OS-vault credentials, SSH host-key pinning, PuTTY `.ppk` and OpenSSH keys.
- Tabbed xterm terminal, six themes, live typography controls, terminal search.
- Integrated SFTP browser with safe overwrite confirmation, recursive delete, folder ZIP download and OS file drag-and-drop.
- Light/dark interface and a strict webview CSP.

## Credits

- Product and brand: BitWise Technology Solutions
- Terminal: [xterm.js](https://xtermjs.org/)
- PDF preview: [PDF.js](https://mozilla.github.io/pdf.js/)
- SSH/SFTP: [russh](https://github.com/warp-tech/russh) and [russh-sftp](https://github.com/AspectUnk/russh-sftp)
- Desktop shell: [Tauri](https://tauri.app/)
- Interface: React and Lucide icons

See [docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md) for license details.

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, test commands, code style and the pull request process. Look for issues labelled `good first issue` if you want a small place to start.

For security issues, report privately through [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

bwSSH is released under the [MIT License](LICENSE).

© 2026 BitWise Technology Solutions.
