import { NavLink } from 'react-router-dom'
import { Boxes, LayoutDashboard, Package, Receipt, ShoppingCart, X } from 'lucide-react'
import { cx, ICON } from './ui'

export const NAV = [
  { to: '/', label: 'Panel general', icon: LayoutDashboard, section: 'Análisis' },
  { to: '/orders', label: 'Órdenes', icon: ShoppingCart, section: 'Operaciones' },
  { to: '/inventory', label: 'Inventario', icon: Package, section: 'Operaciones' },
  { to: '/billing', label: 'Facturación', icon: Receipt, section: 'Operaciones' },
] as const

const SECTIONS = ['Análisis', 'Operaciones'] as const

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <>
      {/* Overlay en pantallas sin sidebar fijo */}
      {open && <div className="fixed inset-0 z-40 bg-slate-900/25 lg:hidden" onClick={onClose} aria-hidden />}
      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-50 flex w-[220px] flex-col border-r border-line bg-canvas transition-transform lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-accent text-white">
              <Boxes size={15} strokeWidth={2} />
            </span>
            <span className="text-sm font-semibold text-ink">ERP Pedidos</span>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-muted hover:bg-subtle lg:hidden" aria-label="Cerrar menú">
            <X {...ICON} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3">
          {SECTIONS.map((section) => (
            <div key={section} className="mb-4">
              <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{section}</p>
              <div className="flex flex-col gap-0.5">
                {NAV.filter((n) => n.section === section).map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={to === '/'}
                    onClick={onClose}
                    className={({ isActive }) =>
                      cx(
                        'flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] font-medium transition-colors',
                        isActive ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-subtle hover:text-ink',
                      )
                    }
                  >
                    <Icon {...ICON} />
                    {label}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-line px-4 py-3 text-xs text-muted">
          Entorno local
        </div>
      </aside>
    </>
  )
}
