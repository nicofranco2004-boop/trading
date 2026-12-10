"""Los dos caminos que usan Haiku (/api/ai/analyze —hoy «Analizar mi cartera» y
«Analizar mi perfil» de Métricas— y el resumen de fundamentales) pasan a
Claude Haiku 5.5. El ✦ «Analizar» de cada pantalla NO: abre el chat (Sonnet).

Haiku 5.5 cuesta 10 veces menos por token que Haiku 4.5, pero:
  · razona siempre antes de escribir, y su nivel de fábrica ("medium") es caro
    para un análisis corto → se manda `effort: "low"`;
  · cuenta el mismo texto en ~30% más tokens y lo que razona sale del mismo
    techo de salida → con el techo de 4.5 (2.500) el análisis se cortaría;
  · la respuesta puede empezar con un bloque de razonamiento antes del texto;
  · puede negarse a contestar, y una negativa no se arregla pidiéndolo de nuevo.

Por el camino de producción: los endpoints reales, el SDK de Anthropic REAL
(arma el pedido y lee la respuesta) y sólo la red es de mentira
(httpx.MockTransport). Así se ve exactamente lo que viajaría a Anthropic —no lo
que analyze() cree que manda— y cómo el SDK lee una respuesta con razonamiento.

Corre con: cd backend && python3 -m pytest tests/test_ai_haiku55.py
"""
import json
import os
import sys
import unittest
import uuid
from unittest.mock import patch

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

import anthropic  # noqa: E402
import httpx  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402
from ai import llm  # noqa: E402
from ai.schema import AnalysisResult  # noqa: E402

RESUMEN = {"intro": "Fabrica teléfonos y cobra por servicios.",
           "pros": ["Mucha caja", "Margen alto"], "cons": ["Depende de un producto"]}
ANALISIS = {"tldr": "La cartera está quieta.",
            "sections": [{"title": "Dinámica reciente", "body": "No hubo movimientos.",
                          "tone": "neutral"}],
            "follow_ups": []}
USO = {"input_tokens": 1200, "output_tokens": 900,
       "cache_creation_input_tokens": 3000, "cache_read_input_tokens": 0}


class AnthropicDeMentira:
    """El SDK de Anthropic de verdad, con la red reemplazada. Guarda el cuerpo
    de cada pedido y contesta como lo haría Haiku 5.5: primero un bloque de
    razonamiento (vacío, como viene de fábrica) y después el texto."""

    def __init__(self, salida=None, stop_reason="end_turn", stop_details=None):
        self.pedidos = []
        self.salida, self.stop_reason, self.stop_details = salida, stop_reason, stop_details
        self.cliente = anthropic.Anthropic(
            api_key="sk-test-no-se-usa", max_retries=0,
            http_client=httpx.Client(transport=httpx.MockTransport(self._responder)))

    def _responder(self, request):
        cuerpo = json.loads(request.content)
        self.pedidos.append(cuerpo)
        contenido = [{"type": "thinking", "thinking": "", "signature": "firma-de-prueba"}]
        if self.salida is not None:
            contenido.append({"type": "text", "text": json.dumps(self.salida, ensure_ascii=False)})
        return httpx.Response(200, json={
            "id": "msg_prueba", "type": "message", "role": "assistant",
            "model": cuerpo["model"], "content": contenido,
            "stop_reason": self.stop_reason, "stop_sequence": None,
            "stop_details": self.stop_details, "usage": USO,
        })


def _usuario(tier="pro"):
    conn = main.get_db()
    try:
        uid = conn.execute(
            "INSERT INTO users (email, password_hash, approved, name, tier, requires_plan) "
            "VALUES (?, 'x', 1, 'Ana', ?, 0)",
            (f"haiku55-{uuid.uuid4().hex[:10]}@rendi.test", tier)).lastrowid
        conn.commit()
    finally:
        conn.close()
    return uid, {"Authorization": f"Bearer {main.create_token(uid)}"}


def _costo_guardado(uid):
    conn = main.get_db()
    try:
        fila = conn.execute("SELECT SUM(cost_usd_cents) AS c FROM ai_usage_daily WHERE user_id=?",
                            (uid,)).fetchone()
        return fila["c"]
    finally:
        conn.close()


class PorElCamino(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(main.app)

    def _con(self, falso):
        p = patch.object(llm, "_client", falso.cliente)
        p.start()
        self.addCleanup(p.stop)

    def _pedir_resumen(self, h, ticker="AAPL"):
        with patch.object(main, "_build_fundamentals_response",
                          return_value={"available": True, "ticker": ticker}), \
             patch.object(main, "_build_fundamentals_ai_packet",
                          return_value={"ticker": ticker, "pe": 28.4}):
            return self.client.post("/api/fundamentals/ai-summary", headers=h,
                                    json={"ticker": ticker})

    def _revisar_pedido(self, cuerpo):
        """Lo que Haiku 5.5 acepta, y lo que hace que el ahorro sea real."""
        self.assertEqual(cuerpo["model"], "claude-haiku-5-5")
        self.assertEqual(cuerpo["output_config"]["effort"], "low",
                         "sin esto razona en 'medium' y el razonamiento se cobra como salida")
        self.assertEqual(cuerpo["output_config"]["format"]["type"], "json_schema")
        self.assertNotIn("output_format", cuerpo, "el parámetro viejo viaja adentro de output_config")
        for prohibido in ("temperature", "top_p", "top_k"):
            self.assertNotIn(prohibido, cuerpo, f"{prohibido}: Haiku 5.5 lo rechaza")
        self.assertNotIn("budget_tokens", json.dumps(cuerpo.get("thinking", {})))
        self.assertEqual(cuerpo["messages"][-1]["role"], "user",
                         "Haiku 5.5 rechaza que el último mensaje sea del asistente")
        # El JSON que con 4.5 entraba justo en 2.500 son ~3.300 con 5.5, más lo
        # que razona: el techo tiene que dejar lugar para las dos cosas.
        self.assertGreaterEqual(cuerpo["max_tokens"], 2500 * 1.3 + 1500)

    def test_resumen_de_fundamentales(self):
        falso = AnthropicDeMentira(salida=RESUMEN)
        self._con(falso)
        uid, h = _usuario()
        r = self._pedir_resumen(h)
        self.assertEqual(r.status_code, 200, r.text[:600])
        # El razonamiento viene ANTES del texto y no se confunde con la respuesta.
        self.assertEqual(r.json()["summary"], RESUMEN)
        self.assertEqual(len(falso.pedidos), 1)
        self._revisar_pedido(falso.pedidos[0])

    def test_analisis_de_pantalla(self):
        falso = AnthropicDeMentira(salida=ANALISIS)
        self._con(falso)
        uid, h = _usuario()
        r = self.client.post("/api/ai/analyze", headers=h,
                             json={"screen": "dashboard", "params": {}})
        self.assertEqual(r.status_code, 200, r.text[:600])
        self.assertEqual(r.json()["result"]["tldr"], ANALISIS["tldr"])
        self.assertEqual(len(falso.pedidos), 1)
        self._revisar_pedido(falso.pedidos[0])

    def test_el_costo_que_se_guarda_es_el_de_haiku_55(self):
        """Lo que queda en ai_usage_daily sale de la tabla de precios. Si Haiku
        5.5 faltara en ella, se cobraría al modelo más caro sin que nada avise."""
        falso = AnthropicDeMentira(salida=RESUMEN)
        self._con(falso)
        uid, h = _usuario()
        self.assertEqual(self._pedir_resumen(h, ticker="MSFT").status_code, 200)
        # US$ por millón: entrada 0,10 · escritura de caché de 1 h 0,10×2 ·
        # salida 0,50. La unidad guardada es US$ 0,0001.
        usd = (USO["input_tokens"] * 0.10 + USO["cache_creation_input_tokens"] * 0.10 * 2
               + USO["output_tokens"] * 0.50) / 1_000_000
        self.assertEqual(_costo_guardado(uid), round(usd * 10_000))
        # A precio de Haiku 4.5 hubiera sido 10 veces más.
        self.assertLess(_costo_guardado(uid) * 9,
                        llm._calc_cost_cents(llm.MODEL_HAIKU_45, 1200, 900, 3000, 0))

    def test_una_negativa_no_se_reintenta_ni_gasta_el_cupo(self):
        falso = AnthropicDeMentira(salida=None, stop_reason="refusal",
                                   stop_details={"type": "refusal", "category": "general_harms",
                                                 "explanation": "x"})
        self._con(falso)
        uid, h = _usuario()
        r = self._pedir_resumen(h, ticker="NVDA")
        self.assertEqual(r.status_code, 502, r.text[:600])
        self.assertEqual(len(falso.pedidos), 1, "pedirlo igual otra vez da la misma negativa")
        self.assertFalse(_costo_guardado(uid), "un análisis que no salió no descuenta")


class VolverAtras(unittest.TestCase):
    """Si Haiku 5.5 no convence, volver es UNA línea (MODEL_HAIKU =
    MODEL_HAIKU_45). Haiku 4.5 rechaza `effort`: no se le tiene que mandar."""

    def test_haiku_45_no_recibe_effort(self):
        falso = AnthropicDeMentira(salida=ANALISIS)
        with patch.object(llm, "_client", falso.cliente):
            llm.analyze(system_prompt="x", packet={"a": 1}, output_model=AnalysisResult,
                        model=llm.MODEL_HAIKU_45)
        self.assertNotIn("effort", falso.pedidos[0].get("output_config", {}))

    def test_el_effort_que_pide_quien_llama_gana(self):
        """El resumen del mercado por mail pide su propio nivel: no se pisa."""
        falso = AnthropicDeMentira(salida=ANALISIS)
        with patch.object(llm, "_client", falso.cliente):
            llm.analyze(system_prompt="x", packet={"a": 1}, output_model=AnalysisResult,
                        model=llm.MODEL_HAIKU, effort="high")
        self.assertEqual(falso.pedidos[0]["output_config"]["effort"], "high")


class Precios(unittest.TestCase):

    def test_cada_haiku_tiene_su_precio(self):
        self.assertEqual(llm._PRICING_USD_PER_M[llm.MODEL_HAIKU_55], {"input": 0.10, "output": 0.50})
        # Las filas viejas de ai_usage_daily dicen claude-haiku-4-5.
        self.assertEqual(llm._PRICING_USD_PER_M[llm.MODEL_HAIKU_45], {"input": 1.00, "output": 5.00})
        self.assertIn(llm.MODEL_HAIKU, llm._PRICING_USD_PER_M)

    def test_el_respaldo_de_costo_del_chat_lee_la_misma_tabla(self):
        p = main._precio_por_millon(llm.MODEL_HAIKU)
        self.assertEqual(p["input"], 0.10)
        self.assertEqual(p["output"], 0.50)


if __name__ == "__main__":
    unittest.main()
