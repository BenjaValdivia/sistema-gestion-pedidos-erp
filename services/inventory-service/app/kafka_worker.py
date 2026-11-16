import asyncio
import json
import uuid
import logging
from aiokafka import AIOKafkaConsumer, AIOKafkaProducer
from sqlalchemy import select, update
from .config import settings
from .models import Product, ProcessedEvent

logger = logging.getLogger("inventory-worker")


async def process_order_event(event: dict, session_factory, producer: AIOKafkaProducer):
    if event.get("event_type") != "ORDER_CREATED":
        return

    event_id = event["event_id"]
    order_id = event["order_id"]
    items = event["items"]

    async with session_factory() as session:
        async with session.begin():
            existing = await session.get(ProcessedEvent, event_id)
            if existing:
                logger.info(f"Evento {event_id} ya procesado anteriormente. Omitiendo.")
                return

            reservation_ok = True
            failure_reason = None
            reserved_details = []

            for item in items:
                sku = item["sku"]
                qty = item["quantity"]

                result = await session.execute(select(Product).where(Product.sku == sku))
                product = result.scalar_one_or_none()

                if not product:
                    reservation_ok = False
                    failure_reason = f"SKU {sku} no existe en catálogo"
                    break

                if product.available_stock < qty:
                    reservation_ok = False
                    failure_reason = f"Stock insuficiente para {sku} (disponible: {product.available_stock}, solicitado: {qty})"
                    break

                stmt = (
                    update(Product)
                    .where(Product.sku == sku, Product.version == product.version)
                    .values(
                        available_stock=product.available_stock - qty,
                        reserved_stock=product.reserved_stock + qty,
                        version=product.version + 1,
                    )
                )
                update_res = await session.execute(stmt)
                if update_res.rowcount == 0:
                    reservation_ok = False
                    failure_reason = f"Conflicto de concurrencia al reservar {sku}"
                    break

                reserved_details.append({
                    "sku": sku,
                    "quantity": qty,
                    "unit_price": float(product.unit_price),
                })

            if not reservation_ok:
                await session.rollback()
                async with session.begin():
                    session.add(ProcessedEvent(event_id=event_id, order_id=order_id, status="REJECTED"))
                out_event = {
                    "event_id": str(uuid.uuid4()),
                    "event_type": "STOCK_REJECTED",
                    "order_id": order_id,
                    "reason": failure_reason,
                }
            else:
                session.add(ProcessedEvent(event_id=event_id, order_id=order_id, status="RESERVED"))
                out_event = {
                    "event_id": str(uuid.uuid4()),
                    "event_type": "STOCK_RESERVED",
                    "order_id": order_id,
                    "customer_id": event.get("customer_id"),
                    "items": reserved_details,
                }

    await producer.send_and_wait(
        settings.INVENTORY_TOPIC,
        key=order_id.encode("utf-8"),
        value=json.dumps(out_event).encode("utf-8"),
    )
    logger.info(f"Evento emitido para orden {order_id}: {out_event['event_type']}")


async def consume_orders(session_factory):
    producer = AIOKafkaProducer(bootstrap_servers=settings.KAFKA_BOOTSTRAP_SERVERS)
    consumer = AIOKafkaConsumer(
        settings.ORDERS_TOPIC,
        bootstrap_servers=settings.KAFKA_BOOTSTRAP_SERVERS,
        group_id="inventory-service-group",
        auto_offset_reset="earliest",
    )

    while True:
        try:
            await producer.start()
            await consumer.start()
            logger.info("Inventory Worker conectado a Kafka exitosamente.")
            break
        except Exception as e:
            logger.warning(f"Esperando disponibilidad de Kafka... ({e})")
            await asyncio.sleep(3)

    try:
        async for msg in consumer:
            payload = json.loads(msg.value.decode("utf-8"))
            await process_order_event(payload, session_factory, producer)
    finally:
        await consumer.stop()
        await producer.stop()