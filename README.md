# Sistema de Gestión de Pedidos ERP (Arquitectura Orientada a Eventos y Data Lakehouse)

Sistema ERP distribuido basado en microservicios asíncronos, diseñado para gestionar el ciclo de vida de pedidos, control de inventario concurrente, facturación y analítica de datos bajo una arquitectura **Medallion Lakehouse (Bronze / Silver / Gold)** implementada íntegramente en Python sobre AWS S3 (emulado localmente con Moto).

---

## 1. Stack Tecnológico y Requisitos de Infraestructura

* **Lenguaje y Framework API:** Python 3.12, FastAPI, Uvicorn, Pydantic v2, Pydantic Settings.
* **ORM y Base de Datos:** SQLAlchemy 2.0 (modo asíncrono con `asyncpg`), PostgreSQL 16 (`postgres:16-alpine`).
* **Broker de Mensajería:** Apache Kafka 3.8.0 en modo KRaft (`apache/kafka:3.8.0`), `aiokafka`, Kafka UI (`provectuslabs/kafka-ui:latest`).
* **Cloud & Data Lake (Local):** Terraform (`>= 1.5.0`, provider `hashicorp/aws ~> 5.0`), Moto (`motoserver/moto:latest` emulando S3 e IAM), AWS CLI, `boto3`, `pandas` / `pyarrow`.
* **Contenedores:** Docker y Docker Compose (red interna `erp-net`).

### Prerrequisitos del Entorno Local
1. **Docker Desktop** con soporte para Docker Compose v2.
2. **Terraform CLI** (`>= 1.5.0`).
3. **AWS CLI** configurado con perfil local (`local-emulator`).
4. **Python 3.12+** con entorno virtual `.venv` en la raíz del repositorio.

---

## 2. Arquitectura del Sistema

### A. Microservicios Transaccionales (OLTP)
Cada microservicio es dueño exclusivo de su base de datos en la instancia de PostgreSQL (`erp-postgres`):
1. **`inventory-service` (Puerto `8001` - DB: `inventory_db`) [IMPLEMENTADO]:**
   * Expone API REST para crear/reabastecer y listar productos.
   * Implementa **Optimistic Locking** mediante columna `version` para evitar condiciones de carrera en reservas concurrentes.
   * Garantiza **idempotencia** mediante la tabla `processed_events` (`event_id` como PK).
   * Consume `ORDER_CREATED` desde `orders.events` y publica `STOCK_RESERVED` o `STOCK_REJECTED` en `inventory.events`.
   * Reintenta la reserva hasta 3 veces ante conflictos de versión antes de rechazar; cada mensaje se procesa aislado (un evento malformado se loguea y se omite sin detener el worker).
   * *Limitación conocida:* el commit en BD y la publicación en Kafka no son atómicos (dual-write). Pendiente migrar a Transactional Outbox como `order-service`.
2. **`order-service` (Puerto `8002` - DB: `orders_db`) [IMPLEMENTADO]:**
   * Expone API REST: `POST /orders`, `GET /orders`, `GET /orders/{order_id}`, `GET /health`.
   * Implementa **Transactional Outbox Pattern**: la orden (`orders`, `order_items`) y el evento (`outbox_events`) se persisten en la misma transacción; `outbox_relay.py` publica los pendientes en `orders.events` (`FOR UPDATE SKIP LOCKED`, at-least-once) y marca `published_at`.
   * Participa en la **Saga coreografiada**: escucha `inventory.events` y `billing.events` de forma idempotente (`processed_events`) y aplica transiciones solo hacia adelante: `PENDING` -> `STOCK_RESERVED` -> `CONFIRMED`, o `CANCELLED` (con `failure_reason`). Con `STOCK_RESERVED` completa `unit_price` y `total_amount`.
   * **Compensación de la Saga:** guarda cada reserva por orden en `reservations` y consume `billing.events`: con `INVOICE_GENERATED` consuma la venta (`reserved_stock -= qty`, estado `COMMITTED`) y con `PAYMENT_FAILED` libera el stock (`reserved -> available`, estado `RELEASED`).
3. **`billing-service` (Puerto `8003` - DB: `billing_db`) [IMPLEMENTADO]:**
   * Consume `STOCK_RESERVED` de forma idempotente (`processed_events` + una factura por `order_id`), calcula `quantity * unit_price` y persiste la factura en `invoices`.
   * **Regla de pago simulada:** si `total_amount > PAYMENT_LIMIT` (variable de entorno, por defecto `5000000`) la factura queda `FAILED` y se emite `PAYMENT_FAILED`; si no, `PAID` e `INVOICE_GENERATED`.
   * Publica en `billing.events` mediante **Transactional Outbox** (mismo relay que `order-service`).
   * API: `GET /invoices`, `GET /invoices/{order_id}`, `GET /health`.

### B. Data Lakehouse Medallion en S3 sin Databricks (OLAP) [IMPLEMENTADO]
En lugar de utilizar Databricks, todo el pipeline de ingesta y transformación Medallion se ejecuta en el servicio **`datalake-sink` (Puerto `8004`)** con **Python (`boto3` + `pyarrow`/`pandas`)** contra los buckets S3 aprovisionados en Moto (`http://aws-emulator:5000` interno / `http://localhost:4566` externo):
* **Capa Bronze (`s3://erp-datalake-bronze-local`):** `bronze_sink.py` consume todos los tópicos de Kafka (`orders.events`, `inventory.events`, `billing.events`) y almacena los eventos crudos en JSON particionados por tópico y fecha del mensaje Kafka (`topic=<nombre>/year=YYYY/month=MM/day=DD/<event_id>.json`).
  * Cada objeto envuelve el evento original intacto (`payload`) junto con metadatos de ingesta (`topic`, `partition`, `offset`, `kafka_timestamp`, `ingested_at`). Los mensajes no parseables se guardan igualmente (`raw`, archivo `invalid-p<partición>-o<offset>.json`) para auditoría.
  * Commit manual del offset **después** de escribir en S3 (at-least-once). Como la key es el `event_id`, un reintento sobrescribe el mismo objeto. Si S3 no está disponible, reintenta sin avanzar el offset.
* **Capa Silver (`s3://erp-datalake-silver-local`):** `etl_silver.py` lee los JSON de Bronze, valida el esquema según el `event_type` (contratos de la sección 5), elimina duplicados por `event_id`, normaliza tipos (timestamps UTC, enteros, montos) y escribe en Parquet las tablas `orders`, `order_items`, `stock_reservations`, `stock_rejections` y `billing` (`<tabla>/data.parquet`).
* **Capa Gold (`s3://erp-datalake-gold-local`):** `etl_gold.py` lee **desde Silver** y construye un **Esquema Estrella (Star Schema)** en formato **Parquet** listo para consumo en herramientas BI (Power BI) o motores SQL (DuckDB/Athena):
  * `fact_orders` (grano: línea de orden `order_id + sku`): customer_id, date_key, quantity, unit_price, line_amount, order_total_amount, final_status, cancellation_reason, invoice_id, timestamps del ciclo de vida (`created_at`, `stock_reserved_at`, `stock_rejected_at`, `billed_at`).
  * `dim_products` (SKU, nombre, bodega, precio unitario vigente, último precio reservado, `in_catalog`). Nombre y bodega se enriquecen desde `GET inventory-service/products`, ya que los eventos no los incluyen.
  * `dim_customers` (total de órdenes, confirmadas, canceladas, gasto total, ticket promedio, primera/última orden).
  * `dim_time` (date_key `YYYYMMDD`, fecha, año, trimestre, mes, día, día de la semana, fin de semana).
* **Estrategia:** *full refresh* — cada corrida recalcula Silver y Gold desde todo Bronze y sobrescribe los Parquet (simple y consistente para el volumen local). El resumen de la última corrida queda en `s3://erp-datalake-gold-local/_metadata/last_run.json`.
* **API:** `POST /etl/run` (ejecuta Bronze -> Silver -> Gold; `409` si ya hay una corrida en curso), `GET /etl/status`, `GET /lake/stats` (objetos/bytes por capa y partición) y `GET /health` (contadores de ingesta). Con `ETL_INTERVAL_SECONDS > 0` el ETL también se ejecuta periódicamente.

---

## 3. Estructura del Repositorio (actual + planificada)

```text
sistema-gestion-pedidos-erp/
├── docker-compose.yml                      # Orquestación de infraestructura, backend y frontend
├── README.md
├── infra/
│   ├── postgres/
│   │   └── init-dbs.sql                    # Script inicial de bases de datos
│   └── terraform/
│       └── environments/
│           └── local/
│               ├── providers.tf            # Provider AWS apuntando a http://localhost:4566
│               ├── main.tf                 # Buckets S3 (bronze, silver, gold) + IAM Role
│               └── outputs.tf              # Outputs de buckets y ARN del rol
├── services/
│   ├── inventory-service/                  # [COMPLETADO Y PROBADO] Puerto 8001
│   │   ├── Dockerfile
│   │   ├── requirements.txt
│   │   └── app/
│   │       ├── config.py
│   │       ├── models.py
│   │       ├── kafka_worker.py
│   │       └── main.py
│   ├── order-service/                      # [COMPLETADO Y PROBADO] Puerto 8002
│   │   ├── Dockerfile
│   │   ├── requirements.txt
│   │   └── app/
│   │       ├── config.py
│   │       ├── models.py                   # orders, order_items, outbox_events, processed_events
│   │       ├── outbox_relay.py
│   │       ├── kafka_worker.py
│   │       └── main.py
│   ├── billing-service/                    # [COMPLETADO Y PROBADO] Puerto 8003
│   │   ├── Dockerfile
│   │   ├── requirements.txt
│   │   └── app/                            # config, models (invoices, outbox_events), outbox_relay, kafka_worker, main
│   └── datalake-sink/                      # [COMPLETADO Y PROBADO] Puerto 8004
│       ├── Dockerfile
│       ├── requirements.txt
│       └── app/
│           ├── config.py
│           ├── s3.py                       # helpers boto3 (JSON / Parquet)
│           ├── bronze_sink.py              # Kafka -> Bronze
│           ├── etl_silver.py               # Bronze -> Silver
│           ├── etl_gold.py                 # Silver -> Gold (star schema)
│           ├── etl.py                      # orquestador + metadata de corrida
│           └── main.py
└── frontend/                               # [COMPLETADO] React 18 + Vite + Tailwind (Puerto 3000)
    ├── Dockerfile                          # build Node 20 -> Nginx (SPA fallback en nginx.conf)
    ├── nginx.conf
    ├── package.json
    ├── tailwind.config.js                  # Tokens de paleta blanco y celeste (estilo Gemini Light)
    ├── vite.config.ts
    └── src/
        ├── api/                            # client.ts (puertos 8001-8004) + types.ts
        ├── components/                     # Sidebar, Topbar (health), StatusBadge, KpiCard, Meter, Toast, ui
        ├── lib/                            # usePolling, formato CLP/fechas
        ├── pages/                          # Dashboard, Orders, Inventory, Billing
        ├── App.tsx
        └── main.tsx
```

---

## 4. Configuración de Infraestructura y Credenciales Locales

### Red y Contenedores (`docker-compose.yml`)
Todos los contenedores operan en la red bridge `erp-net`:
* **`erp-postgres` (`postgres:16-alpine`):**
  * Puerto: `5432:5432`
  * Usuario: `erp_admin` | Password: `erp_secret_password`
  * Bases de datos creadas: `orders_db`, `inventory_db`, `billing_db`
* **`erp-kafka` (`apache/kafka:3.8.0`):**
  * Puerto externo: `9092:9092` | Listener interno Docker: `kafka:29092`
* **`erp-kafka-ui` (`provectuslabs/kafka-ui:latest`):**
  * Puerto: `8080:8080` (`http://localhost:8080`)
* **`erp-aws-emulator` (`motoserver/moto:latest`):**
  * Puerto: `4566:5000` (Interno en Docker: `http://aws-emulator:5000` | Externo host: `http://localhost:4566`)
  * Credenciales simuladas: `AWS_ACCESS_KEY_ID=test`, `AWS_SECRET_ACCESS_KEY=test`, `AWS_DEFAULT_REGION=us-east-1`
* **`erp-inventory-service`:**
  * Puerto: `8001:8001` (`http://localhost:8001/docs`)
* **`erp-order-service`:**
  * Puerto: `8002:8002` (`http://localhost:8002/docs`)
* **`erp-billing-service`:**
  * Puerto: `8003:8003` (`http://localhost:8003/docs`) | `PAYMENT_LIMIT=5000000`
* **`erp-datalake-sink`:**
  * Puerto: `8004:8004` (`http://localhost:8004/docs`) | `ETL_INTERVAL_SECONDS=0` (solo manual)
* **`erp-frontend`:**
  * Puerto: `3000:80` (`http://localhost:3000`). Las URLs de las APIs se inyectan en build (`VITE_*_URL`, por defecto `http://localhost:800X`) porque las consume el navegador. CORS habilitado en los 4 servicios para `http://localhost:3000` y `http://localhost:5173` (dev con `npm run dev`).

### Recursos Aprovisionados por Terraform
* Buckets S3 existentes en Moto:
  * `erp-datalake-bronze-local`
  * `erp-datalake-silver-local`
  * `erp-datalake-gold-local`
* Rol IAM: `erp-datalake-access-role` con permisos `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket` sobre los tres buckets.

---

## 5. Contratos de Eventos en Kafka (Esquemas JSON)

Para mantener compatibilidad estricta con el código ya implementado en `inventory-service`, los eventos en Kafka deben respetar exactamente estas estructuras:

### Tópico: `orders.events` (Producido por `order-service`)
* **Evento `ORDER_CREATED`:**
```json
{
  "event_id": "uuid-v4",
  "event_type": "ORDER_CREATED",
  "order_id": "uuid-v4",
  "customer_id": "CUST-001",
  "items": [
    {
      "sku": "LAP-PRO-16",
      "quantity": 2
    }
  ],
  "timestamp": "2026-11-27T15:00:00Z"
}
```

### Tópico: `inventory.events` (Producido por `inventory-service`)
* **Evento `STOCK_RESERVED`:**
```json
{
  "event_id": "uuid-v4",
  "event_type": "STOCK_RESERVED",
  "order_id": "uuid-v4",
  "customer_id": "CUST-001",
  "items": [
    {
      "sku": "LAP-PRO-16",
      "quantity": 2,
      "unit_price": 850000.0
    }
  ]
}
```
* **Evento `STOCK_REJECTED`:**
```json
{
  "event_id": "uuid-v4",
  "event_type": "STOCK_REJECTED",
  "order_id": "uuid-v4",
  "reason": "Stock insuficiente para LAP-PRO-16 (disponible: 1, solicitado: 2)"
}
```

### Tópico: `billing.events` (A producir por `billing-service`)
* **Evento `INVOICE_GENERATED` / `PAYMENT_FAILED`:**
```json
{
  "event_id": "uuid-v4",
  "event_type": "INVOICE_GENERATED",
  "order_id": "uuid-v4",
  "invoice_id": "INV-uuid",
  "total_amount": 1700000.0,
  "status": "PAID"
}
```
  En `PAYMENT_FAILED`, `status` es `"FAILED"` y se agrega `"reason"` con el motivo del rechazo.

---

## 6. Despliegue y Verificación Rápida

1. **Levantar infraestructura y servicios:**
   ```powershell
   docker compose up -d --build
   ```
2. **Aprovisionar S3 e IAM (si se reinicia el contenedor de Moto, ya que su estado es en memoria):**
   ```powershell
   cd infra/terraform/environments/local
   terraform init
   terraform apply -auto-approve
   cd ../../../..
   ```
3. **Verificar buckets en Moto:**
   ```powershell
   aws --profile local-emulator --endpoint-url=http://localhost:4566 s3 ls
   ```
4. **Ejecutar el pipeline Medallion y revisar el lago:**
   ```powershell
   curl -X POST http://localhost:8004/etl/run
   curl http://localhost:8004/lake/stats
   ```
   > Si Moto se reinició, Bronze queda vacío aunque Kafka conserve los eventos. Tras el `terraform apply`, el sink no re-lee el historial (sus offsets ya están confirmados); para reconstruir Bronze desde cero: `docker exec erp-kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --group datalake-sink-group --reset-offsets --to-earliest --all-topics --execute` con el contenedor `erp-datalake-sink` detenido.

---

## 7. Hoja de Ruta Pendiente (Especificación para Continuar el Desarrollo)

1. ~~**Completar `services/order-service`**~~ ✅ Implementado y verificado end-to-end (camino feliz, rechazos, concurrencia, outbox, idempotencia y mensajes malformados).
2. ~~**Implementar `services/billing-service` + compensación en inventory**~~ ✅ Implementado y verificado end-to-end (pago OK -> `CONFIRMED` con stock consumado; pago rechazado -> `CANCELLED` con stock liberado; concurrencia; idempotencia tras reinicio).
3. ~~**Implementar `services/datalake-sink` + Pipeline ETL Medallion**~~ ✅ Implementado y verificado (Gold conciliado 1:1 con `orders_db`: mismas órdenes, estados y montos; integridad referencial del esquema estrella; deduplicación; eventos malformados descartados en Silver).
4. ~~**Implementar `frontend/`**~~ ✅ Implementado según la especificación siguiente. Para alimentar los KPIs de ventas se agregó `GET /analytics/summary` en `datalake-sink` (calculado desde Gold, refleja la última corrida del ETL).

**Mejoras futuras sugeridas:** migrar `inventory-service` a Transactional Outbox (hoy publica con dual-write), ETL incremental en lugar de *full refresh*, tests automatizados (pytest + Vitest) y CI.

----------------------------------------------------------------------------------------------------------

## FrontEnd

## Especificación de Frontend: Interfaz Visual y Arquitectura UI

### 1. Concepto Visual y Principios de Diseño
La interfaz sigue una línea **minimalista, luminosa y de alta legibilidad**, inspirada en el modo claro de Google Gemini y Material Design 3:
* **Jerarquía por superficies, no por bordes:** En lugar de líneas divisorias oscuras o recargadas, la separación entre secciones se logra mediante contrastes sutiles entre blanco puro y tonos celeste muy pálidos (`#F8FAFD` y `#F0F4F9`).
* **Geometría suave:** Tarjetas principales con bordes ampliamente redondeados (`rounded-2xl` / `16px–20px`), botones estilo píldora (`rounded-full`) para acciones primarias y campos de formulario limpios con foco celeste.
* **Respiro visual (Whitespace):** Espaciado generoso entre métricas, tablas y paneles para evitar la fatiga visual típica de los sistemas ERP tradicionales.
* **Micro-interacciones:** Transiciones suaves (`150ms–200ms`) en estados *hover*, carga mediante *skeletons* en tonos celeste tenue y notificaciones tipo *toast* discretas al confirmar pedidos o ejecutar pipelines ETL.

---

### 2. Paleta de Colores (Inspiración Gemini Light)

| Rol Visual | Nombre | Código HEX | Uso en la Interfaz |
| :--- | :--- | :--- | :--- |
| **Fondo Principal** | Blanco Nube | `#F8FAFD` | Lienzo base de toda la aplicación (área de trabajo). |
| **Superficie Elevada** | Blanco Puro | `#FFFFFF` | Tarjetas de KPIs, tablas de datos, modales y formularios. |
| **Superficie Secundaria** | Celeste Hielo | `#F0F4F9` | Barra lateral de navegación (*sidebar*), encabezados de tabla y barras de búsqueda. |
| **Acento Primario** | Azul Zafiro | `#0B57D0` | Botones principales ("Nueva Orden", "Registrar Producto"), enlaces activos e indicadores de foco. |
| **Acento Secundario / Hover** | Celeste Suave | `#D3E3FD` | Fondo de elemento activo en el menú lateral, *hover* en botones secundarios y selección de filas. |
| **Acento Luminoso** | Celeste Cielo | `#7CACF8` | Bordes activos en inputs, barras de progreso del ETL y detalles gráficos. |
| **Gradiente Destacado** | Brillo Gemini | `linear-gradient(135deg, #0B57D0 0%, #38BDF8 100%)` | Botón de acción especial (ej. "Ejecutar Pipeline Medallion") o cabecera de resumen ejecutivo. |
| **Texto Principal** | Carbón Suave | `#1F1F1F` | Títulos, cifras de KPIs y datos principales en tablas. |
| **Texto Secundario** | Gris Pizarra | `#444746` | Etiquetas de formularios, subtítulos, fechas y metadatos. |
| **Bordes Sutiles** | Gris Celeste | `#E1E3E1` | Divisores finos (`1px`) dentro de tablas y contornos de inputs en reposo. |

#### Colores Semánticos para Estados de la Saga (Badges)
Diseñados en tonos pastel suaves con texto de alto contraste para mantener la armonía con el blanco y celeste:
* **Confirmado / Pagado (`CONFIRMED`, `PAID`):** Fondo `#E6F4EA` | Texto `#137333`
* **Pendiente / Procesando (`PENDING`, `STOCK_RESERVED`):** Fondo `#E8F0FE` | Texto `#1967D2`
* **Rechazado / Cancelado (`CANCELLED`, `STOCK_REJECTED`):** Fondo `#FCE8E6` | Texto `#C5221F`

---

### 3. Tipografía y Componentes Clave
* **Familia Tipográfica:** `Plus Jakarta Sans` o `Inter` para encabezados y texto general; `JetBrains Mono` para códigos SKU, UUIDs de órdenes y montos numéricos alineados.
* **Layout General:**
  * **Sidebar Izquierdo Fijo (`260px`):** Fondo `#F0F4F9`, logo del ERP en la parte superior y navegación con ítems estilo píldora (`#D3E3FD` cuando está activo).
  * **Topbar Minimalista:** Título de la vista actual, indicador de estado de salud de los microservicios (píldoras verdes/rojas consultando `/health`) y selector rápido de acciones.
* **Tarjetas y Tablas:**
  * Contenedores blancos (`#FFFFFF`) con sombra ultradelgada (`0 1px 3px rgba(11, 87, 208, 0.06)`).
  * Tablas sin bordes verticales, filas con separación horizontal sutil (`#E1E3E1`) y efecto *hover* en `#F8FAFD`.

---

### 4. Vistas y Módulos del Frontend (Mapeo con Backend)

1. **Panel General (Dashboard & Analítica Gold):**
   * **4 Tarjetas KPI superiores:** Ventas Totales (`fact_orders`), Órdenes Completadas, Productos en Catálogo y Facturas Emitidas.
   * **Monitor del Data Lake Medallion:** Visualización limpia del flujo `Kafka -> Bronze -> Silver -> Gold` con botón en gradiente celeste para disparar `POST /etl/run` y ver la última actualización de los archivos Parquet.
2. **Gestión de Órdenes (`order-service` - Puerto `8002`):**
   * **Panel superior / Modal:** Formulario rápido para crear una orden seleccionando cliente y productos disponibles (`POST /orders`).
   * **Tabla en tiempo real:** Listado de órdenes (`GET /orders`) mostrando ID, cliente, ítems, total y *badge* dinámico del estado de la Saga (`PENDING` -> `STOCK_RESERVED` -> `CONFIRMED` / `CANCELLED`) con botón de refresco o *polling* automático cada 3 segundos.
3. **Inventario y Catálogo (`inventory-service` - Puerto `8001`):**
   * **Formulario de carga/reabastecimiento:** Campos para `sku`, `name`, `warehouse_id`, `available_stock` y `unit_price` (`POST /products`).
   * **Grilla/Tabla de stock:** Visualización de stock disponible vs. stock reservado (`GET /products`) con barra de progreso celeste indicando disponibilidad.
4. **Facturación (`billing-service` - Puerto `8003`):**
   * Tabla limpia de comprobantes emitidos (`GET /invoices`) vinculados a cada `order_id`, mostrando monto total y estado de pago.

---

### 5. Stack Técnico Recomendado para el Contenedor Frontend
* **Framework:** React 18 + TypeScript + Vite.
* **Estilos e Iconos:** Tailwind CSS (configurado con los tokens de color HEX definidos arriba) + `lucide-react` (iconos de trazo fino `1.75px`).
* **Consumo de APIs:** `axios` o `fetch` nativo apuntando a `http://localhost:8001`, `8002`, `8003` y `8004` (requiere habilitar `CORSMiddleware` en FastAPI).
* **Despliegue:** Contenedor `erp-frontend` en `docker-compose.yml` expuesto en el puerto `3000:80` (Nginx) o `5173:5173` (modo desarrollo).