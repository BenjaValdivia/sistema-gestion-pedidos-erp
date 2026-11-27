"""Ingesta Bronze: todos los eventos de Kafka se guardan crudos en S3.

Ruta: topic=<topic>/year=YYYY/month=MM/day=DD/<event_id>.json
La fecha de partición es el timestamp del mensaje en Kafka. Cada objeto envuelve el
evento original intacto ("payload") con metadatos de ingesta (topic, partition, offset).
Los mensajes no parseables también se guardan ("raw") para auditoría; Silver los descarta.

Semántica: at-least-once con commit manual del offset tras escribir en S3. Como la key
del objeto es el event_id, un reintento sobrescribe el mismo objeto (idempotente).
"""
import asyncio
import json
import logging
import re
from datetime import datetime, timezone

from aiokafka import AIOKafkaConsumer, ConsumerRebalanceListener

from .config import settings
from .s3 import get_client, put_json

logger = logging.getLogger("bronze-sink")

_SAFE = re.compile(r"[^A-Za-z0-9._-]")

stats = {"ingested": 0, "invalid": 0, "last_ingested_at": None, "connected": False}


def build_bronze_record(topic: str, partition: int, offset: int, timestamp_ms: int, value: bytes):
    raw = value.decode("utf-8", errors="replace") if value is not None else ""
    try:
        payload = json.loads(raw)
    except ValueError:
        payload = None

    kafka_dt = datetime.fromtimestamp(timestamp_ms / 1000, tz=timezone.utc)
    event_id = payload.get("event_id") if isinstance(payload, dict) else None
    valid = isinstance(event_id, str) and event_id != ""
    name = _SAFE.sub("_", event_id) if valid else f"invalid-p{partition}-o{offset}"

    key = (
        f"topic={topic}/year={kafka_dt:%Y}/month={kafka_dt:%m}/day={kafka_dt:%d}/{name}.json"
    )
    record = {
        "topic": topic,
        "partition": partition,
        "offset": offset,
        "kafka_timestamp": kafka_dt.isoformat(),
        "ingested_at": datetime.now(timezone.utc).isoformat(),
        "payload": payload,
        "raw": None if payload is not None else raw,
    }
    return key, record, valid


def bronze_is_empty() -> bool:
    """True si el bucket Bronze no tiene objetos (o no se puede verificar)."""
    try:
        resp = get_client().list_objects_v2(Bucket=settings.BRONZE_BUCKET, MaxKeys=1)
        return resp.get("KeyCount", 0) == 0
    except Exception:
        # Bucket inexistente o S3 no disponible: re-ingerir es seguro (idempotente por event_id)
        return True


class RebuildBronzeIfEmpty(ConsumerRebalanceListener):
    """Moto guarda S3 en memoria: si se reinició, Bronze queda vacío aunque los offsets
    del grupo ya estén confirmados. En la primera asignación de particiones, si Bronze
    está vacío se rebobina al inicio de cada tópico para reconstruirlo desde Kafka."""

    def __init__(self, consumer: AIOKafkaConsumer):
        self.consumer = consumer
        self.checked = False

    async def on_partitions_revoked(self, revoked):
        pass

    async def on_partitions_assigned(self, assigned):
        if self.checked or not assigned:
            return
        self.checked = True
        if await asyncio.to_thread(bronze_is_empty):
            logger.warning("Bronze vacío: se re-ingiere el historial completo desde Kafka.")
            await self.consumer.seek_to_beginning(*assigned)


async def consume_to_bronze():
    consumer = AIOKafkaConsumer(
        bootstrap_servers=settings.KAFKA_BOOTSTRAP_SERVERS,
        group_id="datalake-sink-group",
        auto_offset_reset="earliest",
        enable_auto_commit=False,
    )
    consumer.subscribe(topics=settings.source_topics, listener=RebuildBronzeIfEmpty(consumer))

    while True:
        try:
            await consumer.start()
            stats["connected"] = True
            logger.info(f"Bronze sink conectado a Kafka. Tópicos: {settings.source_topics}")
            break
        except Exception as e:
            logger.warning(f"Esperando disponibilidad de Kafka... ({e})")
            await asyncio.sleep(3)

    try:
        async for msg in consumer:
            key, record, valid = build_bronze_record(
                msg.topic, msg.partition, msg.offset, msg.timestamp, msg.value
            )
            # Si S3 no está disponible (p.ej. Moto reiniciado sin buckets) se reintenta
            # indefinidamente sin avanzar el offset: no se pierden eventos.
            while True:
                try:
                    await asyncio.to_thread(put_json, settings.BRONZE_BUCKET, key, record)
                    break
                except asyncio.CancelledError:
                    raise
                except Exception as e:
                    logger.warning(f"No se pudo escribir s3://{settings.BRONZE_BUCKET}/{key}: {e}. Reintentando en 5s.")
                    await asyncio.sleep(5)

            await consumer.commit()
            stats["ingested"] += 1
            if not valid:
                stats["invalid"] += 1
            stats["last_ingested_at"] = record["ingested_at"]
            logger.info(f"Bronze <- {msg.topic}[{msg.partition}@{msg.offset}] {key}")
    finally:
        stats["connected"] = False
        await consumer.stop()
