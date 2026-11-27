import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { api } from '../api/client'
import type { ServiceKey } from '../api/client'
import { usePolling } from '../lib/usePolling'
import { NAV, Logo } from './Sidebar'
import { Button, ICON } from './ui'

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

function HealthPills() {
  const { data } = usePolling(checkAll, 10_000)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {SERVICES.map((s, i) => {
        const up = data?.[i]
        const known = data !== null
        return (
          <span
            key={s.key}
            title={`${s.label} (:${s.port}) — ${!known ? 'verificando' : up ? 'operativo' : 'sin respuesta'}`}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
              !known ? 'bg-ice text-muted' : up ? 'bg-ok-bg text-ok-fg' : 'bg-bad-bg text-bad-fg'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${!known ? 'bg-muted/50' : up ? 'bg-ok-fg' : 'bg-bad-fg'}`} />
            {s.label}
            {known && !up && <span className="sr-only">caído</span>}
          </span>
        )
      })}
    </div>
  )
}

export function Topbar() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const current = NAV.find((n) => (n.to === '/' ? pathname === '/' : pathname.startsWith(n.to)))

  return (
    <header className="sticky top-0 z-30 bg-cloud/85 backdrop-blur">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <div className="flex items-center gap-4">
          <div className="lg:hidden">
            <Logo />
          </div>
          <h1 className="hidden text-xl font-semibold text-ink lg:block">{current?.label ?? 'ERP'}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <HealthPills />
          <Button icon={<Plus {...ICON} />} onClick={() => navigate('/orders?new=1')} className="py-2">
            Nueva orden
          </Button>
        </div>
      </div>
      {/* Navegación compacta para pantallas sin sidebar */}
      <nav className="flex gap-1 overflow-x-auto px-4 pb-3 lg:hidden">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              `flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-sm font-medium transition ${
                isActive ? 'bg-celeste text-sapphire' : 'bg-ice text-muted'
              }`
            }
          >
            <Icon size={16} strokeWidth={1.75} />
            {label}
          </NavLink>
        ))}
      </nav>
    </header>
  )
}
