import { useLocation, useNavigate } from 'react-router-dom'
import { Menu, Plus } from 'lucide-react'
import { api } from '../api/client'
import type { ServiceKey } from '../api/client'
import { usePolling } from '../lib/usePolling'
import { NAV } from './Sidebar'
import { Button, cx, ICON } from './ui'

const SERVICES: { key: ServiceKey; label: string; port: number }[] = [
  { key: 'inventory', label: 'Inventario', port: 8001 },
  { key: 'orders', label: 'Órdenes', port: 8002 },
  { key: 'billing', label: 'Facturación', port: 8003 },
  { key: 'datalake', label: 'Data Lake', port: 8004 },
]

async function checkAll() {
  const results = await Promise.allSettled(SERVICES.map((s) => api.health(s.key)))
  return results.map((r) => r.status === 'fulfilled' && r.value.status === 'ok')
}

/** Indicador discreto: un punto por servicio + resumen en texto. */
function HealthIndicator() {
  const { data } = usePolling(checkAll, 10_000)
  const down = data ? SERVICES.filter((_, i) => !data[i]) : []
  const summary = !data ? 'Verificando servicios' : down.length === 0 ? 'Servicios operativos' : `${down.map((s) => s.label).join(', ')} sin respuesta`
  const detail = SERVICES.map((s, i) => `${s.label} (:${s.port}): ${!data ? '…' : data[i] ? 'operativo' : 'sin respuesta'}`).join('\n')

  return (
    <div className="flex items-center gap-2 text-xs text-muted" title={detail}>
      <span className="flex items-center gap-1" aria-hidden>
        {SERVICES.map((s, i) => (
          <span key={s.key} className={cx('h-1.5 w-1.5 rounded-full', !data ? 'bg-slate-300' : data[i] ? 'bg-ok-fg' : 'bg-bad-fg')} />
        ))}
      </span>
      <span className={cx('hidden sm:inline', down.length > 0 && 'font-medium text-bad-fg')}>{summary}</span>
      <span className="sr-only sm:hidden">{summary}</span>
    </div>
  )
}

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const current = NAV.find((n) => (n.to === '/' ? pathname === '/' : pathname.startsWith(n.to)))

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-surface px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <button onClick={onMenu} className="rounded-md p-1.5 text-muted hover:bg-subtle lg:hidden" aria-label="Abrir menú">
          <Menu {...ICON} />
        </button>
        <h1 className="truncate text-[15px] font-semibold text-ink">{current?.label ?? 'ERP'}</h1>
      </div>
      <div className="flex items-center gap-4">
        <HealthIndicator />
        <Button icon={<Plus {...ICON} />} onClick={() => navigate('/orders?new=1')}>
          Nueva orden
        </Button>
      </div>
    </header>
  )
}
