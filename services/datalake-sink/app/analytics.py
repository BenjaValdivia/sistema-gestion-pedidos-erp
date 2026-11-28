"""Resumen analítico servido desde la capa Gold (para el Dashboard del frontend)."""
import pandas as pd

from .config import settings
from .etl import read_last_run
from .s3 import read_parquet


def _clean(v):
    return None if pd.isna(v) else v


def build_summary(top_n: int = 5) -> dict:
    last = read_last_run()
    if not last:
        return {"available": False}
    try:
        fact = read_parquet(settings.GOLD_BUCKET, "fact_orders/data.parquet")
        products = read_parquet(settings.GOLD_BUCKET, "dim_products/data.parquet")
    except Exception:
        return {"available": False}

    per_order = fact.drop_duplicates("order_id")
    confirmed = per_order[per_order["final_status"] == "CONFIRMED"]
    total_sales = float(confirmed["order_total_amount"].sum()) if len(confirmed) else 0.0

    lines = fact[fact["final_status"] == "CONFIRMED"]
    top = (
        lines.groupby("sku", as_index=False)
        .agg(revenue=("line_amount", "sum"), units=("quantity", "sum"), orders=("order_id", "nunique"))
        .merge(products[["sku", "product_name"]], on="sku", how="left")
        .sort_values("revenue", ascending=False)
        .head(top_n)
    )

    return {
        "available": True,
        "as_of": last.get("finished_at"),
        "total_sales": total_sales,
        "total_orders": int(len(per_order)),
        "confirmed_orders": int(len(confirmed)),
        "cancelled_orders": int((per_order["final_status"] == "CANCELLED").sum()),
        "in_progress_orders": int(per_order["final_status"].isin(["PENDING", "STOCK_RESERVED"]).sum()),
        "avg_ticket": total_sales / len(confirmed) if len(confirmed) else None,
        "top_products": [
            {
                "sku": str(r.sku),
                "product_name": _clean(r.product_name),
                "revenue": float(r.revenue),
                "units": int(r.units),
                "orders": int(r.orders),
            }
            for r in top.itertuples()
        ],
    }
