import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, RefreshCw, ShoppingCart, Trash2 } from 'lucide-react'
import { api } from '../api/client'
import type { Order, OrderStatus, Product } from '../api/types'
import { Drawer } from '../components/Drawer'
import { StatusBadge } from '../components/StatusBadge'
import { useToast } from '../components/Toast'
import {
  Button, Card, EmptyState, ErrorBanner, Field, ICON, Input, Mono, Segmented, Select, SkeletonRows, Table, Td,
} from '../components/ui'
import type { Column } from '../components/ui'
import { dateShort, dateTime, money, shortId } from '../lib/format'
import { usePolling } from '../lib/usePolling'

interface Line { sku: string; quantity: number }
type Filter = OrderStatus | 'ALL'

const COLUMNS: Column[] = [
  { label: 'Orden', width: 'w-[92px]' },
  { label: 'Cliente', width: 'w-[100px]' },
  { label: 'Ítems', width: 'w-[18%]' },
  { label: 'Total', align: 'right', width: 'w-[116px]' },
  { label: 'Estado', width: 'w-[136px]' },
  { label: 'Detalle' },
  { label: 'Creada', align: 'right', width: 'w-[116px]' },
]

export default function Orders() {
  const [params, setParams] = useSearchParams()
  const orders = usePolling(api.listOrders, 3_000)
  const products = usePolling(api.listProducts, 10_000)
  const [filter, setFilter] = useState<Filter>('ALL')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const closeDrawer = useCallback(() => setDrawerOpen(false), [])

  // "Nueva orden" desde el topbar abre el drawer
  useEffect(() => {
    if (params.get('new')) {
      setDrawerOpen(true)
      setParams({}, { replace: true })
    }
  }, [params, setParams])

  const all = orders.data ?? []
  const counts = all.reduce<Record<string, number>>((acc, o) => ({ ...acc, [o.status]: (acc[o.status] ?? 0) + 1 }), {})
  const visible = all.filter((o) => filter === 'ALL' || o.status === filter)

  return (
    <>
      <Card
        title="Órdenes de compra"
        subtitle="Seguimiento del estado de cada pedido. Se actualiza automáticamente."
        actions={
          <>
            <Button variant="ghost" size="sm" icon={<RefreshCw size={14} strokeWidth={1.75} />} onClick={orders.refresh}>
              Actualizar
            </Button>
            <Button size="sm" icon={<Plus size={14} strokeWidth={2} />} onClick={() => setDrawerOpen(true)}>
              Nueva orden
            </Button>
          </>
        }
        toolbar={
          <Segmented<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'ALL', label: 'Todas', count: all.length },
              { value: 'PENDING', label: 'Pendientes', count: counts.PENDING ?? 0 },
              { value: 'STOCK_RESERVED', label: 'En proceso', count: counts.STOCK_RESERVED ?? 0 },
              { value: 'CONFIRMED', label: 'Confirmadas', count: counts.CONFIRMED ?? 0 },
              { value: 'CANCELLED', label: 'Canceladas', count: counts.CANCELLED ?? 0 },
            ]}
          />
        }
        flush
      >
        {orders.error && <div className="p-4 pb-0"><ErrorBanner message={`No se pudieron cargar las órdenes: ${orders.error}`} /></div>}
        <Table columns={COLUMNS}>
          {orders.loading ? (
            <SkeletonRows cols={COLUMNS.length} />
          ) : visible.length === 0 ? (
            <tr>
              <td colSpan={COLUMNS.length}>
                <EmptyState
                  icon={<ShoppingCart size={20} strokeWidth={1.5} />}
                  title={filter === 'ALL' ? 'Aún no hay órdenes' : 'No hay órdenes con este estado'}
                  hint={filter === 'ALL' ? 'Las órdenes creadas aparecerán aquí.' : undefined}
                  action={filter === 'ALL' && <Button size="sm" icon={<Plus size={14} />} onClick={() => setDrawerOpen(true)}>Nueva orden</Button>}
                />
              </td>
            </tr>
          ) : (
            visible.map((o) => <OrderRow key={o.order_id} order={o} />)
          )}
        </Table>
      </Card>

      <NewOrderDrawer
        open={drawerOpen}
        onClose={closeDrawer}
        products={products.data}
        onCreated={orders.refresh}
      />
    </>
  )
}

function OrderRow({ order: o }: { order: Order }) {
  const [first, ...rest] = o.items
  const itemsTitle = o.items.map((it) => `${it.sku} × ${it.quantity}`).join('\n')
  const detail = o.failure_reason ?? (o.invoice_id ? `Factura ${shortId(o.invoice_id)}` : '')
  return (
    <tr>
      <Td><Mono title={o.order_id}>{shortId(o.order_id)}</Mono></Td>
      <Td className="truncate" title={o.customer_id}>{o.customer_id}</Td>
      <Td className="truncate" title={itemsTitle}>
        {first && <Mono>{first.sku} × {first.quantity}</Mono>}
        {rest.length > 0 && <span className="ml-1.5 text-xs text-muted">+{rest.length} más</span>}
      </Td>
      <Td align="right">{money(o.total_amount)}</Td>
      <Td><StatusBadge status={o.status} /></Td>
      <Td className={`truncate ${o.failure_reason ? 'text-bad-fg' : 'text-muted'}`} title={detail}>
        {detail || '—'}
      </Td>
      <Td align="right" className="whitespace-nowrap text-muted" title={dateTime(o.created_at)}>{dateShort(o.created_at)}</Td>
    </tr>
  )
}

function NewOrderDrawer({ open, onClose, products, onCreated }: {
  open: boolean
  onClose: () => void
  products: Product[] | null
  onCreated: () => void
}) {
  const toast = useToast()
  const [customer, setCustomer] = useState('CUST-001')
  const [lines, setLines] = useState<Line[]>([{ sku: '', quantity: 1 }])
  const [submitting, setSubmitting] = useState(false)

  // Producto por defecto: el primero con stock disponible
  const firstSku = (products?.find((p) => p.available_stock > 0) ?? products?.[0])?.sku ?? ''
  const productMap = useMemo(() => new Map(products?.map((p) => [p.sku, p]) ?? []), [products])

  // Al abrir, partir con una línea apuntando al primer producto del catálogo
  useEffect(() => {
    if (open) setLines((ls) => (ls.length === 1 && !ls[0].sku ? [{ sku: firstSku, quantity: 1 }] : ls))
  }, [open, firstSku])

  const estimate = lines.reduce((acc, l) => acc + (productMap.get(l.sku)?.unit_price ?? 0) * (l.quantity || 0), 0)
  const updateLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  async function submit(e: FormEvent) {
    e.preventDefault()
    const items = lines.filter((l) => l.sku && l.quantity > 0)
    if (!customer.trim() || items.length === 0) {
      toast({ kind: 'error', title: 'Orden incompleta', message: 'Indica un cliente y al menos un producto con cantidad mayor a 0.' })
      return
    }
    setSubmitting(true)
    try {
      const o = await api.createOrder({ customer_id: customer.trim(), items })
      toast({ kind: 'success', title: 'Orden registrada', message: `Orden ${shortId(o.order_id)} en validación de stock y pago.` })
      setLines([{ sku: firstSku, quantity: 1 }])
      onCreated()
      onClose()
    } catch (err) {
      toast({ kind: 'error', title: 'No se pudo crear la orden', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Nueva orden de compra"
      description="La orden queda pendiente mientras se validan stock y pago; su estado se actualiza en la tabla."
      onSubmit={submit}
      footer={
        <>
          <span className="mr-auto text-[13px] text-muted">
            Total estimado <span className="font-semibold tabular-nums text-ink">{money(estimate)}</span>
          </span>
          <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={submitting}>Crear orden</Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Cliente">
          <Input autoFocus value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="CUST-001" />
        </Field>

        <div>
          <div className="mb-1 grid grid-cols-[1fr_84px_32px] gap-2 text-[13px] font-medium text-ink">
            <span>Producto</span>
            <span className="text-right">Cantidad</span>
            <span />
          </div>
          <div className="space-y-2">
            {lines.map((l, i) => {
              const p = productMap.get(l.sku)
              const over = !!p && l.quantity > p.available_stock
              return (
                <div key={i}>
                  <div className="grid grid-cols-[1fr_84px_32px] items-center gap-2">
                    <Select value={l.sku} onChange={(e) => updateLine(i, { sku: e.target.value })} disabled={!products?.length} aria-label="Producto">
                      {!products?.length && <option value="">Sin productos en catálogo</option>}
                      {products?.map((prod) => (
                        <option key={prod.sku} value={prod.sku}>{prod.sku} — {prod.name}</option>
                      ))}
                    </Select>
                    <Input
                      type="number" min={1} value={l.quantity} aria-label="Cantidad"
                      onChange={(e) => updateLine(i, { quantity: Number(e.target.value) })}
                      className={`text-right tabular-nums ${over ? 'border-bad-fg focus:border-bad-fg focus:ring-bad-fg' : ''}`}
                    />
                    <button
                      type="button"
                      onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                      disabled={lines.length === 1}
                      className="flex h-9 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-subtle hover:text-ink disabled:opacity-30"
                      aria-label="Quitar producto"
                    >
                      <Trash2 size={14} strokeWidth={1.75} />
                    </button>
                  </div>
                  {p && (
                    <p className={`mt-1 text-xs ${over ? 'text-bad-fg' : 'text-muted'}`}>
                      {money(p.unit_price)} c/u · {p.available_stock} disponibles{over ? ' — supera el stock disponible' : ''}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
          <Button
            type="button" variant="ghost" size="sm" className="mt-2 -ml-2.5"
            icon={<Plus {...ICON} />}
            onClick={() => setLines((ls) => [...ls, { sku: firstSku, quantity: 1 }])}
          >
            Agregar producto
          </Button>
        </div>
      </div>
    </Drawer>
  )
}
