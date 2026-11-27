import asyncio
import json
import uuid
import logging
from aiokafka import AIOKafkaConsumer, AIOKafkaProducer
from sqlalchemy import select, update
from .config import settings
from .models import Product, ProcessedEvent, Reservation

logger = logging.getLogger("inventory-worker")

MAX_RESERVATION_ATTEMPTS = 3
MAX_SETTLEMENT_ATTEMPTS = 5


class ReservationFailed(Exception):
    """Fallo de negocio (SKU inexistente o stock insuficiente). Provoca rollback de la reserva."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


class ConcurrencyConflict(Exception):
    """Otro proceso modificó el producto entre la lectura y el update (optimistic locking)."""

    def __init__(self, sku: str):
        super().__init__(f"Conflicto de concurrencia al reservar {sku}")
        self.sku = sku


class AlreadyProcessed(Exception):
    pass


async def _try_reserve(session_factory, event_id: str, order_id: str, items: list) -> list:
    """Intenta reservar todos los ítems en una sola transacción atómica.

    Si cualquier ítem falla, la excepción hace rollback de toda la reserva.
    Retorna el detalle de lo reservado (con unit_price) si tuvo éxito.
    """
    async with session_factory() as session:
        async with session.begin():
            if await session.get(ProcessedEvent, event_id):
                raise AlreadyProcessed()

            reserved_details = []
            for item in items:
                sku = item["sku"]
                qty = int(item["quantity"])

                result = await session.execute(select(Product).where(Product.sku == sku))
                product = result.scalar_one_or_none()

                if not product:
                    raise ReservationFailed(f"SKU {sku} no existe en catálogo")

                if product.available_stock < qty:
                    raise ReservationFailed(
                        f"Stock insuficiente para {sku} "
                        f"(disponible: {product.available_stock}, solicitado: {qty})"
                    )

                stmt = (
                    update(Product)
                    .where(Product.sku == sku, Product.version == product.version)
                    .values(
                        available_stock=product.available_stock - qty,
                        reserved_stock=product.reserved_stock + qty,
                        version=product.version + 1,
                    )
                    .execution_options(synchronize_session=False)
                )
                update_res = await session.execute(stmt)
                if update_res.rowcount == 0:
                    raise ConcurrencyConflict(sku)

                session.add(Reservation(order_id=order_id, sku=sku, quantity=qty, status="RESERVED"))
                reserved_details.append({
                    "sku": sku,
                    "quantity": qty,
                    "unit_price": float(product.unit_price),
                })

            session.add(ProcessedEvent(event_id=event_id, order_id=order_id, status="RESERVED"))
            return reserved_details


async def _mark_rejected(session_factory, event_id: str, order_id: str) -> bool:
    """Registra el evento como procesado (rechazado) en una transacción independiente.

    Retorna False si otro consumidor ya lo había registrado.
    """
    async with session_factory() as session:
        async with session.begin():
            if await session.get(ProcessedEvent, event_id):
                return False
            session.add(ProcessedEvent(event_id=event_id, order_id=order_id, status="REJECTED"))
            return True


async def process_order_event(event: dict, session_factory, producer: AIOKafkaProducer):
    if event.get("event_type") != "ORDER_CREATED":
        return

    event_id = event["event_id"]
    order_id = event["order_id"]
    items = event["items"]

    failure_reason = None
    reserved_details = None

    for attempt in range(1, MAX_RESERVATION_ATTEMPTS + 1):
        try:
            reserved_details = await _try_reserve(session_factory, event_id, order_id, items)
            break
        except AlreadyProcessed:
            logger.info(f"Evento {event_id} ya procesado anteriormente. Omitiendo.")
            return
        except ReservationFailed as e:
            failure_reason = e.reason
            break
        except ConcurrencyConflict as e:
            logger.warning(f"{e} (intento {attempt}/{MAX_RESERVATION_ATTEMPTS})")
            failure_reason = str(e)
            await asyncio.sleep(0.05 * attempt)

    if reserved_details is not None:
        out_event = {
            "event_id": str(uuid.uuid4()),
            "event_type": "STOCK_RESERVED",
            "order_id": order_id,
            "customer_id": event.get("customer_id"),
            "items": reserved_details,
        }
    else:
        if not await _mark_rejected(session_factory, event_id, order_id):
            logger.info(f"Evento {event_id} ya procesado anteriormente. Omitiendo.")
            return
        out_event = {
            "event_id": str(uuid.uuid4()),
            "event_type": "STOCK_REJECTED",
            "order_id": order_id,
            "reason": failure_reason,
        }

    # NOTA: commit + send no es atómico (dual-write). Pendiente migrar a Transactional Outbox.
    await producer.send_and_wait(
        settings.INVENTORY_TOPIC,
        key=order_id.encode("utf-8"),
        value=json.dumps(out_event).encode("utf-8"),
    )
    logger.info(f"Evento emitido para orden {order_id}: {out_event['event_type']}")


async def _try_settle(session_factory, event_id: str, order_id: str, release: bool) -> int:
    """Consuma (release=False) o libera (release=True) las reservas RESERVED de una orden.

    - Consumar (INVOICE_GENERATED): reserved_stock -= qty (la venta se concretó).
    - Liberar (PAYMENT_FAILED): reserved_stock -= qty y available_stock += qty (compensación).
    Retorna cuántas reservas se ajustaron.
    """
    new_status = "RELEASED" if release else "COMMITTED"
    async with session_factory() as session:
        async with session.begin():
            if await session.get(ProcessedEvent, event_id):
                raise AlreadyProcessed()

            result = await session.execute(
                select(Reservation).where(Reservation.order_id == order_id, Reservation.status == "RESERVED")
            )
            reservations = result.scalars().all()

            for r in reservations:
                product = await session.get(Product, r.sku)
                if product is None:
                    logger.error(f"Reserva de orden {order_id} apunta a SKU inexistente {r.sku}")
                    continue
                stmt = (
                    update(Product)
                    .where(Product.sku == r.sku, Product.version == product.version)
                    .values(
                        reserved_stock=product.reserved_stock - r.quantity,
                        available_stock=product.available_stock + (r.quantity if release else 0),
                        version=product.version + 1,
                    )
                    .execution_options(synchronize_session=False)
                )
                if (await session.execute(stmt)).rowcount == 0:
                    raise ConcurrencyConflict(r.sku)
                r.status = new_status

            session.add(ProcessedEvent(event_id=event_id, order_id=order_id, status=new_status))
            return len(reservations)


async def process_billing_event(event: dict, session_factory):
    event_type = event.get("event_type")
    if event_type not in ("INVOICE_GENERATED", "PAYMENT_FAILED"):
        return

    event_id = event["event_id"]
    order_id = event["order_id"]
    release = event_type == "PAYMENT_FAILED"

    for attempt in range(1, MAX_SETTLEMENT_ATTEMPTS + 1):
        try:
            count = await _try_settle(session_factory, event_id, order_id, release)
            action = "liberadas" if release else "consumadas"
            logger.info(f"Orden {order_id}: {count} reserva(s) {action} por {event_type}")
            return
        except AlreadyProcessed:
            logger.info(f"Evento {event_id} ya procesado anteriormente. Omitiendo.")
            return
        except ConcurrencyConflict as e:
            logger.warning(f"{e} al ajustar reservas (intento {attempt}/{MAX_SETTLEMENT_ATTEMPTS})")
            await asyncio.sleep(0.05 * attempt)

    raise RuntimeError(f"No se pudieron ajustar las reservas de la orden {order_id} tras {MAX_SETTLEMENT_ATTEMPTS} intentos")


async def consume_orders(session_factory):
    producer = AIOKafkaProducer(bootstrap_servers=settings.KAFKA_BOOTSTRAP_SERVERS)
    consumer = AIOKafkaConsumer(
        settings.ORDERS_TOPIC,
        settings.BILLING_TOPIC,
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
            try:
                payload = json.loads(msg.value.decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError("payload no es un objeto JSON")
                if msg.topic == settings.BILLING_TOPIC:
                    await process_billing_event(payload, session_factory)
                else:
                    await process_order_event(payload, session_factory, producer)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception(
                    f"Error procesando mensaje (topic={msg.topic}, partition={msg.partition}, "
                    f"offset={msg.offset}). Se omite y se continúa."
                )
    finally:
        await consumer.stop()
        await producer.stop()
