from sqlalchemy import Column, Integer, String, Numeric, DateTime, ForeignKey, JSON, func
from sqlalchemy.orm import declarative_base, relationship

Base = declarative_base()

# Estados de la Saga
PENDING = "PENDING"
STOCK_RESERVED = "STOCK_RESERVED"
CONFIRMED = "CONFIRMED"
CANCELLED = "CANCELLED"
FINAL_STATES = {CONFIRMED, CANCELLED}


class Order(Base):
    __tablename__ = "orders"

    order_id = Column(String(100), primary_key=True)
    customer_id = Column(String(100), nullable=False, index=True)
    status = Column(String(30), nullable=False, default=PENDING, index=True)
    total_amount = Column(Numeric(14, 2), nullable=True)
    invoice_id = Column(String(100), nullable=True)
    failure_reason = Column(String(500), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    items = relationship(
        "OrderItem",
        back_populates="order",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="OrderItem.id",
    )


class OrderItem(Base):
    __tablename__ = "order_items"

    id = Column(Integer, primary_key=True, autoincrement=True)
    order_id = Column(String(100), ForeignKey("orders.order_id", ondelete="CASCADE"), nullable=False, index=True)
    sku = Column(String(50), nullable=False)
    quantity = Column(Integer, nullable=False)
    unit_price = Column(Numeric(12, 2), nullable=True)  # se completa al recibir STOCK_RESERVED

    order = relationship("Order", back_populates="items")


class OutboxEvent(Base):
    """Transactional Outbox: el evento se persiste en la misma transacción que la orden."""

    __tablename__ = "outbox_events"

    event_id = Column(String(100), primary_key=True)
    aggregate_id = Column(String(100), nullable=False)  # order_id, usado como key en Kafka
    topic = Column(String(100), nullable=False)
    event_type = Column(String(50), nullable=False)
    payload = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    published_at = Column(DateTime(timezone=True), nullable=True, index=True)


class ProcessedEvent(Base):
    """Idempotencia del consumidor de inventory.events / billing.events."""

    __tablename__ = "processed_events"

    event_id = Column(String(100), primary_key=True)
    event_type = Column(String(50), nullable=False)
    order_id = Column(String(100), nullable=True)
    processed_at = Column(DateTime(timezone=True), server_default=func.now())
