"""Cauciones: plata prestada por 1–30 días. Lo único que es del usuario es el INTERÉS.

Una caución colocadora es prestar los pesos (o dólares) que sobran en la cuenta
por unos días a cambio de un interés. El broker la muestra como DOS boletos con
la MISMA fecha de concertación — los códigos son de BYMA, iguales en cualquier
broker que liquide por ahí (Balanz, inviu, …):

    Boleto / 8895532 / APCOLCON / 0 / $   → −25.000.000,00   (sale el capital)
    Boleto / 8895533 / APCOLFUT / 1 / $   → +25.013.851,98   (vuelve capital + interés)

Los parsers leen cada fila por su signo. Balanz (y el lector genérico que arma la
IA) emitían RETIRO por la que sale y DEPÓSITO por la que vuelve: la caja cerraba,
pero los 13.851,98 de interés quedaban contados como PLATA QUE PUSO EL CLIENTE
(capital aportado) en vez de como GANANCIA. Un cliente que caucionaba todos los
días veía el rendimiento de sus cauciones como aportes. inviu emitía COMISIÓN por
la que sale e INTERÉS por la que vuelve: la ganancia neta daba bien, pero
«comisiones» e «intereses» quedaban inflados en 25 millones cada uno.

LA REGLA, para todos los formatos (corre en `pipeline.run_preview` sobre la
salida de CUALQUIER parser, igual que `movimientos_internos`):

  · Las patas de un mismo día se juntan por (broker, fecha de concertación,
    colocadora/tomadora, moneda de la caución). Medido en la copia de producción
    del 2026-12-02: 3.231 grupos de Balanz, 3.230 con sus dos lados. NO se
    aparean por número de boleto: en los exports de 2022–2023 la pata futura
    lleva un número ANTERIOR y lejano al de la contado, y cuando se colocan dos
    cauciones el mismo día los números se intercalan.
  · Un grupo con contado Y futuro se reemplaza por UNA fila por moneda con el
    NETO: positivo → INTERÉS (ganancia), negativo → COMISIÓN (costo). Así:
      - colocadora en pesos   → INTERÉS por lo que volvió de más.
      - colocadora en dólares → INTERÉS en dólares + COMISIÓN en pesos (Balanz
        cobra los gastos de la caución en dólares en una tercera fila en pesos).
      - tomadora (APTOM…)     → COMISIÓN: pediste prestado y devolviste más.
      - una colocación que vuelve partida en 2 o 3 pagos (visto en 5 grupos)
        → el neto del grupo es el interés igual.
    La caja por moneda queda EXACTAMENTE igual que sumando las patas: lo único
    que cambia es que el interés deja de ser aporte.
  · Un grupo al que le falta un lado, o cuyo neto no parece un interés (signo
    al revés, o más del 25 % del capital — el máximo real medido es 3,4 %), NO
    se toca: queda como lo emitió el parser, con una nota que lo dice. No
    inventamos un interés ni una pérdida que el archivo no muestra.
"""
from __future__ import annotations

import re
import unicodedata
from collections import OrderedDict
from typing import Dict, List, Optional, Tuple

from .normalizer import _coerce_op_type, _norm_currency, parse_date, parse_number
from .schema import (OP_DEPOSIT, OP_DIVIDEND, OP_FEE, OP_INTEREST, OP_TAX,
                     OP_WITHDRAW, RawRow)

# "boleto / <nro> / AP(COL|TOM)(CON|FUT)[C] / <días> / <moneda>" sobre el texto
# normalizado. El sufijo opcional es la "C" de APTOMCONC/APTOMFUTC (visto así en
# un export real de Balanz).
_PATA = re.compile(
    r"^boleto / (?P<nro>\d+) / ap(?P<fam>col|tom)(?P<lado>con|fut)c?"
    r"(?: / (?P<dias>\d+))?(?: / (?P<mon>[^/]*?))?\s*$")

_ENTRA = {OP_INTEREST, OP_DIVIDEND, OP_DEPOSIT}
_SALE = {OP_FEE, OP_TAX, OP_WITHDRAW}

# Un neto mayor a esto (sobre el capital colocado) no es un interés: es una pata
# que falta. El máximo real medido es 3,4 % (p99 1,2 %); 25 % deja margen para
# plazos largos con tasas altas sin tragarse un capital entero.
_TOPE_INTERES = 0.25


def _texto(s: Optional[str]) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s).strip().lower()


def _moneda_caucion(tok: Optional[str]) -> Optional[str]:
    """La moneda de la CAUCIÓN según el boleto ("$" / "usd" / "U$S"), que puede no
    ser la de la fila: los gastos de una caución en dólares vienen en pesos."""
    t = (tok or "").strip().lower().replace(" ", "")
    if not t:
        return None
    if t in ("$", "ars", "pesos", "peso"):
        return "ARS"
    if t.startswith("u") or t.startswith("dol") or t in ("mep", "cable", "ccl"):
        return "USD"
    return None


def pata_de_caucion(notas: Optional[str]) -> Optional[Dict[str, str]]:
    """Si la fila es una pata de caución, sus partes; si no, None."""
    m = _PATA.match(_texto(notas))
    if not m:
        return None
    return {"nro": m.group("nro"), "fam": m.group("fam"), "lado": m.group("lado"),
            "mon": _moneda_caucion(m.group("mon")) or ""}


def _fmt(x: float) -> str:
    return repr(round(x, 4))


def netear(raw_rows: List[RawRow]) -> List[RawRow]:
    """Las filas de un import con cada caución completa reducida a su interés (o
    costo) neto por moneda. Ver el docstring del módulo."""
    # 1) Reconocer las patas y agruparlas.
    grupos: "OrderedDict[tuple, List[Tuple[int, str, float, Dict]]]" = OrderedDict()
    for i, r in enumerate(raw_rows):
        d = r.data or {}
        pata = pata_de_caucion(d.get("notas"))
        if not pata:
            continue
        op = _coerce_op_type(str(d.get("tipo") or ""))
        monto = parse_number(d.get("monto") or "")
        fecha = parse_date(str(d.get("fecha") or ""))
        if op not in _ENTRA and op not in _SALE:
            continue
        if monto is None or not fecha:
            continue
        mon_cauc = pata["mon"] or _norm_currency(d.get("moneda")) or ""
        # Fila sin moneda: es la de la caución (no una fila de gastos en otra).
        mon_fila = _norm_currency(d.get("moneda")) or mon_cauc
        clave = (_texto(d.get("broker")), fecha, pata["fam"], mon_cauc)
        firmado = abs(monto) if op in _ENTRA else -abs(monto)
        grupos.setdefault(clave, []).append((i, mon_fila, firmado, pata))

    reemplazo: Dict[int, RawRow] = {}     # índice de la 1ª pata de cada moneda → fila neta
    descartar: set = set()
    anotar: Dict[int, str] = {}           # patas que se dejan como vinieron, con su motivo

    for (_broker, _fecha, fam, mon_cauc), patas in grupos.items():
        principal = [p for p in patas if p[1] == mon_cauc]
        con = [p for p in principal if p[3]["lado"] == "con"]
        fut = [p for p in principal if p[3]["lado"] == "fut"]
        neto_principal = sum(p[2] for p in principal)
        capital = sum(abs(p[2]) for p in con)
        motivo = None
        if not con or not fut:
            motivo = "caución sin su otra pata en el archivo: quedó como movimiento de caja"
        elif (fam == "col" and neto_principal < 0) or (fam == "tom" and neto_principal > 0):
            motivo = "caución cuyo neto tiene el signo al revés: quedó como movimiento de caja"
        elif capital <= 0 or abs(neto_principal) > _TOPE_INTERES * capital:
            motivo = "caución cuyo neto no parece un interés: quedó como movimiento de caja"
        if motivo:
            for p in patas:
                anotar[p[0]] = motivo
            continue

        # 2) Grupo completo → una fila por moneda con el neto.
        por_moneda: "OrderedDict[str, List]" = OrderedDict()
        for p in sorted(patas, key=lambda p: p[0]):
            por_moneda.setdefault(p[1], []).append(p)
        nros = sorted({p[3]["nro"] for p in patas}, key=int)
        boletos = ", ".join(nros[:4]) + (" …" if len(nros) > 4 else "")
        tipo_caucion = "colocadora" if fam == "col" else "tomadora"
        for mon_fila, ps in por_moneda.items():
            neto = sum(p[2] for p in ps)
            primera = ps[0][0]
            descartar.update(p[0] for p in ps)
            if abs(neto) < 0.005:
                continue       # no movió plata en esta moneda: no hay fila que emitir
            if mon_fila == mon_cauc:
                if neto > 0:
                    tipo, que = "INTERES", "Interés"
                else:
                    tipo, que = "FEE", "Costo"
            else:
                # Moneda distinta de la caución = sus gastos (o un reintegro).
                tipo, que = ("INTERES", "Reintegro") if neto > 0 else ("FEE", "Gastos")
            base = dict(raw_rows[primera].data or {})
            for k in ("activo", "cantidad", "precio", "monto_usd", "comisiones",
                      "asset_type", "tc"):
                base.pop(k, None)
            base.update({"tipo": tipo, "monto": _fmt(abs(neto)),
                         "notas": f"{que} de caución {tipo_caucion} (boletos {boletos})"})
            reemplazo[primera] = RawRow(row_index=raw_rows[primera].row_index, data=base)

    out: List[RawRow] = []
    for i, r in enumerate(raw_rows):
        if i in reemplazo:
            out.append(reemplazo[i])
            continue
        if i in descartar:
            continue
        if i in anotar:
            d = dict(r.data or {})
            d["notas"] = f"{d.get('notas') or ''} · {anotar[i]}".strip(" ·")
            r = RawRow(row_index=r.row_index, data=d)
        out.append(r)
    return out
