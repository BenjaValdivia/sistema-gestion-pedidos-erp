import { useState } from 'react'
import {
  ArrowRight, CheckCircle2, Database, Layers, Package, Radio, Receipt, Sparkles, Star, TrendingUp,
} from 'lucide-react'
import { api } from '../api/client'
import type { EtlRun, LakeStats, SinkHealth } from '../api/types'
import { KpiCard } from '../components/KpiCard'
import { Meter } from '../components/Meter'
import { useToast } from '../components/Toast'
import { Button, Card, EmptyState, ErrorBanner, ICON, Skeleton } from '../components/ui'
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
  const lowStock = products.data?.filter((p) => p.available_stock === 0).length ?? 0

  async function runPipeline() {
    setRunning(true)
    try {
      const r = await api.runEtl()
      toast({
        kind: 'success',
        title: 'Pipeline Medallion ejecutado',
        message: `${num(r.bronze.valid_events)} eventos válidos → ${num(r.gold.fact_orders)} líneas en fact_orders (${r.duration_ms} ms)`,
      })
      await Promise.all([summary.refresh(), etl.refresh(), lake.refresh()])
    } catch (e) {
      toast({ kind: 'error', title: 'El pipeline falló', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Ventas totales"
          icon={<TrendingUp {...ICON} />}
          loading={summary.loading}
          value={s ? compactMoney(s.total_sales) : '—'}
          title={s ? money(s.total_sales) : undefined}
          detail={s ? `Gold · ${timeAgo(s.as_of)}` : 'Ejecuta el pipeline para calcular'}
        />
        <KpiCard
          label="Órdenes completadas"
          icon={<CheckCircle2 {...ICON} />}
          loading={summary.loading}
          value={s ? num(s.confirmed_orders) : '—'}
          detail={s ? `de ${num(s.total_orders)} · ${num(s.cancelled_orders)} canceladas` : 'Sin datos en Gold'}
        />
        <KpiCard
          label="Productos en catálogo"
          icon={<Package {...ICON} />}
          loading={products.loading}
          value={products.data ? num(products.data.length) : '—'}
          detail={products.data ? (lowStock ? `${lowStock} sin stock disponible` : 'Todos con stock') : products.error ?? undefined}
        />
        <KpiCard
          label="Facturas emitidas"
          icon={<Receipt {...ICON} />}
          loading={invoices.loading}
          value={invoices.data ? num(invoices.data.length) : '—'}
          detail={invoices.data ? `${num(paid)} pagadas · ${num(failed)} rechazadas` : invoices.error ?? undefined}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3 xl:items-start">
        <MedallionMonitor
          className="xl:col-span-2"
          lake={lake.data}
          lastRun={etl.data?.last_run ?? null}
          sink={sink.data}
          error={lake.error}
          running={running || !!etl.data?.running}
          onRun={runPipeline}
        />

        <Card title="Productos más vendidos" subtitle="Ingresos de órdenes confirmadas (Gold)">
          {summary.loading ? (
            <div className="space-y-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          ) : !s || s.top_products.length === 0 ? (
            <EmptyState icon={<Star {...ICON} />} title="Aún no hay ventas en Gold" hint="Confirma algunas órdenes y ejecuta el pipeline." />
          ) : (
            <ul className="space-y-4">
              {s.top_products.map((p) => (
                <li key={p.sku}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{p.product_name ?? p.sku}</p>
                      <p className="font-mono text-xs text-muted">{p.sku} · {num(p.units)} u.</p>
                    </div>
                    <span className="shrink-0 font-mono text-sm tabular-nums text-ink">{compactMoney(p.revenue)}</span>
                  </div>
                  <Meter value={p.revenue} max={s.top_products[0].revenue} label={`${p.sku}: ${money(p.revenue)}`} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

function MedallionMonitor({ lake, lastRun, sink, error, running, onRun, className }: {
  lake: LakeStats | null
  lastRun: EtlRun | null
  sink: SinkHealth | null
  error: string | null
  running: boolean
  onRun: () => void
  className?: string
}) {
  const stages = [
    {
      name: 'Kafka',
      icon: Radio,
      value: sink ? num(sink.sink.ingested) : '—',
      unit: 'eventos desde el arranque del sink',
      note: !sink
        ? ''
        : !sink.sink.connected
          ? 'Sink desconectado de Kafka'
          : sink.sink.last_ingested_at
            ? `Último: ${timeAgo(sink.sink.last_ingested_at)}`
            : 'Conectado · sin eventos nuevos',
    },
    {
      name: 'Bronze',
      icon: Database,
      value: lake?.bronze.objects != null ? num(lake.bronze.objects) : '—',
      unit: 'JSON crudos',
      note: lake?.bronze.groups ? `${Object.keys(lake.bronze.groups).length} tópicos` : '',
    },
    {
      name: 'Silver',
      icon: Layers,
      value: lastRun ? num(lastRun.bronze.valid_events - lastRun.bronze.duplicates_removed) : '—',
      unit: 'eventos limpios',
      note: lastRun ? `${lastRun.bronze.rejected_events} rechazados · ${lastRun.bronze.duplicates_removed} duplicados` : '',
    },
    {
      name: 'Gold',
      icon: Sparkles,
      value: lastRun ? num(lastRun.gold.fact_orders) : '—',
      unit: 'filas en fact_orders',
      note: lastRun ? `${Object.keys(lastRun.gold).length} tablas Parquet` : '',
    },
  ]

  return (
    <Card
      className={className}
      title="Monitor del Data Lake Medallion"
      subtitle={lastRun ? `Última corrida: ${dateTime(lastRun.finished_at)} · ${lastRun.duration_ms} ms` : 'El pipeline aún no se ha ejecutado'}
      actions={
        <Button variant="gradient" loading={running} icon={<Sparkles {...ICON} />} onClick={onRun}>
          {running ? 'Ejecutando…' : 'Ejecutar pipeline Medallion'}
        </Button>
      }
    >
      {error && <div className="mb-4"><ErrorBanner message={`Data Lake: ${error}`} /></div>}
      <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stages.map((st, i) => (
          <li key={st.name} className="relative rounded-2xl bg-cloud p-4">
            <div className="flex items-center gap-2 text-sapphire">
              <st.icon {...ICON} />
              <span className="text-sm font-semibold">{st.name}</span>
            </div>
            <p className="mt-3 text-2xl font-semibold tabular-nums text-ink">{st.value}</p>
            <p className="text-xs text-muted">{st.unit}</p>
            {st.note && <p className="mt-2 text-xs text-muted/90">{st.note}</p>}
            {running && i > 0 && <div className="absolute inset-x-4 bottom-2 h-1 overflow-hidden rounded-full bg-celeste"><div className="h-full w-1/3 animate-[slide_1.1s_ease-in-out_infinite] rounded-full bg-skyglow" /></div>}
            {i < stages.length - 1 && (
              <ArrowRight size={16} strokeWidth={1.75} className="absolute -right-2.5 top-1/2 hidden -translate-y-1/2 text-skyglow lg:block" aria-hidden />
            )}
          </li>
        ))}
      </ol>
      {lastRun && (
        <div className="mt-5 flex flex-wrap gap-2 text-xs">
          {Object.entries(lastRun.gold).map(([t, rows]) => (
            <span key={t} className="rounded-full bg-ice px-3 py-1.5 text-muted">
              <span className="font-mono text-ink">{t}</span> · {num(rows)} filas
            </span>
          ))}
        </div>
      )}
    </Card>
  )
}
