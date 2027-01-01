import { create } from 'zustand'
import type { TransferEvent } from '../types'
import { api, normalizeError } from '../lib/api'
import { useToasts } from './toastStore'

export type TransferJobStatus = 'queued' | 'running' | 'paused' | 'done' | 'error'

export interface TransferJob {
  id: string
  sessionId: string
  sessionTitle: string
  direction: 'upload' | 'download'
  localPaths: string[]
  remotePaths: string[]
  remoteDir: string
  localDir: string
  overwrite: boolean
  exclude: string[]
  status: TransferJobStatus
  progress: number
  transferred: number
  total: number
  fileName: string
  message?: string
  errorCode?: string
  createdAt: number
  startedAt?: number
  finishedAt?: number
}

interface AddTransferInput {
  sessionId: string
  sessionTitle: string
  direction: 'upload' | 'download'
  localPaths?: string[]
  remotePaths?: string[]
  remoteDir?: string
  localDir?: string
  overwrite?: boolean
  exclude?: string[]
}

interface TransferStore {
  jobs: TransferJob[]
  paused: boolean
  panelOpen: boolean
  addJobs: (inputs: AddTransferInput[]) => void
  updateJob: (id: string, patch: Partial<TransferJob>) => void
  removeJob: (id: string) => void
  cancelJob: (id: string) => void
  retryJob: (id: string, overwrite?: boolean) => void
  clearFinished: () => void
  setPaused: (paused: boolean) => void
  setPanelOpen: (open: boolean) => void
  applyEvent: (event: TransferEvent) => void
}

let pumping = false

export const useTransferStore = create<TransferStore>((set) => ({
  jobs: [],
  paused: false,
  panelOpen: false,

  addJobs: (inputs) => {
    const now = Date.now()
    const jobs = inputs.map((input) => {
      const name =
        input.direction === 'download'
          ? remotePathsLabel(input.remotePaths ?? [])
          : localPathsLabel(input.localPaths ?? [])
      return {
        id: crypto.randomUUID(),
        sessionId: input.sessionId,
        sessionTitle: input.sessionTitle,
        direction: input.direction,
        localPaths: input.localPaths ?? [],
        remotePaths: input.remotePaths ?? [],
        remoteDir: input.remoteDir ?? '',
        localDir: input.localDir ?? '',
        overwrite: input.overwrite ?? false,
        exclude: input.exclude ?? [],
        status: 'queued' as const,
        progress: 0,
        transferred: 0,
        total: 0,
        fileName: name,
        createdAt: now,
      }
    })
    set((state) => ({ jobs: [...jobs, ...state.jobs] }))
    void pumpTransferQueue()
  },

  updateJob: (id, patch) =>
    set((state) => ({
      jobs: state.jobs.map((job) => (job.id === id ? { ...job, ...patch } : job)),
    })),

  removeJob: (id) =>
    set((state) => ({ jobs: state.jobs.filter((job) => job.id !== id) })),

  cancelJob: (id) => {
    const job = useTransferStore.getState().jobs.find((item) => item.id === id)
    if (!job) return
    if (job.status === 'running' && job.direction === 'upload') {
      void api.cancelTransfer(id).catch(() => undefined)
    }
    useToasts.getState().dismiss(`transfer-job-${id}`)
    set((state) => ({ jobs: state.jobs.filter((item) => item.id !== id) }))
    void pumpTransferQueue()
  },

  retryJob: (id, overwrite = false) => {
    set((state) => ({
      jobs: state.jobs.map((job) =>
        job.id === id
          ? {
              ...job,
              status: 'queued',
              overwrite: overwrite || job.overwrite,
              progress: 0,
              transferred: 0,
              total: 0,
              message: undefined,
              errorCode: undefined,
              startedAt: undefined,
              finishedAt: undefined,
            }
          : job,
      ),
    }))
    void pumpTransferQueue()
  },

  clearFinished: () =>
    set((state) => ({
      jobs: state.jobs.filter((job) => job.status !== 'done' && job.status !== 'error'),
    })),

  setPaused: (paused) => {
    set({ paused })
    for (const job of useTransferStore.getState().jobs) {
      if (job.status === 'running' && job.direction === 'upload') {
        void api.pauseTransfer(job.id, paused).catch(() => undefined)
      }
    }
    if (!paused) void pumpTransferQueue()
  },

  setPanelOpen: (panelOpen) => set({ panelOpen }),

  applyEvent: (event) => {
    if (!event.jobId) return
    set((state) => ({
      jobs: state.jobs.map((job) => {
        if (job.id !== event.jobId || job.status === 'done') return job
        const progress =
          event.total > 0
            ? Math.min(100, Math.round((event.transferred / event.total) * 100))
            : job.progress
        if (event.status === 'error') {
          return {
            ...job,
            status: 'error',
            message: event.message ?? 'The transfer stopped unexpectedly.',
            progress,
            transferred: event.transferred,
            total: event.total,
          }
        }
        return {
          ...job,
          fileName: event.fileName || job.fileName,
          progress,
          transferred: event.transferred,
          total: event.total,
          message: event.message ?? job.message,
        }
      }),
    }))
  },
}))

export async function pumpTransferQueue(): Promise<void> {
  if (pumping) return
  pumping = true
  try {
    for (;;) {
      const store = useTransferStore.getState()
      if (store.paused) break
      const job = store.jobs.find((item) => item.status === 'queued')
      if (!job) break
      store.updateJob(job.id, {
        status: 'running',
        startedAt: Date.now(),
        progress: 0,
        transferred: 0,
        total: 0,
        message: undefined,
        errorCode: undefined,
      })
      try {
        if (job.direction === 'upload') {
          await api.sftpUpload(
            job.sessionId,
            job.localPaths,
            job.remoteDir,
            job.overwrite,
            job.exclude,
            job.id,
          )
        } else {
          await api.sftpDownload(job.sessionId, job.remotePaths, job.localDir, job.id)
        }
        store.updateJob(job.id, {
          status: 'done',
          progress: 100,
          finishedAt: Date.now(),
          message: job.direction === 'upload' ? `Uploaded to ${job.remoteDir}` : job.localDir,
        })
      } catch (error) {
        const parsed = normalizeError(error)
        store.updateJob(job.id, {
          status: 'error',
          finishedAt: Date.now(),
          errorCode: parsed.code,
          message: parsed.message,
        })
      }
    }
  } finally {
    pumping = false
  }
}

function remotePathsLabel(paths: string[]): string {
  if (paths.length === 0) return 'Download'
  if (paths.length > 1) return `${paths.length} remote items`
  const path = paths[0].replace(/\/+$/, '')
  return path.split('/').pop() || path
}

function localPathsLabel(paths: string[]): string {
  if (paths.length === 0) return 'Upload'
  if (paths.length > 1) return `${paths.length} local items`
  const path = paths[0].replace(/[\\/]+$/, '')
  return path.split(/[\\/]/).pop() || path
}
