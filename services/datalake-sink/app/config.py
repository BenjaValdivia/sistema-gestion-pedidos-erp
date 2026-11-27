from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    KAFKA_BOOTSTRAP_SERVERS: str = "kafka:29092"
    ORDERS_TOPIC: str = "orders.events"
    INVENTORY_TOPIC: str = "inventory.events"
    BILLING_TOPIC: str = "billing.events"

    # S3 (Moto en local)
    S3_ENDPOINT_URL: str = "http://aws-emulator:5000"
    AWS_ACCESS_KEY_ID: str = "test"
    AWS_SECRET_ACCESS_KEY: str = "test"
    AWS_DEFAULT_REGION: str = "us-east-1"
    BRONZE_BUCKET: str = "erp-datalake-bronze-local"
    SILVER_BUCKET: str = "erp-datalake-silver-local"
    GOLD_BUCKET: str = "erp-datalake-gold-local"

    # Datos maestros de productos para enriquecer dim_products
    INVENTORY_URL: str = "http://inventory-service:8001"

    # ETL programado (segundos). 0 = deshabilitado, solo POST /etl/run
    ETL_INTERVAL_SECONDS: int = 0

    @property
    def source_topics(self) -> list[str]:
        return [self.ORDERS_TOPIC, self.INVENTORY_TOPIC, self.BILLING_TOPIC]


settings = Settings()
