import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from .analytics import build_summary
from .bronze_sink import consume_to_bronze, stats as sink_stats
from .config import settings
from .etl import read_last_run, run_etl
from .s3 import list_objects

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
logger = logging.getLogger("datalake-sink")

etl_lock = asyncio.Lock()


async def _run_etl_locked() -> dict:
    async with etl_lock:
        return await asyncio.to_thread(run_etl)


async def etl_scheduler():
    interval = settings.ETL_INTERVAL_SECONDS
    logger.info(f"ETL programado cada {interval}s")
    while True:
        await asyncio.sleep(interval)
        if etl_lock.locked():
            continue
        try:
            await _run_etl_locked()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Falló la corrida programada del ETL")


@asynccontextmanager
async def lifespan(app: FastAPI):
    tasks = [asyncio.create_task(consume_to_bronze())]
    if settings.ETL_INTERVAL_SECONDS > 0:
        tasks.append(asyncio.create_task(etl_scheduler()))
    yield
    for t in tasks:
        t.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)


app = FastAPI(title="ERP - Data Lake Sink & ETL Medallion", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return {"status": "ok", "service": "datalake-sink", "sink": sink_stats, "etl_running": etl_lock.locked()}


@app.post("/etl/run")
async def etl_run():
    if etl_lock.locked():
        raise HTTPException(status_code=409, detail="Ya hay una corrida del ETL en curso")
    try:
        return await _run_etl_locked()
    except Exception as e:
        logger.exception("Falló el ETL")
        raise HTTPException(status_code=500, detail=f"ETL falló: {e}")


@app.get("/etl/status")
async def etl_status():
    last = await asyncio.to_thread(read_last_run)
    return {"running": etl_lock.locked(), "last_run": last}


def _layer_stats(bucket: str) -> dict:
    try:
        objs = list(list_objects(bucket))
    except Exception as e:
        return {"bucket": bucket, "error": str(e)}
    groups: dict[str, dict] = {}
    for o in objs:
        prefix = o["Key"].split("/", 1)[0]
        g = groups.setdefault(prefix, {"objects": 0, "bytes": 0, "last_modified": None})
        g["objects"] += 1
        g["bytes"] += o["Size"]
        lm = o["LastModified"].isoformat()
        if g["last_modified"] is None or lm > g["last_modified"]:
            g["last_modified"] = lm
    return {
        "bucket": bucket,
        "objects": len(objs),
        "bytes": sum(o["Size"] for o in objs),
        "groups": groups,
    }


@app.get("/analytics/summary")
async def analytics_summary():
    """KPIs de ventas calculados desde Gold (refleja la última corrida del ETL)."""
    return await asyncio.to_thread(build_summary)


@app.get("/lake/stats")
async def lake_stats():
    layers = {"bronze": settings.BRONZE_BUCKET, "silver": settings.SILVER_BUCKET, "gold": settings.GOLD_BUCKET}
    results = await asyncio.gather(*(asyncio.to_thread(_layer_stats, b) for b in layers.values()))
    return dict(zip(layers.keys(), results))
