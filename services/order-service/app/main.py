import asyncio
import logging
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from .config import settings
from .models import Base, Order, OrderItem, OutboxEvent, PENDING
from .outbox_relay import run_outbox_relay
from .kafka_worker import consume_saga_events

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")

engine = create_async_engine(settings.DATABASE_URL, echo=False)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False)


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    tasks = [
        asyncio.create_task(run_outbox_relay(AsyncSessionLocal)),
        asyncio.create_task(consume_saga_events(AsyncSessionLocal)),
    ]
    yield
    for t in tasks:
        t.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    await engine.dispose()


app = FastAPI(title="ERP - Order Service", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------- Schemas ----------

class OrderItemIn(BaseModel):
    sku: str = Field(..., min_length=1, examples=["LAP-PRO-16"])
    quantity: int = Field(..., gt=0, examples=[2])


class OrderCreate(BaseModel):
    customer_id: str = Field(..., min_length=1, examples=["CUST-001"])
    items: List[OrderItemIn] = Field(..., min_length=1)


class OrderItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    sku: str
    quantity: int
    unit_price: Optional[float] = None


class OrderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    order_id: str
    customer_id: str
    status: str
    total_amount: Optional[float] = None
    invoice_id: Optional[str] = None
    failure_reason: Optional[str] = None
    created_at: datetime
    updated_at: Optional[datetime] = None
    items: List[OrderItemOut]


# ---------- Endpoints ----------

@app.get("/health")
async def health():
    return {"status": "ok", "service": "order-service"}


@app.post("/orders", status_code=201, response_model=OrderOut)
async def create_order(payload: OrderCreate, db: AsyncSession = Depends(get_db)):
    order_id = str(uuid.uuid4())

    # Consolidar SKUs repetidos para que el evento tenga un ítem por SKU
    quantities: dict[str, int] = {}
    for item in payload.items:
        quantities[item.sku] = quantities.get(item.sku, 0) + item.quantity

    order = Order(
        order_id=order_id,
        customer_id=payload.customer_id,
        status=PENDING,
        items=[OrderItem(sku=sku, quantity=qty) for sku, qty in quantities.items()],
    )

    event_id = str(uuid.uuid4())
    outbox = OutboxEvent(
        event_id=event_id,
        aggregate_id=order_id,
        topic=settings.ORDERS_TOPIC,
        event_type="ORDER_CREATED",
        payload={
            "event_id": event_id,
            "event_type": "ORDER_CREATED",
            "order_id": order_id,
            "customer_id": payload.customer_id,
            "items": [{"sku": sku, "quantity": qty} for sku, qty in quantities.items()],
            "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        },
    )

    # Transactional Outbox: orden + evento en la misma transacción atómica
    async with db.begin():
        db.add(order)
        db.add(outbox)

    await db.refresh(order)
    return order


@app.get("/orders", response_model=List[OrderOut])
async def list_orders(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Order).order_by(Order.created_at.desc()))
    return result.scalars().all()


@app.get("/orders/{order_id}", response_model=OrderOut)
async def get_order(order_id: str, db: AsyncSession = Depends(get_db)):
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail=f"Orden {order_id} no encontrada")
    return order
