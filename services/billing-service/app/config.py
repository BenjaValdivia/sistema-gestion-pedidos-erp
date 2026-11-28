from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    DATABASE_URL: str = "postgresql+asyncpg://erp_admin:erp_secret_password@postgres:5432/billing_db"
    KAFKA_BOOTSTRAP_SERVERS: str = "kafka:29092"
    INVENTORY_TOPIC: str = "inventory.events"
    BILLING_TOPIC: str = "billing.events"

    # Regla de pago simulada: montos mayores a este límite son rechazados
    PAYMENT_LIMIT: float = 5_000_000.0

    # Outbox relay
    OUTBOX_POLL_INTERVAL: float = 1.0
    OUTBOX_BATCH_SIZE: int = 100


settings = Settings()
