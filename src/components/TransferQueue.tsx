import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useTransferStore } from '../store/transferStore'
import { Button, Modal } from './ui'
import { cn, formatBytes } from '../lib/utils'

export function TransferQueue() {
  const jobs = useTransferStore((state) => state.jobs)
  const open = useTransferStore((state) => state.panelOpen)
  const paused = useTransferStore((state) => state.paused)
  const setOpen = useTransferStore((state) => state.setPanelOpen)
  const setPaused = useTransferStore((state) => state.setPaused)
  const retryJob = useTransferStore((state) => state.retryJob)
  const removeJob = useTransferStore((state) => state.removeJob)
  const cancelJob = useTransferStore((state) => state.cancelJob)
  const clearFinished = useTransferStore((state) => state.clearFinished)

  const activeCount = jobs.filter(
    (job) => job.status === 'queued' || job.status === 'running',
  ).length
  const finishedCount = jobs.filter(
    (job) => job.status === 'done' || job.status === 'error',
  ).length

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      size="lg"
      title="Transfer queue"
      description="Uploads and downloads keep running in the background. Closing this window does not stop them; use Cancel on a job to stop it."
      footer={
        <>
          <span className="modal__footer-note">
            {jobs.length === 0
              ? 'The queue is empty'
              : `${activeCount} active · ${finishedCount} finished`}
          </span>
          {finishedCount > 0 && (
            <Button variant="ghost" size="sm" onClick={clearFinished}>
              <Trash2 size={13} /> Clear finished
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={jobs.length === 0}
            onClick={() => setPaused(!paused)}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
            {paused ? 'Resume queue' : 'Pause queue'}
          </Button>
        </>
      }
    >
      {jobs.length === 0 ? (
        <div className="transfer-empty">
          <Download size={24} />
          <strong>Nothing queued yet</strong>
          <span>Use Download or Upload in the SFTP browser and the work will land here.</span>
        </div>
      ) : (
        <div className="transfer-list">
          {jobs.map((job) => {
            const running = job.status === 'running'
            const error = job.status === 'error'
            return (
              <div className={cn('transfer-job', `is-${job.status}`)} key={job.id}>
                <span className="transfer-job__icon">
                  {job.direction === 'upload' ? <Upload size={16} /> : <Download size={16} />}
                </span>
                <div className="transfer-job__body">
                  <div className="transfer-job__head">
                    <strong>{job.fileName}</strong>
                    <span className="transfer-job__session">{job.sessionTitle}</span>
                    <span className={cn('transfer-job__state', `is-${job.status}`)}>
                      {running && !paused && <Loader2 size={12} className="spin" />}
                      {job.status === 'done' && <CheckCircle2 size={12} />}
                      {error && <AlertCircle size={12} />}
                      {(job.status === 'queued' || job.status === 'running') && paused
                        ? 'Paused'
                        : job.status}
                    </span>
                  </div>
                  <div className="transfer-job__meta">
                    <span>
                      {job.direction === 'upload' ? 'Upload' : 'Download'}
                      {job.total > 0
                        ? ` · ${Math.round(job.status === 'done' ? 100 : job.progress)}% · ${formatBytes(job.transferred)} of ${formatBytes(job.total)}`
                        : job.status === 'running'
                          ? ' · working…'
                          : ''}
                    </span>
                    {job.message && <span title={job.message}>{job.message}</span>}
                  </div>
                  <div className="transfer-job__track">
                    <span
                      style={{
                        width: `${job.status === 'done' ? 100 : job.progress}%`,
                      }}
                    />
                  </div>
                </div>
                <div className="transfer-job__actions">
                  {error && (
                    <button onClick={() => retryJob(job.id)} title="Retry transfer">
                      <RotateCcw size={14} />
                    </button>
                  )}
                  {error && job.errorCode === 'FILES_EXIST' && (
                    <button
                      className="is-warn"
                      onClick={() => retryJob(job.id, true)}
                      title="Replace remote files and retry"
                    >
                      Replace
                    </button>
                  )}
                  {running && job.direction === 'upload' && (
                    <button
                      className="is-danger"
                      onClick={() => cancelJob(job.id)}
                      title="Cancel upload"
                    >
                      <X size={14} />
                    </button>
                  )}
                  {!running && (
                    <button onClick={() => removeJob(job.id)} title="Remove from queue">
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
