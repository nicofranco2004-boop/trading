"""Tests del job de daily snapshots — funciones puras de valuation
(compute_broker_value_usd, compute_net_deposited) y el flujo end-to-end
con una DB temporal.

Corre con: cd backend && python3 -m pytest tests/test_snapshots_job.py
"""
import os
import sys
import tempfile
import sqlite3
import unittest
from datetime import datetime

HERE =os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

from unittest.mock import patch

import snapshots_job
from snapshots_job import (
    compute_broker_value_usd,
    compute_net_deposited,
    take_snapshot_for_user,
    run_daily_snapshot,
    compute_live_portfolio_value,
)


class TestComputeBrokerValueUsd(unittest.TestCase):
    """Replica de los tests de frontend valuation.test.js — port a Python.
    Aseguramos que el cálculo server-side coincida exactamente con el cliente."""

    def test_usdt_broker_with_position(self):
        """USDT broker: precio × cantidad da el value en USD directo."""
        positions = [
            {'asset': 'NVDA', 'is_cash': False, 'invested': 1000, 'quantity': 10,
             'commissions': 0, 'price_override': None},
        ]
        prices = {'NVDA': 150}
        r = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000)
        self.assertEqual(r['value'], 1500)  # 150 × 10
        self.assertEqual(r['invested'], 1000)

    def test_usd_broker_equivalent_to_usdt(self):
        """USD broker se trata igual que USDT (ambos valuán directo en USD)."""
        positions = [
            {'asset': 'AAPL', 'is_cash': False, 'invested': 2000, 'quantity': 10,
             'commissions': 0, 'price_override': None},
        ]
        prices = {'AAPL': 250}
        r_usdt = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000)
        r_usd = compute_broker_value_usd(positions, prices, 'USD', tc_blue=1000)
        self.assertEqual(r_usd, r_usdt)

    def test_ars_broker_uses_blue_for_conversion(self):
        """ARS broker: precio ARS / blue = value USD."""
        positions = [
            {'asset': 'GGAL', 'is_cash': False, 'invested': 100000, 'quantity': 100,
             'commissions': 0, 'price_override': None},
        ]
        prices = {'GGAL.BA': 1500}
        r = compute_broker_value_usd(positions, prices, 'ARS', tc_blue=1500)
        self.assertEqual(r['value'], 100)  # (1500 × 100) / 1500
        # invested USD = 100000 / 1500 (FX-phantom fix)
        self.assertAlmostEqual(r['invested'], 100000 / 1500, places=4)

    def test_cash_usdt_broker(self):
        """Cash en USDT broker: invested es value directo."""
        positions = [
            {'asset': 'USDT', 'is_cash': True, 'invested': 5000, 'quantity': 0,
             'commissions': 0, 'price_override': None},
        ]
        r = compute_broker_value_usd(positions, {}, 'USDT', tc_blue=1000)
        self.assertEqual(r['value'], 5000)
        self.assertEqual(r['invested'], 5000)

    def test_cash_ars_broker(self):
        """Cash en ARS broker: invested ARS / blue = value USD."""
        positions = [
            {'asset': 'ARS', 'is_cash': True, 'invested': 1500000, 'quantity': 0,
             'commissions': 0, 'price_override': None},
        ]
        r = compute_broker_value_usd(positions, {}, 'ARS', tc_blue=1500)
        self.assertEqual(r['value'], 1000)  # 1500000 / 1500
        self.assertEqual(r['invested'], 1000)

    def test_no_price_uses_real_cost(self):
        """Si no hay precio, value = cost (P&L queda en 0)."""
        positions = [
            {'asset': 'EXOTIC', 'is_cash': False, 'invested': 1000, 'quantity': 10,
             'commissions': 50, 'price_override': None},
        ]
        r = compute_broker_value_usd(positions, {}, 'USDT', tc_blue=1000)
        self.assertEqual(r['value'], 1050)  # cost basis
        self.assertEqual(r['invested'], 1050)  # 1000 + 50 commissions

    def test_price_override_takes_priority(self):
        """price_override > prices dict."""
        positions = [
            {'asset': 'NVDA', 'is_cash': False, 'invested': 1000, 'quantity': 10,
             'commissions': 0, 'price_override': 200},
        ]
        prices = {'NVDA': 150}
        r = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000)
        self.assertEqual(r['value'], 2000)  # usa override 200, no 150

    def test_commissions_increase_cost_basis(self):
        """commissions se suman al invested para el cálculo de cost basis."""
        positions = [
            {'asset': 'NVDA', 'is_cash': False, 'invested': 1000, 'quantity': 10,
             'commissions': 50, 'price_override': None},
        ]
        prices = {'NVDA': 100}
        r = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000)
        self.assertEqual(r['value'], 1000)  # 100 × 10
        self.assertEqual(r['invested'], 1050)  # cost + commissions


class TestCedearValuationInUsdSubbroker(unittest.TestCase):
    """C1 regression — un CEDEAR comprado por dólar-MEP vive en un sub-broker
    '<Padre> · USD' (currency='USDT') con asset_type='CEDEAR'. DEBE valuarse por
    su precio LOCAL .BA (ARS) ÷ dólar-MEP, NO por el ticker US (que vale 15-100×
    más). Ver CORRECTNESS_AUDIT_2026-06-25.md (C1) y frontend valuation.js:184-193.
    """

    def test_cedear_in_usd_subbroker_values_via_ba_and_mep(self):
        # 15 CEDEARs de TSLA: la acción US vale 440, el CEDEAR .BA vale 14.000 ARS.
        # Correcto: 14.000 × 15 / MEP(1200) = 175 USD. Bug: 440 × 15 = 6.600 USD.
        positions = [
            {'asset': 'TSLA', 'asset_type': 'CEDEAR', 'is_cash': False,
             'invested': 6000, 'quantity': 15, 'commissions': 0, 'price_override': None},
        ]
        prices = {'TSLA': 440, 'TSLA.BA': 14000}
        r = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000,
                                     broker_name='Cocos Capital · USD', cedear_rate=1200)
        self.assertAlmostEqual(r['value'], 14000 * 15 / 1200, places=4)
        self.assertNotAlmostEqual(r['value'], 6600, places=0)

    def test_cedear_detected_by_asset_type_without_subbroker_name(self):
        # asset_type='CEDEAR' por sí solo dispara la rama .BA/MEP, sin importar el
        # nombre del broker (mismo criterio que el frontend).
        positions = [
            {'asset': 'AAPL', 'asset_type': 'CEDEAR', 'is_cash': False,
             'invested': 5000, 'quantity': 20, 'commissions': 0, 'price_override': None},
        ]
        prices = {'AAPL': 250, 'AAPL.BA': 30000}
        r = compute_broker_value_usd(positions, prices, 'USD', tc_blue=1000,
                                     broker_name='Balanz', cedear_rate=1200)
        self.assertAlmostEqual(r['value'], 30000 * 20 / 1200, places=4)

    def test_ar_usd_subbroker_values_ar_stock_via_ba_and_mep(self):
        # Una acción AR (PAMP, sin acción US) en un sub-broker '· USD' se valúa por
        # .BA/MEP aunque asset_type no sea 'CEDEAR' — la detecta el nombre '· USD'.
        positions = [
            {'asset': 'PAMP', 'asset_type': 'STOCK_AR', 'is_cash': False,
             'invested': 100, 'quantity': 50, 'commissions': 0, 'price_override': None},
        ]
        prices = {'PAMP.BA': 6000}
        r = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000,
                                     broker_name='IOL · USD', cedear_rate=1200)
        self.assertAlmostEqual(r['value'], 6000 * 50 / 1200, places=4)

    def test_normal_us_stock_unaffected(self):
        # Regresión: una acción US normal en un broker USD se sigue valuando por su
        # ticker US, NO por .BA.
        positions = [
            {'asset': 'NVDA', 'asset_type': 'STOCK', 'is_cash': False,
             'invested': 1000, 'quantity': 10, 'commissions': 0, 'price_override': None},
        ]
        prices = {'NVDA': 150, 'NVDA.BA': 999999}
        r = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000,
                                     broker_name='IBKR', cedear_rate=1200)
        self.assertEqual(r['value'], 1500)

    def test_trust_guard_caps_absurd_cedear_price(self):
        # Si el .BA está roto/colisionado y da un valor absurdo (>50× el costo),
        # caemos a costo en vez de distorsionar la cartera.
        positions = [
            {'asset': 'X', 'asset_type': 'CEDEAR', 'is_cash': False,
             'invested': 100, 'quantity': 1, 'commissions': 0, 'price_override': None},
        ]
        prices = {'X.BA': 6_000_000}  # /1000 = 6000 USD vs costo 100 → mult 60 >50
        r = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000,
                                     broker_name='Cocos · USD', cedear_rate=1000)
        self.assertEqual(r['value'], 100)  # cae a costo

    def test_price_override_on_cedear_respected(self):
        # price_override (USD a mano) siempre gana, incluso para un CEDEAR.
        positions = [
            {'asset': 'TSLA', 'asset_type': 'CEDEAR', 'is_cash': False,
             'invested': 100, 'quantity': 10, 'commissions': 0, 'price_override': 20},
        ]
        prices = {'TSLA.BA': 14000}
        r = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000,
                                     broker_name='Cocos · USD', cedear_rate=1200)
        self.assertEqual(r['value'], 200)  # 20 × 10, en USD directo

    def test_override_zero_values_at_zero(self):
        # price_override=0 (activo marcado sin valor) → value 0, NO el de mercado.
        # Audit Fase 1: `is not None`, no `or` (mirror del `??` del frontend).
        positions = [
            {'asset': 'DEAD', 'asset_type': 'STOCK', 'is_cash': False,
             'invested': 1000, 'quantity': 10, 'commissions': 0, 'price_override': 0},
        ]
        r = compute_broker_value_usd(positions, {'DEAD': 150}, 'USDT', tc_blue=1000,
                                     broker_name='IBKR', cedear_rate=1200)
        self.assertEqual(r['value'], 0)

    def test_genuine_usd_broker_not_treated_as_subbroker(self):
        # Un broker USD genuino llamado '... USD' (sin '·') NO es sub-broker AR:
        # sus acciones US se valúan por su ticker US, no por .BA/MEP. Audit Fase 1.
        positions = [
            {'asset': 'NVDA', 'asset_type': 'STOCK', 'is_cash': False,
             'invested': 1000, 'quantity': 10, 'commissions': 0, 'price_override': None},
        ]
        prices = {'NVDA': 150, 'NVDA.BA': 999999}
        r = compute_broker_value_usd(positions, prices, 'USDT', tc_blue=1000,
                                     broker_name='Mi Broker USD', cedear_rate=1200)
        self.assertEqual(r['value'], 1500)  # ticker US, NO .BA

    def test_ars_broker_holdings_and_cash_use_mep(self):
        # Convención única (audit variaciones H-1): en un broker ARS, TENENCIAS y
        # CASH se valúan al dólar-MEP (cedear_rate) — espejo del frontend
        # (pickFinancialRate = MEP para todo). Antes el cash iba al blue → snapshot
        # de sabor mixto y el live-vs-snapshot fabricaba el spread blue−MEP como
        # "P&L Día" fantasma permanente. GGAL 100 @ .BA 1500 = 150.000 ARS.
        holding = [{'asset': 'GGAL', 'asset_type': 'STOCK_AR', 'is_cash': False,
                    'invested': 140000, 'quantity': 100, 'commissions': 0, 'price_override': None}]
        r = compute_broker_value_usd(holding, {'GGAL.BA': 1500}, 'ARS', tc_blue=1530,
                                     broker_name='Balanz', cedear_rate=1499)
        self.assertAlmostEqual(r['value'], 150000 / 1499, places=2)     # MEP, no /1530
        self.assertAlmostEqual(r['invested'], 140000 / 1499, places=2)
        cash = [{'asset': 'ARS', 'is_cash': True, 'invested': 153000, 'quantity': 0,
                 'commissions': 0, 'price_override': None}]
        rc = compute_broker_value_usd(cash, {}, 'ARS', tc_blue=1530,
                                      broker_name='Balanz', cedear_rate=1499)
        self.assertAlmostEqual(rc['value'], 153000 / 1499, places=2)    # cash TAMBIÉN al MEP

    def test_ars_cash_without_cedear_rate_falls_back_to_tc_blue(self):
        # Callers legacy (sin cedear_rate): default = tc_blue → sin cambio.
        cash = [{'asset': 'ARS', 'is_cash': True, 'invested': 153000, 'quantity': 0,
                 'commissions': 0, 'price_override': None}]
        rc = compute_broker_value_usd(cash, {}, 'ARS', tc_blue=1530)
        self.assertAlmostEqual(rc['value'], 153000 / 1530, places=2)


class TestComputeNetDeposited(unittest.TestCase):
    def test_empty_returns_zero(self):
        self.assertEqual(compute_net_deposited([]), 0)

    def test_only_broker_entries_ignored(self):
        """Solo entries con broker='global' cuentan para el rollup."""
        entries = [
            {'broker': 'Binance', 'year': 2026, 'month': 1, 'capital_inicio': 1000,
             'deposits': 500, 'withdrawals': 0},
        ]
        self.assertEqual(compute_net_deposited(entries), 0)

    def test_baseline_plus_flows(self):
        entries = [
            {'broker': 'global', 'year': 2026, 'month': 1, 'capital_inicio': 5000,
             'deposits': 1000, 'withdrawals': 0},
            {'broker': 'global', 'year': 2026, 'month': 2, 'capital_inicio': 6000,
             'deposits': 500, 'withdrawals': 200},
            {'broker': 'global', 'year': 2026, 'month': 3, 'capital_inicio': 6300,
             'deposits': 0, 'withdrawals': 1000},
        ]
        # baseline (5000 — primer mes) + flows (1000 + 500 - 200 + 0 - 1000) = 5000 + 300
        self.assertEqual(compute_net_deposited(entries), 5300)

    def test_takes_chronologically_first_month_as_baseline(self):
        """Aunque los entries vengan desordenados, el baseline siempre es del
        mes más viejo."""
        entries = [
            {'broker': 'global', 'year': 2026, 'month': 5, 'capital_inicio': 9999,
             'deposits': 0, 'withdrawals': 0},
            {'broker': 'global', 'year': 2026, 'month': 1, 'capital_inicio': 5000,
             'deposits': 0, 'withdrawals': 0},
        ]
        self.assertEqual(compute_net_deposited(entries), 5000)


class TestSnapshotEndToEnd(unittest.TestCase):
    """E2E: levanta una DB temporal, popula data, corre el job, verifica
    el snapshot insertado."""

    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.db_path = self.tmp.name

        conn = sqlite3.connect(self.db_path)
        conn.executescript("""
            CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
            CREATE TABLE brokers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                currency TEXT NOT NULL,
                parent_broker_id INTEGER
            );
            CREATE TABLE positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                broker TEXT NOT NULL,
                asset TEXT NOT NULL,
                is_cash INTEGER DEFAULT 0,
                invested REAL,
                quantity REAL,
                commissions REAL DEFAULT 0,
                price_override REAL, asset_type TEXT, currency TEXT
            );
            CREATE TABLE monthly_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                year INTEGER NOT NULL,
                month INTEGER NOT NULL,
                broker TEXT NOT NULL,
                capital_inicio REAL DEFAULT 0,
                capital_final REAL DEFAULT 0,
                deposits REAL DEFAULT 0,
                withdrawals REAL DEFAULT 0,
                pnl_realized REAL DEFAULT 0,
                pnl_unrealized REAL DEFAULT 0
            );
            CREATE TABLE snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                date TEXT NOT NULL,
                total_value REAL NOT NULL,
                total_invested REAL NOT NULL,
                -- 🔴 `source` FALTABA, Y ES LA COLUMNA QUE EL PROPIO CRON ESCRIBE.
                -- `snapshots_job.py:758` la NOMBRA en su INSERT desde el 2026-08-06,
                -- así que sin ella el cron no podía escribir en su propio test:
                --     sqlite3.OperationalError: table snapshots has no column named source
                -- Son los 10 tests de este archivo, fallando desde agosto. Nadie lo
                -- vio porque `pytest` a secas no terminaba (colectaba
                -- `scripts/test_*.py`, que no son tests) y la verificación se hacía
                -- sobre un subconjunto elegido a mano que dejaba este archivo rojo
                -- como "falla conocida".
                --
                -- ⚠️ Y ES LA TERCERA VEZ DE LA MISMA FAMILIA en este repo: un
                -- esquema paralelo que no recibe las columnas nuevas (las otras dos
                -- fueron `schema_pg.sql` y la migración de SQLite). El ⚠️ de abajo
                -- se escribió en la ronda 11 para agregar `base`/`apto` — y en esa
                -- misma pasada `source`, que ya existía hacía dos meses, siguió sin
                -- estar. Por eso ahora hay un test que compara este fixture contra
                -- el esquema real (`test_fixtures_reflejan_el_schema.py`).
                source TEXT,
                net_deposited REAL NOT NULL DEFAULT 0,
                fx_to_usd_blue REAL, holdings_json TEXT,
                mtm_coverage REAL,
                base TEXT, apto INTEGER,
                UNIQUE(user_id, date)
            );
        -- ⚠️ RONDA 11 · el estampo de la base y la vista que lo expone. Sin esto el
        -- fixture no refleja el schema real y los lectores que usan la vista
        -- —home.py, dashboard.py, goal.py— rompen con "no such table".
        CREATE VIEW snapshots_medibles AS
        SELECT * FROM snapshots
         WHERE CASE
                 WHEN apto IS NOT NULL THEN apto
                 WHEN source = 'import'  THEN 0
                 WHEN source = 'browser' THEN 0
                 WHEN source = 'mtm_backfill'
                      THEN (CASE WHEN COALESCE(mtm_coverage, -1) >= 0.90 THEN 1 ELSE 0 END)
                 ELSE 1
               END = 1;

            CREATE TABLE fx_rates_daily (
                date TEXT PRIMARY KEY,
                blue_venta REAL NOT NULL,
                source TEXT DEFAULT 'unknown',
                fetched_at TEXT DEFAULT (datetime('now'))
            );
            INSERT INTO users (id, email) VALUES (1, 'test@example.com');
            INSERT INTO brokers (user_id, name, currency) VALUES (1, 'Binance', 'USDT');
            INSERT INTO positions (user_id, broker, asset, is_cash, invested, quantity)
            VALUES (1, 'Binance', 'BTC', 0, 5000, 0.1);
            INSERT INTO positions (user_id, broker, asset, is_cash, invested)
            VALUES (1, 'Binance', 'USDT', 1, 2000);
            INSERT INTO monthly_entries (user_id, year, month, broker, capital_inicio, deposits)
            VALUES (1, 2026, 1, 'global', 5000, 1000);
        """)
        conn.commit()
        conn.close()
        # Mock de precios: determinístico (BTC=60000) y con cobertura completa.
        # Sin esto, estos tests dependían de la red real de yfinance — y con el
        # gate de cobertura (no escribir snapshot subvaluado) un fetch fallido
        # los haría skipear. El mock los vuelve estables y offline.
        self._price_patch = patch(
            'snapshots_job.fetch_prices_for_symbols',
            side_effect=lambda syms, cy, **_: {s: 60000.0 for s in syms},
        )
        self._price_patch.start()
        self.addCleanup(self._price_patch.stop)

    def tearDown(self):
        os.unlink(self.db_path)

    def test_take_snapshot_for_user_persists_data(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        # Mock prices con BTC = 60000
        with conn:
            r = take_snapshot_for_user(conn, uid=1, tc_blue=1500,
                                        crypto_yf={'BTC': 'BTC-USD'},
                                        target_date='2026-01-15')
        self.assertTrue(r['ok'])
        # Total value = 0.1 BTC * 60000? No — usamos lo que yfinance devuelva.
        # Acá lo importante es validar que se persistió correctamente.
        snap = conn.execute(
            "SELECT * FROM snapshots WHERE user_id=1 AND date='2026-01-15'"
        ).fetchone()
        self.assertIsNotNone(snap)
        # Cash USDT 2000 + BTC valuado (sin precio: cost basis 5000) = 7000 mínimo
        self.assertGreaterEqual(snap['total_value'], 2000)  # al menos el cash
        self.assertEqual(snap['net_deposited'], 6000)  # 5000 baseline + 1000 deposits
        conn.close()

    def test_idempotent_upsert(self):
        """Correr el job dos veces el mismo día no falla (UPSERT)."""
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        with conn:
            take_snapshot_for_user(conn, 1, 1500, {'BTC': 'BTC-USD'}, '2026-01-15')
        with conn:
            r = take_snapshot_for_user(conn, 1, 1500, {'BTC': 'BTC-USD'}, '2026-01-15')
        self.assertTrue(r['ok'])
        count = conn.execute(
            "SELECT COUNT(*) FROM snapshots WHERE user_id=1 AND date='2026-01-15'"
        ).fetchone()[0]
        self.assertEqual(count, 1)  # solo 1 row, no 2
        conn.close()

    def test_user_without_brokers_skipped(self):
        """Usuario sin brokers/positions no genera snapshot (no spam de zeros)."""
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("INSERT INTO users (id, email) VALUES (2, 'empty@example.com')")
        conn.commit()
        with conn:
            r = take_snapshot_for_user(conn, uid=2, tc_blue=1500,
                                        crypto_yf={}, target_date='2026-01-15')
        self.assertFalse(r['ok'])
        self.assertEqual(r['reason'], 'no_data')
        conn.close()

    def test_take_snapshot_stamps_fx_to_usd_blue(self):
        """Phase C: cada snapshot persiste el tc_blue usado, para que el
        frontend pueda renderizar el valor histórico en ARS con el TC de
        esa fecha (no el actual)."""
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        with conn:
            take_snapshot_for_user(conn, uid=1, tc_blue=1500.5,
                                    crypto_yf={'BTC': 'BTC-USD'},
                                    target_date='2026-01-15')
        snap = conn.execute(
            "SELECT fx_to_usd_blue FROM snapshots WHERE user_id=1 AND date='2026-01-15'"
        ).fetchone()
        self.assertIsNotNone(snap)
        self.assertEqual(snap['fx_to_usd_blue'], 1500.5)
        conn.close()

    def test_take_snapshot_upsert_preserves_existing_fx(self):
        """Si el snapshot ya tenía fx stampeado y el upsert llega con NULL,
        no perdemos el dato — COALESCE(excluded.fx, snapshots.fx)."""
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        # Primera escritura con fx=1500
        with conn:
            take_snapshot_for_user(conn, 1, 1500, {'BTC': 'BTC-USD'}, '2026-01-15')
        # Update manual a NULL (simulando un legacy upsert sin fx)
        conn.execute(
            "UPDATE snapshots SET total_value=9999 WHERE user_id=1 AND date='2026-01-15'"
        )
        conn.commit()
        # Segunda escritura con fx=1600 — debería actualizar
        with conn:
            take_snapshot_for_user(conn, 1, 1600, {'BTC': 'BTC-USD'}, '2026-01-15')
        snap = conn.execute(
            "SELECT fx_to_usd_blue FROM snapshots WHERE user_id=1 AND date='2026-01-15'"
        ).fetchone()
        # El nuevo valor (1600) prevalece — última fuente confiable
        self.assertEqual(snap['fx_to_usd_blue'], 1600)
        conn.close()


class TestRunDailySnapshotFxPersistence(unittest.TestCase):
    """Phase C: el cron también persiste el blue del día en fx_rates_daily
    (tabla global, no per-user). Verifica que esto funciona."""

    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.db_path = self.tmp.name
        conn = sqlite3.connect(self.db_path)
        conn.executescript("""
            CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
            CREATE TABLE brokers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL, name TEXT NOT NULL,
                currency TEXT NOT NULL, parent_broker_id INTEGER
            );
            CREATE TABLE positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL, broker TEXT NOT NULL,
                asset TEXT NOT NULL, is_cash INTEGER DEFAULT 0,
                invested REAL, quantity REAL, commissions REAL DEFAULT 0,
                price_override REAL, asset_type TEXT, currency TEXT
            );
            CREATE TABLE monthly_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL, year INTEGER NOT NULL,
                month INTEGER NOT NULL, broker TEXT NOT NULL,
                capital_inicio REAL DEFAULT 0, capital_final REAL DEFAULT 0,
                deposits REAL DEFAULT 0, withdrawals REAL DEFAULT 0,
                pnl_realized REAL DEFAULT 0, pnl_unrealized REAL DEFAULT 0
            );
            CREATE TABLE snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL, date TEXT NOT NULL,
                total_value REAL NOT NULL, total_invested REAL NOT NULL,
                net_deposited REAL NOT NULL DEFAULT 0,
                fx_to_usd_blue REAL, holdings_json TEXT,
                -- Mismas columnas que el esquema real: el cron NOMBRA `source` en su
                -- INSERT (snapshots_job.py:758) y los lectores piden `mtm_coverage`,
                -- `base` y `apto`. Ver el comentario largo del primer fixture.
                source TEXT, mtm_coverage REAL, base TEXT, apto INTEGER,
                UNIQUE(user_id, date)
            );
            CREATE TABLE fx_rates_daily (
                date TEXT PRIMARY KEY,
                blue_venta REAL NOT NULL,
                source TEXT DEFAULT 'unknown',
                fetched_at TEXT DEFAULT (datetime('now'))
            );
            INSERT INTO users (id, email) VALUES (1, 'test@example.com');
        """)
        conn.commit()
        conn.close()

    def tearDown(self):
        os.unlink(self.db_path)

    def test_run_daily_persists_fx_rate(self):
        """El cron del job persiste el blue del día en fx_rates_daily."""
        r = run_daily_snapshot(
            self.db_path,
            fetch_tc_blue=lambda: 1425.5,
            crypto_yf={},
            target_date='2026-02-20',
        )
        self.assertTrue(r['ok'])
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        row = conn.execute(
            "SELECT blue_venta, source FROM fx_rates_daily WHERE date='2026-02-20'"
        ).fetchone()
        self.assertIsNotNone(row)
        self.assertEqual(row['blue_venta'], 1425.5)
        self.assertEqual(row['source'], 'snapshot_cron')
        conn.close()

    def test_run_daily_fx_rate_idempotent(self):
        """Correr el cron dos veces el mismo día upsertea sin duplicar."""
        run_daily_snapshot(self.db_path, lambda: 1500, {}, '2026-02-20')
        run_daily_snapshot(self.db_path, lambda: 1510, {}, '2026-02-20')
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT blue_venta FROM fx_rates_daily WHERE date='2026-02-20'"
        ).fetchall()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['blue_venta'], 1510)  # último valor gana
        conn.close()


class TestRunDailySnapshotMepFailClosed(TestRunDailySnapshotFxPersistence):
    """M-7 (audit variaciones): el job resuelve el MEP con fetch directo y si NO
    resuelve, ABORTA (fail-closed) — mejor un día sin snapshot que toda la corrida
    valuada a un rate stale (config default 1415 → ±15% fantasma en la serie).
    Hereda la fixture de TestRunDailySnapshotFxPersistence."""

    def _rows(self, table):
        conn = sqlite3.connect(self.db_path)
        try:
            return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        finally:
            conn.close()

    def test_mep_fetch_raises_aborts_job(self):
        def boom():
            raise RuntimeError("dolarapi caído")
        r = run_daily_snapshot(self.db_path, lambda: 1500, {}, '2026-02-20',
                               fetch_tc_mep=boom)
        self.assertFalse(r['ok'])
        self.assertEqual(r['reason'], 'mep_fetch_failed')
        # Fail-closed TOTAL: ni snapshots ni fx_rates_daily de esa corrida.
        self.assertEqual(self._rows('snapshots'), 0)
        self.assertEqual(self._rows('fx_rates_daily'), 0)

    def test_mep_invalid_aborts_job(self):
        for bad in (None, 0, -1):
            r = run_daily_snapshot(self.db_path, lambda: 1500, {}, '2026-02-20',
                                   fetch_tc_mep=lambda: bad)
            self.assertFalse(r['ok'])
            self.assertEqual(r['reason'], 'invalid_mep')
        self.assertEqual(self._rows('snapshots'), 0)

    def test_mep_rate_drives_valuation_not_blue(self):
        """El tc_mep del job valúa el cash ARS (÷MEP, no ÷blue) — H-1."""
        conn = sqlite3.connect(self.db_path)
        conn.execute("INSERT INTO brokers (user_id, name, currency) VALUES (1, 'Balanz', 'ARS')")
        conn.execute(
            "INSERT INTO positions (user_id, broker, asset, is_cash, invested) "
            "VALUES (1, 'Balanz', 'ARS', 1, 150000)")
        conn.commit()
        conn.close()
        r = run_daily_snapshot(self.db_path, lambda: 1500, {}, '2026-02-20',
                               fetch_tc_mep=lambda: 1000)
        self.assertTrue(r['ok'])
        conn = sqlite3.connect(self.db_path)
        val = conn.execute(
            "SELECT total_value FROM snapshots WHERE user_id=1 AND date='2026-02-20'"
        ).fetchone()[0]
        conn.close()
        # 150.000 ARS ÷ MEP 1000 = 150 (si usara el blue 1500 daría 100)
        self.assertAlmostEqual(val, 150.0, places=2)

    def test_legacy_call_without_fetch_tc_mep_still_works(self):
        """Callers legacy (sin fetch_tc_mep): sin abort, comportamiento previo."""
        r = run_daily_snapshot(self.db_path, lambda: 1500, {}, '2026-02-20')
        self.assertTrue(r['ok'])


class TestSnapshotCoverageGate(unittest.TestCase):
    """INTEGRIDAD: el cron NO debe persistir un snapshot subvaluado cuando
    yfinance no devolvió precio para una porción grande del portfolio. Mejor
    un día sin dato que un dato corrupto (que rompe la variación diaria)."""

    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.db_path = self.tmp.name
        conn = sqlite3.connect(self.db_path)
        conn.executescript("""
            CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
            CREATE TABLE brokers (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, currency TEXT, parent_broker_id INTEGER);
            CREATE TABLE positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, broker TEXT, asset TEXT,
                is_cash INTEGER DEFAULT 0, invested REAL, quantity REAL, commissions REAL DEFAULT 0, price_override REAL, asset_type TEXT, currency TEXT
            );
            CREATE TABLE monthly_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, year INTEGER, month INTEGER,
                broker TEXT, capital_inicio REAL DEFAULT 0, deposits REAL DEFAULT 0, withdrawals REAL DEFAULT 0
            );
            CREATE TABLE snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, date TEXT,
                total_value REAL NOT NULL, total_invested REAL NOT NULL, net_deposited REAL DEFAULT 0,
                fx_to_usd_blue REAL, holdings_json TEXT,
                -- Mismas columnas que el esquema real: el cron NOMBRA `source` en su
                -- INSERT (snapshots_job.py:758) y los lectores piden `mtm_coverage`,
                -- `base` y `apto`. Ver el comentario largo del primer fixture.
                source TEXT, mtm_coverage REAL, base TEXT, apto INTEGER,
                UNIQUE(user_id, date)
            );
            CREATE TABLE asset_last_price (
                symbol TEXT PRIMARY KEY, price REAL NOT NULL, updated_at TEXT NOT NULL
            );
            INSERT INTO users (id, email) VALUES (1, 't@x.com');
            INSERT INTO brokers (user_id, name, currency) VALUES (1, 'Schwab', 'USD');
            -- AAPL grande (9700) + XYZ chico (100). Cubrir AAPL = 98.9% del cost.
            INSERT INTO positions (user_id, broker, asset, is_cash, invested, quantity)
            VALUES (1, 'Schwab', 'AAPL', 0, 9700, 50);
            INSERT INTO positions (user_id, broker, asset, is_cash, invested, quantity)
            VALUES (1, 'Schwab', 'XYZ', 0, 100, 1);
            INSERT INTO monthly_entries (user_id, year, month, broker, capital_inicio)
            VALUES (1, 2026, 1, 'global', 9000);
        """)
        conn.commit()
        conn.close()

    def tearDown(self):
        os.unlink(self.db_path)

    def _snap_count(self, conn, date='2026-06-02'):
        return conn.execute(
            "SELECT COUNT(*) FROM snapshots WHERE user_id=1 AND date=?", (date,)
        ).fetchone()[0]

    def test_low_coverage_skips_write(self):
        """yfinance no devuelve ningún precio → cobertura 0% → NO escribe."""
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: None for s in syms}):
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        self.assertFalse(r['ok'])
        self.assertEqual(r['reason'], 'low_price_coverage')
        self.assertEqual(self._snap_count(conn), 0)  # nada escrito
        conn.close()

    def test_low_coverage_does_not_overwrite_existing(self):
        """Si ya hay un snapshot bueno y el fetch falla, NO lo pisa."""
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        conn.execute(
            "INSERT INTO snapshots (user_id, date, total_value, total_invested, net_deposited) "
            "VALUES (1, '2026-06-02', 12345.0, 9800.0, 9000.0)")
        conn.commit()
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: None for s in syms}):
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        self.assertFalse(r['ok'])
        snap = conn.execute(
            "SELECT total_value FROM snapshots WHERE user_id=1 AND date='2026-06-02'").fetchone()
        self.assertEqual(snap['total_value'], 12345.0)  # intacto
        conn.close()

    def test_rechazo_dice_QUE_simbolo_falto(self):
        """El rechazo tiene que nombrar el papel, no sólo el porcentaje.

        Durante meses el log decía "112 cuentas rechazadas por cobertura" y
        nunca QUÉ faltaba, así que desde afuera era imposible saber si eran 5
        símbolos rompiendo a todos o 112 problemas distintos. Este test fija que
        el dato viaje.
        """
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        # El que tiene que faltar es el GRANDE: AAPL es el 98,9 % del costo de
        # este fixture, así que sin su precio la cobertura se derrumba y el
        # guard rechaza. (Al revés no sirve de test: faltando sólo XYZ la
        # cobertura queda en 98,9 % y la foto se escribe — ese es el test de
        # abajo.)
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: (None if s == 'AAPL' else 100.0) for s in syms}):
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        conn.close()
        self.assertFalse(r['ok'])
        self.assertEqual(r['reason'], 'low_price_coverage')
        # El que faltó, nombrado. Y el que SÍ tenía precio, afuera: una lista que
        # nombra a los dos no sirve para decidir qué precio arreglar.
        self.assertIn('AAPL', r['sin_precio'])
        self.assertNotIn('XYZ', r['sin_precio'])

    def test_la_foto_que_SI_se_escribe_tambien_declara_sus_huecos(self):
        """Una cuenta al 98 % pasa el umbral, pero le falta un precio: es el
        próximo rechazo. El dato viaja igual, para poder verlo venir."""
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        # Sólo XYZ (US$100 de US$9.800) sin precio → 98,9 % → pasa el umbral.
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: (None if s == 'XYZ' else 100.0) for s in syms}):
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        conn.close()
        self.assertTrue(r['ok'])
        self.assertEqual(r['sin_precio'], ['XYZ'])

    def test_full_coverage_writes(self):
        """Todos los símbolos con precio → escribe normal."""
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: 100.0 for s in syms}):
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        self.assertTrue(r['ok'])
        self.assertEqual(self._snap_count(conn), 1)
        conn.close()

    def test_small_unpriced_fraction_still_writes(self):
        """Un activo chico sin precio (98.9% cubierto) NO bloquea el snapshot."""
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        # AAPL con precio, XYZ (100 de 9800 = 1%) sin precio → cobertura 98.9%
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: (150.0 if s == 'AAPL' else None) for s in syms}):
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        self.assertTrue(r['ok'])
        self.assertEqual(self._snap_count(conn), 1)
        conn.close()

    def test_uses_last_known_price_not_cost(self):
        """Sin precio hoy pero CON último precio conocido → valúa al último
        precio real (no a cost basis) → sin salto fantasma + cobertura pasa."""
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        # Última vez: AAPL=200, XYZ=50 (costos: AAPL 9700/50u=194, XYZ 100/1u=100)
        conn.execute("INSERT INTO asset_last_price VALUES ('AAPL', 200.0, '2026-06-01')")
        conn.execute("INSERT INTO asset_last_price VALUES ('XYZ', 50.0, '2026-06-01')")
        conn.commit()
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: None for s in syms}):  # yfinance caído hoy
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        self.assertTrue(r['ok'])  # cobertura OK porque last-known completa
        snap = conn.execute(
            "SELECT total_value FROM snapshots WHERE user_id=1 AND date='2026-06-02'").fetchone()
        # AAPL 200×50 + XYZ 50×1 = 10050 (NO el cost basis 9800)
        self.assertAlmostEqual(snap['total_value'], 10050.0, places=1)
        conn.close()

    def test_persists_fresh_prices_as_last_known(self):
        """Un fetch exitoso guarda el precio en asset_last_price para mañana."""
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: 175.0 for s in syms}):
            with conn:
                take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        row = conn.execute("SELECT price FROM asset_last_price WHERE symbol='AAPL'").fetchone()
        self.assertIsNotNone(row)
        self.assertEqual(row['price'], 175.0)
        conn.close()


class TestSnapshotCedearValuationE2E(unittest.TestCase):
    """C1 end-to-end: un CEDEAR en sub-broker '· USD' (currency='USDT') se persiste
    valuado por su precio .BA ÷ MEP, NO por el ticker US. Prueba el wiring completo
    de take_snapshot_for_user (SELECT asset_type, build_price_symbols pide .BA, la
    cobertura mira .BA, compute usa cedear_rate=MEP)."""

    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.db_path = self.tmp.name
        conn = sqlite3.connect(self.db_path)
        conn.executescript("""
            CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
            CREATE TABLE brokers (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, currency TEXT, parent_broker_id INTEGER);
            CREATE TABLE positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, broker TEXT, asset TEXT,
                is_cash INTEGER DEFAULT 0, invested REAL, quantity REAL, commissions REAL DEFAULT 0, price_override REAL, asset_type TEXT, currency TEXT
            );
            CREATE TABLE monthly_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, year INTEGER, month INTEGER,
                broker TEXT, capital_inicio REAL DEFAULT 0, deposits REAL DEFAULT 0, withdrawals REAL DEFAULT 0
            );
            CREATE TABLE snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, date TEXT,
                total_value REAL NOT NULL, total_invested REAL NOT NULL, net_deposited REAL DEFAULT 0,
                fx_to_usd_blue REAL, holdings_json TEXT,
                -- Mismas columnas que el esquema real: el cron NOMBRA `source` en su
                -- INSERT (snapshots_job.py:758) y los lectores piden `mtm_coverage`,
                -- `base` y `apto`. Ver el comentario largo del primer fixture.
                source TEXT, mtm_coverage REAL, base TEXT, apto INTEGER,
                UNIQUE(user_id, date)
            );
            CREATE TABLE asset_last_price (symbol TEXT PRIMARY KEY, price REAL NOT NULL, updated_at TEXT NOT NULL);
            CREATE TABLE config (user_id INTEGER, key TEXT, value REAL);
            INSERT INTO users (id, email) VALUES (1, 't@x.com');
            INSERT INTO brokers (user_id, name, currency) VALUES (1, 'Cocos Capital · USD', 'USDT');
            INSERT INTO positions (user_id, broker, asset, is_cash, invested, quantity, asset_type)
            VALUES (1, 'Cocos Capital · USD', 'TSLA', 0, 180, 15, 'CEDEAR');
            INSERT INTO monthly_entries (user_id, year, month, broker, capital_inicio)
            VALUES (1, 2026, 1, 'global', 180);
            INSERT INTO config (user_id, key, value) VALUES (1, 'tc_mep', 1200), (1, 'tc_blue', 1500);
        """)
        conn.commit()
        conn.close()

    def tearDown(self):
        os.unlink(self.db_path)

    def test_cedear_persisted_via_ba_and_mep_not_us_ticker(self):
        seen = {}

        def fake_fetch(syms, cy, **_):
            seen['syms'] = list(syms)
            # Devolvemos SOLO el .BA (14.000 ARS). Si el código pidiera el ticker US,
            # quedaría sin precio → cobertura 0% → no escribiría.
            return {s: (14000.0 if s == 'TSLA.BA' else None) for s in syms}

        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        with patch('snapshots_job.fetch_prices_for_symbols', side_effect=fake_fetch):
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        # Pidió el .BA, NO el ticker US (que daría ~6.600 USD).
        self.assertIn('TSLA.BA', seen['syms'])
        self.assertNotIn('TSLA', seen['syms'])
        self.assertTrue(r['ok'])
        snap = conn.execute(
            "SELECT total_value FROM snapshots WHERE user_id=1 AND date='2026-06-02'"
        ).fetchone()
        # 14.000 × 15 / 1200 (MEP) = 175. NO 440×15=6.600 (US), NI /1500 (blue).
        self.assertAlmostEqual(snap['total_value'], 14000 * 15 / 1200, places=2)
        conn.close()


class TestSnapshotLoteEnPesosEnCuentaUsdE2E(unittest.TestCase):
    """A-1 y A-2 end-to-end, por el camino de PRODUCCIÓN (take_snapshot_for_user).

    Un lote comprado EN PESOS (positions.currency='ARS') alojado en un broker USD
    GENUINO — Schwab: sin padre AR y sin '· USD' en el nombre. Es el caso que no
    atrapa ningún guard: el múltiplo contra el ADR cae cómodo dentro de la banda.

    Prueba el wiring completo, no la función suelta: el SELECT que trae `currency`,
    build_price_symbols pidiendo el .BA, la cobertura mirando el .BA, la valuación
    por el MEP y lo que finalmente queda PERSISTIDO en la fila.

    Con el código viejo esto escribía total_invested=501.000 (los pesos contados
    como dólares) y total_value=4.500 (el ADR de NYSE, instrumento equivocado).
    """

    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.db_path = self.tmp.name
        conn = sqlite3.connect(self.db_path)
        conn.executescript("""
            CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
            CREATE TABLE brokers (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, currency TEXT, parent_broker_id INTEGER);
            CREATE TABLE positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, broker TEXT, asset TEXT,
                is_cash INTEGER DEFAULT 0, invested REAL, quantity REAL, commissions REAL DEFAULT 0, price_override REAL, asset_type TEXT, currency TEXT
            );
            CREATE TABLE monthly_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, year INTEGER, month INTEGER,
                broker TEXT, capital_inicio REAL DEFAULT 0, deposits REAL DEFAULT 0, withdrawals REAL DEFAULT 0
            );
            CREATE TABLE snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, date TEXT,
                total_value REAL NOT NULL, total_invested REAL NOT NULL, net_deposited REAL DEFAULT 0,
                fx_to_usd_blue REAL, holdings_json TEXT,
                source TEXT, mtm_coverage REAL, base TEXT, apto INTEGER,
                UNIQUE(user_id, date)
            );
            CREATE TABLE asset_last_price (symbol TEXT PRIMARY KEY, price REAL NOT NULL, updated_at TEXT NOT NULL);
            CREATE TABLE config (user_id INTEGER, key TEXT, value REAL);
            INSERT INTO users (id, email) VALUES (1, 't@x.com');
            -- broker USD GENUINO: sin parent_broker_id y sin '· USD' en el nombre
            INSERT INTO brokers (user_id, name, currency) VALUES (1, 'Schwab', 'USD');
            -- GGAL comprado EN PESOS (500.000 ARS) pero alojado en la cuenta dólar
            INSERT INTO positions (user_id, broker, asset, is_cash, invested, quantity, currency)
            VALUES (1, 'Schwab', 'GGAL', 0, 500000, 100, 'ARS');
            INSERT INTO monthly_entries (user_id, year, month, broker, capital_inicio)
            VALUES (1, 2026, 1, 'global', 345);
            INSERT INTO config (user_id, key, value) VALUES (1, 'tc_mep', 1450), (1, 'tc_blue', 1500);
        """)
        conn.commit()
        conn.close()

    def tearDown(self):
        os.unlink(self.db_path)

    def test_persiste_por_el_ba_y_con_el_costo_a_mep(self):
        seen = {}

        def fake_fetch(syms, cy, **_):
            seen["syms"] = list(syms)
            # Los DOS precios existen — es justo lo que hace peligroso a A-2: el ADR
            # de GGAL cotiza en NYSE, así que pedir el ticker equivocado NO deja
            # hueco de cobertura ni dispara el guard. Devuelve un número creíble.
            return {s: {"GGAL.BA": 7000.0, "GGAL": 45.0}.get(s) for s in syms}

        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        with patch("snapshots_job.fetch_prices_for_symbols", side_effect=fake_fetch):
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, "2026-06-02")

        # A-2: pidió la acción local de BYMA, no el ADR.
        self.assertIn("GGAL.BA", seen["syms"])
        self.assertNotIn("GGAL", seen["syms"])
        self.assertTrue(r["ok"])

        snap = conn.execute(
            "SELECT total_value, total_invested FROM snapshots "
            "WHERE user_id=1 AND date='2026-06-02'"
        ).fetchone()
        # A-1: el costo en pesos va a USD por el MEP (344,83), no se cuenta como
        # 500.000 dólares.
        self.assertAlmostEqual(snap["total_invested"], 500000 / 1450, places=4)
        # A-2: valuado por el .BA ÷ MEP (482,76), no por el ADR (45 × 100 = 4.500).
        self.assertAlmostEqual(snap["total_value"], 7000 * 100 / 1450, places=4)
        conn.close()


if __name__ == '__main__':
    unittest.main()


class TestPrecioViejoNoEntraALaHistoria(unittest.TestCase):
    """F4 · guard C7 — MOSTRAR y ANOTAR no son lo mismo.

    Toma prestado el fixture de la cobertura (AAPL 9700 + XYZ 100, y la tabla
    `asset_last_price`) porque el escenario es el mismo: yfinance no devuelve
    precio y el relleno con el último conocido decide si el guard del 95 % ve o
    no ve el faltante. Se toman los tres métodos sueltos en vez de heredar la
    clase: heredarla arrastraba también sus seis tests, que pasaban a correr
    dos veces.

    Lo que se rompía: `apply_last_known_prices` completaba con un precio de
    CUALQUIER edad ANTES del guard. El guard entonces medía 100 % de cobertura y
    escribía la foto del día con precios de hace meses — y esa foto es la que
    define el AUM del asesor y la punta del gráfico. El guard ya decía, textual,
    "preferimos NO escribir ese día antes que escribir un dato corrupto": nunca
    se enteraba de que había algo que decidir.
    """

    tearDown = TestSnapshotCoverageGate.tearDown
    _snap_count = TestSnapshotCoverageGate._snap_count

    def setUp(self):
        TestSnapshotCoverageGate.setUp(self)
        # ⚠️ `compute_live_portfolio_value` cachea 60 s en un dict GLOBAL de
        # módulo con clave (uid, tc_blue), y nadie lo limpia entre tests. Con
        # uid=1 y tc_blue=1500 —los mismos que usa medio archivo— el test de la
        # pantalla podía leer el valor de OTRA base y pasar sin ejecutar una
        # línea del código que dice probar. Verificado sembrando el caché a
        # mano. Se limpia acá y no en el test para que valga también para los
        # que se agreguen después.
        snapshots_job._LIVE_VALUE_CACHE.clear()
        self.addCleanup(snapshots_job._LIVE_VALUE_CACHE.clear)

    def _sembrar_precio(self, symbol, price, updated_at):
        conn = sqlite3.connect(self.db_path)
        conn.execute("INSERT INTO asset_last_price (symbol, price, updated_at) VALUES (?,?,?) "
                     "ON CONFLICT (symbol) DO UPDATE SET price=EXCLUDED.price, "
                     "updated_at=EXCLUDED.updated_at",
                     (symbol, price, updated_at))
        conn.commit(); conn.close()

    # ── lo que NO se anota ──────────────────────────────────────────────
    def test_precio_rancio_no_escribe_la_foto(self):
        """Último precio de hace tres meses + yfinance caído → NO escribe.

        Contra el código viejo este test FALLA: el snapshot se escribía con
        `ok=True` y un total_value armado con los precios de marzo.
        """
        self._sembrar_precio('AAPL', 200.0, '2026-03-01')
        self._sembrar_precio('XYZ', 50.0, '2026-03-01')
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: None for s in syms}):
            with conn:
                r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        self.assertFalse(r['ok'], "una foto no se escribe con precios de hace 3 meses")
        self.assertEqual(r['reason'], 'low_price_coverage')
        self.assertEqual(self._snap_count(conn), 0)
        conn.close()

    def test_el_rancio_no_pisa_una_foto_buena_que_ya_estaba(self):
        """Y si ya había una medición real de ese día, queda intacta."""
        self._sembrar_precio('AAPL', 200.0, '2026-03-01')
        self._sembrar_precio('XYZ', 50.0, '2026-03-01')
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        conn.execute(
            "INSERT INTO snapshots (user_id, date, total_value, total_invested, net_deposited) "
            "VALUES (1, '2026-06-02', 12345.0, 9800.0, 9000.0)")
        conn.commit()
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: None for s in syms}):
            with conn:
                take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
        self.assertEqual(conn.execute(
            "SELECT total_value FROM snapshots WHERE user_id=1 AND date='2026-06-02'"
        ).fetchone()['total_value'], 12345.0)
        conn.close()

    # ── el borde exacto, para que el número no se corra sin que nadie mire ──
    def test_el_borde_esta_en_la_fecha_de_la_foto_y_no_en_el_reloj(self):
        """Precio de AYER-de-la-foto: fresco. De ANTEAYER: rancio.

        La foto es del 2026-06-02, o sea del pasado visto desde hoy. Si la edad
        se midiera contra el reloj de pared, los dos casos serían rancios y
        reconstruir una foto vieja sería imposible.
        """
        def corrida(estampa):
            conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
            conn.execute("DELETE FROM snapshots WHERE user_id=1")
            for sym, px in (('AAPL', 200.0), ('XYZ', 50.0)):
                conn.execute("INSERT INTO asset_last_price (symbol, price, updated_at) VALUES (?,?,?) "
                     "ON CONFLICT (symbol) DO UPDATE SET price=EXCLUDED.price, "
                     "updated_at=EXCLUDED.updated_at",
                             (sym, px, estampa))
            conn.commit()
            with patch('snapshots_job.fetch_prices_for_symbols',
                       side_effect=lambda syms, cy, **_: {s: None for s in syms}):
                with conn:
                    r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-06-02')
            conn.close()
            return r

        self.assertTrue(corrida('2026-06-01')['ok'],
                        "el precio de ayer sirve para la foto de hoy")
        self.assertFalse(corrida('2026-05-31')['ok'],
                         "anteayer ya no: el corte son 48 h")

    # ── lo que encontró auditar el fix contra sí mismo ──────────────────
    def test_una_fecha_ilegible_no_deja_a_nadie_sin_foto(self):
        """`date.fromisoformat` en 3.9 es estricto y esto corre dentro del job
        que escribe la foto de TODOS. Una fecha rara no puede ser la razón por
        la que un día no se mide: se avisa y se usa hoy."""
        # Una fecha ISO con hora pegada SÍ se entiende: se recorta el día.
        self.assertEqual(snapshots_job.corte_frescura("2026-06-02T10:00:00"),
                         "2026-06-01")
        # Lo que no se puede leer cae a hoy, avisando, en vez de tirar
        # ValueError adentro del job.
        for raro in ("2026-6-2", "hoy", "", "2026-13-45", 12345):
            self.assertEqual(snapshots_job.corte_frescura(raro),
                             snapshots_job.corte_frescura(None),
                             f"{raro!r} tendría que caer a hoy, no explotar")

    def test_el_limite_funciona_con_cualquier_cantidad_de_horas(self):
        """La primera versión hacía `timedelta(days=HORAS/24 - 1)` sobre un
        `date`: con 36 h truncaba a 0 y con 12 h la resta daba NEGATIVA — el
        corte quedaba en el FUTURO, rechazando TODOS los precios y dejando sin
        foto a todo el mundo. Nadie lo iba a ver hasta cambiar la constante."""
        from datetime import date as _d
        original = snapshots_job.MAX_PRICE_AGE_HOURS
        try:
            esperado = {48: "2026-06-01", 24: "2026-06-02", 72: "2026-05-31",
                        36: "2026-06-01", 12: "2026-06-02", 1: "2026-06-02"}
            for horas, corte in esperado.items():
                snapshots_job.MAX_PRICE_AGE_HOURS = horas
                self.assertEqual(snapshots_job.corte_frescura("2026-06-02"), corte,
                                 f"con {horas} h el corte quedó mal")
                self.assertLessEqual(_d.fromisoformat(snapshots_job.corte_frescura("2026-06-02")),
                                     _d(2026, 6, 2),
                                     f"con {horas} h el corte quedó en el FUTURO")
        finally:
            snapshots_job.MAX_PRICE_AGE_HOURS = original

    # ── y la asimetría, que es deliberada ───────────────────────────────
    def test_la_pantalla_si_muestra_el_precio_rancio(self):
        """El valor VIVO del Dashboard sigue usando el último precio conocido,
        tenga la edad que tenga. No es un descuido: sin él la posición cae a su
        costo y el total pega un salto que el usuario lee como pérdida.

        Este test existe para que el guard de arriba NO se propague acá de
        refilón. Si alguien "termina de arreglar" el bug filtrando también este
        camino, este test se pone rojo y le pide que lo decida en serio.
        """
        self._sembrar_precio('AAPL', 200.0, '2026-03-01')
        self._sembrar_precio('XYZ', 50.0, '2026-03-01')
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: None for s in syms}):
            v = compute_live_portfolio_value(conn, 1, 1500, {})
        # AAPL 200×50 + XYZ 50×1 = 10050, con precios de marzo.
        self.assertIsNotNone(v, "la pantalla no se queda sin número por un precio viejo")
        self.assertAlmostEqual(v, 10050.0, places=1)
        self.assertEqual(self._snap_count(conn), 0, "y no escribió nada")
        conn.close()


class TestSimboloByma(unittest.TestCase):
    """El símbolo que se PIDE tiene que ser el que se LEE.

    El CEDEAR de Berkshire se llama BRK.B y el código le pegaba el sufijo a mano:
    `BRK.B` + `.BA` = `BRK.B.BA`, que no cotiza en ningún lado. Era el único papel
    no-cash de esa cuenta, así que la cobertura daba 0 %, el cron se negaba a
    guardar la foto —con razón— y esa persona quedó sin un solo cierre medido.
    Un punto en un ticker le apagó el historial entero.
    """

    def test_berkshire_se_pide_como_lo_publica_byma(self):
        from snapshots_job import simbolo_byma
        self.assertEqual(simbolo_byma('BRK.B'), 'BRKB.BA')
        self.assertEqual(simbolo_byma('BRK B'), 'BRKB.BA')
        self.assertEqual(simbolo_byma('BRK-B'), 'BRKB.BA')

    def test_no_es_una_regla_de_sacar_puntos(self):
        """BYMA publica AKO.B CON punto. Generalizar la excepción a una regla
        arreglaría Berkshire y rompería Andina."""
        from snapshots_job import simbolo_byma
        self.assertEqual(simbolo_byma('AKO.B'), 'AKO.B.BA')

    def test_un_ticker_comun_no_se_toca(self):
        from snapshots_job import simbolo_byma
        self.assertEqual(simbolo_byma('NVDA'), 'NVDA.BA')
        self.assertEqual(simbolo_byma('GGAL'), 'GGAL.BA')

    def test_los_tres_lugares_que_arman_el_simbolo_usan_el_helper(self):
        """Ninguno puede volver a pegar el sufijo a mano: si uno diverge, el
        precio que se pide deja de ser el que se lee (raíz del bug C1)."""
        import inspect, snapshots_job
        fuente = inspect.getsource(snapshots_job)
        self.assertNotIn('f"{asset}.BA"', fuente)


class FaltaEstructuralTest(unittest.TestCase):
    """Un papel que no vuelve no puede bloquear la foto para siempre.

    EL PROBLEMA. El guard de cobertura fue escrito para una falla PASAJERA, y con
    esa premisa no escribir es lo correcto. Pero un bono vencido no vuelve nunca:
    para esas cuentas el guard no espera, bloquea. Medido el 2026-09-15: 112
    cuentas sin foto diaria, ~16 % del padrón, varias por papeles muertos.

    Y NO ALCANZA CON QUE EL PRECIO SEA VIEJO — el primer intento usaba eso y el
    test de al lado (TestPrecioViejoNoEntraALaHistoria) lo refutó con razón: AAPL
    con un precio de hace tres meses y la fuente caída no está muerta. Por eso la
    muerte se prueba: renta fija + la fuente contestó + aun así no lo lista.
    """

    def setUp(self):
        # UN solo reloj: el día de la app (`fechas.ahora_art`, de donde el veto de
        # `_falta_estructural` saca su «hoy») queda fijo en el día de la foto que
        # toma la prueba. Con el día de verdad, la letra «futura» S30S9 (vence el
        # 30/9/2029) pasaba a vencida el 1/10/2029 y la prueba fallaba sola.
        p = patch('fechas.ahora_art', lambda: datetime(2026, 9, 15, 12, 0))
        p.start()
        self.addCleanup(p.stop)
        TestSnapshotCoverageGate.setUp(self)
        conn = sqlite3.connect(self.db_path)
        # El papel grande pasa a ser un bono; el chico, con precio.
        conn.execute("UPDATE positions SET asset='TZX26', asset_type='BONO' WHERE asset='AAPL'")
        conn.commit(); conn.close()

    tearDown = TestSnapshotCoverageGate.tearDown
    _snap_count = TestSnapshotCoverageGate._snap_count

    def _correr(self, universo, sin_precio_para=('TZX26',)):
        conn = sqlite3.connect(self.db_path); conn.row_factory = sqlite3.Row
        with patch('snapshots_job.fetch_prices_for_symbols',
                   side_effect=lambda syms, cy, **_: {s: (None if any(k in s for k in sin_precio_para) else 100.0)
                                                 for s in syms}):
            with patch('main._fetch_data912_bonds', return_value=universo):
                with conn:
                    r = take_snapshot_for_user(conn, 1, 1500, {}, '2026-09-15')
        n = self._snap_count(conn, '2026-09-15')
        cob = conn.execute("SELECT mtm_coverage FROM snapshots WHERE user_id=1 AND date='2026-09-15'").fetchone()
        conn.close()
        return r, n, (cob[0] if cob else None)

    def test_un_bono_muerto_deja_de_bloquear_la_foto(self):
        """La fuente contestó (195 bonos) y TZX26 no está entre ellos: se fue."""
        r, n, _ = self._correr({'AL30': 91610.0, 'GD38': 126890.0})
        self.assertTrue(r['ok'], "un papel muerto no puede bloquear para siempre")
        self.assertEqual(n, 1)
        self.assertIn('TZX26', r['estructural'])

    def test_pero_la_foto_DECLARA_cuánto_se_midió_de_verdad(self):
        """Cambiar un bloqueo honesto por un dato mudo sería peor. La fila guarda
        la cobertura REAL, sin excluir lo estructural."""
        _, _, cobertura = self._correr({'AL30': 91610.0})
        self.assertIsNotNone(cobertura, "la foto tiene que decir cuánto de ella se valuó a mercado")
        self.assertLess(cobertura, 0.95)

    def test_si_la_fuente_NO_contestó_se_sigue_bloqueando(self):
        """Universo vacío = la fuente está caída. Ahí no se puede afirmar que el
        papel murió, y escribir sería justo el dato subvaluado que el guard evita."""
        r, n, _ = self._correr({})
        self.assertFalse(r['ok'])
        self.assertEqual(r['reason'], 'low_price_coverage')
        self.assertEqual(n, 0)

    def test_si_la_fuente_SÍ_lo_lista_se_sigue_bloqueando(self):
        """Está en el universo: cotiza, hoy no lo conseguimos. Falta pasajera."""
        r, n, _ = self._correr({'TZX26': 105.0, 'AL30': 91610.0})
        self.assertFalse(r['ok'])
        self.assertEqual(n, 0)

    def test_y_tambien_si_lo_lista_con_la_pata_en_dolares(self):
        """Un bono en cuenta dólar se pide pelado y la fuente lo lista con 'D'.
        Mirando una sola clave, un bono VIVO quedaba marcado como muerto."""
        r, n, _ = self._correr({'TZX26D': 65.0, 'AL30': 91610.0})
        self.assertFalse(r['ok'])
        self.assertEqual(n, 0)

    def test_una_accion_sin_precio_NUNCA_es_estructural(self):
        """El caso que refutó el primer intento: AAPL con la fuente caída."""
        conn = sqlite3.connect(self.db_path)
        conn.execute("UPDATE positions SET asset='AAPL', asset_type='CEDEAR' WHERE asset='TZX26'")
        conn.commit(); conn.close()
        r, n, _ = self._correr({'AL30': 91610.0}, sin_precio_para=('AAPL',))
        self.assertFalse(r['ok'], "una acción sin precio es la fuente caída, no el papel")
        self.assertEqual(n, 0)


    def test_un_fondo_sin_mapear_no_mata_la_foto_de_la_cuenta(self):
        """El caso que más cuentas bloquea en producción: 61 sólo con COCOSPPA.

        El importador declara `asset_type='FUND'` y, si el mapa curado no
        reconoce el fondo, deja el ticker crudo del broker. Ese ticker termina
        pidiéndose como `COCOSPPA.BA`, una acción de BYMA que no existe. No es
        una falla de la fuente: es un símbolo que nunca va a cotizar.
        """
        conn = sqlite3.connect(self.db_path)
        conn.execute("UPDATE positions SET asset='COCOSPPA', asset_type='FUND' WHERE asset='TZX26'")
        conn.commit(); conn.close()
        r, n, cob = self._correr({'AL30': 91610.0}, sin_precio_para=('COCOSPPA',))
        self.assertTrue(r['ok'], "un fondo sin mapear no puede costar el historial de la cuenta")
        self.assertEqual(n, 1)
        self.assertIn('COCOSPPA', r['estructural'])
        self.assertIsNotNone(cob, "y la foto declara cuánto se midió de verdad")

    def test_un_fondo_del_catalogo_sin_precio_hoy_si_sigue_bloqueando(self):
        """Ése es transitorio: la fuente publica 185 fondos y hoy faltaron 17.
        Mañana vuelve, así que el guard tiene que seguir frenando."""
        conn = sqlite3.connect(self.db_path)
        conn.execute("UPDATE positions SET asset='FCI:COCOS-AHORRO-A', asset_type='FUND' WHERE asset='TZX26'")
        conn.commit(); conn.close()
        r, n, _ = self._correr({'AL30': 91610.0}, sin_precio_para=('FCI:',))
        self.assertFalse(r['ok'])
        self.assertEqual(n, 0)

    def test_una_letra_que_todavia_no_venció_no_es_estructural(self):
        """El veto: si el vencimiento se decodifica del ticker y es futuro, está
        viva aunque la fuente no la liste hoy."""
        conn = sqlite3.connect(self.db_path)
        # S30S9 → 30/sep/2029, futuro.
        conn.execute("UPDATE positions SET asset='S30S9', asset_type='LETRA' WHERE asset='TZX26'")
        conn.commit(); conn.close()
        r, n, _ = self._correr({'AL30': 91610.0}, sin_precio_para=('S30S9',))
        self.assertFalse(r['ok'])
        self.assertEqual(n, 0)

