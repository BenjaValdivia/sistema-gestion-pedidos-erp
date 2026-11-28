import { useState } from 'react'
import { ChevronRight, Database, Layers, Play, Radio, Table2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { api } from '../api/client'
import type { EtlRun, LakeStats, SinkHealth } from '../api/types'
import { KpiCard } from '../components/KpiCard'
import { Meter } from '../components/Meter'
import { useToast } from '../components/Toast'
import { Button, Card, ErrorBanner, Skeleton } from '../components/ui'
import { compactMoney, dateTime, money, num, timeAgo } from '../lib/format'
import { usePolling } from '../lib/usePolling'

export default function Dashboard() {
  const toast = useToast()
  const summary = usePolling(api.analyticsSummary, 15_000)
  const products = usePolling(api.listProducts, 15_000)
  const invoices = usePolling(api.listInvoices, 15_000)
  const etl = usePolling(api.etlStatus, 10_000)
  const lake = usePolling(api.lakeStats, 10_000)
  const sink = usePolling(api.sinkHealth, 5_000)
  const [running, setRunning] = useState(false)

  const s = summary.data?.available ? summary.data : null
  const paid = invoices.data?.filter((i) => i.status === 'PAID').length ?? 0
  const failed = (invoices.data?.length ?? 0) - paid
  const outOfStock = products.data?.filter((p) => p.available_stock === 0).length ?? 0

  async function runPipeline() {
    setRunning(true)
    try {
      const r = await api.runEtl()
      toast({
        kind: 'success',
        title: 'Pipeline ejecutado',
        message: `${num(r.bronze.valid_events)} eventos procesados · ${num(r.gold.fact_orders)} líneas en fact_orders (${r.duration_ms} ms)`,
      })
      await Promise.all([summary.refresh(), etl.refresh(), lake.refresh()])
    } catch (e) {
      toast({ kind: 'error', title: 'El pipeline falló', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Ventas totales"
          loading={summary.loading}
          value={s ? compactMoney(s.total_sales) : '—'}
          title={s ? money(s.total_sales) : undefined}
          detail={s ? `Al corte de ${timeAgo(s.as_of)}` : 'Sin datos analíticos aún'}
        />
        <KpiCard
          label="Órdenes completadas"
          loading={summary.loading}
          value={s ? num(s.confirmed_orders) : '—'}
          detail={s ? `de ${num(s.total_orders)} · ${num(s.cancelled_orders)} canceladas` : 'Sin datos analíticos aún'}
        />
        <KpiCard
          label="Productos en catálogo"
          loading={products.loading}
          value={products.data ? num(products.data.length) : '—'}
          detail={products.data ? (outOfStock ? `${num(outOfStock)} sin stock disponible` : 'Todos con stock disponible') : products.error ?? undefined}
        />
        <KpiCard
          label="Facturas emitidas"
          loading={invoices.loading}
          value={invoices.data ? num(invoices.data.length) : '—'}
          detail={invoices.data ? `${num(paid)} pagadas · ${num(failed)} rechazadas` : invoices.error ?? undefined}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3 xl:items-start">
        <MedallionMonitor
          className="xl:col-span-2"
          lake={lake.data}
          lastRun={etl.data?.last_run ?? null}
          sink={sink.data}
          error={lake.error}
          running={running || !!etl.data?.running}
          onRun={runPipeline}
        />

        <Card title="Productos más vendidos" subtitle="Ingresos por órdenes confirmadas">
          {summary.loading ? (
            <div className="space-y-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div>
          ) : !s || s.top_products.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-muted">Aún no hay ventas confirmadas en el análisis.</p>
          ) : (
            <ul className="space-y-3.5">
              {s.top_products.map((p) => (
                <li key={p.sku}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="min-w-0 truncate font-medium text-ink" title={p.sku}>{p.product_name ?? p.sku}</span>
                    <span className="shrink-0 tabular-nums text-ink" title={money(p.revenue)}>{compactMoney(p.revenue)}</span>
                  </div>
                  <Meter value={p.revenue} max={s.top_products[0].revenue} label={`${p.sku}: ${money(p.revenue)}`} />
                  <p className="mt-1 text-xs tabular-nums text-muted">{num(p.units)} {p.units === 1 ? 'unidad' : 'unidades'} · {num(p.orders)} {p.orders === 1 ? 'orden' : 'órdenes'}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

interface Stage { name: string; icon: LucideIcon; value: string; unit: string; note: string }

function MedallionMonitor({ lake, lastRun, sink, error, running, onRun, className }: {
  lake: LakeStats | null
  lastRun: EtlRun | null
  sink: SinkHealth | null
  error: string | null
  running: boolean
  onRun: () => void
  className?: string
}) {
  const stages: Stage[] = [
    {
      name: 'Kafka',
      icon: Radio,
      value: sink ? num(sink.sink.ingested) : '—',
      unit: 'eventos desde el arranque del sink',
      note: !sink ? '' : !sink.sink.connected ? 'Sink desconectado' : sink.sink.last_ingested_at ? `Último ${timeAgo(sink.sink.last_ingested_at)}` : 'Conectado, sin eventos nuevos',
    },
    {
      name: 'Bronze',
      icon: Database,
      value: lake?.bronze.objects != null ? num(lake.bronze.objects) : '—',
      unit: 'eventos crudos (JSON)',
      note: lake?.bronze.groups ? `${Object.keys(lake.bronze.groups).length} tópicos` : '',
    },
    {
      name: 'Silver',
      icon: Layers,
      value: lastRun ? num(lastRun.bronze.valid_events - lastRun.bronze.duplicates_removed) : '—',
      unit: 'eventos validados',
      note: lastRun ? `${num(lastRun.bronze.rejected_events)} rechazados · ${num(lastRun.bronze.duplicates_removed)} duplicados` : '',
    },
    {
      name: 'Gold',
      icon: Table2,
      value: lastRun ? num(lastRun.gold.fact_orders) : '—',
      unit: 'filas en fact_orders',
      note: lastRun ? `${Object.keys(lastRun.gold).length} tablas Parquet` : '',
    },
  ]

  return (
    <Card
      className={className}
      title="Monitor del Data Lake (Medallion)"
      subtitle={lastRun ? `Última ejecución ${dateTime(lastRun.finished_at)} · ${lastRun.duration_ms} ms` : 'El pipeline aún no se ha ejecutado'}
      actions={
        <Button size="sm" loading={running} icon={<Play size={14} strokeWidth={2} />} onClick={onRun}>
          {running ? 'Ejecutando…' : 'Ejecutar pipeline'}
        </Button>
      }
      flush
    >
      {error && <div className="p-4 pb-0"><ErrorBanner message={`Data Lake: ${error}`} /></div>}
      <ol className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        {stages.map((st, i) => (
          <li key={st.name} className="relative px-4 py-4">
            <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">
              <st.icon size={14} strokeWidth={1.75} />
              {st.name}
              {i < stages.length - 1 && <ChevronRight size={14} strokeWidth={1.75} className="ml-auto text-slate-300 lg:hidden" aria-hidden />}
            </div>
            <p className="mt-2 text-xl font-semibold tabular-nums text-ink">{st.value}</p>
            <p className="text-xs text-muted">{st.unit}</p>
            {st.note && <p className="mt-1.5 text-xs text-slate-500">{st.note}</p>}
            {running && i > 0 && (
              <div className="absolute inset-x-4 bottom-0 h-0.5 overflow-hidden bg-accent-soft">
                <div className="h-full w-1/3 animate-[progress_1.1s_ease-in-out_infinite] bg-accent" />
              </div>
            )}
          </li>
        ))}
      </ol>
      {lastRun && (
        <div className="border-t border-line px-4 py-2.5">
          <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
            {Object.entries(lastRun.gold).map(([t, rows]) => (
              <div key={t} className="flex gap-1.5">
                <dt className="font-mono text-muted">{t}</dt>
                <dd className="tabular-nums text-ink">{num(rows)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Card>
  )
}
