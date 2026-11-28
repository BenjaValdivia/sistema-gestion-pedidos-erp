import asyncio
import json
import logging
from decimal import Decimal
from aiokafka import AIOKafkaConsumer
from sqlalchemy import select
from .config import settings
from .models import (
    Order,
    ProcessedEvent,
    PENDING,
    STOCK_RESERVED,
    CONFIRMED,
    CANCELLED,
    FINAL_STATES,
)

logger = logging.getLogger("order-saga-worker")

# Transiciones permitidas de la Saga: event_type -> (estados origen válidos, estado destino)
# INVOICE_GENERATED / PAYMENT_FAILED aceptan PENDING porque no hay orden garantizado
# entre tópicos distintos (billing.events puede leerse antes que inventory.events).
TRANSITIONS = {
    "STOCK_RESERVED": ({PENDING}, STOCK_RESERVED),
    "STOCK_REJECTED": ({PENDING}, CANCELLED),
    "INVOICE_GENERATED": ({PENDING, STOCK_RESERVED}, CONFIRMED),
    "PAYMENT_FAILED": ({PENDING, STOCK_RESERVED}, CANCELLED),
}


def _apply_reserved_prices(order: Order, reserved_items: list):
    prices = {i["sku"]: Decimal(str(i["unit_price"])) for i in reserved_items if "unit_price" in i}
    total = Decimal("0")
    for item in order.items:
        if item.sku in prices:
            item.unit_price = prices[item.sku]
        if item.unit_price is not None:
            total += item.unit_price * item.quantity
    order.total_amount = total


async def process_saga_event(event: dict, session_factory):
    event_type = event.get("event_type")
    if event_type not in TRANSITIONS:
        return

    event_id = event["event_id"]
    order_id = event["order_id"]

    async with session_factory() as session:
        async with session.begin():
            if await session.get(ProcessedEvent, event_id):
                logger.info(f"Evento {event_id} ya procesado anteriormente. Omitiendo.")
                return

            result = await session.execute(
                select(Order).where(Order.order_id == order_id).with_for_update()
            )
            order = result.scalar_one_or_none()
            session.add(ProcessedEvent(event_id=event_id, event_type=event_type, order_id=order_id))

            if order is None:
                logger.warning(f"{event_type} para orden desconocida {order_id}. Se ignora.")
                return

            # Datos que se registran aunque la transición de estado no aplique
            if event_type == "STOCK_RESERVED":
                _apply_reserved_prices(order, event.get("items", []))
            elif event_type == "INVOICE_GENERATED":
                order.invoice_id = event.get("invoice_id")
                if event.get("total_amount") is not None:
                    order.total_amount = Decimal(str(event["total_amount"]))

            sources, target = TRANSITIONS[event_type]
            previous = order.status
            if previous in sources:
                order.status = target
                if target == CANCELLED:
                    order.failure_reason = event.get("reason") or event_type
                logger.info(f"Orden {order_id}: {previous} -> {target} ({event_type})")
            elif previous in FINAL_STATES:
                logger.info(f"Orden {order_id} ya en estado final {previous}; {event_type} no cambia el estado.")
            else:
                logger.info(f"Orden {order_id}: transición {previous} -> {target} no permitida ({event_type}).")


async def consume_saga_events(session_factory):
    consumer = AIOKafkaConsumer(
        settings.INVENTORY_TOPIC,
        settings.BILLING_TOPIC,
        bootstrap_servers=settings.KAFKA_BOOTSTRAP_SERVERS,
        group_id="order-service-group",
        auto_offset_reset="earliest",
    )

    while True:
        try:
            await consumer.start()
            logger.info("Order Saga Worker conectado a Kafka exitosamente.")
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
                await process_saga_event(payload, session_factory)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception(
                    f"Error procesando mensaje (topic={msg.topic}, partition={msg.partition}, "
                    f"offset={msg.offset}). Se omite y se continúa."
                )
    finally:
        await consumer.stop()
