import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'

export const ICON = { size: 18, strokeWidth: 1.75 } as const

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export function Card({ title, subtitle, actions, children, className }: {
  title?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cx('rounded-2xl bg-surface shadow-card', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 px-6 pt-5">
          <div>
            {title && <h2 className="text-base font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className="p-6">{children}</div>
    </section>
  )
}

type Variant = 'primary' | 'secondary' | 'gradient' | 'ghost'

export function Button({ variant = 'primary', loading, icon, children, className, disabled, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; icon?: ReactNode }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-sapphire text-white hover:bg-[#0842A0]',
    secondary: 'bg-ice text-sapphire hover:bg-celeste',
    gradient: 'bg-gemini text-white hover:brightness-110',
    ghost: 'text-muted hover:bg-ice hover:text-ink',
  }
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-skyglow focus-visible:ring-offset-2',
        'disabled:cursor-not-allowed disabled:opacity-60',
        styles[variant],
        className,
      )}
    >
      {loading ? <Loader2 {...ICON} className="animate-spin" /> : icon}
      {children}
    </button>
  )
}

const fieldBase =
  'w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/60 ' +
  'transition focus:border-skyglow focus:outline-none focus:ring-2 focus:ring-celeste'

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted/80">{hint}</span>}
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

export const Skeleton = ({ className }: { className?: string }) => (
  <div className={cx('animate-pulse rounded-lg bg-ice', className)} />
)

export function SkeletonRows({ rows = 4, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r}>
          {Array.from({ length: cols }).map((_, c) => (
            <td key={c} className="px-4 py-3.5">
              <Skeleton className="h-4 w-full max-w-[140px]" />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-bad-bg px-4 py-3 text-sm text-bad-fg" role="alert">
      <AlertCircle {...ICON} className="shrink-0" />
      <span>{message}</span>
    </div>
  )
}

export function EmptyState({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center">
      <div className="rounded-full bg-ice p-3 text-sapphire">{icon}</div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {hint && <p className="max-w-sm text-sm text-muted">{hint}</p>}
    </div>
  )
}

/** Tabla sin bordes verticales, filas con separador sutil y hover en cloud. */
export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="-mx-6 overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead>
          <tr className="bg-ice text-xs font-medium text-muted">
            {head.map((h, i) => (
              <th key={i} className="whitespace-nowrap px-4 py-3 first:pl-6 last:pr-6 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline [&>tr]:transition [&>tr:hover]:bg-cloud [&_td:first-child]:pl-6 [&_td:last-child]:pr-6">
          {children}
        </tbody>
      </table>
    </div>
  )
}

export const Td = ({ children, className }: { children: ReactNode; className?: string }) => (
  <td className={cx('px-4 py-3.5 align-middle text-ink', className)}>{children}</td>
)

export const Mono = ({ children, title }: { children: ReactNode; title?: string }) => (
  <span className="whitespace-nowrap font-mono text-[13px] tabular-nums" title={title}>
    {children}
  </span>
)
