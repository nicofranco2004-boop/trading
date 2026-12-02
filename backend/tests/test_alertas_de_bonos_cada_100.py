"""Una alerta de un bono en pesos, creada con el precio viejo (100 veces más caro),
no dispara sola cuando el precio pasa a ser el de 1 nominal (2026-12-02).

Hasta el 2026-12-02 la app mostraba TX31 a 1.437,5 (el precio de CADA 100
nominales leído como si fuera de 1; ver test_bonos_en_pesos_cada_100.py). Quien
puso «avisame si TX31 baja de 1.400» guardó ese número. Con el precio corregido
(14,375), la alerta se cumple sola: el motor la ve pasar de «no cumplida» a
«cumplida» y manda el mail «TX31 bajó de 1.400» sin que nada se haya movido. Lo
mismo una de «% desde ahora» con su precio ancla: −99 % de una rueda a la otra.

El arreglo pasa el número guardado a la escala nueva UNA vez, en el primer ciclo
en que el motor ve el precio nuevo: sólo renta fija de data912, sólo si el número
está entre 20 y 500 veces lejos del precio (nadie pone un objetivo 20 veces arriba
del precio de un bono; sí estaba 100 veces lejos el que se puso con la escala
vieja), y queda guardado.

Entra por `evaluate_alerts` (el ciclo del cron) con la red reemplazada en su punto
más bajo: `requests.get` para data912, Yahoo vacío.
"""
from __future__ import annotations

import os
import sys
from unittest import mock

import pandas as pd
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main                      # noqa: E402  (conftest ya seteó DB_PATH temporal)
import alerts_engine as ae       # noqa: E402
from tests.test_bonos_en_pesos_cada_100 import _get  # noqa: E402  (el feed del 02/12/2026)


@pytest.fixture
def conn(monkeypatch):
    c = main.get_db()
    for t in ("alert_symbol_state", "alert_events", "alerts", "users"):
        c.execute(f"DELETE FROM {t}")
    c.execute("INSERT INTO users (id,email,name,password_hash,tier) "
              "VALUES (1,'bonos@rendi.test','B','x','plus')")
    c.commit()
    for cache in (main._data912_cache, main._data912_eq_cache, main._ad_letras_cache):
        cache["data"], cache["ts"] = None, 0
    main._FUENTE_CAIDA.clear()
    monkeypatch.setattr(ae, "_deliver", lambda *a, **k: (True, False))
    monkeypatch.setattr(ae, "_market_open_now", lambda now: True)
    with mock.patch("requests.get", side_effect=_get), \
            mock.patch("pricing.yahoo.descargar", return_value=pd.DataFrame()):
        yield c
    c.close()


def _alerta(c, **kw):
    d = dict(kind="price_target", symbol="TX31.BA", direction="below", threshold=None,
             up_pct=None, baseline="prev_close", anchor_price=None, repeat="once")
    d.update(kw)
    cur = c.execute(
        """INSERT INTO alerts (user_id,kind,symbol,scope,direction,threshold,up_pct,
           baseline,anchor_price,currency,channel,repeat,cooldown_min,armed,active)
           VALUES (1,:kind,:symbol,'ticker',:direction,:threshold,:up_pct,:baseline,
           :anchor_price,'ARS','push',:repeat,360,1,1)""", d)
    c.commit()
    return cur.lastrowid


def _fila(c, i):
    return c.execute("SELECT threshold, anchor_price, armed, active FROM alerts WHERE id=?",
                     (i,)).fetchone()


def test_objetivo_puesto_con_la_escala_vieja_no_dispara_solo(conn):
    # «Avisame si TX31 baja de 1.400», puesta cuando la app lo mostraba a 1.437,5.
    i = _alerta(conn, direction="below", threshold=1400.0)
    assert ae.evaluate_alerts(conn, only_user=1)["fired"] == 0
    f = _fila(conn, i)
    assert f["threshold"] == pytest.approx(14.0)          # la misma alerta, en la escala nueva
    assert (f["armed"], f["active"]) == (1, 1)             # sigue esperando el cruce de verdad
    # Y la próxima vuelta no la vuelve a tocar.
    assert ae.evaluate_alerts(conn, only_user=1)["fired"] == 0
    assert _fila(conn, i)["threshold"] == pytest.approx(14.0)


def test_el_porcentaje_desde_ahora_tampoco(conn):
    # «Avisame cada 1 % desde ahora», anclada a 1.437,5.
    i = _alerta(conn, kind="pct_move", baseline="set_price", up_pct=1.0,
                anchor_price=1437.5, direction="either", repeat="always")
    assert ae.evaluate_alerts(conn, only_user=1)["fired"] == 0
    assert _fila(conn, i)["anchor_price"] == pytest.approx(14.375)


def test_una_alerta_puesta_con_el_precio_nuevo_no_se_toca(conn):
    # Puesta después del arreglo: cerca del precio de 1 nominal → intacta, y dispara.
    i = _alerta(conn, direction="above", threshold=14.0)
    assert ae.evaluate_alerts(conn, only_user=1)["fired"] == 1
    assert _fila(conn, i)["threshold"] == pytest.approx(14.0)


def test_un_bono_en_dolares_no_cambio_de_escala(conn):
    # AO27 valía bien antes y después (169.550 cada 100 → 1.695,5): no se toca.
    i = _alerta(conn, symbol="AO27.BA", direction="above", threshold=1800.0)
    assert ae.evaluate_alerts(conn, only_user=1)["fired"] == 0
    assert _fila(conn, i)["threshold"] == pytest.approx(1800.0)


def test_una_accion_nunca(conn, monkeypatch):
    # Fuera de la renta fija la regla no mira: una acción puede multiplicarse.
    monkeypatch.setattr(ae, "_prices_for", lambda syms: {"GGAL.BA": 50.0})
    i = _alerta(conn, symbol="GGAL.BA", direction="above", threshold=5000.0)
    assert ae.evaluate_alerts(conn, only_user=1)["fired"] == 0
    assert _fila(conn, i)["threshold"] == pytest.approx(5000.0)
