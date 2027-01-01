# The power workspace

bwSSH 0.4 is a complete SSH workspace. Everything here stays local and uses the open session that is already authenticated.

## Follow the terminal folder in SFTP

Turn this on in **Settings → Terminal → Follow the terminal folder in SFTP**. It is **off by default**.

When enabled, bwSSH sends a small prompt hook to new or active bash and zsh SSH sessions. The hook emits the standard OSC 7 working-directory sequence before every prompt. The terminal footer updates, and the SFTP browser follows when you `cd`:

```bash
cd /srv/northstar/releases
```

The file browser moves to `/srv/northstar/releases` too. Turn the setting off at any time; the SFTP pane stops following immediately.

Notes:

- It is designed for bash and zsh. A restricted appliance shell may ignore the hook.
- The hook is injected only into SSH sessions, never into local, serial or Telnet sessions.
- The hook changes the current shell session only. It does not edit `.bashrc` or `.zshrc`.
- If you prefer manual navigation, leave it off and use **Terminal here** from the SFTP pane.

## SSH port forwarding

Connect an SSH or SFTP session, open the session menu, and choose **Port forwarding**.

| Mode | What it does | Example |
| --- | --- | --- |
| Local | Opens a port on this PC and forwards it through SSH to a remote service. | `127.0.0.1:15432 → db.internal:5432` |
| Remote | Asks the SSH server to listen on a port and forward connections back to this PC. | remote `127.0.0.1:9000 → localhost:3000` |
| SOCKS5 | Runs a local SOCKS5 proxy for applications that support it. | `127.0.0.1:1080` |

Use port `0` to let the operating system pick a free local port. Active rules are listed in the same dialog and stop when the SSH session closes.

The server must allow the requested forwarding. A jump host or hardened server may reject remote forwarding; bwSSH reports the server's refusal instead of silently pretending the rule works.

## Import an OpenSSH config

Use **Import SSH config** on the Home screen or in the command palette. bwSSH reads `~/.ssh/config` and creates profiles for each concrete `Host` block:

- `HostName`, `User`, `Port` and the first `IdentityFile`
- `ProxyJump` if the jump host is another concrete host in the file
- Wildcard and negated host patterns are skipped

The jump host becomes a normal profile. Open it once so bwSSH can verify and pin its fingerprint before using it as a hop. ProxyJump is one hop deep in this release; nested hop chains are rejected with a clear message.

## Transfer queue

Downloads and uploads are queued instead of blocking the file browser.

- Select several files or folders and use **Queue download**.
- Folder downloads arrive as ZIP archives.
- Drag files onto an SSH tab, or use **Upload files / Upload a folder**.
- Open the queue from the transfer icon in the top bar.

The queue supports progress, pause/resume between items, retry, and replace-and-retry when an upload hits an existing file. Transfers continue while you work in another tab. The SFTP list refreshes automatically when a queued upload finishes.

If you drag a local file with the same name as a remote file, bwSSH asks before touching the server copy. Choose **Replace & upload** to overwrite it with the updated local version, or **Cancel** to leave the server copy alone. The same prompt appears for **Upload files** and **Upload a folder**. If a conflict is only discovered during the transfer, the queue shows a **Replace** action.

Large folder uploads show a single progress percentage for the whole job instead of one notification per file. The queue also shows the current file and total bytes.

Files inside a folder upload run concurrently (up to four at a time), while SFTP listing and metadata commands stay responsive in a separate control task. Replacing an existing folder uses the same transfer speed as a new one; bwSSH checks existing directories first rather than issuing a failing create for each one.

**Pause queue** now pauses the active upload at the next chunk, not only the next job. **Resume queue** continues from the same byte position. Use the **Cancel upload** button on the running job or the toast action to stop it; closing the transfer window or dismissing the toast does not stop an upload.

## Skip common folders when uploading

Before a folder upload starts, bwSSH scans it for files and folders that are usually installed, generated, or hold local secrets:

- `node_modules`, `bower_components`
- `.git`, `.svn`, `.hg`
- `vendor`, `target`, `dist`, `build`, `out`
- `.venv`, `venv`, `env`, `__pycache__`, `.pytest_cache`, `.mypy_cache`
- `.next`, `.nuxt`, `.cache`, `.gradle`, `.idea`, `.vscode`, `coverage` and similar
- `.env` and `.env.*` files (except `.env.example`, `.env.sample` and `.env.template`), plus `.DS_Store` and `Thumbs.db`

A checklist shows each detected item, its type, file count and size. Items are checked by default, meaning they will be skipped. Uncheck anything that must be uploaded, then choose:

- **Skip selected & upload** — leave the checked folders out.
- **Upload everything** — include the whole folder.
- **Cancel** — do not start the upload.

The exclusions apply to that job and are kept if the transfer is retried with **Replace**.

## SFTP details

The SFTP column header shows **Name**, **Size**, **Modified**, **Owner**, **Group** and **Access**.

- **Modified** is the server's last-modified time, with the time shown for files from the current year.
- **Owner** and **Group** come from the server. bwSSH resolves names from `/etc/passwd` and `/etc/group`; if the server does not expose them, it shows the numeric ID.
- **Access** is the Unix mode, for example `drwxr-xr-x` for a folder or `-rw-r--r--` for a file.

The side panel is wider for these columns. On a narrow window the column area scrolls horizontally while the header stays aligned.

## Resize the SFTP panel

When the SFTP pane is open beside a terminal, drag the divider between them to give either side more room.

- The width is remembered for the next session.
- Double-click the divider to reset the default split.
- Focus the divider and use the left/right arrow keys for keyboard resizing.
- The divider stops before the terminal becomes unusably narrow; the SFTP columns scroll horizontally when the panel is small.

## SFTP sorting

Click **Name**, **Size**, **Modified**, **Owner**, **Group** or **Access** in the SFTP column header to sort. Click the same column again to reverse the direction. Folders stay first, and the chosen column/direction is remembered across app restarts.

## The editor window

Double-click a text file in SFTP to open it in a dedicated **bwSSH Editor** window. The window is a normal movable desktop window, so the main workspace stays free for the terminal.

- Open several files across sessions; each gets a tab.
- Switch tabs without losing unsaved edits.
- A dirty dot marks unsaved tabs. Closing a dirty tab or the window asks before discarding.
- Ctrl+S saves the active file, and the SFTP browser refreshes when the save completes.

### What opens in which tab

| File type | Behaviour |
| --- | --- |
| Text and code (`txt`, `md`, `json`, `yaml`, `sh`, `py`, `rs`, `js`, `ts`, `css`, `html`, logs, configs, …) | Editable text tab with save, reload, conflict detection and line endings. |
| Images (`png`, `jpg`, `jpeg`, `gif`, `webp`, `bmp`, `svg`, `ico`, `avif`) | Preview-only image tab on a checkerboard. |
| PDF (`pdf`) | Preview-only PDF tab with page navigation and zoom, rendered locally by PDF.js. |
| Audio (`mp3`, `wav`, `ogg`, `m4a`, `aac`, `flac`, `opus`) | Preview-only audio player tab. |
| Video (`mp4`, `webm`, `ogv`, `m4v`, `mov`) | Preview-only video player tab. |
| Office documents, archives, installers, disk images, fonts and other binaries | A clear “no preview” tab explaining that the file must be downloaded and opened in its desktop app. |

Unknown extensions are treated as text and go through the same UTF-8/binary safety check as before. Binary files are refused instead of being shown as garbled text.

The preview limit is 32 MB per file. PDF previews never leave your PC.

## Copying remote paths

- Use the copy icon beside the SFTP breadcrumbs to copy the selected item's full path, or the current directory when nothing is selected.
- The SFTP **…** menu has **Copy current path** and, when items are selected, **Copy selected path**.
- Right-click a file and choose **Copy file path**, or a folder and choose **Copy folder path**.
- If several items are selected, the selection bar and menu copy one full path per line.
- Every copied path is wrapped as a quoted string, for example `"/root/leak-2026-10/package.json"`, ready for shell commands and scripts.
- The path is copied to the system clipboard and confirmed with a toast.

## Right-click menus

Right-clicking inside bwSSH never opens the webview's Back, Reload, Save as or Inspect menu. Each surface has its own actions:

| Right-click on | What you get |
| --- | --- |
| A connection in the sidebar | Connect, edit, favorite, copy address, close its sessions, delete |
| A session tab | Reconnect, copy address, open in a new window, close |
| A session header or body | Reconnect, copy details, duplicate, snippets, port forwarding, split, close |
| Anywhere in the SFTP pane | Upload files or a folder, new folder, refresh, filter, dot files, copy current path, terminal here |
| A file or folder row | Open/edit/preview, download, permissions, checksum, copy path, rename, delete |
| A text field or the remote editor | Undo, redo, cut, copy, paste, select all |
| Empty workspace | New connection, command palette, home, theme, settings, and **Lock now** when an app password is set |

Menus stay inside the window and close with **Escape**, scrolling or a click elsewhere.

## Connection banner

When an SSH session connects, bwSSH prints a compact banner into the terminal before the server's MOTD. It shows:

- the SSH target, for example `root@server`
- the authentication method (SSH key or password)
- direct SSH or jump-host routing
- encryption, SFTP browser, port forwarding and remote monitoring availability
- a short reminder that right-click pastes and `Ctrl+Shift+F` searches

The banner is local text in the terminal scrollback. It is never sent to the server and does not affect the shell prompt.

## Pasting long scripts

When the clipboard contains more than one line, bwSSH opens a **Paste preview** instead of inserting it immediately.

- Edit the text in the textarea before pasting.
- **Paste into terminal** inserts the block without pressing Enter.
- `Ctrl+Enter` / `Cmd+Enter` confirms from the editor; Escape or **Cancel** discards it.
- The header shows line and character counts, plus whether the shell has bracketed paste enabled.
- If bracketed paste is off, bwSSH warns that newlines may be treated as Enter. Modern bash and zsh enable it automatically.
- Single-line pastes go directly to the terminal without a dialog.

## Reconnecting

When an SSH session drops, the terminal shows `[Disconnected] Press R to reconnect.` Press **R** while the terminal is focused to reconnect. The usual **Reconnect** button in the session header still works too.

## Interface text size

**Settings → Appearance → Interface text size** scales menus, labels, buttons and settings from **90% to 140%**. The default is **115%**. Use the slider or the preset chips; changes apply immediately and are stored with the rest of your preferences.

This setting does not change the terminal font. Terminal typography stays in **Settings → Terminal**, so you can keep a dense shell while making the surrounding workspace easier to read.

## Session restore

**Settings → Appearance → Reopen sessions on launch** is **off by default**, so bwSSH always opens on Home. If you enable it, bwSSH remembers SSH, SFTP, local, WSL, Telnet and serial tabs and reconnects them on the next launch. External RDP, VNC, browser and folder windows are never reopened automatically.

If a restored session needs a password, the normal credential prompt appears; nothing is stored unless you choose to remember it.

## App password

**Settings → Security → Software password** requires a password before the workspace is shown on the next launch.

- Minimum 12 characters.
- At least three of: lowercase, uppercase, numbers and symbols.
- Argon2id with a per-install random salt. Only a one-way verifier is stored in the local database; the password itself is never stored.
- The current password is required to change or remove it.
- There is no recovery if the password is forgotten.

The lock screen is shown before the workspace. Home is the first screen after unlocking unless session restore has been enabled.

## Snippets and broadcast input

Open **Snippets** from a session menu or manage the library in **Settings → Terminal**.

- Name a command, optionally add Enter after it, and run it from any terminal.
- The defaults include disk, memory and listening-port checks.
- Snippets are stored locally with the rest of your preferences.
- Use the radio button in the top bar, or the Terminal setting, to broadcast every keystroke to all connected terminal tabs. The active terminal shows a visible “Broadcasting” badge.

Broadcast is for deliberate multi-host work. Turn it off before typing anything host-specific.

## Split screen and detached windows

From a session menu:

- **Split screen** shows another open tab, or a duplicate of the current session, beside or below the current one.
- **Move to new window** moves the session into its own bwSSH window. The window shares the same backend, so the terminal keeps running. Close it when finished; its SSH session closes with it.

Splits and detached windows stay inside this PC. Closing a detached window does not close other tabs.

## Deleting folders quickly

When you delete a folder from an SSH session, bwSSH sends one safely quoted remote command through a separate SSH exec channel:

```bash
rm -rf -- '/path/to/folder'
```

This removes a large tree in one operation instead of walking and deleting each entry over SFTP. If the server does not allow command execution or does not have `rm`, bwSSH falls back to recursive SFTP deletion. The confirmation dialog still appears first.

## Permissions and checksums

In the SFTP browser, right-click a file:

- **Permissions…** sets Unix octal permissions (`600`, `644`, `755`, and so on). File-type bits are preserved.
- **SHA-256 checksum** hashes the remote file on demand. Choose a local file to compare and bwSSH marks the pair as identical or different.

The server account must be allowed to change permissions. A read-only SFTP account receives the server's permission error.
