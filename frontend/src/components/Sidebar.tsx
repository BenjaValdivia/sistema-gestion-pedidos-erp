import { NavLink } from 'react-router-dom'
import { Boxes, LayoutDashboard, Package, Receipt, ShoppingCart } from 'lucide-react'
import { ICON } from './ui'

export const NAV = [
  { to: '/', label: 'Panel general', icon: LayoutDashboard },
  { to: '/orders', label: 'Órdenes', icon: ShoppingCart },
  { to: '/inventory', label: 'Inventario', icon: Package },
  { to: '/billing', label: 'Facturación', icon: Receipt },
] as const

export function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gemini text-white">
        <Boxes size={20} strokeWidth={1.75} />
      </span>
      <div className="leading-tight">
        <p className="text-[15px] font-bold text-ink">ERP Pedidos</p>
        <p className="text-xs text-muted">Saga · Lakehouse</p>
      </div>
    </div>
  )
}

export function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 hidden w-[260px] flex-col bg-ice px-4 py-6 lg:flex">
      <div className="px-2">
        <Logo />
      </div>
      <nav className="mt-8 flex flex-col gap-1">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-medium transition ${
                isActive ? 'bg-celeste text-sapphire' : 'text-muted hover:bg-celeste/50 hover:text-ink'
              }`
            }
          >
            <Icon {...ICON} />
            {label}
          </NavLink>
        ))}
      </nav>
      <p className="mt-auto px-4 text-xs text-muted/80">Entorno local · Moto + Kafka</p>
    </aside>
  )
}
