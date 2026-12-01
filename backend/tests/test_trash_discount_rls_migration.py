from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import text

from backend.tests.test_company_record_migration import pg_engine
from config import settings


def test_trash_and_discount_rls_blocks_data_api_roles(pg_engine, monkeypatch):
    tables = ('trash_items', 'trash_members', 'trash_audit_events', 'trash_jobs', 'discount_definitions')
    roles = ('anon', 'authenticated')
    with pg_engine.begin() as connection:
        for role in roles:
            connection.execute(text(f'CREATE ROLE {role}'))
        for table in tables:
            connection.execute(text(f'CREATE TABLE public.{table} (id integer PRIMARY KEY)'))
            connection.execute(text(f'INSERT INTO public.{table} VALUES (1)'))
            connection.execute(text(f'GRANT SELECT ON public.{table} TO anon, authenticated'))

    target = f'postgresql+psycopg2://company_test@/postgres?host={pg_engine.url.host}&port={pg_engine.url.port}'
    monkeypatch.setattr(settings, 'DATABASE_URL', target)
    config = Config(str(Path(__file__).parents[1] / 'alembic.ini'))
    config.set_main_option('script_location', str(Path(__file__).parents[1] / 'alembic'))
    command.stamp(config, '0075_sumit_receipts')
    command.upgrade(config, '0076_trash_discount_rls')

    with pg_engine.begin() as connection:
        for table in tables:
            assert connection.execute(text(f'SELECT id FROM public.{table}')).scalar_one() == 1
        for role in roles:
            connection.execute(text(f'SET LOCAL ROLE {role}'))
            for table in tables:
                assert connection.execute(text(f'SELECT id FROM public.{table}')).all() == []
            connection.execute(text('RESET ROLE'))
