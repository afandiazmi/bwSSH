import { invoke } from '@tauri-apps/api/core'
import type {
  AppInfo,
  AppLockStatus,
  ConnectOptions,
  DirectoryListing,
  FileEntry,
  GenerateKeyRequest,
  GeneratedKey,
  ImportSummary,
  KnownHost,
  LocalChecksum,
  McpStatus,
  Profile,
  ProfileInput,
  ProfileOptions,
  RemoteChecksum,
  RemoteFileContent,
  RemoteFilePreview,
  RemoteFileWriteResult,
  SerialPortInfo,
  SessionDescriptor,
  TunnelInfo,
  TunnelSpec,
  UploadInspection,
  WslDistro,
} from '../types'
import { defaultOptions } from './utils'

export const isDesktop =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export interface ApiErrorShape {
  code?: string
  message: string
  hostKey?: unknown
}

export function normalizeError(error: unknown): ApiErrorShape {
  if (error && typeof error === 'object') {
    const value = error as Record<string, unknown>
    if (typeof value.message === 'string') {
      return {
        code: typeof value.code === 'string' ? value.code : 'ERROR',
        message: value.message,
        hostKey: value.hostKey,
      }
    }
  }
  if (typeof error === 'string') return { code: 'ERROR', message: error }
  return { code: 'ERROR', message: 'Something unexpected happened. Please try again.' }
}

function invokeApi<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(command, args)
}

const now = new Date()
const daysAgo = (days: number) =>
  new Date(now.getTime() - days * 86_400_000).toISOString()

function demoOptions(overrides: Partial<ProfileOptions> = {}): ProfileOptions {
  return { ...defaultOptions(), ...overrides }
}

let demoProfiles: Profile[] = [
  {
    id: 'demo-prod',
    name: 'Production API',
    protocol: 'ssh',
    host: 'api.northstar.example',
    port: 22,
    username: 'deploy',
    folder: 'Production',
    color: 'iris',
    authMethod: 'key',
    keyPath: 'C:\\Users\\demo\\.ssh\\id_ed25519',
    hasPassword: false,
    hasPassphrase: true,
    description: 'Primary API cluster and release runner.',
    favorite: true,
    options: demoOptions({ startupCommand: 'cd /srv/northstar && clear' }),
    createdAt: daysAgo(112),
    updatedAt: daysAgo(2),
    lastUsedAt: daysAgo(0.02),
  },
  {
    id: 'demo-edge',
    name: 'Edge gateway',
    protocol: 'ssh',
    host: 'edge-01.northstar.example',
    port: 22,
    username: 'bitwise',
    folder: 'Production',
    color: 'ocean',
    authMethod: 'password',
    hasPassword: true,
    hasPassphrase: false,
    description: 'Reverse proxy and network edge.',
    favorite: true,
    options: demoOptions(),
    createdAt: daysAgo(80),
    updatedAt: daysAgo(4),
    lastUsedAt: daysAgo(1),
  },
  {
    id: 'demo-design',
    name: 'Design handoff',
    protocol: 'sftp',
    host: 'files.northstar.example',
    port: 22,
    username: 'studio',
    folder: 'Studio',
    color: 'mint',
    authMethod: 'password',
    hasPassword: true,
    hasPassphrase: false,
    description: 'Shared design artifacts and release bundles.',
    favorite: false,
    options: demoOptions(),
    createdAt: daysAgo(45),
    updatedAt: daysAgo(5),
    lastUsedAt: daysAgo(2),
  },
  {
    id: 'demo-lab',
    name: 'Home lab',
    protocol: 'local',
    host: null,
    port: null,
    username: null,
    folder: 'Lab',
    color: 'slate',
    authMethod: 'none',
    hasPassword: false,
    hasPassphrase: false,
    description: 'PowerShell on this machine.',
    favorite: false,
    options: demoOptions(),
    createdAt: daysAgo(30),
    updatedAt: daysAgo(9),
    lastUsedAt: daysAgo(3),
  },
  {
    id: 'demo-router',
    name: 'Core switch',
    protocol: 'telnet',
    host: '10.20.0.2',
    port: 23,
    username: null,
    folder: 'Lab',
    color: 'amber',
    authMethod: 'none',
    hasPassword: false,
    hasPassphrase: false,
    description: 'Legacy management console.',
    favorite: false,
    options: demoOptions(),
    createdAt: daysAgo(24),
    updatedAt: daysAgo(12),
    lastUsedAt: daysAgo(8),
  },
  {
    id: 'demo-bench',
    name: 'Build bench',
    protocol: 'serial',
    host: null,
    port: null,
    username: null,
    folder: 'Lab',
    color: 'orange',
    authMethod: 'none',
    hasPassword: false,
    hasPassphrase: false,
    description: 'ESP32 diagnostic console.',
    favorite: false,
    options: demoOptions({ serialPort: 'COM3', baudRate: 115200 }),
    createdAt: daysAgo(12),
    updatedAt: daysAgo(12),
    lastUsedAt: null,
  },
  {
    id: 'demo-studio',
    name: 'Studio workstation',
    protocol: 'rdp',
    host: '10.20.0.48',
    port: 3389,
    username: 'bitwise',
    folder: 'Studio',
    color: 'sky',
    authMethod: 'none',
    hasPassword: false,
    hasPassphrase: false,
    description: 'Rendering and capture workstation.',
    favorite: false,
    options: demoOptions({ rdpDomain: 'BITWISE' }),
    createdAt: daysAgo(18),
    updatedAt: daysAgo(18),
    lastUsedAt: null,
  },
]

const demoSessionProfiles = new Map<string, string>()
const mockFileContents: Record<string, string> = {}
let demoAppLock = false

const mockTree: Record<string, FileEntry[]> = {
  '/srv/northstar': [
    { name: 'releases', path: '/srv/northstar/releases', kind: 'dir', size: 0, modified: 1764530000, mode: 'drwxr-xr-x', hidden: false },
    { name: 'shared', path: '/srv/northstar/shared', kind: 'dir', size: 0, modified: 1764530000, mode: 'drwxr-xr-x', hidden: false },
    { name: 'docker-compose.yml', path: '/srv/northstar/docker-compose.yml', kind: 'file', size: 3_842, modified: 1764520000, mode: '-rw-r--r--', hidden: false },
    { name: 'package.json', path: '/srv/northstar/package.json', kind: 'file', size: 2_112, modified: 1764520000, mode: '-rw-r--r--', hidden: false },
    { name: 'deploy.sh', path: '/srv/northstar/deploy.sh', kind: 'file', size: 1_422, modified: 1764510000, mode: '-rwxr-xr-x', hidden: false },
    { name: '.env.production', path: '/srv/northstar/.env.production', kind: 'file', size: 1_942, modified: 1764500000, mode: '-rw-------', hidden: true },
  ],
  '/srv/northstar/releases': [
    { name: '2026.11.26-a18f2', path: '/srv/northstar/releases/2026.11.26-a18f2', kind: 'dir', size: 0, modified: 1764530000, mode: 'drwxr-xr-x', hidden: false },
    { name: '2026.11.20-9f1c4', path: '/srv/northstar/releases/2026.11.20-9f1c4', kind: 'dir', size: 0, modified: 1763970000, mode: 'drwxr-xr-x', hidden: false },
  ],
  '/srv/northstar/shared': [
    { name: 'nginx.conf', path: '/srv/northstar/shared/nginx.conf', kind: 'file', size: 8_421, modified: 1764300000, mode: '-rw-r--r--', hidden: false },
    { name: 'bwssh-health.sh', path: '/srv/northstar/shared/bwssh-health.sh', kind: 'file', size: 1_281, modified: 1764290000, mode: '-rwxr-xr-x', hidden: false },
  ],
  '/home/studio': [
    { name: 'design-system', path: '/home/studio/design-system', kind: 'dir', size: 0, modified: 1764120000, mode: 'drwxr-xr-x', hidden: false },
    { name: 'release-notes', path: '/home/studio/release-notes', kind: 'dir', size: 0, modified: 1764030000, mode: 'drwxr-xr-x', hidden: false },
    { name: 'handoff', path: '/home/studio/handoff', kind: 'dir', size: 0, modified: 1763980000, mode: 'drwxr-xr-x', hidden: false },
    { name: 'brand-guide.pdf', path: '/home/studio/brand-guide.pdf', kind: 'file', size: 8_412_622, modified: 1763950000, mode: '-rw-r--r--', hidden: false },
    { name: 'tokens.json', path: '/home/studio/tokens.json', kind: 'file', size: 24_800, modified: 1763910000, mode: '-rw-r--r--', hidden: false },
    { name: 'publish.sh', path: '/home/studio/publish.sh', kind: 'file', size: 1_842, modified: 1763790000, mode: '-rwxr-xr-x', hidden: false },
    { name: '.env.example', path: '/home/studio/.env.example', kind: 'file', size: 892, modified: 1763710000, mode: '-rw-r--r--', hidden: true },
  ],
  '/home/studio/design-system': [
    { name: 'icons', path: '/home/studio/design-system/icons', kind: 'dir', size: 0, modified: 1764120000, mode: 'drwxr-xr-x', hidden: false },
    { name: 'foundations.fig', path: '/home/studio/design-system/foundations.fig', kind: 'file', size: 32_880_212, modified: 1764100000, mode: '-rw-r--r--', hidden: false },
    { name: 'README.md', path: '/home/studio/design-system/README.md', kind: 'file', size: 6_421, modified: 1764020000, mode: '-rw-r--r--', hidden: false },
    { name: 'tokens.css', path: '/home/studio/design-system/tokens.css', kind: 'file', size: 12_422, modified: 1763990000, mode: '-rw-r--r--', hidden: false },
  ],
  '/home/studio/release-notes': [
    { name: '2026.11.md', path: '/home/studio/release-notes/2026.11.md', kind: 'file', size: 4_220, modified: 1764030000, mode: '-rw-r--r--', hidden: false },
    { name: '2026.10.md', path: '/home/studio/release-notes/2026.10.md', kind: 'file', size: 3_912, modified: 1763600000, mode: '-rw-r--r--', hidden: false },
  ],
  '/home/studio/handoff': [
    { name: 'exports', path: '/home/studio/handoff/exports', kind: 'dir', size: 0, modified: 1763980000, mode: 'drwxr-xr-x', hidden: false },
    { name: 'package.zip', path: '/home/studio/handoff/package.zip', kind: 'file', size: 62_812_990, modified: 1763970000, mode: '-rw-r--r--', hidden: false },
  ],
  '/home/studio/handoff/exports': [
    { name: 'launch-header@2x.png', path: '/home/studio/handoff/exports/launch-header@2x.png', kind: 'file', size: 5_312_220, modified: 1763980000, mode: '-rw-r--r--', hidden: false },
    { name: 'og-card.png', path: '/home/studio/handoff/exports/og-card.png', kind: 'file', size: 1_222_400, modified: 1763970000, mode: '-rw-r--r--', hidden: false },
  ],
  '/home/studio/design-system/icons': [
    { name: 'owl-mark.svg', path: '/home/studio/design-system/icons/owl-mark.svg', kind: 'file', size: 22_211, modified: 1764120000, mode: '-rw-r--r--', hidden: false },
    { name: 'terminal-link.svg', path: '/home/studio/design-system/icons/terminal-link.svg', kind: 'file', size: 3_122, modified: 1764110000, mode: '-rw-r--r--', hidden: false },
  ],
}

const demoHosts: KnownHost[] = [
  {
    host: 'api.northstar.example',
    port: 22,
    keyType: 'ssh-ed25519',
    fingerprint: 'SHA256:2n3Ff8y7Bq1jC6uZ4M9sXKpL0aR8cV5wT1hG7dQ2eYo',
    trustedAt: daysAgo(112),
  },
  {
    host: 'edge-01.northstar.example',
    port: 22,
    keyType: 'ssh-ed25519',
    fingerprint: 'SHA256:w7A2mP9dR4kJ1sV8cN6xT3hL5qB0yF2uE7gZ9oI4rMk',
    trustedAt: daysAgo(80),
  },
]

const DEMO_APP_INFO: AppInfo = {
  version: '0.4.14',
  os: 'windows x86_64',
  dataDir: 'C:\\Users\\demo\\AppData\\Roaming\\com.bitwise.bwssh',
  credentialStore: 'Windows Credential Manager',
  profiles: demoProfiles.length,
  knownHosts: demoHosts.length,
}

function optionsFor(protocol: string, input: ProfileInput): ProfileOptions {
  return { ...defaultOptions(), ...input.options }
}

export const api = {
  isDesktop,
  appInfo: async (): Promise<AppInfo> => {
    if (!isDesktop) return { ...DEMO_APP_INFO, profiles: demoProfiles.length }
    return invokeApi('app_info')
  },
  appLockStatus: async (): Promise<AppLockStatus> => {
    if (!isDesktop) return { enabled: demoAppLock, updatedAt: null }
    return invokeApi('app_lock_status')
  },
  appLockVerify: async (password: string): Promise<boolean> => {
    if (!isDesktop) return Boolean(password)
    return invokeApi('app_lock_verify', { password })
  },
  appLockSet: async (
    password: string,
    currentPassword?: string,
  ): Promise<AppLockStatus> => {
    if (!isDesktop) {
      if (password.length < 12) {
        throw {
          code: 'APP_LOCK_WEAK',
          message: 'Use at least 12 characters for the app password.',
        }
      }
      demoAppLock = true
      return { enabled: true, updatedAt: new Date().toISOString() }
    }
    return invokeApi('app_lock_set', {
      password,
      currentPassword: currentPassword ?? null,
    })
  },
  appLockRemove: async (password: string): Promise<AppLockStatus> => {
    if (!isDesktop) {
      demoAppLock = false
      return { enabled: false, updatedAt: null }
    }
    return invokeApi('app_lock_remove', { password })
  },
  listProfiles: async (): Promise<Profile[]> => {
    if (!isDesktop) return structuredClone(demoProfiles)
    return invokeApi('list_profiles')
  },
  getProfile: async (id: string): Promise<Profile> => {
    if (!isDesktop) {
      const profile = demoProfiles.find((item) => item.id === id)
      if (!profile) throw { code: 'NOT_FOUND', message: 'Connection not found.' }
      return structuredClone(profile)
    }
    return invokeApi('get_profile', { id })
  },
  saveProfile: async (input: ProfileInput): Promise<Profile> => {
    if (!isDesktop) {
      const timestamp = new Date().toISOString()
      const existing = demoProfiles.find((profile) => profile.id === input.id)
      const profile: Profile = {
        id: input.id || crypto.randomUUID(),
        name: input.name,
        protocol: input.protocol,
        host: input.host,
        port: input.port ?? null,
        username: input.username,
        folder: input.folder || 'Sessions',
        color: input.color || 'iris',
        authMethod: input.authMethod || 'password',
        keyPath: input.keyPath,
        hasPassword: Boolean(input.savePassword && (input.password || existing?.hasPassword)),
        hasPassphrase: Boolean(
          input.savePassphrase && (input.passphrase || existing?.hasPassphrase),
        ),
        description: input.description,
        favorite: input.favorite ?? false,
        options: optionsFor(input.protocol, input),
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
        lastUsedAt: existing?.lastUsedAt ?? null,
      }
      demoProfiles = existing
        ? demoProfiles.map((item) => (item.id === profile.id ? profile : item))
        : [profile, ...demoProfiles]
      return structuredClone(profile)
    }
    return invokeApi('save_profile', { input })
  },
  deleteProfile: async (id: string): Promise<void> => {
    if (!isDesktop) {
      demoProfiles = demoProfiles.filter((profile) => profile.id !== id)
      return
    }
    return invokeApi('delete_profile', { id })
  },
  toggleFavorite: async (id: string, favorite: boolean): Promise<void> => {
    if (!isDesktop) {
      demoProfiles = demoProfiles.map((profile) =>
        profile.id === id ? { ...profile, favorite } : profile,
      )
      return
    }
    return invokeApi('toggle_favorite', { id, favorite })
  },
  openSession: async (
    profileId: string,
    options: ConnectOptions,
    sessionId: string,
  ): Promise<SessionDescriptor> => {
    if (!isDesktop) {
      const profile = demoProfiles.find((item) => item.id === profileId)
      if (!profile) throw { code: 'NOT_FOUND', message: 'Connection not found.' }
      demoSessionProfiles.set(sessionId, profileId)
      const capabilities = {
        terminal: ['ssh', 'telnet', 'serial', 'local', 'wsl'].includes(profile.protocol),
        files: ['ssh', 'sftp'].includes(profile.protocol),
        external: ['rdp', 'vnc', 'browser', 'file'].includes(profile.protocol),
        secure: ['ssh', 'sftp', 'rdp'].includes(profile.protocol),
      }
      return {
        sessionId,
        profileId,
        title: profile.name,
        subtitle:
          profile.host || profile.options.serialPort || profile.options.localPath || profile.name,
        protocol: profile.protocol,
        host: profile.host,
        username: profile.username,
        capabilities,
      }
    }
    return invokeApi('open_session', {
      profileId,
      options,
      sessionId,
    })
  },
  closeSession: async (sessionId: string): Promise<void> => {
    if (!isDesktop) return
    return invokeApi('close_session', { sessionId })
  },
  write: async (sessionId: string, data: string): Promise<void> => {
    if (!isDesktop) return
    return invokeApi('session_write', { sessionId, data })
  },
  resize: async (sessionId: string, cols: number, rows: number): Promise<void> => {
    if (!isDesktop) return
    return invokeApi('session_resize', { sessionId, cols, rows })
  },
  sftpList: async (
    sessionId: string,
    path: string | null,
    showHidden: boolean,
  ): Promise<DirectoryListing> => {
    if (!isDesktop) {
      const profileId = demoSessionProfiles.get(sessionId)
      const home = profileId === 'demo-prod' ? '/srv/northstar' : '/home/studio'
      const target = path || home
      const entries = mockTree[target]
      if (!entries) throw { code: 'SFTP_PATH', message: `Cannot open ${target}.` }
      const owner = target.startsWith('/home/studio') ? 'studio' : 'root'
      const group = target.startsWith('/home/studio') ? 'staff' : 'root'
      return {
        path: target,
        writable: true,
        entries: entries
          .filter((entry) => showHidden || !entry.hidden)
          .map((entry) => ({
            ...entry,
            owner: entry.owner ?? owner,
            group: entry.group ?? group,
          })),
      }
    }
    return invokeApi('sftp_list', { sessionId, path, showHidden })
  },
  inspectUploadPaths: async (localPaths: string[]): Promise<UploadInspection> => {
    if (!isDesktop) {
      const hasFolder = localPaths.some((path) => /assets$/i.test(path))
      return {
        candidates: hasFolder
          ? [
              {
                path: `${localPaths[0]}\\node_modules`,
                label: 'assets/node_modules',
                kind: 'dir',
                fileCount: 1842,
                size: 48_300_000,
              },
              {
                path: `${localPaths[0]}\\.env`,
                label: 'assets/.env',
                kind: 'file',
                fileCount: 1,
                size: 1_248,
              },
            ]
          : [],
        totalFiles: hasFolder ? 1902 : localPaths.length,
        totalBytes: hasFolder ? 51_000_000 : 1_280_000 * localPaths.length,
      }
    }
    return invokeApi('inspect_upload_paths', { localPaths })
  },
  cancelTransfer: async (jobId: string): Promise<void> => {
    if (!isDesktop) return
    return invokeApi('transfer_cancel', { jobId })
  },
  pauseTransfer: async (jobId: string, paused: boolean): Promise<void> => {
    if (!isDesktop) return
    return invokeApi('transfer_pause', { jobId, paused })
  },
  sftpUpload: async (
    sessionId: string,
    localPaths: string[],
    remoteDir: string,
    overwrite = false,
    exclude: string[] = [],
    jobId?: string,
  ): Promise<string[]> => {
    if (!isDesktop) {
      void exclude
      const current = mockTree[remoteDir] || []
      for (const local of localPaths) {
        const name = local.split(/[\\/]/).pop() || 'file'
        const existing = current.find((entry) => entry.name === name)
        if (existing) {
          if (overwrite) {
            existing.size = 1_280_000
            existing.modified = Math.floor(Date.now() / 1000)
          }
          continue
        }
        current.push({
          name,
          path: `${remoteDir}/${name}`,
          kind: 'file',
          size: 1_280_000,
          modified: Math.floor(Date.now() / 1000),
          mode: '-rw-r--r--',
          hidden: name.startsWith('.'),
        })
      }
      mockTree[remoteDir] = current
      return localPaths.map((path) => `${remoteDir}/${path.split(/[\\/]/).pop()}`)
    }
    return invokeApi('sftp_upload', {
      sessionId,
      localPaths,
      remoteDir,
      overwrite,
      exclude,
      jobId,
    })
  },
  sftpDownload: async (
    sessionId: string,
    remotePaths: string[],
    localDir: string,
    jobId?: string,
  ): Promise<string[]> => {
    if (!isDesktop) return remotePaths.map((path) => `${localDir}\\${path.split('/').pop()}`)
    return invokeApi('sftp_download', { sessionId, remotePaths, localDir, jobId })
  },
  sftpReadFile: async (
    sessionId: string,
    path: string,
    maxBytes = 4 * 1024 * 1024,
  ): Promise<RemoteFileContent> => {
    if (!isDesktop) {
      const entry = Object.values(mockTree)
        .flat()
        .find((item) => item.path === path)
      if (!entry || entry.kind === 'dir') {
        throw { code: 'SFTP_READ', message: 'Cannot open this file.' }
      }
      const ext = entry.name.split('.').pop()?.toLowerCase()
      if (['png', 'jpg', 'jpeg', 'zip', 'gz', 'pdf', 'fig'].includes(ext ?? '')) {
        throw {
          code: 'NOT_EDITABLE',
          message: 'This looks like a binary file, so it cannot be edited in the text editor.',
        }
      }
      const content =
        mockFileContents[path] ??
        (ext === 'json'
          ? '{\n  "name": "northstar-api",\n  "version": "2026.11.26",\n  "private": true\n}\n'
          : ext === 'md'
            ? '# Release notes\n\n- Calm workspace\n- Native SSH and SFTP\n- Secure credentials\n'
            : ext === 'sh'
              ? '#!/usr/bin/env bash\nset -euo pipefail\n\necho "Deploying Northstar API…"\n'
              : ext === 'yml' || ext === 'yaml'
                ? 'services:\n  api:\n    image: ghcr.io/northstar/api:2026.11.26\n    restart: unless-stopped\n    ports:\n      - "8080:8080"\n    environment:\n      NODE_ENV: production\n'
                : 'Edit this file in bwSSH.\n')
      mockFileContents[path] = content
      return {
        path,
        content,
        size: new TextEncoder().encode(content).length,
        modified: entry.modified,
      }
    }
    return invokeApi('sftp_read_file', { sessionId, path, maxBytes })
  },
  sftpReadPreview: async (
    sessionId: string,
    path: string,
    maxBytes = 32 * 1024 * 1024,
  ): Promise<RemoteFilePreview> => {
    if (!isDesktop) {
      throw {
        code: 'PREVIEW_DESKTOP',
        message: 'Binary previews are available in the desktop app.',
      }
    }
    return invokeApi('sftp_read_preview', { sessionId, path, maxBytes })
  },
  sftpWriteFile: async (
    sessionId: string,
    path: string,
    content: string,
    expectedModified?: number | null,
  ): Promise<RemoteFileWriteResult> => {
    if (!isDesktop) {
      mockFileContents[path] = content
      const size = new TextEncoder().encode(content).length
      for (const entries of Object.values(mockTree)) {
        const entry = entries.find((item) => item.path === path)
        if (entry) {
          entry.size = size
          entry.modified = Math.floor(Date.now() / 1000)
        }
      }
      return {
        path,
        size,
        modified: Math.floor(Date.now() / 1000),
      }
    }
    return invokeApi('sftp_write_file', {
      sessionId,
      path,
      content,
      expectedModified: expectedModified ?? null,
    })
  },
  sftpDelete: async (sessionId: string, paths: string[]): Promise<void> => {
    if (!isDesktop) {
      for (const path of paths) {
        for (const key of Object.keys(mockTree)) {
          mockTree[key] = mockTree[key].filter((entry) => entry.path !== path)
        }
      }
      return
    }
    return invokeApi('sftp_delete', { sessionId, paths })
  },
  sftpMkdir: async (sessionId: string, parent: string, name: string): Promise<string> => {
    if (!isDesktop) {
      const path = `${parent}/${name}`
      mockTree[path] = []
      mockTree[parent] = [
        ...(mockTree[parent] || []),
        {
          name,
          path,
          kind: 'dir',
          size: 0,
          modified: Math.floor(Date.now() / 1000),
          mode: 'drwxr-xr-x',
          hidden: name.startsWith('.'),
        },
      ]
      return path
    }
    return invokeApi('sftp_mkdir', { sessionId, parent, name })
  },
  sftpRename: async (
    sessionId: string,
    from: string,
    newName: string,
  ): Promise<string> => {
    if (!isDesktop) {
      const parent = from.split('/').slice(0, -1).join('/') || '/'
      const to = `${parent}/${newName}`
      for (const key of Object.keys(mockTree)) {
        const entry = mockTree[key].find((item) => item.path === from)
        if (entry) {
          entry.name = newName
          entry.path = to
        }
      }
      return to
    }
    return invokeApi('sftp_rename', { sessionId, from, newName })
  },
  sftpChmod: async (sessionId: string, path: string, mode: number): Promise<void> => {
    if (!isDesktop) {
      for (const entries of Object.values(mockTree)) {
        const entry = entries.find((item) => item.path === path)
        if (entry) {
          const symbol = (value: number, bit: number) => (value & bit ? 'x' : '-')
          const read = (value: number, bit: number) => (value & bit ? 'r' : '-')
          entry.mode = `${entry.kind === 'dir' ? 'd' : '-'}${read(mode, 0o400)}${read(mode, 0o200)}${symbol(mode, 0o100)}${read(mode, 0o040)}${read(mode, 0o020)}${symbol(mode, 0o010)}${read(mode, 0o004)}${read(mode, 0o002)}${symbol(mode, 0o001)}`
        }
      }
      return
    }
    return invokeApi('sftp_chmod', { sessionId, path, mode })
  },
  sftpChecksum: async (sessionId: string, path: string): Promise<RemoteChecksum> => {
    if (!isDesktop) {
      const content = mockFileContents[path] ?? `preview:${path}`
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
      const sha256 = Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
      return {
        path,
        sha256,
        size: new TextEncoder().encode(content).length,
      }
    }
    return invokeApi('sftp_checksum', { sessionId, path })
  },
  localChecksum: async (path: string): Promise<LocalChecksum> => {
    if (!isDesktop) {
      throw { code: 'DESKTOP', message: 'Local checksums are available in the desktop app.' }
    }
    return invokeApi('local_checksum', { path })
  },
  tunnelList: async (sessionId: string): Promise<TunnelInfo[]> => {
    if (!isDesktop) return []
    return invokeApi('tunnel_list', { sessionId })
  },
  tunnelStart: async (sessionId: string, spec: TunnelSpec): Promise<TunnelInfo> => {
    if (!isDesktop) {
      return {
        id: crypto.randomUUID(),
        kind: spec.kind,
        bindHost: spec.bindHost,
        bindPort: spec.bindPort,
        targetHost: spec.kind === 'dynamic' ? null : spec.targetHost,
        targetPort: spec.kind === 'dynamic' ? null : spec.targetPort,
        status: 'running',
        detail: 'Preview forwarding rule',
      }
    }
    return invokeApi('tunnel_start', { sessionId, spec })
  },
  tunnelStop: async (sessionId: string, id: string): Promise<TunnelInfo[]> => {
    if (!isDesktop) return []
    return invokeApi('tunnel_stop', { sessionId, id })
  },
  listKnownHosts: async (): Promise<KnownHost[]> => {
    if (!isDesktop) return structuredClone(demoHosts)
    return invokeApi('list_known_hosts')
  },
  forgetKnownHost: async (host: string, port: number): Promise<void> => {
    if (!isDesktop) return
    return invokeApi('forget_known_host', { host, port })
  },
  listSerialPorts: async (): Promise<SerialPortInfo[]> => {
    if (!isDesktop) {
      return [
        { name: 'COM3', label: 'USB-SERIAL CH340 · 1A86:7523' },
        { name: 'COM5', label: 'Silicon Labs CP210x' },
      ]
    }
    return invokeApi('list_serial_ports')
  },
  listWslDistros: async (): Promise<WslDistro[]> => {
    if (!isDesktop) {
      return [
        { name: 'Ubuntu', isDefault: true },
        { name: 'Debian', isDefault: false },
      ]
    }
    return invokeApi('list_wsl_distros')
  },
  importSshConfig: async (): Promise<ImportSummary> => {
    if (!isDesktop) {
      return { imported: 3, skipped: 2, source: 'C:\\Users\\demo\\.ssh\\config' }
    }
    return invokeApi('import_ssh_config')
  },
  getHomeDir: async (): Promise<string> => {
    if (!isDesktop) return 'C:\\Users\\demo'
    return invokeApi('get_home_dir')
  },
  getDownloadDir: async (): Promise<string> => {
    if (!isDesktop) return 'C:\\Users\\demo\\Downloads'
    return invokeApi('get_download_dir')
  },
  openDataDir: async (): Promise<void> => {
    if (!isDesktop) return
    return invokeApi('open_data_dir')
  },
  clipboardReadText: async (): Promise<string> => {
    if (!isDesktop) {
      try {
        return await navigator.clipboard.readText()
      } catch {
        return ''
      }
    }
    return invokeApi('clipboard_read_text')
  },
  clipboardWriteText: async (text: string): Promise<void> => {
    if (!isDesktop) {
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        // Clipboard permissions can be unavailable in a plain browser preview.
      }
      return
    }
    return invokeApi('clipboard_write_text', { text })
  },
  generateSshKey: async (request: GenerateKeyRequest): Promise<GeneratedKey> => {
    if (!isDesktop) {
      throw { code: 'KEYGEN_DESKTOP', message: 'Key generation runs in the desktop app.' }
    }
    return invokeApi('generate_ssh_key', { request })
  },
  mcpStatus: async (): Promise<McpStatus> => {
    if (!isDesktop) {
      return {
        running: false,
        port: 8765,
        token: null,
        allowControl: false,
        tools: [],
        clientConfig: null,
      }
    }
    return invokeApi('mcp_status')
  },
  mcpStart: async (port: number, allowControl: boolean): Promise<McpStatus> => {
    if (!isDesktop) {
      return {
        running: true,
        port,
        token: 'preview-token',
        allowControl,
        tools: [],
        clientConfig: null,
      }
    }
    return invokeApi('mcp_start', { port, allowControl })
  },
  mcpStop: async (): Promise<McpStatus> => {
    if (!isDesktop) {
      return {
        running: false,
        port: 8765,
        token: null,
        allowControl: false,
        tools: [],
        clientConfig: null,
      }
    }
    return invokeApi('mcp_stop')
  },
  mcpRegenerateToken: async (): Promise<string> => {
    if (!isDesktop) return 'preview-token'
    return invokeApi('mcp_regenerate_token')
  },
}
