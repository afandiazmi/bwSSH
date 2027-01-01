import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { Profile, SessionCapabilities, SessionTab } from './types'
import { api, isDesktop } from './lib/api'
import { startSessionBus } from './lib/sessionBus'
import { SessionView } from './components/SessionView'
import { BrandMark } from './components/Brand'
import { ContextMenuHost } from './components/ContextMenu'

interface DetachedSessionProps {
  sessionId: string
  profileId: string
}

function capabilitiesFor(protocol: string): SessionCapabilities {
  return {
    terminal: ['ssh', 'telnet', 'serial', 'local', 'wsl'].includes(protocol),
    files: ['ssh', 'sftp'].includes(protocol),
    external: ['rdp', 'vnc', 'browser', 'file'].includes(protocol),
    secure: ['ssh', 'sftp', 'rdp'].includes(protocol),
  }
}

function tabFor(profile: Profile, sessionId: string): SessionTab {
  return {
    id: sessionId,
    profile,
    title: profile.name,
    subtitle: profile.host || profile.name,
    protocol: profile.protocol,
    status: 'connected',
    detail: 'Detached session',
    capabilities: capabilitiesFor(profile.protocol),
    demo: !isDesktop,
    createdAt: Date.now(),
  }
}

export function DetachedSession({ sessionId, profileId }: DetachedSessionProps) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [tab, setTab] = useState<SessionTab | null>(null)
  const [error, setError] = useState<string | null>(null)
  const activeSessionRef = useRef(sessionId)
  activeSessionRef.current = tab?.id ?? sessionId

  useEffect(() => {
    let active = true
    void api
      .getProfile(profileId)
      .then((loaded) => {
        if (!active) return
        setProfile(loaded)
        setTab(tabFor(loaded, sessionId))
      })
      .catch((loadError) => {
        if (!active) return
        setError(
          loadError && typeof loadError === 'object' && 'message' in loadError
            ? String((loadError as { message: unknown }).message)
            : 'This detached session is no longer available.',
        )
      })
    void startSessionBus({
      onState: (event) => {
        if (event.sessionId !== activeSessionRef.current) return
        setTab((current) => {
          if (!current) return current
          const mapping: Record<string, SessionTab['status']> = {
            connecting: 'connecting',
            authenticating: 'connecting',
            'opening-shell': 'connecting',
            connected: 'connected',
            external: 'external',
            error: 'error',
            closed: 'closed',
            disconnected: 'disconnected',
          }
          return {
            ...current,
            status: mapping[event.status] ?? current.status,
            detail: event.detail ?? current.detail,
            error: event.status === 'error' ? event.message ?? 'Connection failed.' : undefined,
            errorCode: event.code ?? undefined,
          }
        })
      },
      onStats: (event) => {
        if (event.sessionId !== activeSessionRef.current) return
        setTab((current) =>
          current
            ? {
                ...current,
                stats: event.stats ?? current.stats,
                statsError: event.stats ? undefined : event.error ?? current.statsError,
              }
            : current,
        )
      },
      onTransfer: () => undefined,
    })
    return () => {
      active = false
    }
  }, [sessionId, profileId])

  useEffect(() => {
    if (!isDesktop) return
    let unlisten: (() => void) | undefined
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        event.preventDefault()
        await api.closeSession(activeSessionRef.current).catch(() => undefined)
        await getCurrentWindow().destroy()
      })
      .then((fn) => {
        unlisten = fn
      })
      .catch(() => undefined)
    return () => unlisten?.()
  }, [sessionId])

  const reconnect = async () => {
    if (!profile) return
    const nextId = crypto.randomUUID()
    try {
      await api.closeSession(sessionId).catch(() => undefined)
      const descriptor = await api.openSession(profile.id, {}, nextId)
      setTab({
        ...tabFor(profile, descriptor.sessionId),
        title: descriptor.title,
        subtitle: descriptor.subtitle,
        capabilities: descriptor.capabilities,
      })
    } catch (reconnectError) {
      setError(
        reconnectError && typeof reconnectError === 'object' && 'message' in reconnectError
          ? String((reconnectError as { message: unknown }).message)
          : 'Reconnect failed.',
      )
    }
  }

  if (error) {
    return (
      <div className="detached-state">
        <BrandMark size={48} />
        <h1>Session unavailable</h1>
        <p>{error}</p>
      </div>
    )
  }

  if (!tab) {
    return (
      <div className="detached-state">
        <BrandMark size={48} glow />
        <h1>Opening detached session…</h1>
      </div>
    )
  }

  return (
    <div className="detached-shell">
      <SessionView
        tab={tab}
        active
        onReconnect={() => void reconnect()}
        onEdit={() => undefined}
        onDuplicate={() => undefined}
        onClose={() => void getCurrentWindow().close()}
      />
      <ContextMenuHost />
    </div>
  )
}
