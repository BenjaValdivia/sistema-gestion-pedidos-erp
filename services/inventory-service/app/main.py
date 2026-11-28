import asyncio
from contextlib import asynccontextmanager
import logging
from fastapi import FastAPI, Depends
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from .config import settings
from .models import Base, Product
from .kafka_worker import consume_orders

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

    worker_task = asyncio.create_task(consume_orders(AsyncSessionLocal))
    yield
    worker_task.cancel()


app = FastAPI(title="ERP - Inventory Service", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ProductCreate(BaseModel):
    sku: str = Field(..., examples=["ZAP-RUN-001"])
    name: str = Field(..., examples=["Zapatilla Running Pro"])
    warehouse_id: str = Field(default="WH-SCL-01")
    available_stock: int = Field(..., ge=0, examples=[100])
    unit_price: float = Field(..., gt=0, examples=[59990.0])


@app.get("/health")
async def health():
    return {"status": "ok", "service": "inventory-service"}


@app.post("/products", status_code=201)
async def create_or_restock_product(payload: ProductCreate, db: AsyncSession = Depends(get_db)):
    existing = await db.get(Product, payload.sku)
    if existing:
        existing.available_stock += payload.available_stock
        existing.unit_price = payload.unit_price
        existing.name = payload.name
        await db.commit()
        await db.refresh(existing)
        return existing

    new_product = Product(**payload.model_dump())
    db.add(new_product)
    await db.commit()
    await db.refresh(new_product)
    return new_product


@app.get("/products")
async def list_products(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Product))
    return result.scalars().all()