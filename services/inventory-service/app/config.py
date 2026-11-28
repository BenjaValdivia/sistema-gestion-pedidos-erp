from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    # Configuracion de la base de datos
    DATABASE_URL: str = "postgresql+asyncpg://erp_admin:erp_secret_password@postgres:5432/inventory_db"
    KAFKA_BOOTSTRAP_SERVERS: str = "kafka:29092"
    ORDERS_TOPIC: str = "orders.events"
    INVENTORY_TOPIC: str = "inventory.events"
    BILLING_TOPIC: str = "billing.events"

settings = Settings()
