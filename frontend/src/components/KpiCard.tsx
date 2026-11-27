import type { ReactNode } from 'react'
import { Skeleton } from './ui'

/** Stat tile: etiqueta, valor principal (compacto) y una línea de contexto. */
export function KpiCard({ label, value, detail, icon, loading, title }: {
  label: string
  value: ReactNode
  detail?: ReactNode
  icon: ReactNode
  loading?: boolean
  title?: string
}) {
  return (
    <div className="rounded-2xl bg-surface p-5 shadow-card transition hover:shadow-[0_2px_8px_rgba(11,87,208,0.10)]">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-muted">{label}</span>
        <span className="rounded-full bg-ice p-2 text-sapphire">{icon}</span>
      </div>
      {loading ? (
        <>
          <Skeleton className="mt-4 h-8 w-28" />
          <Skeleton className="mt-2 h-4 w-36" />
        </>
      ) : (
        <>
          <p className="mt-3 text-[28px] font-semibold leading-tight tracking-tight text-ink tabular-nums" title={title}>
            {value}
          </p>
          {detail && <p className="mt-1 text-sm text-muted">{detail}</p>}
        </>
      )}
    </div>
  )
}
