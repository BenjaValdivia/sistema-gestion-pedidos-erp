import asyncio
import json
import logging
import uuid
from decimal import Decimal
from aiokafka import AIOKafkaConsumer
from sqlalchemy import select
from .config import settings
from .models import Invoice, OutboxEvent, ProcessedEvent, PAID, FAILED

logger = logging.getLogger("billing-worker")


async def process_inventory_event(event: dict, session_factory):
    if event.get("event_type") != "STOCK_RESERVED":
        return

    event_id = event["event_id"]
    order_id = event["order_id"]

    async with session_factory() as session:
        async with session.begin():
            if await session.get(ProcessedEvent, event_id):
                logger.info(f"Evento {event_id} ya procesado anteriormente. Omitiendo.")
                return
            session.add(ProcessedEvent(event_id=event_id, event_type="STOCK_RESERVED", order_id=order_id))

            # Defensa adicional: una sola factura por orden
            existing = await session.execute(select(Invoice).where(Invoice.order_id == order_id))
            if existing.scalar_one_or_none():
                logger.info(f"La orden {order_id} ya tiene factura. Omitiendo.")
                return

            lines = []
            total = Decimal("0")
            for item in event["items"]:
                qty = int(item["quantity"])
                price = Decimal(str(item["unit_price"]))
                subtotal = price * qty
                total += subtotal
                lines.append({"sku": item["sku"], "quantity": qty, "unit_price": float(price), "subtotal": float(subtotal)})

            limit = Decimal(str(settings.PAYMENT_LIMIT))
            if total > limit:
                status = FAILED
                fmt = lambda v: f"${v:,.0f}".replace(",", ".")
                reason = f"Pago rechazado: monto {fmt(total)} supera el límite permitido {fmt(limit)}"
                event_type = "PAYMENT_FAILED"
            else:
                status = PAID
                reason = None
                event_type = "INVOICE_GENERATED"

            invoice_id = f"INV-{uuid.uuid4()}"
            session.add(Invoice(
                invoice_id=invoice_id,
                order_id=order_id,
                customer_id=event.get("customer_id"),
                items=lines,
                total_amount=total,
                status=status,
                failure_reason=reason,
            ))

            out_id = str(uuid.uuid4())
            payload = {
                "event_id": out_id,
                "event_type": event_type,
                "order_id": order_id,
                "invoice_id": invoice_id,
                "total_amount": float(total),
                "status": status,
            }
            if reason:
                payload["reason"] = reason

            session.add(OutboxEvent(
                event_id=out_id,
                aggregate_id=order_id,
                topic=settings.BILLING_TOPIC,
                event_type=event_type,
                payload=payload,
            ))
            logger.info(f"Factura {invoice_id} para orden {order_id}: {status} (total {total})")


async def consume_inventory_events(session_factory):
    consumer = AIOKafkaConsumer(
        settings.INVENTORY_TOPIC,
        bootstrap_servers=settings.KAFKA_BOOTSTRAP_SERVERS,
        group_id="billing-service-group",
        auto_offset_reset="earliest",
    )

    while True:
        try:
            await consumer.start()
            logger.info("Billing Worker conectado a Kafka exitosamente.")
            break
        except Exception as e:
            logger.warning(f"Esperando disponibilidad de Kafka... ({e})")
            await asyncio.sleep(3)

    try:
        async for msg in consumer:
            try:
                payload = json.loads(msg.value.decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError("payload no es un objeto JSON")
                await process_inventory_event(payload, session_factory)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception(
                    f"Error procesando mensaje (topic={msg.topic}, partition={msg.partition}, "
                    f"offset={msg.offset}). Se omite y se continúa."
                )
    finally:
        await consumer.stop()
