import type {
  AnalyticsSummary,
  EtlRun,
  EtlStatus,
  Invoice,
  LakeStats,
  Order,
  OrderCreate,
  Product,
  ProductCreate,
  SinkHealth,
} from './types'

export const SERVICE_URLS = {
  inventory: import.meta.env.VITE_INVENTORY_URL ?? 'http://localhost:8001',
  orders: import.meta.env.VITE_ORDERS_URL ?? 'http://localhost:8002',
  billing: import.meta.env.VITE_BILLING_URL ?? 'http://localhost:8003',
  datalake: import.meta.env.VITE_DATALAKE_URL ?? 'http://localhost:8004',
} as const

export type ServiceKey = keyof typeof SERVICE_URLS

async function http<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } })
  } catch {
    throw new Error('No se pudo conectar con el servicio')
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const body = await res.json()
      if (typeof body?.detail === 'string') detail = body.detail
      else if (Array.isArray(body?.detail)) detail = body.detail.map((d: { msg?: string }) => d.msg).join('; ')
    } catch {
      /* respuesta sin JSON */
    }
    throw new Error(detail)
  }
  return res.json() as Promise<T>
}

const post = <T>(url: string, body?: unknown) =>
  http<T>(url, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })

export const api = {
  health: (service: ServiceKey) => http<{ status: string }>(`${SERVICE_URLS[service]}/health`),

  listProducts: () => http<Product[]>(`${SERVICE_URLS.inventory}/products`),
  createProduct: (p: ProductCreate) => post<Product>(`${SERVICE_URLS.inventory}/products`, p),

  listOrders: () => http<Order[]>(`${SERVICE_URLS.orders}/orders`),
  createOrder: (o: OrderCreate) => post<Order>(`${SERVICE_URLS.orders}/orders`, o),

  listInvoices: () => http<Invoice[]>(`${SERVICE_URLS.billing}/invoices`),

  sinkHealth: () => http<SinkHealth>(`${SERVICE_URLS.datalake}/health`),
  etlStatus: () => http<EtlStatus>(`${SERVICE_URLS.datalake}/etl/status`),
  runEtl: () => post<EtlRun>(`${SERVICE_URLS.datalake}/etl/run`),
  lakeStats: () => http<LakeStats>(`${SERVICE_URLS.datalake}/lake/stats`),
  analyticsSummary: () => http<AnalyticsSummary>(`${SERVICE_URLS.datalake}/analytics/summary`),
}
