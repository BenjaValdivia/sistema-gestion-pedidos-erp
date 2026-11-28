"""Capa Gold: Silver -> Esquema Estrella en Parquet.

- fact_orders   (grano: una línea de orden = order_id + sku)
- dim_products  (SKU, nombre, bodega, precio vigente; enriquecido con el maestro de inventory)
- dim_customers (métricas agregadas por cliente)
- dim_time      (calendario de las fechas de creación de órdenes)

Lee las tablas desde s3://<silver>/ (no desde memoria) para respetar el flujo Medallion.
"""
import json
import logging
import urllib.request

import numpy as np
import pandas as pd

from .config import settings
from .etl_silver import SILVER_SCHEMAS
from .s3 import read_parquet, write_parquet

logger = logging.getLogger("etl-gold")


def load_silver() -> dict[str, pd.DataFrame]:
    return {name: read_parquet(settings.SILVER_BUCKET, f"{name}/data.parquet") for name in SILVER_SCHEMAS}


def fetch_product_master() -> tuple[list[dict], str]:
    """Datos maestros (nombre, bodega, precio vigente) desde inventory-service."""
    try:
        with urllib.request.urlopen(f"{settings.INVENTORY_URL}/products", timeout=5) as resp:
            return json.loads(resp.read()), "inventory_api"
    except Exception as e:
        logger.warning(f"No se pudo leer el maestro de productos ({e}); dim_products solo con eventos.")
        return [], "events_only"


def _flag(series: pd.Series) -> np.ndarray:
    return series.fillna(False).astype(bool).to_numpy()


def build_fact_orders(s: dict[str, pd.DataFrame]) -> pd.DataFrame:
    orders = s["orders"]
    res = s["stock_reservations"]
    rej = s["stock_rejections"].sort_values("event_ts").drop_duplicates("order_id")
    bil = s["billing"].sort_values("event_ts").drop_duplicates("order_id")  # primer resultado de cobro

    prices = res.sort_values("event_ts").drop_duplicates(["order_id", "sku"])[["order_id", "sku", "unit_price"]]
    reserved_at = (
        res.groupby("order_id", as_index=False)["event_ts"].min().rename(columns={"event_ts": "stock_reserved_at"})
    )

    fact = s["order_items"].merge(
        orders[["order_id", "customer_id", "event_ts"]].rename(columns={"event_ts": "created_at"}),
        on="order_id", how="inner",
    )
    fact = fact.merge(prices, on=["order_id", "sku"], how="left")
    fact = fact.merge(reserved_at, on="order_id", how="left")
    fact = fact.merge(
        rej[["order_id", "event_ts", "reason"]].rename(columns={"event_ts": "stock_rejected_at", "reason": "rejection_reason"}),
        on="order_id", how="left",
    )
    fact = fact.merge(
        bil[["order_id", "invoice_id", "total_amount", "status", "reason", "event_ts"]].rename(columns={
            "total_amount": "billed_amount", "status": "payment_status",
            "reason": "payment_failure_reason", "event_ts": "billed_at",
        }),
        on="order_id", how="left",
    )

    # Estado final de la Saga (misma lógica que order-service)
    paid = _flag(fact["payment_status"].eq("PAID"))
    failed = _flag(fact["payment_status"].eq("FAILED")) | fact["stock_rejected_at"].notna().to_numpy()
    reserved = fact["stock_reserved_at"].notna().to_numpy()
    fact["final_status"] = pd.Series(
        np.select([paid, failed, reserved], ["CONFIRMED", "CANCELLED", "STOCK_RESERVED"], default="PENDING"),
        index=fact.index, dtype="string",
    )

    fact["line_amount"] = fact["quantity"].astype("float64") * fact["unit_price"].astype("float64")
    reserved_total = fact.groupby("order_id")["line_amount"].transform(lambda x: x.sum(min_count=1))
    fact["order_total_amount"] = fact["billed_amount"].astype("float64").fillna(reserved_total)
    fact["cancellation_reason"] = fact["rejection_reason"].fillna(fact["payment_failure_reason"]).where(
        fact["final_status"] == "CANCELLED"
    ).astype("string")
    fact["date_key"] = fact["created_at"].dt.strftime("%Y%m%d").astype("Int64")

    cols = [
        "order_id", "sku", "customer_id", "date_key", "quantity", "unit_price", "line_amount",
        "order_total_amount", "final_status", "cancellation_reason", "invoice_id",
        "created_at", "stock_reserved_at", "stock_rejected_at", "billed_at",
    ]
    return fact[cols].sort_values(["created_at", "order_id", "sku"]).reset_index(drop=True)


def build_dim_products(s: dict[str, pd.DataFrame], master: list[dict]) -> pd.DataFrame:
    m = pd.DataFrame(
        [{"sku": p.get("sku"), "product_name": p.get("name"), "warehouse_id": p.get("warehouse_id"),
          "catalog_unit_price": p.get("unit_price")} for p in master],
        columns=["sku", "product_name", "warehouse_id", "catalog_unit_price"],
    ).astype({"sku": "string", "product_name": "string", "warehouse_id": "string", "catalog_unit_price": "float64"})

    res = s["stock_reservations"]
    last_price = (
        res.sort_values("event_ts").drop_duplicates("sku", keep="last")[["sku", "unit_price"]]
        .rename(columns={"unit_price": "last_reserved_unit_price"})
    )
    skus = pd.concat([m["sku"], s["order_items"]["sku"], res["sku"]]).dropna().astype("string").unique()
    dim = pd.DataFrame({"sku": pd.array(skus, dtype="string")})
    dim = dim.merge(m, on="sku", how="left").merge(last_price, on="sku", how="left")
    dim["unit_price"] = dim["catalog_unit_price"].fillna(dim["last_reserved_unit_price"])
    dim["in_catalog"] = dim["product_name"].notna()
    return dim[["sku", "product_name", "warehouse_id", "unit_price", "last_reserved_unit_price", "in_catalog"]] \
        .sort_values("sku").reset_index(drop=True)


def build_dim_customers(fact: pd.DataFrame) -> pd.DataFrame:
    per_order = fact.drop_duplicates("order_id").copy()
    per_order["is_confirmed"] = (per_order["final_status"] == "CONFIRMED").astype("int64")
    per_order["is_cancelled"] = (per_order["final_status"] == "CANCELLED").astype("int64")
    per_order["confirmed_amount"] = per_order["order_total_amount"].where(per_order["is_confirmed"] == 1, 0.0).fillna(0.0)

    dim = per_order.groupby("customer_id", as_index=False).agg(
        total_orders=("order_id", "count"),
        confirmed_orders=("is_confirmed", "sum"),
        cancelled_orders=("is_cancelled", "sum"),
        total_spent=("confirmed_amount", "sum"),
        first_order_at=("created_at", "min"),
        last_order_at=("created_at", "max"),
    )
    dim["avg_ticket"] = (dim["total_spent"] / dim["confirmed_orders"].replace(0, np.nan)).astype("float64")
    return dim.sort_values("customer_id").reset_index(drop=True)


def build_dim_time(fact: pd.DataFrame) -> pd.DataFrame:
    days = pd.Series(fact["created_at"].dt.normalize().dropna().unique())
    days = pd.to_datetime(days, utc=True).sort_values().reset_index(drop=True)
    return pd.DataFrame({
        "date_key": days.dt.strftime("%Y%m%d").astype("Int64"),
        "date": days.dt.date,
        "year": days.dt.year.astype("Int64"),
        "quarter": days.dt.quarter.astype("Int64"),
        "month": days.dt.month.astype("Int64"),
        "day": days.dt.day.astype("Int64"),
        "day_of_week": (days.dt.dayofweek + 1).astype("Int64"),  # 1 = lunes
        "is_weekend": (days.dt.dayofweek >= 5).astype(bool),
    })


def run_gold() -> dict:
    silver = load_silver()
    master, master_source = fetch_product_master()

    fact = build_fact_orders(silver)
    tables = {
        "fact_orders": fact,
        "dim_products": build_dim_products(silver, master),
        "dim_customers": build_dim_customers(fact),
        "dim_time": build_dim_time(fact),
    }
    for name, df in tables.items():
        write_parquet(df, settings.GOLD_BUCKET, f"{name}/data.parquet")
        logger.info(f"Gold {name}: {len(df)} filas")

    return {"product_master_source": master_source, "tables": {n: len(df) for n, df in tables.items()}}
