import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'

export const ICON = { size: 16, strokeWidth: 1.75 } as const

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/* ---------- Superficies ---------- */

export function Card({ title, subtitle, actions, toolbar, children, flush, className }: {
  title?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  toolbar?: ReactNode
  children: ReactNode
  /** Sin padding interno (tablas a sangre) */
  flush?: boolean
  className?: string
}) {
  return (
    <section className={cx('rounded-lg border border-line bg-surface', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      {toolbar && <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">{toolbar}</div>}
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  )
}

/* ---------- Controles ---------- */

type Variant = 'primary' | 'secondary' | 'ghost'
type Size = 'sm' | 'md'

export function Button({ variant = 'primary', size = 'md', loading, icon, children, className, disabled, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean; icon?: ReactNode }) {
  const variants: Record<Variant, string> = {
    primary: 'bg-accent text-white hover:bg-accent-hover',
    secondary: 'border border-field bg-surface text-ink hover:bg-subtle',
    ghost: 'text-muted hover:bg-subtle hover:text-ink',
  }
  const sizes: Record<Size, string> = { sm: 'h-8 px-2.5 text-[13px]', md: 'h-9 px-3.5 text-sm' }
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-1',
        'disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
    >
      {loading ? <Loader2 {...ICON} className="animate-spin" /> : icon}
      {children}
    </button>
  )
}

const fieldBase =
  'h-9 w-full rounded-md border border-field bg-surface px-3 text-sm text-ink placeholder:text-slate-400 ' +
  'transition-colors focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent disabled:bg-subtle'

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  )
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...rest }, ref) => <input ref={ref} {...rest} className={cx(fieldBase, className)} />,
)
Input.displayName = 'Input'

export const Select = ({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...rest} className={cx(fieldBase, 'pr-8', className)}>
    {children}
  </select>
)

/** Control segmentado (filtros de tabla). */
export function Segmented<T extends string>({ value, onChange, options }: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string; count?: number }[]
}) {
  return (
    <div className="inline-flex flex-wrap rounded-md border border-line bg-subtle p-0.5" role="tablist">
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cx(
              'flex h-7 items-center gap-1.5 rounded px-2.5 text-[13px] font-medium transition-colors',
              active ? 'bg-surface text-ink shadow-[0_0_0_1px_#E2E8F0]' : 'text-muted hover:text-ink',
            )}
          >
            {o.label}
            {o.count != null && <span className="tabular-nums text-xs text-muted">{o.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

/* ---------- Estados ---------- */

export const Skeleton = ({ className }: { className?: string }) => (
  <div className={cx('animate-pulse rounded bg-subtle', className)} />
)

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-bad-bg bg-bad-bg/60 px-3 py-2 text-[13px] text-bad-fg" role="alert">
      <AlertCircle {...ICON} className="shrink-0" />
      <span>{message}</span>
    </div>
  )
}

export function EmptyState({ icon, title, hint, action }: { icon: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-4 py-12 text-center">
      <div className="mb-1 text-slate-400">{icon}</div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {hint && <p className="max-w-sm text-[13px] text-muted">{hint}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}

/* ---------- Tabla densa ---------- */

export interface Column {
  label: string
  align?: 'left' | 'right'
  /** Clase de ancho (tabla con layout fijo), ej. 'w-[120px]' */
  width?: string
}

export function Table({ columns, children, minWidth = 'min-w-[880px]' }: {
  columns: Column[]
  children: ReactNode
  minWidth?: string
}) {
  return (
    <div className="overflow-x-auto">
      <table className={cx('w-full table-fixed border-collapse text-[13px]', minWidth)}>
        <thead>
          <tr className="border-b border-line bg-subtle">
            {columns.map((c, i) => (
              <th
                key={i}
                scope="col"
                className={cx(
                  'h-9 px-3 text-xs font-medium text-muted first:pl-4 last:pr-4',
                  c.align === 'right' ? 'text-right' : 'text-left',
                  c.width,
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line [&>tr:hover]:bg-canvas">{children}</tbody>
      </table>
    </div>
  )
}

export const Td = ({ children, align, className, title }: {
  children: ReactNode
  align?: 'left' | 'right'
  className?: string
  title?: string
}) => (
  <td
    title={title}
    className={cx(
      'h-11 px-3 align-middle text-ink first:pl-4 last:pr-4',
      align === 'right' && 'text-right tabular-nums',
      className,
    )}
  >
    {children}
  </td>
)

export function SkeletonRows({ rows = 6, cols }: { rows?: number; cols: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r}>
          {Array.from({ length: cols }).map((_, c) => (
            <td key={c} className="h-11 px-3 first:pl-4 last:pr-4">
              <Skeleton className="h-3.5 w-3/4" />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

export const Mono = ({ children, title, className }: { children: ReactNode; title?: string; className?: string }) => (
  <span className={cx('whitespace-nowrap font-mono text-[12px] tabular-nums', className)} title={title}>
    {children}
  </span>
)

/** Valor numérico de tabla: alineado por cifras. */
export const Num = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cx('whitespace-nowrap tabular-nums', className)}>{children}</span>
)
