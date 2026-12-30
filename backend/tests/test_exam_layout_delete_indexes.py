"""Deleting a layout clears it from every record that used it, so each of those columns must be indexed."""
import pytest
from sqlalchemy import text

from backend.tests.test_company_record_migration import pg_engine
from database import Base


@pytest.mark.parametrize("table, column", [("exam_layout_instances", "layout_id"), ("appointments", "exam_layout_id")])
def test_clearing_a_deleted_layout_uses_an_index(pg_engine, table, column):
    Base.metadata.create_all(pg_engine)
    with pg_engine.connect() as connection:
        # What PostgreSQL runs for ON DELETE SET NULL. Empty tables would always be read whole, so that is ruled out.
        connection.execute(text("SET enable_seqscan TO off"))
        connection.execute(text("SET plan_cache_mode TO force_generic_plan"))
        connection.execute(text(f"PREPARE clear_{table}(int) AS UPDATE ONLY {table} SET {column} = NULL WHERE $1 = {column}"))
        plan = "\n".join(connection.execute(text(f"EXPLAIN EXECUTE clear_{table}(1)")).scalars())
    assert f"ix_{table}_{column}" in plan
