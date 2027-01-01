import {
  ArrowDown,
  ArrowUp,
  Clock3,
  Cpu,
  HardDrive,
  MemoryStick,
  MonitorOff,
  Server,
  Users,
} from 'lucide-react'
import type { RemoteStats } from '../types'
import { formatRate, formatUptime } from '../lib/utils'

export function RemoteStatsBar({
  stats,
  error,
}: {
  stats?: RemoteStats | null
  error?: string | null
}) {
  if (!stats) {
    if (!error) return null
    return (
      <span className="remote-stats__error" title={error}>
        <MonitorOff size={12} /> Monitoring unavailable
      </span>
    )
  }

  const cpu = Math.max(0, Math.min(100, stats.cpuPercent))
  const memoryPercent =
    stats.memoryTotal > 0 ? (stats.memoryUsed / stats.memoryTotal) * 100 : 0
  const diskPercent = stats.diskTotal > 0 ? (stats.diskUsed / stats.diskTotal) * 100 : 0
  const memoryUsed = formatGigabytes(stats.memoryUsed)
  const memoryTotal = formatGigabytes(stats.memoryTotal)

  return (
    <div className="remote-stats">
      <span className="remote-stat remote-stat--host" title={`${stats.hostname} · ${stats.username}`}>
        <Server size={12} />
        <span className="remote-stat__hostname">{stats.hostname}</span>
      </span>
      <span
        className="remote-stat"
        title={`CPU usage ${cpu.toFixed(1)}% · ${stats.collectedAt ? 'live' : 'waiting'}`}
      >
        <Cpu size={12} />
        <span>{cpu.toFixed(0)}%</span>
        <span className="remote-stat__bar">
          <i
            style={{
              width: `${cpu}%`,
              background:
                cpu >= 85
                  ? 'var(--danger)'
                  : cpu >= 60
                    ? 'var(--warning)'
                    : 'var(--success)',
            }}
          />
        </span>
      </span>
      <span
        className="remote-stat remote-stat--memory"
        title={`RAM ${memoryPercent.toFixed(0)}% used`}
      >
        <MemoryStick size={12} />
        <span>
          {memoryUsed} <em>/ {memoryTotal}</em>
        </span>
      </span>
      <span className="remote-stat remote-stat--net" title="Outgoing / upload">
        <ArrowUp size={12} />
        <span>{formatRate(stats.txBytesPerSec)}</span>
      </span>
      <span className="remote-stat remote-stat--net" title="Incoming / download">
        <ArrowDown size={12} />
        <span>{formatRate(stats.rxBytesPerSec)}</span>
      </span>
      <span className="remote-stat remote-stat--uptime" title="Server uptime">
        <Clock3 size={12} />
        <span>{formatUptime(stats.uptimeSeconds)}</span>
      </span>
      <span className="remote-stat remote-stat--users" title="Signed-in users">
        <Users size={12} />
        <span>
          {stats.username}
          {stats.userCount > 0 ? ` (${stats.userCount})` : ''}
        </span>
      </span>
      <span
        className="remote-stat"
        title={`Disk ${diskPercent.toFixed(0)}% used · ${formatGigabytes(stats.diskUsed)} of ${formatGigabytes(stats.diskTotal)}`}
      >
        <HardDrive size={12} />
        <span>{diskPercent.toFixed(0)}%</span>
        <span className="remote-stat__bar remote-stat__bar--disk">
          <i
            style={{
              width: `${diskPercent}%`,
              background:
                diskPercent >= 90
                  ? 'var(--danger)'
                  : diskPercent >= 75
                    ? 'var(--warning)'
                    : 'var(--brand)',
            }}
          />
        </span>
      </span>
    </div>
  )
}

function formatGigabytes(bytes: number): string {
  if (!bytes) return '0 GB'
  const value = bytes / 1024 ** 3
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} GB`
}
