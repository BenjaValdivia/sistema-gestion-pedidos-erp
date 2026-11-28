from sqlalchemy import Column, String, Numeric, DateTime, JSON, func
from sqlalchemy.orm import declarative_base

Base = declarative_base()

PAID = "PAID"
FAILED = "FAILED"


class Invoice(Base):
    __tablename__ = "invoices"

    invoice_id = Column(String(100), primary_key=True)  # INV-<uuid>
    order_id = Column(String(100), nullable=False, unique=True, index=True)  # una factura por orden
    customer_id = Column(String(100), nullable=True, index=True)
    items = Column(JSON, nullable=False)  # [{sku, quantity, unit_price, subtotal}]
    total_amount = Column(Numeric(14, 2), nullable=False)
    status = Column(String(20), nullable=False)  # PAID | FAILED
    failure_reason = Column(String(500), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class OutboxEvent(Base):
    """Transactional Outbox: la factura y su evento se persisten en la misma transacción."""

    __tablename__ = "outbox_events"

    event_id = Column(String(100), primary_key=True)
    aggregate_id = Column(String(100), nullable=False)  # order_id, usado como key en Kafka
    topic = Column(String(100), nullable=False)
    event_type = Column(String(50), nullable=False)
    payload = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    published_at = Column(DateTime(timezone=True), nullable=True, index=True)


class ProcessedEvent(Base):
    __tablename__ = "processed_events"

    event_id = Column(String(100), primary_key=True)
    event_type = Column(String(50), nullable=False)
    order_id = Column(String(100), nullable=True)
    processed_at = Column(DateTime(timezone=True), server_default=func.now())
