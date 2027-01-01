import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type {
  SessionDataEvent,
  SessionStateEvent,
  SessionStatsEvent,
  TransferEvent,
} from '../types'
import { isDesktop } from './api'

type DataListener = (base64: string) => void

interface BusHandlers {
  onState: (event: SessionStateEvent) => void
  onTransfer: (event: TransferEvent) => void
  onStats: (event: SessionStatsEvent) => void
}

const dataListeners = new Map<string, Set<DataListener>>()
const dataBuffers = new Map<string, string[]>()
const bufferSizes = new Map<string, number>()
let started = false
let startPromise: Promise<void> | null = null
let unlisten: UnlistenFn[] = []
const MAX_BUFFER = 2 * 1024 * 1024

function dispatchData(event: SessionDataEvent) {
  const listeners = dataListeners.get(event.sessionId)
  if (listeners && listeners.size > 0) {
    listeners.forEach((listener) => listener(event.data))
    return
  }
  const buffer = dataBuffers.get(event.sessionId) ?? []
  buffer.push(event.data)
  const size = (bufferSizes.get(event.sessionId) ?? 0) + event.data.length
  while (size > MAX_BUFFER && buffer.length > 1) {
    const removed = buffer.shift()
    if (removed) {
      // base64 is ~4/3 of bytes; this cap is deliberately generous.
    }
  }
  dataBuffers.set(event.sessionId, buffer)
  bufferSizes.set(event.sessionId, Math.min(size, MAX_BUFFER))
}

export async function startSessionBus(handlers: BusHandlers): Promise<void> {
  if (!isDesktop || started) return startPromise ?? Promise.resolve()
  startPromise = (async () => {
    started = true
    const cleanups = await Promise.all([
      listen<SessionDataEvent>('session://data', (event) => dispatchData(event.payload)),
      listen<SessionStateEvent>('session://state', (event) => handlers.onState(event.payload)),
      listen<TransferEvent>('session://transfer', (event) => handlers.onTransfer(event.payload)),
      listen<SessionStatsEvent>('session://stats', (event) => handlers.onStats(event.payload)),
    ])
    unlisten = cleanups
  })()
  return startPromise
}

export function stopSessionBus() {
  unlisten.forEach((fn) => fn())
  unlisten = []
  started = false
  startPromise = null
}

export function subscribeSessionData(sessionId: string, listener: DataListener): () => void {
  const set = dataListeners.get(sessionId) ?? new Set<DataListener>()
  set.add(listener)
  dataListeners.set(sessionId, set)
  const buffer = dataBuffers.get(sessionId)
  if (buffer?.length) {
    dataBuffers.delete(sessionId)
    bufferSizes.delete(sessionId)
    for (const chunk of buffer) listener(chunk)
  }
  return () => {
    set.delete(listener)
    if (set.size === 0) dataListeners.delete(sessionId)
  }
}

export function clearSessionBuffer(sessionId: string) {
  dataBuffers.delete(sessionId)
  bufferSizes.delete(sessionId)
  dataListeners.delete(sessionId)
}
