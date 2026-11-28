import asyncio
import json
import logging
from datetime import datetime, timezone
from aiokafka import AIOKafkaProducer
from sqlalchemy import select
from .config import settings
from .models import OutboxEvent

logger = logging.getLogger("billing-outbox-relay")


async def publish_pending(session_factory, producer: AIOKafkaProducer) -> int:
    """Publica un lote de eventos pendientes del outbox. Retorna cuántos publicó.

    Semántica at-least-once: si el proceso cae tras enviar pero antes del commit,
    el evento se reenviará; los consumidores deduplican por event_id.
    FOR UPDATE SKIP LOCKED permite correr varias réplicas del relay sin duplicar trabajo.
    """
    async with session_factory() as session:
        async with session.begin():
            result = await session.execute(
                select(OutboxEvent)
                .where(OutboxEvent.published_at.is_(None))
                .order_by(OutboxEvent.created_at)
                .limit(settings.OUTBOX_BATCH_SIZE)
                .with_for_update(skip_locked=True)
            )
            events = result.scalars().all()

            for ev in events:
                await producer.send_and_wait(
                    ev.topic,
                    key=ev.aggregate_id.encode("utf-8"),
                    value=json.dumps(ev.payload).encode("utf-8"),
                )
                ev.published_at = datetime.now(timezone.utc)
                logger.info(f"Outbox publicado: {ev.event_type} ({ev.event_id}) -> {ev.topic}")

            return len(events)


async def run_outbox_relay(session_factory):
    producer = AIOKafkaProducer(bootstrap_servers=settings.KAFKA_BOOTSTRAP_SERVERS)

    while True:
        try:
            await producer.start()
            logger.info("Outbox relay conectado a Kafka exitosamente.")
            break
        except Exception as e:
            logger.warning(f"Esperando disponibilidad de Kafka... ({e})")
            await asyncio.sleep(3)

    try:
        while True:
            try:
                published = await publish_pending(session_factory, producer)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Error en ciclo del outbox relay. Se reintentará.")
                published = 0

            # Si el lote vino lleno, seguir inmediatamente; si no, esperar.
            if published < settings.OUTBOX_BATCH_SIZE:
                await asyncio.sleep(settings.OUTBOX_POLL_INTERVAL)
    finally:
        await producer.stop()
