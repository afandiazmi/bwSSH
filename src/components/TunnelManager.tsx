import { useEffect, useState } from 'react'
import { ArrowRight, Loader2, Network, Square, Waypoints } from 'lucide-react'
import type { SessionTab, TunnelInfo, TunnelSpec } from '../types'
import { api, normalizeError } from '../lib/api'
import { useToasts } from '../store/toastStore'
import { Button, Modal } from './ui'
import { cn } from '../lib/utils'

interface TunnelManagerProps {
  tab: SessionTab
  open: boolean
  onClose: () => void
}

const DEFAULT_SPEC: TunnelSpec = {
  kind: 'local',
  bindHost: '127.0.0.1',
  bindPort: 8080,
  targetHost: 'localhost',
  targetPort: 80,
}

export function TunnelManager({ tab, open, onClose }: TunnelManagerProps) {
  const [tunnels, setTunnels] = useState<TunnelInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [starting, setStarting] = useState(false)
  const [spec, setSpec] = useState<TunnelSpec>(DEFAULT_SPEC)
  const [error, setError] = useState<string | null>(null)
  const addToast = useToasts((state) => state.add)

  const load = async () => {
    if (!open || tab.status !== 'connected') return
    setLoading(true)
    try {
      setTunnels(await api.tunnelList(tab.id))
    } catch (loadError) {
      setError(normalizeError(loadError).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!open) return
    setError(null)
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab.id, tab.status])

  useEffect(() => {
    if (!open) return
    if (spec.kind === 'local') {
      setSpec((current) => ({
        ...current,
        bindHost: '127.0.0.1',
        bindPort: 8080,
        targetHost: current.targetHost || 'localhost',
        targetPort: current.targetPort || 80,
      }))
    }
    if (spec.kind === 'dynamic') {
      setSpec((current) => ({ ...current, bindHost: '127.0.0.1', bindPort: 1080 }))
    }
    if (spec.kind === 'remote') {
      setSpec((current) => ({
        ...current,
        bindHost: '127.0.0.1',
        bindPort: 9000,
        targetHost: current.targetHost || 'localhost',
        targetPort: current.targetPort || 3000,
      }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.kind])

  const start = async () => {
    setStarting(true)
    setError(null)
    try {
      const created = await api.tunnelStart(tab.id, spec)
      setTunnels((current) => [...current, created])
      addToast({
        kind: 'success',
        title: 'Forwarding rule is live',
        message: created.detail ?? `${created.bindHost}:${created.bindPort}`,
      })
    } catch (startError) {
      setError(normalizeError(startError).message)
    } finally {
      setStarting(false)
    }
  }

  const stop = async (id: string) => {
    try {
      setTunnels(await api.tunnelStop(tab.id, id))
      addToast({ kind: 'info', title: 'Forwarding rule stopped' })
    } catch (stopError) {
      setError(normalizeError(stopError).message)
    }
  }

  const dynamic = spec.kind === 'dynamic'
  const portLabel =
    spec.kind === 'remote' ? 'Remote bind port' : spec.kind === 'dynamic' ? 'Proxy port' : 'Local port'
  const targetLabel =
    spec.kind === 'remote' ? 'Local target host' : 'Remote target host'

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Port forwarding"
      description="Tunnels live inside this SSH connection and close with it."
      footer={
        <>
          <span className="modal__footer-note">
            <Network size={13} /> Bound to this session
          </span>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="tunnel-layout">
        <div className="tunnel-form">
          <div className="tunnel-kind">
            {(['local', 'remote', 'dynamic'] as const).map((kind) => (
              <button
                key={kind}
                className={cn(spec.kind === kind && 'is-active')}
                onClick={() => setSpec((current) => ({ ...current, kind }))}
              >
                {kind === 'local' ? 'Local' : kind === 'remote' ? 'Remote' : 'SOCKS5'}
              </button>
            ))}
          </div>
          <p className="tunnel-hint">
            {spec.kind === 'local'
              ? 'Open a local port and send it through the SSH server to a service on the remote network.'
              : spec.kind === 'remote'
                ? 'Ask the SSH server to listen on a remote port and forward it back to a service on this PC.'
                : 'Run a small SOCKS5 proxy on this PC. Apps can point at it to reach remote networks.'}
          </p>

          <div className="form-grid form-grid--two">
            <div className="field">
              <label className="field__label" htmlFor="tunnel-bind-host">
                {spec.kind === 'remote' ? 'Remote bind address' : 'Bind address'}
              </label>
              <input
                id="tunnel-bind-host"
                className="input"
                value={spec.bindHost}
                onChange={(event) =>
                  setSpec((current) => ({ ...current, bindHost: event.target.value }))
                }
                spellCheck={false}
              />
            </div>
            <div className="field">
              <label className="field__label" htmlFor="tunnel-bind-port">
                {portLabel}
              </label>
              <input
                id="tunnel-bind-port"
                className="input"
                type="number"
                min={0}
                max={65535}
                value={spec.bindPort}
                onChange={(event) =>
                  setSpec((current) => ({
                    ...current,
                    bindPort: Number.parseInt(event.target.value, 10) || 0,
                  }))
                }
              />
              <span className="field__hint">Use 0 to let the system choose.</span>
            </div>
          </div>

          {!dynamic && (
            <div className="form-grid form-grid--two">
              <div className="field">
                <label className="field__label" htmlFor="tunnel-target-host">
                  {targetLabel}
                </label>
                <input
                  id="tunnel-target-host"
                  className="input"
                  value={spec.targetHost}
                  onChange={(event) =>
                    setSpec((current) => ({ ...current, targetHost: event.target.value }))
                  }
                  spellCheck={false}
                />
              </div>
              <div className="field">
                <label className="field__label" htmlFor="tunnel-target-port">
                  Target port
                </label>
                <input
                  id="tunnel-target-port"
                  className="input"
                  type="number"
                  min={1}
                  max={65535}
                  value={spec.targetPort}
                  onChange={(event) =>
                    setSpec((current) => ({
                      ...current,
                      targetPort: Number.parseInt(event.target.value, 10) || 0,
                    }))
                  }
                />
              </div>
            </div>
          )}

          {error && <div className="tunnel-error">{error}</div>}
          <Button
            variant="primary"
            onClick={() => void start()}
            loading={starting}
            disabled={tab.status !== 'connected'}
          >
            <Waypoints size={14} /> Start forwarding
          </Button>
        </div>

        <div className="tunnel-list">
          <div className="tunnel-list__head">
            <strong>Active rules</strong>
            {loading && <Loader2 size={14} className="spin" />}
          </div>
          {tunnels.length === 0 && !loading ? (
            <div className="tunnel-empty">
              <Network size={20} />
              <span>No forwarding rules yet.</span>
            </div>
          ) : (
            tunnels.map((tunnel) => (
              <div className="tunnel-row" key={tunnel.id}>
                <span className="tunnel-row__icon">
                  <Network size={15} />
                </span>
                <div className="tunnel-row__copy">
                  <strong>
                    {tunnel.kind === 'dynamic' ? 'SOCKS5' : tunnel.kind}
                    <span>{tunnel.bindPort}</span>
                  </strong>
                  <span>{tunnel.detail}</span>
                </div>
                <button
                  className="tunnel-row__stop"
                  onClick={() => void stop(tunnel.id)}
                  title="Stop forwarding"
                >
                  <Square size={12} />
                </button>
              </div>
            ))
          )}
          <div className="tunnel-tip">
            <ArrowRight size={13} />
            <span>
              For a database on the remote LAN, forward local <code>15432</code> to{' '}
              <code>db.internal:5432</code>.
            </span>
          </div>
        </div>
      </div>
    </Modal>
  )
}
