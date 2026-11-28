"""Orquestador del pipeline Medallion: Bronze -> Silver -> Gold."""
import logging
import time
import uuid
from datetime import datetime, timezone

from .config import settings
from .etl_gold import run_gold
from .etl_silver import run_silver
from .s3 import get_json, put_json

logger = logging.getLogger("etl")

LAST_RUN_KEY = "_metadata/last_run.json"


def run_etl() -> dict:
    run_id = str(uuid.uuid4())
    started = datetime.now(timezone.utc)
    t0 = time.perf_counter()
    logger.info(f"ETL {run_id} iniciado")

    _, silver_stats = run_silver()
    gold_stats = run_gold()

    summary = {
        "run_id": run_id,
        "status": "SUCCESS",
        "started_at": started.isoformat(),
        "finished_at": datetime.now(timezone.utc).isoformat(),
        "duration_ms": round((time.perf_counter() - t0) * 1000),
        "bronze": {k: silver_stats[k] for k in ("bronze_objects", "valid_events", "rejected_events", "rejected_reasons", "duplicates_removed")},
        "silver": silver_stats["tables"],
        "gold": gold_stats["tables"],
        "product_master_source": gold_stats["product_master_source"],
    }
    put_json(settings.GOLD_BUCKET, LAST_RUN_KEY, summary)
    logger.info(f"ETL {run_id} completado en {summary['duration_ms']} ms")
    return summary


def read_last_run() -> dict | None:
    try:
        return get_json(settings.GOLD_BUCKET, LAST_RUN_KEY)
    except Exception:
        return None
