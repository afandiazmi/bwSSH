# Security policy

## Reporting a vulnerability

Please report security issues privately through GitHub Security Advisories:

https://github.com/afandiazmi/bwSSH/security/advisories/new

Do not open a public issue for a vulnerability. Include:

- affected version and platform
- steps to reproduce
- impact (what an attacker could read, change or execute)
- any proof-of-concept or logs, with secrets removed

You can expect an acknowledgement within a few days. Fixes are released as a patch version with a note in the release notes, and reporters are credited unless they prefer to stay anonymous.

## Scope

In scope:

- credential handling, OS vault storage and app-lock verification
- SSH host-key verification and known-hosts storage
- SFTP path handling, upload planning and archive extraction
- terminal escape-sequence handling and clipboard behaviour
- the local MCP bridge (token checks, bind address, command permissions)
- privilege or trust boundary issues in Tauri commands and capabilities

Out of scope:

- issues that require a compromised local machine or an already-unlocked session
- vulnerabilities in remote servers or third-party SSH/SFTP servers
- the behaviour of external viewers launched by bwSSH (RDP, VNC, browser, file manager)
- social engineering and denial of service against your own network

## Design notes

- Profiles never store passwords or passphrases; only boolean "has secret" flags are saved.
- Secrets live in the operating system vault (Windows Credential Manager, macOS Keychain, Linux Secret Service).
- The optional software password stores only an Argon2id verifier. There is no recovery if it is forgotten.
- SSH host keys use trust-on-first-use; a changed key blocks the connection until reviewed.
- The MCP bridge binds to `127.0.0.1` and requires a locally generated bearer token. Control tools are off by default.
- No telemetry and no cloud sync.
