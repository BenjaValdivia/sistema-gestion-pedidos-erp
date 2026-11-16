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


