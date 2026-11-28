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
1. **Docker Desktop** con soporte para Docker Compose v2 (único requisito para ejecutar el sistema).
2. *(Opcional)* **Terraform CLI** (`>= 1.5.0`): los buckets ya los crea el servicio `init-s3`; Terraform solo aporta el rol IAM.
3. *(Opcional)* **AWS CLI** con perfil local (`local-emulator`) para inspeccionar los buckets.
4. *(Opcional)* **Python 3.12+** con `.venv` en la raíz, para compilar o ejecutar el lanzador de escritorio (sección 6.1).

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
    ├── tailwind.config.js                  # Tokens de paleta corporativa (blanco, celeste, pizarra)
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

1. **Levantar infraestructura y servicios** (o usar la aplicación de escritorio, sección 6.1):
   ```powershell
   docker compose up -d --build
   ```
   El servicio de un solo uso `init-s3` (`amazon/aws-cli`) crea de forma idempotente los tres buckets del Data Lake en Moto en cada `up`, por lo que **ya no es necesario `terraform apply`** tras reiniciar Docker.
2. *(Opcional)* **Aprovisionar también el rol IAM con Terraform:**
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

> **Persistencia tras reinicios.** Moto guarda S3 **en memoria**: cualquier parada de su contenedor (`stop` o `down`) vacía los buckets. Postgres conserva sus datos en el volumen `postgres_data` y Kafka dentro de su contenedor (se conserva con `stop`, se pierde con `down`). Para que el Data Lake se recupere solo, `init-s3` recrea los buckets y `datalake-sink`, si encuentra Bronze vacío al arrancar, **re-ingiere automáticamente el historial completo desde Kafka**; luego basta ejecutar el pipeline (la aplicación de escritorio lo hace por ti si Gold está vacío).

### 6.1 Aplicación de escritorio (`ERP-Pedidos.exe`)

Lanzador nativo (`desktop_launcher.py`, `pywebview` + Edge WebView2) que orquesta Docker y abre el ERP en una ventana propia, sin navegador:

1. Localiza la carpeta del proyecto (funciona desde `.venv`, desde `dist/`, con el `.exe` en la raíz o mediante acceso directo; recuerda la última ruta válida y acepta la variable `ERP_PEDIDOS_HOME`).
2. Verifica Docker Desktop. Si no está iniciado, lo indica y ofrece **Iniciar Docker Desktop** y **Reintentar**.
3. Ejecuta `docker compose up -d` en segundo plano (sin ventanas de consola) y muestra el progreso de `PostgreSQL / Kafka / S3`, `Inventory :8001`, `Order :8002`, `Billing :8003`, `DataLake :8004` y `Frontend :3000`.
4. Cuando todos los `/health` y el frontend responden `200` (y `up` terminó), carga `http://localhost:3000` en la ventana (`1360x860`, mínimo `1024x700`). Si Gold está vacío, ejecuta una vez el pipeline ETL.
5. Al cerrar la ventana ejecuta `docker compose stop` (no `down`): conserva contenedores, volúmenes y el historial de Kafka, y libera la RAM.

**Compilar** (PowerShell, en la raíz del repositorio):
```powershell
.\build_exe.ps1             # genera .\ERP-Pedidos.exe junto a docker-compose.yml
.\build_exe.ps1 -Shortcut   # además crea un acceso directo "ERP Pedidos" en el Escritorio
```
El script crea `.venv` si no existe, instala `desktop-requirements.txt` (`pywebview`, `pyinstaller`) y ejecuta `pyinstaller --onefile --windowed --name ERP-Pedidos desktop_launcher.py`. El ejecutable, `build/`, `dist/` y `*.spec` están en `.gitignore`.

**Ejecutar:** doble clic en `ERP-Pedidos.exe` (o en el acceso directo). La primera ejecución compila las imágenes Docker y puede tardar varios minutos; las siguientes arrancan en segundos.

> **Smart App Control / Control de aplicaciones de Windows.** Si está activado, Windows bloquea `ERP-Pedidos.exe` por no tener firma digital de confianza (mensaje *"An Application Control policy has blocked this file"*). Alternativas: (a) crear un acceso directo equivalente que usa el `pythonw.exe` firmado del `.venv` — `.\build_exe.ps1 -PythonShortcut` —, con la misma ventana nativa y sin consola; (b) firmar el `.exe` con un certificado de firma de código de confianza; o (c) desactivar Smart App Control en *Seguridad de Windows > Control de aplicaciones y navegador* (decisión de seguridad del usuario).

**Diagnóstico:** el registro queda en `%LOCALAPPDATA%\ERP-Pedidos\launcher.log` (botón *Ver registro* en la pantalla de arranque) y la salida de `docker compose up` en `compose-up.log`. Para verificar el arranque sin interfaz: `.venv\Scripts\python.exe desktop_launcher.py --check` (código de salida 0 si todo respondió).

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
La interfaz sigue una estética **ERP corporativa sobria y de alta densidad** (referencias: Stripe, Linear, SAP Fiori):
* **Jerarquía por bordes nítidos, no por sombras:** superficies blancas con borde `1px solid #E2E8F0`, sin sombras difusas ni gradientes.
* **Geometría precisa:** tarjetas `rounded-lg` (`8px`); inputs, botones y pestañas `rounded-md` (`6px`). `rounded-full` se reserva **exclusivamente** para los badges de estado.
* **Densidad de información:** inputs y botones compactos (`h-9`, `text-sm`), filas de tabla de `44px`, tablas como protagonistas de cada vista.
* **Formularios en Slide-over Drawers:** "Nueva orden" y "Registrar / reabastecer producto" se abren en un panel lateral derecho (cierre con `Esc` o clic fuera), sin desplazar las tablas.
* **Datos numéricos:** `tabular-nums` y alineación a la derecha en todas las columnas de montos, precios y cantidades.
* **Microcopy de negocio:** las vistas operativas usan lenguaje de negocio; los detalles técnicos (Kafka, Bronze/Silver/Gold, Parquet) aparecen solo en el Monitor del Data Lake.

---

### 2. Paleta de Colores (Blanco, Celeste Corporativo y Pizarra)

| Rol Visual | Token Tailwind | Código HEX | Uso en la Interfaz |
| :--- | :--- | :--- | :--- |
| **Fondo Principal** | `canvas` | `#F8FAFC` | Lienzo de la aplicación y sidebar. |
| **Superficie** | `surface` | `#FFFFFF` | Cards, tablas, drawers y topbar. |
| **Borde de superficie** | `line` | `#E2E8F0` | Contorno de cards, separadores de filas, borde del sidebar. |
| **Superficie secundaria** | `subtle` | `#F1F5F9` | Encabezados de tabla, controles segmentados, hover. |
| **Borde de input** | `field` | `#CBD5E1` | Inputs, selects y botones secundarios en reposo. |
| **Acento primario** | `accent` | `#0369A1` (hover `#075985`) | Botones primarios, foco, barras de disponibilidad. |
| **Acento suave** | `accent-soft` | `#E0F2FE` (texto `#0369A1`) | Ítem activo del sidebar, track de medidores. |
| **Texto principal** | `ink` | `#0F172A` | Títulos, cifras y datos de tabla. |
| **Texto secundario** | `muted` | `#475569` | Etiquetas, subtítulos, fechas y metadatos. |

#### Colores Semánticos para Estados (Badges `rounded-full` con ícono + texto)
* **Confirmada / Pagada (`CONFIRMED`, `PAID`):** Fondo `#DCFCE7` | Texto `#166534`
* **Stock reservado (`STOCK_RESERVED`):** Fondo `#E0F2FE` | Texto `#0369A1`
* **Pendiente (`PENDING`):** Fondo `#F1F5F9` | Texto `#475569`
* **Cancelada / Pago rechazado (`CANCELLED`, `FAILED`):** Fondo `#FEE2E2` | Texto `#B91C1C`

---

### 3. Tipografía y Componentes Clave
* **Familia Tipográfica:** `Inter` para la interfaz; `JetBrains Mono` para SKUs, IDs de órdenes/facturas y códigos de bodega.
* **Layout General:**
  * **Sidebar izquierdo fijo (`220px`):** fondo `#F8FAFC` con borde derecho `#E2E8F0`, navegación agrupada (Análisis / Operaciones), ítem activo en `#E0F2FE`. En pantallas pequeñas se abre como panel superpuesto desde el botón de menú.
  * **Topbar compacto (`56px`):** título de la vista, indicador discreto de salud de los 4 microservicios (puntos + resumen; detalle por servicio al pasar el cursor) y botón `+ Nueva orden`.
* **Tablas:** layout fijo con anchos por columna, encabezado `#F1F5F9`, separadores horizontales `#E2E8F0`, hover en `#F8FAFC`; la columna `Detalle` se trunca con el texto completo disponible al pasar el cursor.

---

### 4. Vistas y Módulos del Frontend (Mapeo con Backend)

1. **Panel General (Dashboard & Analítica Gold):**
   * **4 KPIs:** Ventas Totales (`fact_orders` vía `GET /analytics/summary`), Órdenes Completadas, Productos en Catálogo y Facturas Emitidas.
   * **Monitor del Data Lake Medallion:** flujo `Kafka -> Bronze -> Silver -> Gold` con métricas por capa y botón `Ejecutar pipeline` (`POST /etl/run`).
   * **Productos más vendidos:** lista con medidores de ingresos.
2. **Órdenes (`order-service` - Puerto `8002`):**
   * Tabla con filtros por estado y *polling* cada 3 segundos (`GET /orders`).
   * Drawer "Nueva orden de compra" con múltiples productos, validación contra stock disponible y total estimado (`POST /orders`).
3. **Inventario (`inventory-service` - Puerto `8001`):**
   * Tabla de stock disponible vs. reservado con medidor de disponibilidad (`GET /products`).
   * Drawer "Registrar producto" y acción por fila "Reabastecer" (SKU precargado) (`POST /products`).
4. **Facturación (`billing-service` - Puerto `8003`):**
   * KPIs de facturación y tabla de comprobantes con filtro Pagadas / Rechazadas (`GET /invoices`).

---

### 5. Stack Técnico Recomendado para el Contenedor Frontend
* **Framework:** React 18 + TypeScript + Vite.
* **Estilos e Iconos:** Tailwind CSS (tokens de la sección 2 en `tailwind.config.js`) + `lucide-react` (iconos de trazo `1.75px`).
* **Consumo de APIs:** `axios` o `fetch` nativo apuntando a `http://localhost:8001`, `8002`, `8003` y `8004` (requiere habilitar `CORSMiddleware` en FastAPI).
* **Despliegue:** Contenedor `erp-frontend` en `docker-compose.yml` expuesto en el puerto `3000:80` (Nginx) o `5173:5173` (modo desarrollo).
# Sistema de Gestión de Pedidos ERP

Sistema ERP distribuido basado en microservicios y arquitectura orientada a eventos, diseñado para gestionar el ciclo de vida de pedidos, control de inventario concurrente, facturación y analítica de datos sobre una arquitectura Medallion Lakehouse.

**Estado del proyecto:** En desarrollo activo.

---

## Arquitectura y Stack Tecnológico

Backend y Microservicios: Python 3.12, FastAPI, SQLAlchemy (Async), Pydantic.
Mensajería: Apache Kafka (modo KRaft) y Kafka UI.
Persistencia: PostgreSQL 16 con bases de datos aisladas por dominio (`orders_db`, `inventory_db`, `billing_db`).
Infraestructura y Data Lake (Entorno Local): Terraform y Moto (emulador de AWS S3 e IAM) estructurado en capas `Bronze`, `Silver` y `Gold`.
Contenedores: Docker y Docker Compose.

---

## Estructura del Repositorio

```text
sistema-gestion-pedidos-erp/
├── docker-compose.yml                # Orquestación de servicios e infraestructura
├── infra/
│   └── terraform/environments/local/ # Definición IaC de buckets S3 y políticas IAM
└── services/
    ├── inventory-service/            # [Operativo] Gestión de stock con bloqueo optimista e idempotencia
    ├── order-service/                # [En desarrollo] Gestión de órdenes (Transactional Outbox y Saga)
    ├── billing-service/              # [Planificado] Emisión de documentos y facturación
    └── datalake-sink/                # [Planificado] Ingesta de eventos desde Kafka hacia S3 (Bronze)

## Prerrequisitos

Docker y Docker Compose
Terraform CLI
AWS CLI

## Inicializar infraestructura y servicios

docker compose up -d

## Aprovisionar recursos S3 e IAM locales

cd infra/terraform/environments/local
terraform init
terraform apply -auto-approve

## Servicios y Puertos Locales

| Servicio | Endpoint / Puerto | Descripción |
| :--- | :--- | :--- |
| Inventory Service | `http://localhost:8001/docs` | API REST y documentación OpenAPI para gestión de catálogo y stock |
| Order Service | `http://localhost:8002/docs` | API REST para creación y seguimiento de pedidos *(en desarrollo)* |
| **Kafka UI | `http://localhost:8080` | Interfaz de monitoreo de tópicos, mensajes y consumidores |
| AWS Moto Emulator| `http://localhost:4566` | Endpoint local compatible con servicios S3 e IAM |
| PostgreSQL | `localhost:5432` | Motor de bases de datos transaccionales |


