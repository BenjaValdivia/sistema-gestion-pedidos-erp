from sqlalchemy import Column, Integer, String, Numeric, DateTime, func
from sqlalchemy.orm import declarative_base

Base = declarative_base()


class Product(Base):
    __tablename__ = "products"

    sku = Column(String(50), primary_key=True, index=True)
    name = Column(String(150), nullable=False)
    warehouse_id = Column(String(50), default="WH-SCL-01", nullable=False)
    available_stock = Column(Integer, nullable=False, default=0)
    reserved_stock = Column(Integer, nullable=False, default=0)
    unit_price = Column(Numeric(12, 2), nullable=False)
    version = Column(Integer, nullable=False, default=1)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class Reservation(Base):
    """Stock reservado por orden. Permite consumar (COMMITTED) o liberar (RELEASED) según billing."""

    __tablename__ = "reservations"

    order_id = Column(String(100), primary_key=True)
    sku = Column(String(50), primary_key=True)
    quantity = Column(Integer, nullable=False)
    status = Column(String(20), nullable=False, default="RESERVED")  # RESERVED | COMMITTED | RELEASED
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ProcessedEvent(Base):
    __tablename__ = "processed_events"

    event_id = Column(String(100), primary_key=True)
    order_id = Column(String(100), nullable=False)
    status = Column(String(50), nullable=False)
    processed_at = Column(DateTime(timezone=True), server_default=func.now())