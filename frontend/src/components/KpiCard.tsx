import type { ReactNode } from 'react'
import { Skeleton } from './ui'

/** Stat tile compacto: etiqueta, valor y una línea de contexto. */
export function KpiCard({ label, value, detail, loading, title }: {
  label: string
  value: ReactNode
  detail?: ReactNode
  loading?: boolean
  title?: string
}) {
  return (
    <div className="rounded-lg border border-line bg-surface px-4 py-3.5">
      <p className="text-[13px] font-medium text-muted">{label}</p>
      {loading ? (
        <>
          <Skeleton className="mt-2 h-7 w-24" />
          <Skeleton className="mt-2 h-3.5 w-32" />
        </>
      ) : (
        <>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tabular-nums" title={title}>
            {value}
          </p>
          {detail && <p className="mt-0.5 truncate text-xs text-muted">{detail}</p>}
        </>
      )}
    </div>
  )
}
