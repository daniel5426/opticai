"""API-owned workers. PostgreSQL leases coordinate multiple API replicas."""
import asyncio
from contextlib import asynccontextmanager
import logging

from sqlalchemy import inspect
from sqlalchemy.exc import SQLAlchemyError

from database import SessionLocal, engine
from services.terminal_checkout import next_document, next_payment

logger = logging.getLogger(__name__)


def run_one(process):
    with SessionLocal() as db:
        return process(db)


async def run(stop, process):
    while not stop.is_set():
        try:
            if await asyncio.to_thread(run_one, process):
                continue
        except Exception as exc:
            # Provider/SQL exceptions may include checkout payloads.
            logger.error("Terminal checkout worker failed (%s)", type(exc).__name__)
        try:
            await asyncio.wait_for(stop.wait(), timeout=1)
        except asyncio.TimeoutError:
            pass


@asynccontextmanager
async def terminal_checkout_services():
    if engine.dialect.name != "postgresql":
        yield
        return
    try:
        installed = await asyncio.to_thread(lambda: inspect(engine).has_table("terminal_operations"))
    except SQLAlchemyError:
        installed = False
        logger.error("Terminal checkout schema could not be verified")
    if not installed:
        yield
        return
    stop = asyncio.Event()
    workers = [asyncio.create_task(run(stop, process)) for process in (next_payment, next_payment, next_document)]
    try:
        yield
    finally:
        stop.set()
        for worker in workers:
            worker.cancel()
        await asyncio.gather(*workers, return_exceptions=True)
