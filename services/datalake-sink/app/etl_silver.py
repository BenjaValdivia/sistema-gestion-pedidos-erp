"""Capa Silver: Bronze (JSON crudo) -> tablas limpias en Parquet.

- Valida el esquema de cada evento según su event_type (contratos del README).
- Elimina duplicados por event_id (Bronze es at-least-once).
- Normaliza tipos (timestamps UTC, enteros, montos float) y aplana los ítems.

Estrategia: full refresh. Cada corrida recalcula las tablas desde todo Bronze y las
sobrescribe en s3://<silver>/<tabla>/data.parquet (adecuado para volumen local).
"""
import logging
from concurrent.futures import ThreadPoolExecutor
from numbers import Number

import pandas as pd

from .config import settings
from .s3 import get_json, list_objects, write_parquet

logger = logging.getLogger("etl-silver")

REQUIRED_FIELDS = {
    "ORDER_CREATED": ("order_id", "customer_id", "items"),
    "STOCK_RESERVED": ("order_id", "items"),
    "STOCK_REJECTED": ("order_id",),
    "INVOICE_GENERATED": ("order_id", "invoice_id", "total_amount", "status"),
    "PAYMENT_FAILED": ("order_id", "invoice_id", "total_amount", "status"),
}

TS = "datetime64[ns, UTC]"

SILVER_SCHEMAS = {
    "orders": {"event_id": "string", "order_id": "string", "customer_id": "string", "event_ts": TS},
    "order_items": {"order_id": "string", "sku": "string", "quantity": "Int64"},
    "stock_reservations": {
        "event_id": "string", "order_id": "string", "customer_id": "string",
        "sku": "string", "quantity": "Int64", "unit_price": "float64", "event_ts": TS,
    },
    "stock_rejections": {"event_id": "string", "order_id": "string", "reason": "string", "event_ts": TS},
    "billing": {
        "event_id": "string", "event_type": "string", "order_id": "string", "invoice_id": "string",
        "total_amount": "float64", "status": "string", "reason": "string", "event_ts": TS,
    },
}


def _frame(rows: list[dict], schema: dict) -> pd.DataFrame:
    df = pd.DataFrame(rows, columns=list(schema))
    for col, dtype in schema.items():
        if dtype == TS:
            df[col] = pd.to_datetime(df[col], utc=True)
        else:
            df[col] = df[col].astype(dtype)
    return df


def load_bronze() -> list[dict]:
    keys = [o["Key"] for o in list_objects(settings.BRONZE_BUCKET) if o["Key"].endswith(".json")]
    with ThreadPoolExecutor(max_workers=16) as pool:
        return list(pool.map(lambda k: get_json(settings.BRONZE_BUCKET, k), keys))


def _valid_items(items, need_price: bool) -> bool:
    if not isinstance(items, list) or not items:
        return False
    for it in items:
        if not isinstance(it, dict) or not isinstance(it.get("sku"), str):
            return False
        q = it.get("quantity")
        if not isinstance(q, int) or isinstance(q, bool) or q <= 0:
            return False
        if need_price and not isinstance(it.get("unit_price"), Number):
            return False
    return True


def validate(record: dict) -> str | None:
    """Retorna None si el evento es válido, o el motivo del rechazo."""
    p = record.get("payload")
    if not isinstance(p, dict):
        return "payload no es un objeto JSON"
    if not isinstance(p.get("event_id"), str) or not p["event_id"]:
        return "sin event_id"
    et = p.get("event_type")
    if et not in REQUIRED_FIELDS:
        return f"event_type desconocido: {et}"
    missing = [f for f in REQUIRED_FIELDS[et] if p.get(f) is None]
    if missing:
        return f"{et} sin campos {missing}"
    if et in ("ORDER_CREATED", "STOCK_RESERVED") and not _valid_items(p["items"], et == "STOCK_RESERVED"):
        return f"{et} con items inválidos"
    if et in ("INVOICE_GENERATED", "PAYMENT_FAILED") and not isinstance(p["total_amount"], Number):
        return f"{et} con total_amount no numérico"
    return None


def _event_ts(record: dict) -> pd.Timestamp:
    ts = pd.to_datetime(record["payload"].get("timestamp"), utc=True, errors="coerce")
    if pd.isna(ts):
        ts = pd.to_datetime(record["kafka_timestamp"], utc=True)
    return ts


def build_silver(records: list[dict]) -> tuple[dict[str, pd.DataFrame], dict]:
    valid, rejected = [], {}
    for r in records:
        reason = validate(r)
        if reason:
            rejected[reason] = rejected.get(reason, 0) + 1
        else:
            valid.append(r)

    # Deduplicación por event_id: se conserva la primera ingesta según Kafka
    valid.sort(key=lambda r: r["kafka_timestamp"])
    seen, unique = set(), []
    for r in valid:
        eid = r["payload"]["event_id"]
        if eid not in seen:
            seen.add(eid)
            unique.append(r)

    rows = {name: [] for name in SILVER_SCHEMAS}
    for r in unique:
        p, ts = r["payload"], _event_ts(r)
        et = p["event_type"]
        if et == "ORDER_CREATED":
            rows["orders"].append({"event_id": p["event_id"], "order_id": p["order_id"], "customer_id": p["customer_id"], "event_ts": ts})
            for it in p["items"]:
                rows["order_items"].append({"order_id": p["order_id"], "sku": it["sku"], "quantity": it["quantity"]})
        elif et == "STOCK_RESERVED":
            for it in p["items"]:
                rows["stock_reservations"].append({
                    "event_id": p["event_id"], "order_id": p["order_id"], "customer_id": p.get("customer_id"),
                    "sku": it["sku"], "quantity": it["quantity"], "unit_price": float(it["unit_price"]), "event_ts": ts,
                })
        elif et == "STOCK_REJECTED":
            rows["stock_rejections"].append({"event_id": p["event_id"], "order_id": p["order_id"], "reason": p.get("reason"), "event_ts": ts})
        else:  # INVOICE_GENERATED / PAYMENT_FAILED
            rows["billing"].append({
                "event_id": p["event_id"], "event_type": et, "order_id": p["order_id"], "invoice_id": p["invoice_id"],
                "total_amount": float(p["total_amount"]), "status": p["status"], "reason": p.get("reason"), "event_ts": ts,
            })

    tables = {name: _frame(rows[name], schema) for name, schema in SILVER_SCHEMAS.items()}
    # Una orden = un ORDER_CREATED (defensa ante reenvíos con event_id distinto)
    tables["orders"] = tables["orders"].sort_values("event_ts").drop_duplicates("order_id")

    stats = {
        "bronze_objects": len(records),
        "valid_events": len(valid),
        "rejected_events": sum(rejected.values()),
        "rejected_reasons": rejected,
        "duplicates_removed": len(valid) - len(unique),
    }
    return tables, stats


def run_silver() -> tuple[dict[str, pd.DataFrame], dict]:
    records = load_bronze()
    tables, stats = build_silver(records)
    for name, df in tables.items():
        write_parquet(df, settings.SILVER_BUCKET, f"{name}/data.parquet")
        logger.info(f"Silver {name}: {len(df)} filas")
    stats["tables"] = {name: len(df) for name, df in tables.items()}
    return tables, stats
