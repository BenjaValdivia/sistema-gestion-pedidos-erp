import { useCallback, useState } from 'react'
import type { FormEvent } from 'react'
import { Package, PackagePlus, RefreshCw } from 'lucide-react'
import { api } from '../api/client'
import type { Product, ProductCreate } from '../api/types'
import { Drawer } from '../components/Drawer'
import { Meter } from '../components/Meter'
import { useToast } from '../components/Toast'
import { Button, Card, EmptyState, ErrorBanner, Field, Input, Mono, SkeletonRows, Table, Td } from '../components/ui'
import type { Column } from '../components/ui'
import { money, num } from '../lib/format'
import { usePolling } from '../lib/usePolling'

const EMPTY: ProductCreate = { sku: '', name: '', warehouse_id: 'WH-SCL-01', available_stock: 10, unit_price: 0 }

const COLUMNS: Column[] = [
  { label: 'SKU', width: 'w-[150px]' },
  { label: 'Producto' },
  { label: 'Bodega', width: 'w-[96px]' },
  { label: 'Precio unitario', align: 'right', width: 'w-[116px]' },
  { label: 'Disponible', align: 'right', width: 'w-[84px]' },
  { label: 'Reservado', align: 'right', width: 'w-[84px]' },
  { label: 'Disponibilidad', width: 'w-[150px]' },
  { label: '', align: 'right', width: 'w-[128px]' },
]

export default function Inventory() {
  const products = usePolling(api.listProducts, 5_000)
  const [drawer, setDrawer] = useState<{ open: boolean; initial: ProductCreate; restock: boolean }>({
    open: false, initial: EMPTY, restock: false,
  })

  const openNew = () => setDrawer({ open: true, initial: EMPTY, restock: false })
  const openRestock = (p: Product) =>
    setDrawer({
      open: true,
      restock: true,
      initial: { sku: p.sku, name: p.name, warehouse_id: p.warehouse_id, available_stock: 10, unit_price: p.unit_price },
    })
  const close = useCallback(() => setDrawer((d) => ({ ...d, open: false })), [])

  const list = [...(products.data ?? [])].sort((a, b) => a.sku.localeCompare(b.sku))
  const outOfStock = list.filter((p) => p.available_stock === 0).length

  return (
    <>
      <Card
        title="Catálogo y stock"
        subtitle={products.data ? `${num(list.length)} productos · ${num(outOfStock)} sin stock disponible` : 'Stock disponible y reservado por producto'}
        actions={
          <>
            <Button variant="ghost" size="sm" icon={<RefreshCw size={14} strokeWidth={1.75} />} onClick={products.refresh}>
              Actualizar
            </Button>
            <Button size="sm" icon={<PackagePlus size={14} strokeWidth={1.75} />} onClick={openNew}>
              Registrar producto
            </Button>
          </>
        }
        flush
      >
        {products.error && <div className="p-4 pb-0"><ErrorBanner message={`No se pudo cargar el inventario: ${products.error}`} /></div>}
        <Table columns={COLUMNS} minWidth="min-w-[900px]">
          {products.loading ? (
            <SkeletonRows cols={COLUMNS.length} />
          ) : list.length === 0 ? (
            <tr>
              <td colSpan={COLUMNS.length}>
                <EmptyState
                  icon={<Package size={20} strokeWidth={1.5} />}
                  title="El catálogo está vacío"
                  hint="Registra productos para poder recibir órdenes."
                  action={<Button size="sm" onClick={openNew}>Registrar producto</Button>}
                />
              </td>
            </tr>
          ) : (
            list.map((p) => {
              const total = p.available_stock + p.reserved_stock
              const pct = total > 0 ? Math.round((p.available_stock / total) * 100) : 0
              const out = p.available_stock === 0
              return (
                <tr key={p.sku}>
                  <Td className="truncate" title={p.sku}><Mono>{p.sku}</Mono></Td>
                  <Td className="truncate" title={p.name}>{p.name}</Td>
                  <Td><Mono className="text-muted">{p.warehouse_id}</Mono></Td>
                  <Td align="right">{money(p.unit_price)}</Td>
                  <Td align="right" className={out ? 'font-semibold text-bad-fg' : ''}>{num(p.available_stock)}</Td>
                  <Td align="right" className="text-muted">{num(p.reserved_stock)}</Td>
                  <Td>
                    <div className="flex items-center gap-2.5">
                      <Meter value={p.available_stock} max={total} tone={out ? 'danger' : 'accent'} label={`${p.sku}: ${pct}% disponible`} />
                      <span className={`w-14 shrink-0 text-right text-xs tabular-nums ${out ? 'font-medium text-bad-fg' : 'text-muted'}`}>
                        {out ? 'Agotado' : `${pct}%`}
                      </span>
                    </div>
                  </Td>
                  <Td align="right">
                    <Button variant="ghost" size="sm" onClick={() => openRestock(p)}>
                      Reabastecer
                    </Button>
                  </Td>
                </tr>
              )
            })
          )}
        </Table>
      </Card>

      <ProductDrawer
        key={`${drawer.initial.sku}-${drawer.open}`}
        open={drawer.open}
        restock={drawer.restock}
        initial={drawer.initial}
        onClose={close}
        onSaved={products.refresh}
      />
    </>
  )
}

function ProductDrawer({ open, restock, initial, onClose, onSaved }: {
  open: boolean
  restock: boolean
  initial: ProductCreate
  onClose: () => void
  onSaved: () => void
}) {
  const toast = useToast()
  const [form, setForm] = useState<ProductCreate>(initial)
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof ProductCreate>(k: K, v: ProductCreate[K]) => setForm((f) => ({ ...f, [k]: v }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!form.sku.trim() || !form.name.trim() || form.unit_price <= 0 || form.available_stock < 0) {
      toast({ kind: 'error', title: 'Datos incompletos', message: 'SKU, nombre, cantidad ≥ 0 y precio mayor a 0 son obligatorios.' })
      return
    }
    setSaving(true)
    try {
      const p = await api.createProduct({ ...form, sku: form.sku.trim(), name: form.name.trim() })
      toast({
        kind: 'success',
        title: restock ? 'Stock actualizado' : 'Producto registrado',
        message: `${p.sku} · ${num(p.available_stock)} unidades disponibles`,
      })
      onSaved()
      onClose()
    } catch (err) {
      toast({ kind: 'error', title: 'No se pudo guardar', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={restock ? `Reabastecer ${initial.sku}` : 'Registrar producto'}
      description={
        restock
          ? 'La cantidad indicada se suma al stock disponible. Puedes actualizar también nombre y precio.'
          : 'Si el SKU ya existe, la cantidad se suma a su stock disponible.'
      }
      onSubmit={submit}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={saving}>{restock ? 'Reabastecer' : 'Registrar'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="SKU">
          <Input
            autoFocus={!restock} value={form.sku} readOnly={restock} placeholder="LAP-PRO-16"
            onChange={(e) => set('sku', e.target.value.toUpperCase())}
            className={`font-mono ${restock ? 'bg-subtle text-muted' : ''}`}
          />
        </Field>
        <Field label="Nombre">
          <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Notebook Pro 16" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Bodega">
            <Input value={form.warehouse_id} onChange={(e) => set('warehouse_id', e.target.value)} className="font-mono" readOnly={restock} />
          </Field>
          <Field label={restock ? 'Cantidad a sumar' : 'Stock inicial'}>
            <Input
              autoFocus={restock} type="number" min={0} value={form.available_stock}
              onChange={(e) => set('available_stock', Number(e.target.value))} className="text-right tabular-nums"
            />
          </Field>
        </div>
        <Field label="Precio unitario (CLP)" hint={form.unit_price > 0 ? money(form.unit_price) : undefined}>
          <Input
            type="number" min={1} step="any" value={form.unit_price || ''} placeholder="850000"
            onChange={(e) => set('unit_price', Number(e.target.value))} className="text-right tabular-nums"
          />
        </Field>
      </div>
    </Drawer>
  )
}
