"""Las herramientas de la barra como la de TradingView (Nico, 08/12; lienzo
FHVyLjTbctHgYQSLmfsJcq), guardadas en la cuenta como los demás dibujos. Por HTTP,
como los manda la pantalla (frontend/src/utils/figuras.js y utils/dibujos.js):

  · cada una se guarda y vuelve tal cual, con los puntos que lleva;
  · lo que no es un dibujo se rechaza (le faltan puntos, un patrón incompleto,
    un ícono sin cuál, un texto vacío);
  · una pestaña de ANTES (que no las conoce) no las borra al guardar una línea:
    la lista va entera y ella las descartó al leer;
  · el texto y el globo de texto son lo que escribiste: mirando a un cliente no
    se ven ni se tocan, como las notas.
"""
from __future__ import annotations

import os
import sys
import unittest
import uuid

from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main  # noqa: E402  (conftest ya seteó DB_PATH temporal)

A = {"d": "2026-03-02", "mas": 0, "precio": 180.25}
B = {"d": "2026-10-22", "mas": 7, "precio": 240.0}
C = {"d": "2026-11-02", "mas": 0, "precio": 205.5}
H = {"id": "h1", "tipo": "horizontal", "precio": 210.5}
T = {"id": "t1", "tipo": "tendencia", "a": A, "b": B}


def _lista(n):
    return [{"d": f"2026-0{1 + k % 9}-1{k % 9}", "mas": 0, "precio": 100.0 + k} for k in range(n)]


# Uno de cada herramienta nueva, como lo arma la pantalla.
FIGURAS = [
    {"id": "f1", "tipo": "rayo", "a": A, "b": B},
    {"id": "f2", "tipo": "extendida", "a": A, "b": B, "escala": "log"},
    {"id": "f3", "tipo": "vertical", "a": A},
    {"id": "f4", "tipo": "regresion", "a": A, "b": B},
    {"id": "f5", "tipo": "canal_fib", "a": A, "b": B, "ancho": 12.5},
    {"id": "f6", "tipo": "gann", "a": A, "b": B},
    {"id": "f7", "tipo": "hch", "puntos": _lista(7)},
    {"id": "f8", "tipo": "triangulo", "puntos": _lista(4), "escala": "log"},
    {"id": "f9", "tipo": "abcd", "puntos": _lista(4)},
    {"id": "f10", "tipo": "xabcd", "puntos": _lista(5)},
    {"id": "f11", "tipo": "rango_fechas", "a": A, "b": B},
    {"id": "f12", "tipo": "rango_precios", "a": A, "b": B},
    {"id": "f13", "tipo": "resaltador", "puntos": _lista(3), "color": "ambar"},
    {"id": "f14", "tipo": "flecha", "a": A, "b": B},
    {"id": "f15", "tipo": "rectangulo", "a": A, "b": B, "color": "verde"},
    {"id": "f16", "tipo": "circulo", "a": A, "b": C},
    {"id": "f17", "tipo": "texto", "a": A, "texto": "Soporte fuerte"},
    {"id": "f18", "tipo": "etiqueta", "a": A},
    {"id": "f19", "tipo": "globo", "a": A, "b": B, "texto": "Acá rompió"},
    {"id": "f20", "tipo": "bandera", "a": C},
    {"id": "f21", "tipo": "icono", "a": B, "simbolo": "cohete"},
]
NUEVOS = sorted({f["tipo"] for f in FIGURAS})
# Lo que dice conocer la pantalla de hoy.
DE_HOY = ["tendencia", "horizontal", "fibonacci", "extension", "elliott", "canal", "pincel", "nota", "posicion", *NUEVOS]


def _usuario(conn, email, tier=None):
    cur = conn.execute(
        "INSERT INTO users (email, name, password_hash, tier, approved) VALUES (?, ?, 'x', ?, 1)",
        (email, email.split("@")[0], tier))
    return cur.lastrowid


class FigurasTest(unittest.TestCase):

    def setUp(self):
        tag = uuid.uuid4().hex[:10]
        conn = main.get_db()
        try:
            self.yo = _usuario(conn, f"yo-{tag}@rendi.test")
            conn.commit()
        finally:
            conn.close()
        self.http = TestClient(main.app)

    def _h(self, uid=None, cliente=None):
        h = {"Authorization": f"Bearer {main.create_token(uid or self.yo)}"}
        if cliente is not None:
            h["X-Rendi-Client-Id"] = str(cliente)
        return h

    def _leer(self, **kw):
        r = self.http.get("/api/tecnico/AAPL/dibujos?moneda=usd", headers=self._h(**kw))
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["dibujos"]

    def _guardar(self, lista, tipos=DE_HOY, **kw):
        # Sin `tipos`: una pantalla de antes del 08/12 (con las marcas de entonces).
        cuerpo = {"dibujos": lista, "notas": True, "posiciones": True, "escalas": True,
                  **({"tipos": tipos} if tipos is not None else {})}
        return self.http.put("/api/tecnico/AAPL/dibujos?moneda=usd", json=cuerpo, headers=self._h(**kw))

    def _asesor_de_yo(self):
        conn = main.get_db()
        try:
            asesor = _usuario(conn, f"asesor-{uuid.uuid4().hex[:8]}@rendi.test", tier="advisor")
            conn.execute("UPDATE users SET managed_by = ? WHERE id = ?", (asesor, self.yo))
            conn.execute(
                "INSERT INTO advisor_clients (advisor_uid, client_uid, link_type, permission, status, label) "
                "VALUES (?, ?, 'managed', 'read_write', 'active', 'Yo')", (asesor, self.yo))
            conn.commit()
        finally:
            conn.close()
        return asesor

    def test_cada_herramienta_se_guarda_y_vuelve_tal_cual(self):
        self.assertEqual(len(NUEVOS), 21)
        r = self._guardar(FIGURAS)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self._leer(), FIGURAS)

    def test_lo_que_no_es_uno_de_esos_dibujos_se_rechaza(self):
        malos = [
            {"id": "x", "tipo": "espiral", "a": A},                         # no existe
            {"id": "x", "tipo": "flecha", "a": A},                          # le falta la punta
            {"id": "x", "tipo": "rectangulo", "b": B},
            {"id": "x", "tipo": "vertical"},                                # sin su día
            {"id": "x", "tipo": "hch", "puntos": _lista(6)},                # un patrón incompleto
            {"id": "x", "tipo": "xabcd", "puntos": _lista(6)},              # o de más
            {"id": "x", "tipo": "resaltador", "puntos": _lista(1)},
            {"id": "x", "tipo": "canal_fib", "a": A, "b": B},               # sin el ancho
            {"id": "x", "tipo": "icono", "a": A},                           # sin cuál
            {"id": "x", "tipo": "icono", "a": A, "simbolo": "calavera"},    # uno que no está
            {"id": "x", "tipo": "texto", "a": A, "texto": "   "},           # vacío
            {"id": "x", "tipo": "globo", "a": A, "b": B},
        ]
        for malo in malos:
            self.assertEqual(self._guardar([malo]).status_code, 422, malo)
        self.assertEqual(self._leer(), [])

    def test_lo_de_otro_tipo_no_se_cuela(self):
        # El texto es del texto, el ícono del ícono, el ancho del canal y la
        # escala de las rectas: en otro dibujo no se guardan.
        self._guardar([{"id": "r1", "tipo": "rectangulo", "a": A, "b": B, "texto": "x", "simbolo": "fuego",
                        "ancho": 3, "escala": "log"}])
        self.assertEqual(self._leer(), [{"id": "r1", "tipo": "rectangulo", "a": A, "b": B}])

    def test_una_pestana_de_antes_no_las_borra(self):
        self._guardar([H, *FIGURAS])
        # La pestaña de antes no las conoce: al leer, las descartó; guarda la
        # lista que ella ve, con una línea nueva.
        self.assertEqual(self._guardar([H, T], tipos=None).status_code, 200)
        self.assertEqual(self._leer(), [H, T, *FIGURAS])
        # Borrar todo lo que ella ve tampoco se las lleva.
        self.assertEqual(self._guardar([], tipos=None).status_code, 200)
        self.assertEqual(self._leer(), FIGURAS)

    def test_una_pantalla_que_no_conoce_un_tipo_no_lo_toca(self):
        rect = next(f for f in FIGURAS if f["tipo"] == "rectangulo")
        self._guardar([H, rect])
        sin_rect = [t for t in DE_HOY if t != "rectangulo"]
        # Lo que dice no conocer y aun así manda, no entra (no lo pudo dibujar).
        intruso = {**rect, "id": "r9"}
        self.assertEqual(self._guardar([T, intruso], tipos=sin_rect).status_code, 200)
        self.assertEqual(self._leer(), [T, rect])
        # La de hoy, que lo conoce, sí lo borra.
        self.assertEqual(self._guardar([T]).status_code, 200)
        self.assertEqual(self._leer(), [T])

    def test_mirando_a_un_cliente_tus_textos_no_se_ven_ni_se_tocan(self):
        asesor = self._asesor_de_yo()
        texto = next(f for f in FIGURAS if f["tipo"] == "texto")
        globo = next(f for f in FIGURAS if f["tipo"] == "globo")
        rect = next(f for f in FIGURAS if f["tipo"] == "rectangulo")
        self._guardar([H, texto, globo, rect], uid=asesor)          # en su propia cuenta
        # Mirando a un cliente: lo dibujado sí, lo escrito no.
        self.assertEqual(self._leer(uid=asesor, cliente=self.yo), [H, rect])
        # Lo que guarda ahí no borra sus textos (ni agrega textos nuevos).
        otro = {**texto, "id": "x2", "texto": "sobre el cliente"}
        self.assertEqual(self._guardar([T, otro], uid=asesor, cliente=self.yo).status_code, 200)
        self.assertEqual(self._leer(uid=asesor), [T, texto, globo])

    def test_el_canal_de_fibonacci_logaritmico_tiene_el_tope_del_canal(self):
        r = self._guardar([{"id": "c1", "tipo": "canal_fib", "a": A, "b": B, "ancho": 50, "escala": "log"}])
        self.assertEqual(r.status_code, 400, r.text)
        self.assertEqual(self._guardar([{"id": "c1", "tipo": "canal_fib", "a": A, "b": B, "ancho": 0.2,
                                         "escala": "log"}]).status_code, 200)

    def test_no_son_lineas_con_aviso(self):
        self._guardar([H, *FIGURAS])
        r = self.http.get("/api/tecnico/AAPL/lineas?moneda=usd", headers=self._h())
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual([x["id"] for x in r.json()["lineas"]], ["h1"])


if __name__ == "__main__":
    unittest.main()
