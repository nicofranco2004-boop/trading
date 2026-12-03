"""
snapshots_job.py — Cron job que toma snapshot diario del portfolio de cada
usuario, sin depender de que abran la app.

Resuelve el gap actual donde los snapshots solo se crean cuando el usuario
visita el Dashboard. Esto rompía el banner 'variación diaria' en /posiciones
y la consistencia del YTD en /reportes cuando el usuario se ausentaba varios
días.

Schedule: diario a las 01:00 UTC (= 22:00 ART), después del cierre NYSE (5pm
ET = 22:00 UTC en horario estándar) y mucho después del cierre BCBA (17h ART).

Módulo separado de main.py para que la lógica del snapshot sea testeable
sin levantar la app entera.
"""

import json
import logging
import math
import re
import sqlite3
import dberrors
from dberrors import ERR_INTEGRIDAD, ERR_OPERACIONAL
from collections import defaultdict
from datetime import date as date_cls, datetime, timedelta
from pathlib import Path

from fechas import hoy_art, hoy_art_date
from typing import Optional

from pricing import yahoo as _yahoo

log = logging.getLogger('snapshots_job')


# ─── Cálculo de valuation (port de frontend/src/utils/valuation.js) ─────────
# El algoritmo replica `computeBrokerValue` exactamente para que el snapshot
# generado server-side coincida con lo que ve el usuario en el Dashboard.

# Tipos de renta fija — cotizan cerca de la par; banda estrecha en el guard.
_FIXED_INCOME_TYPES = frozenset({'BOND', 'BONO', 'ON', 'LETRA', 'LECAP'})
# Los fondos comunes por su TIPO: el importador deja con su código crudo los que
# no encuentra en el catálogo (COCOSPPA, IOLCAMA), sin el prefijo «FCI:». Lo usan
# la regla de qué tiene precio de todos los días (`velas_diarias._yahoo_de`) y la
# de qué va «sin lectura» (`senales_semana._porque`).
_FUND_TYPES = frozenset({'FUND', 'FCI'})


def _trust_mkt_value(mkt_value: float, real_cost: float, asset_type, has_override: bool = False) -> bool:
    """Port de frontend `trustMktValue` (valuation.js). Si el valor de mercado se va
    absurdamente lejos del costo, NO confiamos en el precio (colisión de ticker, bono
    cotizado ×100, CEDEAR priceado como acción US) y caemos a costo. Un override manual
    se respeta SALVO en renta fija, donde un override absurdo (ej. per-100: 97 en vez de
    0,97 → ×100) igual se clampea — mismo criterio que el frontend."""
    fixed = (asset_type or '').upper() in _FIXED_INCOME_TYPES
    if not (real_cost and real_cost > 0):
        return True  # sin costo no hay con qué comparar

    # NEGATIVO o no finito: no existe caso legítimo. Antes caían en la misma
    # condición que el costo y devolvían True, así que la posición se publicaba
    # valiendo MENOS QUE NADA (o NaN) sin que nada lo frenara.
    if mkt_value is None or not math.isfinite(mkt_value) or mkt_value < 0:
        return False

    # CERO sí es legítimo, y por eso NO se rechaza acá. Lo que entra a esta
    # función es un VALOR (precio × CANTIDAD), no un precio: una posición con
    # cantidad 0 vale 0 de verdad, y hacerla caer a costo publicaría un valor
    # fantasma de algo que no se tiene. Un `price_override = 0` es lo mismo —
    # el usuario marcando el activo sin valor.
    #
    # El caso que sí hay que atajar (precio de mercado 0 con cantidad > 0) NO se
    # puede distinguir desde acá, porque el producto llega multiplicado. Se
    # rechaza en la FUENTE: ver `pricing/fci.py::refresh_prices`, que aceptaba
    # `vcp = 0` porque sólo chequeaba el tipo.
    if mkt_value == 0:
        return True

    if has_override and not fixed:
        return True  # override de NO-renta-fija: se respeta (mirror valuation.js:302)
    mult = mkt_value / real_cost
    return (0.02 <= mult <= 4) if fixed else (0.002 <= mult <= 50)


_AR_USD_SUBBROKER_RE = re.compile(r'·\s*usd$')


def _is_ar_usd_subbroker(broker_name) -> bool:
    """Sub-broker '<Padre> · USD' (CEDEARs / acciones AR comprados por dólar-MEP).
    Mirror EXACTO del frontend isArUsdBroker (/·\\s*USD$/): requiere el separador
    '·'. A diferencia de behavioral._is_usd_subbroker (que decide MONEDA y es más
    laxo), acá decidimos RESOLUCIÓN DE PRECIO (.BA vs ticker US), así que un broker
    USD genuino llamado 'Mi Broker USD' NO debe matchear (tiene acciones US, no
    CEDEARs). Esto es lo que hace el frontend para la misma decisión."""
    return bool(_AR_USD_SUBBROKER_RE.search((broker_name or '').strip().lower()))


def _broker_name_sets(brokers: list):
    """(ars_names, ar_usd_names) — para decidir si una posición se valúa por .BA.
    ar_usd_names = sub-brokers en dólares cuyo PADRE es argentino (parent_broker_id
    → currency ARS): un CEDEAR comprado por dólar-MEP en 'Balanz · USD' cotiza en
    pesos → .BA. PARENT-AWARE (no por nombre): si el user renombra el sub-broker,
    el sufijo '· USD' se pierde pero el parent_broker_id no. Fallback al sufijo
    para datos viejos sin parent_broker_id."""
    ars_names = {b['name'] for b in brokers if (b.get('currency') or '').upper() == 'ARS'}
    by_id = {b.get('id'): b for b in brokers if b.get('id') is not None}
    ar_usd_names = set()
    for b in brokers:
        parent = by_id.get(b.get('parent_broker_id'))
        if parent and (parent.get('currency') or '').upper() == 'ARS':
            ar_usd_names.add(b['name'])
        elif _is_ar_usd_subbroker(b.get('name')):
            ar_usd_names.add(b['name'])
    return ars_names, ar_usd_names


_CRYPTO_SET_CACHE = None


def _crypto_symbol_set() -> set:
    """CRYPTO_SYMBOLS de main, cacheado. Lazy para evitar el import circular
    (main importa snapshots_job a nivel módulo)."""
    global _CRYPTO_SET_CACHE
    if _CRYPTO_SET_CACHE is None:
        try:
            from main import CRYPTO_SYMBOLS as _cs
            _CRYPTO_SET_CACHE = set(_cs)
        except Exception:
            _CRYPTO_SET_CACHE = set()
    return _CRYPTO_SET_CACHE


def _cost_in_pesos(p: dict) -> bool:
    """Port de frontend `costInPesos` (valuation.js). ¿El COSTO de este lote está
    en pesos? La moneda del costo la decide el LOTE (positions.currency), no la
    cuenta: un CEDEAR / acción AR comprado en PESOS queda currency='ARS' aunque
    viva en una cuenta dólar (cargado a mano o mal ruteado). Su costo va a USD por
    el dólar-MEP — NO se cuenta como dólares (eso inflaba el "Invertido" ~MEP×).

    La cripto se excluye igual que en el frontend: se valúa SIEMPRE en USD/spot
    (nunca por el MEP), aunque por error tenga currency='ARS'."""
    return ((p.get('currency') or '').upper() == 'ARS'
            and (p.get('asset') or '').upper() not in _crypto_symbol_set())


# ─── Tickers cuyo símbolo en BYMA no es el de Nueva York con el sufijo pegado ──
#
# ⚠️ ES UNA LISTA DE EXCEPCIONES VERIFICADAS, NO UNA REGLA. La regla obvia
# —"sacarle los puntos al ticker"— está MAL: BYMA publica `AKO.B` CON punto,
# así que aplicarla a todos rompería ese. Cada entrada se agrega mirando el
# universo real de la fuente, no por analogía.
#
#   BRK.B → BRKB. Verificado el 2026-09-15 contra data912/arg_cedears: existen
#   BRKB, BRKBC y BRKBD; `BRK.B` no aparece en ninguna variante. Sin esto el
#   símbolo que se pedía era `BRK.B.BA`, que no cotiza en ningún lado — y como
#   el CEDEAR de Berkshire era el único papel no-cash de esa cuenta, la dejaba
#   en 0 % de cobertura y sin una sola foto diaria. Sin foto no hay cierre
#   medido, y sin cierre medido esa persona no puede medir ni una semana.
#
# El espejo de esta tabla vive en frontend/src/utils/valuation.js. Si se separan,
# el precio que se PIDE deja de ser el que se LEE — que es la raíz del bug C1.
# `tests/test_simbolo_byma.py` y su par en JS verifican que digan lo mismo.
BYMA_EXCEPCIONES = {
    'BRK.B': 'BRKB',
    'BRK B': 'BRKB',
    # Y con guión: así lo guardan los imports que ya normalizaron el ticker para
    # yfinance (que cotiza las clases con guión). Faltaba, y en producción una
    # cuenta seguía pidiendo 'BRK-B.BA' — el mismo bug por la otra puerta.
    'BRK-B': 'BRKB',
}


def simbolo_byma(asset) -> str:
    """El símbolo `.BA` con el que BYMA cotiza este activo.

    Espejo de `priceSymbol(asset, isARS=true)` en valuation.js. Usarlo SIEMPRE en
    vez de pegar el sufijo a mano: el símbolo que se pide, el que se chequea y el
    que se lee al valuar tienen que ser el mismo.
    """
    base = (asset or '')
    return f"{BYMA_EXCEPCIONES.get(base, base)}.BA"


# ─── El código con que data912 lista la especie en pesos ─────────────────────
#
# Casi siempre es el símbolo de arriba sin el '.BA', pero son dos cosas: el
# SÍMBOLO es con el que la app pide y guarda el precio en pesos ('BAC.BA': el de
# la pantalla, el de Yahoo, el de cada tabla), y el CÓDIGO es con el que la Bolsa
# (data912: el precio en vivo y la historia de cada rueda) lista ese papel.
#
#   BAC → BA.C. El CEDEAR de Bank of America en pesos es 'BA.C' (desde 2020, 4
#   CEDEARs por acción todos los años); el 'BAC' de data912 es otro papel, en
#   dólares (7,29 el 06/11/2026 contra 20.660 de BA.C), y el 'BAC.BA' de Yahoo es
#   ese mismo (una sola rueda). 'BA.C.BA' no sirve de símbolo: ni Yahoo ni
#   `main._SYMBOL_RE` lo aceptan. Sin esta tabla, BAC se ESTIMABA en cinco lugares
#   (Nueva York × contado con liqui ÷ 4, `main.CEDEAR_USD_RATIOS`; hoy es el
#   respaldo si la Bolsa no tiene precio) y la ficha medía la liquidez de otro
#   papel (audit/_scripts/medir_ba_c.out).
#
# Un papel de esta tabla no tiene serie en Yahoo: su historia diaria es la de la
# Bolsa (`velas_diarias._bajar`) y velas de 1 hora no tiene ninguna fuente.
EN_DATA912 = {'BAC': 'BA.C'}


def codigo_en_byma(simbolo) -> str:
    """El código de data912 de la especie en pesos de `simbolo` ('BAC.BA' o
    'BAC' → 'BA.C'; 'AAPL.BA' → 'AAPL'; 'BRK-B' → 'BRKB'). Todo lo que lee la
    Bolsa por el símbolo de la app pasa por acá: el precio de ahora, el cierre
    anterior, la historia de cada rueda y la liquidez."""
    s = (simbolo or '').strip().upper()
    base = s[:-3] if s.endswith('.BA') else s
    base = BYMA_EXCEPCIONES.get(base, base)
    return EN_DATA912.get(base, base)


def solo_en_byma(simbolo) -> bool:
    """¿Es el '.BA' de un papel que Yahoo no tiene (`EN_DATA912`: el 'BAC.BA' de
    Yahoo es otro papel)? Su historia sale de la Bolsa, nunca de Yahoo."""
    s = (simbolo or '').strip().upper()
    if not s.endswith('.BA'):
        return False
    base = s[:-3]
    return BYMA_EXCEPCIONES.get(base, base) in EN_DATA912


def position_price_key(p: dict, ars_names: set, ar_usd_names: set) -> str:
    """Símbolo de precio que valúa esta posición: '<ASSET>.BA' (precio LOCAL ARS)
    si se valúa por su .BA — holdings en broker ARS, en sub-broker '· USD',
    CEDEAR (asset_type), o de COSTO EN PESOS (positions.currency='ARS', aunque
    viva en una cuenta dólar) — si no, el ticker US. Espejo de valuationPriceKey
    (valuation.js), rama por rama. SSoT compartida por el armado de
    símbolos a fetchear, el chequeo de cobertura y la valuación, para que los tres
    nunca diverjan (raíz del bug C1: el snapshot pedía/valuaba el ticker US de un
    CEDEAR comprado por dólar-MEP → 15-100× inflado)."""
    asset = p.get('asset')
    # FCI: se precia por su NAV (tabla fci_prices), nunca por un '.BA' — mismo criterio
    # que el frontend priceSymbol (valuation.js:78, chequea FCI ANTES del .BA). Sin este
    # early-return, un FCI en broker ARS pedía 'FCI:....BA' (inexistente) → al costo.
    if (asset or '').startswith('FCI:'):
        return asset
    # CRIPTO: nunca se rutea a '.BA' (BTC.BA no cotiza en ningún lado) — espejo
    # del fix del frontend (valuationPriceKey chequea isCrypto ANTES del ruteo
    # AR): sin esto, BTC en un sub-broker '· USD' pedía/gateaba 'BTC.BA'
    # inexistente → valuado al costo en el snapshot y excluido del book.
    if asset in _crypto_symbol_set():
        return asset
    broker = p.get('broker')
    # `_cost_in_pesos`: espejo de la rama `|| costInPesos(p)` de valuationPriceKey
    # (valuation.js). Un lote comprado EN PESOS cotiza por su .BA aunque viva en un
    # broker USD genuino (Schwab) — la moneda del COSTO la decide el lote, no la
    # cuenta. Sin esto el snapshot pedía y valuaba el ADR de NYSE en vez de la acción
    # local de BYMA: el guard no lo atrapa (el múltiplo cae dentro de la banda) y
    # persiste el precio del instrumento EQUIVOCADO. Va DESPUÉS de los early-return
    # de FCI y cripto, igual que el frontend (isCrypto se chequea antes que costInPesos).
    wants_ba = (broker in ars_names or broker in ar_usd_names
                or (p.get('asset_type') or '').upper() == 'CEDEAR'
                or _cost_in_pesos(p))
    return simbolo_byma(asset) if wants_ba else asset


def build_price_symbols(positions: list, brokers: list) -> list:
    """Símbolos a fetchear para valuar (sin cash ni cash-USD). Usa
    position_price_key, así un CEDEAR/instrumento BYMA en broker USD —o un lote
    de costo en PESOS alojado en una cuenta dólar— pide su precio .BA (ARS) y no
    el ticker US. Pedir una key distinta de la que la valuación lee hace que la
    posición caiga a costo EN SILENCIO, así que las tres pasan por la misma SSoT."""
    ars_names, ar_usd_names = _broker_name_sets(brokers)
    syms = set()
    for p in positions:
        if p.get('is_cash'):
            continue
        asset = p.get('asset')
        if not asset or asset in ('USDT', 'USD'):
            continue
        syms.add(position_price_key(p, ars_names, ar_usd_names))
    return list(syms)


def _user_tc_cedear(conn, uid: int, tc_blue: float) -> float:
    """dólar-MEP del user (config 'tc_mep') para valuar holdings .BA. Reusa la
    SSoT `analysis_prep.user_fx` (lazy import para evitar ciclos); cae a tc_blue
    si no hay config de MEP."""
    try:
        from analysis_prep import user_fx
        _, tc_cedear = user_fx(conn, uid)
        return tc_cedear if (tc_cedear and tc_cedear > 0) else tc_blue
    except Exception:
        return tc_blue


def compute_broker_value_usd(
    broker_positions: list,
    prices: dict,
    broker_currency: str,
    tc_blue: float,
    broker_name: str = '',
    cedear_rate: Optional[float] = None,
    costo: str = 'hoy',
) -> dict:
    """Equivalente Python de frontend `computeBrokerValue` (port fiel de sus seis
    ramas, en el mismo orden que `valuePositionLot`: cash · costo en PESOS en
    cuenta USD · costo en USD en broker ARS · ARS nativo · CEDEAR/'· USD' por
    .BA÷MEP · USD nativo). Las DOS ramas cruzadas las decide `positions.currency`
    —la moneda del LOTE, no la de la cuenta—, así que este motor LEE ese campo.
    Devuelve {value, invested} en USD.

    🔴 `costo` decide a QUÉ DÓLAR se pasa a USD un costo que está en pesos, y es
    la diferencia entre dos números que la app llama igual:

      'hoy'    — al dólar de hoy. Es el default y NO SE TOCA: así viene
                 calculado todo el histórico de snapshots, el replay del ledger
                 y los mails del asesor. Cambiarlo les reescribiría el pasado.
      'compra' — al dólar del día en que se compró (`tc_compra` del lote), y si
                 el lote no lo tiene, al de hoy.

    'compra' es lo que ve el usuario EN PANTALLA: es el default del frontend
    (ver costBasisRate en valuation.js) y se eligió a propósito porque "es lo
    que el usuario calcula". El chat quedó afuera de esa decisión y por eso
    Rendi decía una ganancia distinta a la de la tarjeta de arriba — medido por
    Nico: la pantalla US$156 y Rendi US$461 sobre la misma cartera.

    MEDIDO en valuation.test.js sobre un lote de ALUA: el mismo costo da 0,84 al
    dólar de compra y 0,58 al de hoy. Un 45% de diferencia.

    Args:
        broker_positions: dicts con keys (asset, asset_type, is_cash, invested,
                          quantity, commissions, price_override)
        prices: dict {symbol: price_or_None}. Para holdings .BA, key = 'ASSET.BA'.
        broker_currency: 'ARS' | 'USDT' | 'USD'
        tc_blue: rate ARS/USD de FALLBACK — solo se usa como default de
            cedear_rate cuando el caller no lo pasa (legacy/tests).
        broker_name: nombre del broker — detecta el sub-broker '· USD'.
        cedear_rate: dólar-MEP — TODO el path ARS (cash + costos + holdings .BA)
            se convierte por este rate, espejo del frontend (pickFinancialRate =
            MEP para todo). Antes el cash iba al blue → snapshot de sabor mixto
            y "P&L Día" fantasma (audit variaciones H-1). Default = tc_blue.
    """
    if not cedear_rate or cedear_rate <= 0:
        cedear_rate = tc_blue
    ar_usd = _is_ar_usd_subbroker(broker_name)
    # Premium dólar-cripto para cripto de un BROKER (no exchange) — self-source del
    # rate cripto; factor a valor Y costo (P&L% invariante). Fallback 1.0.
    try:
        from main import (crypto_broker_factor as _cb_factor, _current_cripto_rate,
                          CRYPTO_SYMBOLS as _CS)
        _cripto_rate = _current_cripto_rate()
    except Exception:
        _cb_factor = lambda *a: 1.0
        _cripto_rate = None
        _CS = set()
    value = 0.0
    invested = 0.0

    def _rate_del_costo(p):
        """Espejo de `costBasisRate` (valuation.js), la regla canónica:

            (costBasis === 'purchase' && p?.tc_compra > 0) ? p.tc_compra : currentRate

        Un lote sin `tc_compra` cae al dólar de hoy, igual que allá — son las
        compras anteriores al arreglo del importador. El frontend las marca con
        un badge "TC?"; acá simplemente no se puede hacer mejor."""
        if costo == 'compra':
            try:
                tcc = float(p.get('tc_compra') or 0)
            except (TypeError, ValueError):
                tcc = 0
            if tcc > 0:
                return tcc
        return cedear_rate

    def _cost_in_usd(p):
        # Espejo de costInPesos (valuation.js): el costo del lote está en USD
        # (bono/ON/FCI-USD o CEDEAR comprado en dólar-MEP → currency='USD'). La
        # cripto se excluye (va a spot, no por el MEP).
        c = (p.get('currency') or '').upper()
        return c in ('USD', 'USDT') and (p.get('asset') or '').upper() not in _CS

    for p in broker_positions:
        comm = p.get('commissions') or 0
        real_cost = (p.get('invested') or 0) + comm
        asset_type = p.get('asset_type')
        override = p.get('price_override')

        if broker_currency == 'ARS':
            if p.get('is_cash'):
                # Cash ARS al MISMO rate que los holdings (cedear_rate = MEP cuando
                # el caller lo pasa). El frontend canónico (computeBrokerValue) divide
                # el cash por pickFinancialRate (MEP) — acá se dividía por el BLUE
                # genuino del cron → snapshot de "sabor mixto" (holdings MEP + cash
                # blue) y el live-vs-snapshot fabricaba el spread blue−MEP como
                # "P&L Día" fantasma PERMANENTE proporcional al cash, todos los días.
                # Callers sin cedear_rate: default = tc_blue → sin cambio.
                cash_ars = p.get('invested') or 0
                cash_usd = cash_ars / cedear_rate if cedear_rate > 0 else 0
                value += cash_usd
                invested += cash_usd  # cash ARS: value USD = invested USD (no FX gain)
            elif (p.get('asset') or '').upper() in _CS:
                # Cripto en broker ARS (Cocos/Balanz, no exchange): se valúa al
                # SPOT USD del activo × factor del broker (dólar-cripto→MEP,
                # misma SSoT que la rama USD). El COSTO va literal si el lote
                # está en USD (audit: caía a la rama genérica y se dividía por
                # el MEP → US$30.000 aparecían como US$20 en AUM/estrella/
                # exposure/informe); si está en pesos, ÷MEP como el resto.
                asset = (p.get('asset') or '').upper()
                ccy = (p.get('currency') or '').upper()
                # Cuenta EN PESOS: el premium sigue — el valor natural de la cripto
                # acá son pesos (spot×dólar-cripto) y pasan a USD por el MEP, igual
                # que el precio `.BA` que usa la Cartera. Mismo número, otro camino.
                cf = _cb_factor(asset, broker_name, override is not None, _cripto_rate,
                                cedear_rate, broker_currency)
                inv_usd = (real_cost if ccy in ('USD', 'USDT')
                           else (lambda rc: real_cost / rc if rc > 0 else 0)(_rate_del_costo(p))) * cf
                invested += inv_usd
                spot = override if override is not None else prices.get(asset)
                if spot is not None:
                    mkt_usd = spot * (p.get('quantity') or 0) * cf
                    trust = _trust_mkt_value(mkt_usd, inv_usd, asset_type, has_override=override is not None)
                    value += mkt_usd if trust else inv_usd
                else:
                    value += inv_usd
            elif _cost_in_usd(p):
                # Lote de COSTO EN DÓLARES en un broker ARS (bono/ON/FCI-USD, o CEDEAR
                # comprado en dólar-MEP). Costo YA en USD → NO ÷MEP; el valor va por el
                # tipo: CEDEAR/acción-AR por .BA÷MEP, FCI/US por su precio USD nativo.
                # Espejo de usdLotValue (valuation.js). Sin esto, el path ARS dividía el
                # costo USD por el MEP y el guard descartaba el precio real → colapso.
                asset = p.get('asset') or ''
                inv_usd = real_cost  # sin ÷cedear_rate: ya está en USD
                invested += inv_usd
                if asset.startswith('FCI:'):
                    sym, is_ars = asset, False          # NAV USD directo
                else:
                    sym, is_ars = simbolo_byma(asset), True  # BYMA en ARS → ÷MEP
                price = override if override is not None else prices.get(sym)
                if price is not None:
                    raw = price * (p.get('quantity') or 0)
                    mkt_usd = (raw / cedear_rate if cedear_rate > 0 else 0) if is_ars else raw
                    trust = _trust_mkt_value(mkt_usd, inv_usd, asset_type, has_override=override is not None)
                    value += mkt_usd if trust else inv_usd
                else:
                    value += inv_usd
            else:
                # Holdings (CEDEARs/acciones AR/bonos) → a USD por el dólar-MEP
                # (cedear_rate), el dólar al que realmente salís de la inversión y
                # el que muestra el broker. El blue es solo para el cash. invested y
                # value usan el MISMO rate (MEP) → sin FX-phantom. (Ver valuation.js.)
                _rc = _rate_del_costo(p)
                inv_usd = real_cost / _rc if _rc > 0 else 0
                invested += inv_usd
                # `is not None` (no `or`): un price_override=0 es válido (activo
                # marcado sin valor) y NO debe caer al precio de mercado. Mirror
                # del `??` del frontend (valuation.js:163).
                price_ars = override if override is not None else prices.get(f"{p['asset']}.BA")
                if price_ars is not None:
                    mkt_usd = (price_ars * (p.get('quantity') or 0)) / cedear_rate if cedear_rate > 0 else 0
                    trust = _trust_mkt_value(mkt_usd, inv_usd, asset_type, has_override=override is not None)
                    value += mkt_usd if trust else inv_usd
                else:
                    value += inv_usd  # sin precio: mostrar cost como value
        else:
            # USDT / USD — moneda base USD
            if p.get('is_cash'):
                v = p.get('invested') or 0
                value += v
                invested += v
            elif _cost_in_pesos(p):
                # Lote en PESOS (currency='ARS') alojado en una cuenta USD (CEDEAR /
                # acción AR cargado en dólares o mal ruteado). Port de la RAMA 2 de
                # valuation.js `valuePositionLot` (costInPesos(p) && !isAR): se valúa
                # estilo-ARS — costo Y valor a USD por el dólar-MEP (cedear_rate),
                # igual que en un broker AR.
                #
                # Sin esta rama el costo en pesos se contaba como DÓLARES (invertido
                # inflado ~MEP×) y, peor, el guard comparaba el valor en USD contra un
                # costo en PESOS: el múltiplo daba ~1/MEP, caía fuera de la banda y
                # _trust_mkt_value RECHAZABA el precio real → el snapshot persistía el
                # costo inflado como valor de mercado.
                #
                # El guard va en PESOS contra PESOS (mkt_ars vs real_cost), que es lo
                # que hace el canónico: `trustMktValue(mktArs, realCost, ...)`.
                # El backend no tiene modo 'purchase' (costBasis='today' siempre) →
                # costBasisRate(p, cedear_rate, 'today') == cedear_rate, así que el
                # invUsd y el invUsdHoy del canónico colapsan en el mismo número.
                _rc = _rate_del_costo(p)
                inv_usd = real_cost / _rc if _rc > 0 else 0
                invested += inv_usd
                # priceSymbol(asset, isARS=True, asset_type): FCI: as-is (su NAV en
                # pesos), cualquier otro → '.BA'. Coincide con position_price_key para
                # esta posición, así que lo que se PIDE es lo que se LEE.
                asset = p.get('asset') or ''
                sym = asset if asset.startswith('FCI:') else simbolo_byma(asset)
                price_ars = override if override is not None else prices.get(sym)
                mkt_ars = price_ars * (p.get('quantity') or 0) if price_ars is not None else None
                trust_ars = mkt_ars is not None and _trust_mkt_value(
                    mkt_ars, real_cost, asset_type, has_override=override is not None)
                # Sin precio confiable, valor = costo-USD → P&L exactamente 0.
                value += (mkt_ars / cedear_rate if cedear_rate > 0 else 0) if trust_ars else inv_usd
            else:
                # Premium cripto (1.0 para CEDEAR/acciones/exchange/sin-rate). Va al
                # costo Y al valor para que el P&L% no cambie.
                # Cuenta EN DÓLARES → _cb_factor devuelve 1.0: la persona puso dólares
                # y el broker le muestra dólares, no hay pesos que convertir.
                cf = _cb_factor(p['asset'], broker_name, override is not None, _cripto_rate,
                                cedear_rate, broker_currency)
                invested += real_cost * cf
                # CEDEAR (o cualquier instrumento BYMA en sub-broker '· USD'): se
                # valúa por su precio LOCAL .BA (ARS) ÷ MEP, NO por el ticker US.
                # Port de valuation.js:184-193. La cripto NUNCA entra acá (no es .BA):
                # sin el guard, una cripto en un sub-broker '· USD' se ruteaba al .BA
                # (no existe BTC.BA) y escalaba el costo pero NO el valor → P&L invertido.
                if (asset_type == 'CEDEAR' or ar_usd) and override is None \
                        and (p.get('asset') or '').upper() not in _CS \
                        and not (p.get('asset') or '').startswith('FCI:'):
                    # FCI-USD excluido: su precio es el NAV en USD (va al else, sin
                    # ÷MEP); sin esto un FCI ruteado a '· USD' se dividía por el MEP.
                    price_ars = prices.get(f"{p['asset']}.BA")
                    if price_ars is not None:
                        mkt_usd = (price_ars * (p.get('quantity') or 0)) / cedear_rate if cedear_rate > 0 else 0
                        value += mkt_usd if _trust_mkt_value(mkt_usd, real_cost, asset_type) else real_cost
                    else:
                        value += real_cost
                else:
                    price = override if override is not None else prices.get(p['asset'])
                    if price is not None:
                        mkt = price * (p.get('quantity') or 0)
                        trust = _trust_mkt_value(mkt, real_cost, asset_type, has_override=override is not None)
                        value += (mkt if trust else real_cost) * cf
                    else:
                        value += real_cost * cf

    return {'value': value, 'invested': invested}


def position_cost_usd(p: dict, broker_currency: str, tc_blue: float,
                      cedear_rate: float) -> float:
    """Cost basis en USD de UNA posición — el peso con el que entra en la
    ponderación del guard de cobertura.

    NO reimplementa la conversión: delega en `compute_broker_value_usd`, el MISMO
    motor que después escribe el snapshot, así el guard pondera exactamente el
    número que se va a registrar. Antes era una closure DUPLICADA en dos lugares
    que decidía por la moneda del BROKER (`ccy == 'ARS'` → ÷MEP) y no por la del
    LOTE, así que contradecía a la valuación en las dos ramas cruzadas del
    canónico (valuation.js `valuePositionLot`):

      · lote en PESOS en cuenta USD   → pesaba el costo en pesos como si fueran
        dólares (×MEP): la posición PEOR valuada era la que MÁS pesaba, y encima
        la cobertura daba 100 % porque el precio .BA sí estaba.
      · lote en DÓLARES en broker ARS → lo dividía por el MEP (÷MEP): la tenencia
        dólar casi no pesaba.

    `prices={}` a propósito: `invested` no lee precios en NINGUNA rama del motor
    (solo `value` los usa), así que para ponderar no hay nada que fetchear.
    """
    return compute_broker_value_usd(
        [p], {}, broker_currency, tc_blue,
        broker_name=p.get('broker') or '', cedear_rate=cedear_rate,
    )['invested']


# ─── Net deposited — Single Source of Truth ─────────────────────────────────
# Fase 3 (2026-05-30): unificar las 3 implementaciones inline del audit en
# UNA función canónica. Diferentes callers tienen necesidades distintas
# (con/sin baseline, con/sin time bound, por broker), pero la lógica vive
# en un solo lugar. Eliminamos drift por copy-paste evolution.

def compute_net_deposited_db(conn, uid: int, *,
                              as_of_date: Optional[str] = None,
                              broker_filter: str = "global",
                              include_baseline: bool = True) -> float:
    """SSoT canónica para `net_deposited`.

    Σ(deposits − withdrawals) en monthly_entries para el user, opcionalmente:
      • Limitado en tiempo: hasta `as_of_date` (formato 'YYYY-MM-DD' o
        'YYYY-MM'). Si None → todo el historial.
      • Por broker: default 'global' (cross-broker en USD). Pasar nombre
        de broker para filtrar a uno.
      • Con baseline: si True (default), agrega `capital_inicio` de la
        primera row matching como "seed state" para users con historia
        parcial importada. Si False, solo suma flows.

    Devuelve float USD (snapshots conventions: todo lo de monthly_entries
    está en USD).

    ⚠️ `broker_filter` es UN nombre, no una lista, y conviene que siga así. El
    par padre ↔ "<Padre> · USD" se suma DESDE EL CALLER, con
    `include_baseline=False`, llamando una vez por pata (ver
    `reporting.builder.fetch_cum_deposits_until` y
    `main._portfolio_snapshot_summary`). Con el baseline apagado la función es
    una SUMA pura, así que suma-de-sumas ES exactamente la query con `IN`.
    Con el baseline PRENDIDO no hay respuesta correcta para un par: el
    `ORDER BY year, month LIMIT 1` de abajo elegiría una fila arbitraria, y
    sumar per-broker daría DOS baselines (medido: 600 vs 1270 sobre el mismo
    fixture, y los dos números están mal). "La baseline del par" no es ni la
    suma ni una de las dos: es el capital del par en su PRIMER mes, que habría
    que agregar por mes ANTES de elegir el primero. Ningún caller no-global
    pide baseline hoy; si algún día hiciera falta, es eso lo que hay que
    escribir — no un `IN` en el where.
    """
    where = "user_id = ? AND broker = ?"
    args = [uid, broker_filter]

    if as_of_date:
        y, m = (int(x) for x in as_of_date[:7].split("-"))
        where += " AND (year < ? OR (year = ? AND month <= ?))"
        args.extend([y, y, m])

    flows_row = conn.execute(
        f"SELECT COALESCE(SUM(deposits) - SUM(withdrawals), 0) AS net "
        f"FROM monthly_entries WHERE {where}",
        tuple(args),
    ).fetchone()
    flows = float(flows_row["net"] or 0)

    if not include_baseline:
        return flows

    baseline_row = conn.execute(
        f"SELECT capital_inicio FROM monthly_entries WHERE {where} "
        f"ORDER BY year, month LIMIT 1",
        tuple(args),
    ).fetchone()
    baseline = float(baseline_row["capital_inicio"] or 0) if baseline_row else 0.0
    return baseline + flows


def compute_net_deposited(monthly_entries: list) -> float:
    """Variante in-memory de la SSoT — para callers que ya tienen los rows
    fetcheados y no quieren hacer otra query. Mismo comportamiento que
    `compute_net_deposited_db(include_baseline=True, broker_filter='global')`.

    Útil específicamente en `take_snapshot_for_user` que ya tiene el SELECT
    completo de monthly hecho para iterar valuations.
    """
    globals_entries = [m for m in monthly_entries if m['broker'] == 'global']
    if not globals_entries:
        return 0.0
    globals_sorted = sorted(globals_entries, key=lambda m: (m['year'], m['month']))
    baseline = globals_sorted[0].get('capital_inicio') or 0
    flows = sum((m.get('deposits') or 0) - (m.get('withdrawals') or 0) for m in globals_sorted)
    return baseline + flows


# ─── Fetch de precios (extrae lógica de get_prices) ─────────────────────────

def fetch_prices_for_symbols(symbols: list, crypto_yf: dict,
                             tope: float = _yahoo.TOPE_FONDO_SEG) -> dict:
    """Bulk fetch de precios via yfinance. Devuelve {symbol: price_or_None}.
    `crypto_yf` mapea {TICKER: 'TICKER-USD'} para criptos (mismo dict que
    main.py para no duplicar).

    `tope`: lo máximo que se espera a Yahoo. El default es el de los trabajos de
    fondo (la foto diaria baja cientos de tickers y NO puede cortarse antes: un
    precio que falta deja la cuenta sin foto ese día). Quien la llama con una
    persona esperando (Mervall-E AI) pasa `_yahoo.TOPE_PANTALLA_SEG`.
    """
    if not symbols:
        return {}

    # CEDEARs que las fuentes cotizan en USD (ej. BAC): fetcheamos el subyacente
    # US y devolvemos el precio en pesos (× CCL ÷ ratio), igual que main.get_prices.
    # Es el RESPALDO: más abajo la Bolsa pisa todo '.BA' que tenga, y BAC.BA lo
    # tiene con su código ('BA.C', `codigo_en_byma`). Sin ninguno de los dos, el
    # snapshot diario guardaría el valor en USD (~9) en vez de ~20.570 ARS →
    # historia de portfolio subvaluada. Lazy import para evitar el ciclo
    # snapshots_job ↔ main.
    try:
        from main import (CEDEAR_USD_RATIOS as _CED_RATIOS, _ccl_de_las_fechas as _ccls_de,
                          _fetch_dolar as _fd, get_db as _get_db)
    except Exception:
        _CED_RATIOS, _ccls_de, _fd, _get_db = {}, None, (lambda casa: None), None
    cedear_usd = {s: s[:-3] for s in symbols
                  if s.endswith('.BA') and s[:-3] in _CED_RATIOS}
    # La fecha de cada cierre de Yahoo: con ella, el contado con liqui de SU día.
    _fecha_de = {}

    def _to_yf_us(s):
        # Acción US: yfinance cotiza las CLASES con guión ('BRK-B'). Un import US
        # (Schwab/IBKR) pudo guardar 'BRK B' (espacio) o 'BRK.B' (punto) → ninguno
        # cotiza. Normalizamos a guión, manteniendo la KEY original (sym). NO tocar
        # .BA (ARS), FCI ni cripto. El espacio además rompería el ' '.join de abajo.
        if not s or s.endswith('.BA') or s.startswith('FCI:'):
            return s
        return re.sub(r'[\s.]+', '-', s)
    sym_to_yf = {}
    for sym in symbols:
        if sym in cedear_usd:
            sym_to_yf[sym] = cedear_usd[sym]  # ticker US (ej. BAC)
        else:
            sym_to_yf[sym] = crypto_yf.get(sym) or _to_yf_us(sym)
    yf_tickers = list(set(sym_to_yf.values()))
    result = {sym: None for sym in symbols}

    # FCI: se precian por su NAV (tabla fci_prices, refrescada 1x/día por cron), NO por
    # yfinance. Mismo criterio que main.get_prices. Sin esto un FCI quedaba None → al
    # costo en el snapshot, divergiendo de la cartera en vivo (que sí toma el NAV).
    _fci_syms = [s for s in symbols if s.startswith('FCI:')]
    if _fci_syms:
        try:
            from pricing import fci as _fci_mod
            from main import get_db as _get_db
            _fci_conn = _get_db()
            try:
                for _s, _px in (_fci_mod.get_prices_for(_fci_conn, _fci_syms) or {}).items():
                    if _px is not None:
                        result[_s] = _px
            finally:
                _fci_conn.close()
        except Exception as _ex:
            log.warning("snapshot FCI price resolve falló: %s", _ex)

    if not yf_tickers:
        return result

    try:
        # La misma descarga y la misma lectura que /api/prices (`pricing/yahoo.py`):
        # sin el diccionario compartido de yf.download, y el último cierre VÁLIDO de
        # cada ticker — no la última fila de la tabla, que con una cripto en el
        # pedido es la de hoy y deja a todas las acciones sin precio.
        data = _yahoo.descargar(yf_tickers, period="1mo", auto_adjust=True,
                                tope=tope, que="fetch_prices_for_symbols")
        cierres = _yahoo.ultimos_cierres(data, yf_tickers)
        for sym, yf_t in sym_to_yf.items():
            if yf_t in cierres:
                result[sym], _fecha_de[sym] = cierres[yf_t]
    except Exception as e:
        log.warning(f"descarga de Yahoo falló para el lote: {e}")

    # CEDEARs USD-cotizados: el precio fetcheado es el del subyacente US (USD) →
    # a pesos (× CCL ÷ ratio, `tecnico.a_la_moneda`: LA cuenta del gráfico en
    # pesos y de /api/prices), con el contado con liqui de la fecha de ese cierre
    # (`main._ccl_de_las_fechas`, la regla de /api/prices: el de hoy, el de ahora;
    # el de un día anterior, el de su día). Si no hay ninguno (el cron con el caché
    # frío y nada guardado), dolarapi directo. Sin CCL los dejamos en None (no
    # persistimos el valor en USD roto; el chequeo de cobertura del snapshot decide
    # qué hacer). La base, después de Yahoo y cerrada antes de salir otra vez.
    if cedear_usd:
        import tecnico as _tec
        _ccls = {}
        if _ccls_de and _get_db:
            try:
                _c = _get_db()
                try:
                    _ccls = _ccls_de(_c, [_fecha_de.get(s) for s in cedear_usd])
                finally:
                    _c.close()
            except Exception as e:
                # Sin la base, dolarapi directo (abajo): un error acá no deja la
                # foto de todos sin precios.
                log.warning(f"contado con liqui de los CEDEAR en dólares para la foto: {e}")
                _ccls = {}
        _directo = None
        for _csym, _base in cedear_usd.items():
            if result.get(_csym) is not None:
                _ccl = _ccls.get(_fecha_de.get(_csym))
                if not _ccl:
                    if _directo is None:
                        _d = _fd("contadoconliqui")  # cron sin caché de dólar → fetch directo
                        # Con la regla de la Cartera y del gráfico (`dolar_de_la_cache`).
                        _directo = _tec.dolar_de_la_cache({"ccl": _d}, "ccl") or 0
                    _ccl = _directo
                _r = _CED_RATIOS.get(_base) or 1
                result[_csym] = (round(_tec.a_la_moneda(result[_csym], _ccl, "multiplicar", _r), 4)
                                 if (_ccl and _ccl > 0) else None)

    # Bonos/ONs AR: data912 cotiza per-100 y el sistema usa per-1 (÷100). yfinance da
    # el '.BA' per-100 SIN dividir → el snapshot inflaba los bonos ×100 (chart "Hoy"
    # 3× la cartera real). Igual que /api/prices, resolvemos los bonos por
    # _resolve_ar_bond_price (universo data912, per-1) y pisamos lo de yfinance. Para
    # no-bonos (CEDEAR/acción) devuelve None → se mantiene el precio de yfinance.
    try:
        from main import _resolve_ar_bond_price as _rbp
        for s in symbols:
            bp = _rbp(s)
            if bp is not None:
                result[s] = bp
    except Exception:
        pass

    # CEDEARs y acciones AR: data912 (BYMA) PRIMARIO, igual que /api/prices. yfinance
    # no es confiable para .BA — devuelve la barra del día en NaN, o el ticker MUERTO
    # y congelado (DISN.BA clavado en 10.416 con volumen 0, cuando BYMA marca 13.840).
    # Como devuelve UN número, no queda en None y el snapshot nocturno —el que alimenta
    # la curva de evolución y el CAGR— valuaba a ese precio viejo, en silencio, y la
    # curva divergía del total live. Ahora data912 PISA lo de yfinance para .BA (lo
    # que no cubre queda en yfinance), y también el estimado de BAC: su CEDEAR en
    # pesos de la Bolsa ('BA.C') es el precio de verdad. Se cuenta aparte lo que
    # estaba SÓLO en yfinance (None) para la señal diaria.
    _sin_precio_yf = [s for s in symbols if result.get(s) is None]
    _rescatados = 0
    try:
        from main import _resolve_ar_equity_price as _rep
        for s in symbols:
            ep = _rep(s)
            if ep is not None:
                if result.get(s) is None:
                    _rescatados += 1
                result[s] = ep
    except Exception:
        pass

    # SEÑAL DIARIA: cuántos símbolos no pudo dar yfinance y cuántos rescató BYMA.
    # Es el aviso que faltaba — el guard de cobertura de más abajo sólo mira si
    # FALTA el precio, y un precio VIEJO lo pasa limpito porque existe. Que quede
    # en el log del job significa enterarnos nosotros y no por un usuario
    # comparando contra su broker.
    if _sin_precio_yf:
        log.warning(
            "precios: %d/%d símbolos sin dato de yfinance (%s%s) — BYMA rescató %d",
            len(_sin_precio_yf), len(symbols),
            ", ".join(_sin_precio_yf[:8]),
            "…" if len(_sin_precio_yf) > 8 else "",
            _rescatados,
        )

    return result


# ─── Último precio conocido (fallback en vez de cost basis) ─────────────────
# Cuando yfinance no devuelve precio, en vez de valuar una posición a su costo
# (lo que inventa un salto fantasma en la variación diaria), la dejamos al
# último precio real que vimos. Persistido en asset_last_price (key = símbolo
# tal como se valúa: 'AAPL', 'GGAL.BA', 'BTC'). Best-effort: si la tabla no
# existe (migration pendiente) no rompe nada.

def completar_precios(conn, symbols, cache: dict, crypto_yf: dict) -> dict:
    """Baja de una sola vez las cotizaciones de `symbols` que todavía no están en
    `cache`, las suma y las guarda como último precio conocido. Devuelve `cache`.

    Es lo que hace una corrida que valúa MUCHAS carteras con precios frescos —el
    mail de cierre del asesor (`advisor_brief.live_book_values`) y el resumen de
    la cartera de cada inversor (`resumen_cartera`)—: si 40 personas tienen
    GGAL, se pregunta una vez. Las dos usan el mismo `cache` en la misma vuelta.

    Sólo entran los precios REALES: cachear un None propagaba el hueco a todas
    las carteras que vienen después en la corrida (audit del brief)."""
    # Dos pasadas, como la foto nocturna (`take_snapshot_for_user`): Yahoo en
    # tanda a veces devuelve None para algunos y la segunda los completa. Acá y
    # no en cada cartera: quien valúa después con este `cache` no vuelve a
    # pedir (`compute_live_portfolio_value(pedir_faltantes=False)`), así un
    # símbolo que Yahoo no da se pide dos veces en la corrida, no dos por persona.
    for _pasada in range(2):
        missing = sorted({s for s in (symbols or []) if s not in cache})
        if not missing:
            break
        try:
            fresh = fetch_prices_for_symbols(missing, crypto_yf) or {}
            got = {k: v for k, v in fresh.items() if v is not None}
            if got:
                persist_last_prices(conn, got)   # beneficia al resto de la app
            cache.update(got)
        except Exception as ex:
            log.warning("completar_precios: la bajada de precios falló: %s", ex)
    return cache


def persist_last_prices(conn, prices: dict) -> None:
    """UPSERT de los precios reales (no-None) en asset_last_price."""
    rows = []
    for sym, p in (prices or {}).items():
        try:
            if p is not None and float(p) > 0:
                rows.append((sym, float(p)))
        except (TypeError, ValueError):
            continue
    if not rows:
        return
    now = datetime.utcnow().isoformat()
    try:
        conn.executemany(
            """INSERT INTO asset_last_price (symbol, price, updated_at)
               VALUES (?, ?, ?)
               ON CONFLICT(symbol) DO UPDATE SET
                 price = excluded.price, updated_at = excluded.updated_at""",
            [(s, p, now) for s, p in rows],
        )
    except ERR_OPERACIONAL as e:
        log.warning(f"persist_last_prices falló (migration pendiente?): {e}")


# ─── Frescura del último precio conocido (F4 · guard C7) ───────────────────
#
# MOSTRAR y ANOTAR no son lo mismo, y este archivo hace las dos cosas.
#
#   · MOSTRAR (Dashboard, libro del asesor, buffer de `get_prices`): un precio
#     viejo es mejor que un agujero. Sin él la posición cae a su COSTO y el
#     total pega un salto fantasma. Acá NO se filtra por edad: es la decisión
#     que `register_trade` ya dejaba por escrito ("para valuar la cartera está
#     bien").
#   · ANOTAR (la foto diaria que queda en la historia y define el AUM del
#     asesor y la punta del gráfico): una foto es una MEDICIÓN. Escribir "el
#     9/9 tu cartera valía X" con el precio de hace dos meses no es medir de
#     menos, es inventar una medición. Acá SÍ se filtra.
#
# El límite es el mismo que `_register_trade_market_price` en main.py ya había
# elegido para no escribir el costo de un lote con un precio rancio. Vivía
# hardcodeado allá; ahora vive acá y allá lo importa — un solo número, un solo
# lugar (mismo criterio que `fechas.py` con el calendario).
#
# Sin este filtro, el relleno de abajo le TAPABA LOS OJOS al guard de cobertura
# del 95 %: completaba los faltantes con precios de junio, el guard veía 100 %
# de cobertura y escribía la foto igual. El guard ya decía, textual, "preferimos
# NO escribir ese día antes que escribir un dato corrupto"; simplemente nunca
# llegaba a enterarse de que faltaban precios.
MAX_PRICE_AGE_HOURS = 48


def corte_frescura(target_date: str = None) -> str:
    """El día más viejo del que puede venir un precio para que la foto fechada
    `target_date` ('YYYY-MM-DD'; None = hoy) lo cuente como fresco.

    ⚠️ La edad se mide contra la fecha de la FOTO, no contra el reloj de pared.
    Escribir la foto del 2 de junio con el precio del 1 de junio es correcto:
    tiene un día. Medirlo contra "ahora" haría imposible reconstruir una foto
    vieja y rompería cualquier backfill — el precio de aquel día siempre va a
    estar "viejo" visto desde hoy. (Este párrafo lo escribió un test que ya
    estaba y que tenía razón: `test_uses_last_known_price_not_cost`.)

    Devuelve un DÍA, no un instante, y a propósito: `updated_at` a veces trae
    hora y a veces no, y contra un día suelto la comparación de texto ISO sale
    bien en los dos casos ('2026-06-01T10:00' > '2026-06-01' > '2026-05-31T23:00').
    Contra un instante, un `updated_at` sin hora quedaba afuera por el formato y
    no por la edad.
    """
    # `date.fromisoformat` en 3.9 es estricto: '2026-06-02T00:00' o '2026-6-2'
    # lanzan ValueError. Hoy los dos callers de producción pasan `hoy_art()` o
    # nada, así que no puede pasar — pero esto corre DENTRO del job que escribe
    # la foto de todos los usuarios, y una fecha rara no puede ser la razón por
    # la que un día no se mide. Ante la duda se usa hoy, que es lo que hacía
    # antes de que esta función existiera.
    dia = None
    if target_date:
        try:
            dia = date_cls.fromisoformat(str(target_date)[:10])
        except ValueError:
            log.warning("corte_frescura: target_date ilegible (%r) — uso hoy", target_date)
    if dia is None:
        dia = hoy_art_date()
    # ⚠️ En DÍAS ENTEROS y redondeando PARA ARRIBA. `timedelta(days=0.5)` sobre
    # un `date` se trunca a 0 y el corte queda igual que con 24 h; peor, con un
    # límite menor a 24 h la resta daba NEGATIVA y el corte quedaba en el
    # FUTURO, o sea rechazando TODOS los precios y dejando de escribir la foto
    # de todo el mundo. El límite se expresa en horas porque `register_trade`
    # lo usa con esa precisión; acá se convierte a días y nunca baja de 0.
    dias_atras = max(0, math.ceil(MAX_PRICE_AGE_HOURS / 24.0) - 1)
    return (dia - timedelta(days=dias_atras)).isoformat()


def read_last_prices(conn, symbols: list, *, fresh_since: str = None) -> dict:
    """Devuelve {symbol: price} para los símbolos con último precio guardado.

    `fresh_since=None` (default) = sin límite de edad: el comportamiento de
    siempre, el que usan las superficies que MUESTRAN. Con una fecha
    'YYYY-MM-DD' (la que devuelve `corte_frescura`), descarta los símbolos cuyo
    `updated_at` sea anterior — para los caminos que ESCRIBEN historia. La
    comparación es de texto ISO contra un día suelto, que es lo que hace que
    funcione con `updated_at` con hora y sin hora. Ver el bloque de arriba.
    """
    syms = [s for s in (symbols or []) if s]
    if not syms:
        return {}
    try:
        placeholders = ",".join("?" * len(syms))
        sql = f"SELECT symbol, price FROM asset_last_price WHERE symbol IN ({placeholders})"
        params = list(syms)
        if fresh_since:
            # `updated_at` es NOT NULL en el esquema, así que no hay fila sin
            # edad que haya que decidir qué hacer con ella.
            sql += " AND updated_at >= ?"
            params.append(fresh_since)
        rows = conn.execute(sql, tuple(params)).fetchall()
        return {r[0]: r[1] for r in rows}
    except ERR_OPERACIONAL:
        return {}


def apply_last_known_prices(conn, prices: dict, *, fresh_since: str = None) -> dict:
    """(1) Persiste los precios reales (no-None) de `prices` como último conocido.
    (2) Completa los símbolos en None con su último precio conocido guardado.
    Muta y devuelve `prices`. Reemplaza el fallback a cost basis: sin precio hoy
    → la posición queda al último valor real visto (no a lo que se pagó).

    `fresh_since` se pasa tal cual a `read_last_prices`: None = rellenar con
    cualquier edad (mostrar), un timestamp = sólo con precios frescos (anotar).
    Lo que queda en None después de esto lo cuenta el guard de cobertura del
    caller, que es quien decide si vale la pena escribir el día.
    """
    if not prices:
        return prices
    persist_last_prices(conn, {s: p for s, p in prices.items() if p is not None})
    missing = [s for s, p in prices.items() if p is None]
    if missing:
        for s, p in read_last_prices(conn, missing, fresh_since=fresh_since).items():
            if p is not None:
                prices[s] = p
    return prices


# ─── Snapshot por usuario ───────────────────────────────────────────────────

def _falta_estructural(asset_type, base_sym, universo_bonos):
    """¿Este papel sin precio está MUERTO, o sólo no lo conseguimos hoy?

    La diferencia importa porque el guard de cobertura de más abajo fue escrito
    para una falla PASAJERA ("hoy la fuente se cayó, mañana reintento") y con esa
    premisa no escribir es lo correcto. Pero un bono vencido no vuelve: para esas
    cuentas el guard no espera, bloquea para siempre. Medido el 2026-09-15: 112
    cuentas sin foto, ~16 % del padrón, varias por papeles muertos (TZX26 venció
    el 30/6, TZXD5 en dic 2025, T13F6, TTM26, TTJ26).

    ⚠️ NO ALCANZA CON QUE EL PRECIO SEA VIEJO. Ese fue el primer intento y un test
    del repo lo refutó con razón (`TestPrecioViejoNoEntraALaHistoria`): AAPL con
    el último precio de hace tres meses y yfinance caído daría "estructural", y
    AAPL no está muerta — lo que falló es la fuente. Deducir "muerto" de "viejo"
    es falso para cualquier papel líquido durante una caída.

    Así que la muerte se PRUEBA, con tres condiciones y un veto:

      1. Es renta fija. Una acción sin precio es la fuente caída, no el papel.
      2. La fuente de bonos CONTESTÓ (universo no vacío). Si no contestó, no se
         puede afirmar nada de nadie.
      3. Y aun así no lo lista. La fuente publica el universo que se opera: un
         papel vivo está ahí. Si la fuente está sana y el papel no aparece, no se
         opera más.

      · VETO: si el vencimiento se puede decodificar del ticker y todavía no
        pasó, NO es estructural — es una letra viva que hoy no conseguimos. El
        decodificador es el que ya usa el importador para cerrar letras vencidas
        (`importing/maturity.letra_maturity`), así que la convención vive en un
        solo lugar.
    """
    tipo = (asset_type or '').upper()

    # ── UN FONDO QUE NO SE PUDO MAPEAR NO PUEDE MATAR LA FOTO DE LA CUENTA ────
    #
    # Acá no hay nada que deducir: el importador YA declaró que es un fondo
    # (`asset_type='FUND'`), y el símbolo con el que se está pidiendo el precio
    # no es el del catálogo (`FCI:<slug>`) sino el ticker crudo del broker, que
    # termina pidiéndose como si fuera una acción de BYMA — `COCOSPPA.BA`. Eso no
    # lo cotiza nadie, hoy ni nunca.
    #
    # DE DÓNDE VIENE. Cuando el mapa curado no reconoce un fondo, el normalizer
    # lo deja crudo a propósito, y su test lo explica: "Fondos no confirmados
    # (COCOSPPA, BAHUSDA, ALRTAFA) quedan crudos = al costo (sin regresión)". La
    # decisión es razonable PARA ESA POSICIÓN. Lo que no se midió es el eslabón
    # de al lado: sin precio, la cuenta entera cae abajo del 95 % de cobertura y
    # el cron deja de escribirle la foto. Medido el 2026-09-15: COCOSPPA sola
    # bloquea 61 cuentas, y los que siguen en el ranking —BCMMA 19, BMMA 12,
    # IOLDOLD 12, IOLCAMA 10, INSTITUA 10…— son todos fondos. "Sin regresión"
    # era cierto para el número de esa posición y falso para el historial
    # completo de esas personas.
    #
    # Un fondo del catálogo al que hoy le falta el VCP NO entra acá: ése sí es
    # transitorio (la fuente publica 185 y hoy faltaron 17), y el guard tiene que
    # seguir frenando.
    if tipo == 'FUND' and not str(base_sym or '').upper().startswith('FCI:'):
        return True

    if tipo not in _FIXED_INCOME_TYPES:
        return False
    if not universo_bonos:
        return False
    # ⚠️ LAS DOS CLAVES. Un bono en un broker ARS se pide como '<TICKER>.BA' y la
    # fuente lo lista como '<TICKER>'; en un broker en dólares se pide pelado y la
    # fuente lo lista como '<TICKER>D' (la pata MEP). Mirando una sola, un bono
    # VIVO de una cuenta en dólares no aparecía en el universo y se marcaba como
    # muerto — lo cazó el test al primer intento.
    if base_sym in universo_bonos or (base_sym + 'D') in universo_bonos:
        return False
    try:
        from importing.maturity import letra_maturity
        vence = letra_maturity(base_sym)
        if vence and vence >= hoy_art():
            return False
    except Exception:
        pass
    return True


def cuenta_con_cartera(conn, uid: int, *, con_posiciones: bool = True) -> bool:
    """¿Hay algo que fotografiar? La regla de `take_snapshot_for_user` para no
    escribir una foto: sin brokers o sin posiciones, no hay.

    `con_posiciones=False` es la del POST /api/snapshots del navegador: allá se
    fotografían también las cuentas cargadas a mano por mes, que no tienen
    posiciones; lo que no puede pasar es fotografiar una cuenta sin brokers
    (vaciada con «Empezar de cero», con la pestaña vieja abierta en otro lado)."""
    if conn.execute("SELECT 1 FROM brokers WHERE user_id=? LIMIT 1", (uid,)).fetchone() is None:
        return False
    return (not con_posiciones
            or conn.execute("SELECT 1 FROM positions WHERE user_id=? LIMIT 1", (uid,)).fetchone() is not None)


def take_snapshot_for_user(
    conn: sqlite3.Connection,
    uid: int,
    tc_blue: float,
    crypto_yf: dict,
    target_date: Optional[str] = None,
    tc_mep: Optional[float] = None,
    tomar_turno=None,
) -> dict:
    """Computa y persiste el snapshot del portfolio del usuario `uid` para
    la fecha `target_date` (default: hoy ART). Idempotente vía UPSERT.

    CONVENCIÓN DE VALUACIÓN: TODO al dólar-MEP (holdings .BA, cash ARS y costos),
    espejo del frontend (pickFinancialRate) y del POST /snapshots del Dashboard —
    una sola convención para los dos writers de la serie. El blue genuino
    (tc_blue) queda SOLO para el stamp display fx_to_usd_blue (curva en ARS) y
    como último fallback de rate.

    Args:
        tc_mep: dólar-MEP resuelto por el JOB (fetch directo, cache-frío-proof).
            Si viene None (callers legacy), cae a _user_tc_cedear (caché → config
            → tc_blue), el comportamiento previo.

    Devuelve dict con resultado: {ok, total_value, total_invested,
    net_deposited, symbols_fetched, errors}.
    """
    if target_date is None:
        # Día ART, igual que el runner. Los dos caminos usan el MISMO helper a
        # propósito: cuando esto era una copia a mano, el runner se desalineó y
        # nadie se enteró durante meses (audit F3).
        target_date = hoy_art()

    # 1. Cargar brokers, positions y monthly del user
    brokers = [dict(r) for r in conn.execute(
        "SELECT id, name, currency, parent_broker_id FROM brokers WHERE user_id=?", (uid,)
    ).fetchall()]
    positions = [dict(r) for r in conn.execute(
        "SELECT broker, asset, asset_type, is_cash, invested, quantity, commissions, price_override, currency "
        "FROM positions WHERE user_id=?",
        (uid,)
    ).fetchall()]
    monthly = [dict(r) for r in conn.execute(
        "SELECT broker, year, month, capital_inicio, deposits, withdrawals "
        "FROM monthly_entries WHERE user_id=?",
        (uid,)
    ).fetchall()]

    if not brokers or not positions:
        log.info(f"user={uid}: sin brokers/positions, skipping snapshot")
        return {'ok': False, 'reason': 'no_data', 'total_value': 0,
                'total_invested': 0, 'net_deposited': 0, 'symbols_fetched': 0}

    # 2. Determinar símbolos a fetchear. build_price_symbols pide '.BA' para
    # CEDEARs / instrumentos en sub-brokers '· USD' (no el ticker US → C1 fix).
    all_symbols = build_price_symbols(positions, brokers)

    prices = fetch_prices_for_symbols(all_symbols, crypto_yf) if all_symbols else {}

    # 2b. Reintento de los símbolos que quedaron sin precio. yfinance es flaky
    # en batch (a veces devuelve null para algunos tickers); una segunda pasada
    # sobre los faltantes suele completar los huecos.
    missing = [s for s in all_symbols if prices.get(s) is None]
    if missing:
        retry = fetch_prices_for_symbols(missing, crypto_yf)
        for s, v in retry.items():
            if v is not None:
                prices[s] = v

    # 2b-bis. Último precio conocido: guarda los que conseguimos y completa los
    # que siguen sin precio con su último valor real (no cost basis). Así una
    # posición sin precio hoy queda "igual que ayer" en vez de saltar a su costo.
    #
    # …pero SÓLO si "ayer" es de verdad ayer. Este camino ESCRIBE la foto que
    # queda en la historia, así que el relleno se limita a precios frescos: lo
    # que siga sin precio queda en None a propósito, para que el guard de
    # cobertura de acá abajo lo VEA y decida. Antes el relleno sin límite de
    # edad tapaba el faltante y el guard escribía el día con precios de hace
    # meses creyendo que tenía el 100 %. Ver MAX_PRICE_AGE_HOURS.
    apply_last_known_prices(conn, prices, fresh_since=corte_frescura(target_date))

    # 2c. INTEGRIDAD: no persistir un snapshot subvaluado. Si después del retry
    # sigue faltando precio para una porción grande del portfolio, esas
    # posiciones caerían a cost basis (ver compute_broker_value_usd) y el total
    # quedaría falsamente bajo → rompe la variación diaria del día siguiente
    # (ganancia/pérdida fantasma). Preferimos NO escribir ese día antes que
    # escribir un dato corrupto. Cobertura ponderada por cost basis (USD): un
    # activo sin precio yfinance que sea fracción chica no bloquea; una caída
    # masiva de cobertura (yfinance caído) sí. price_override cuenta como precio.
    broker_ccy = {b['name']: b['currency'] for b in brokers}
    _ars_names, _ar_usd_names = _broker_name_sets(brokers)

    # Rate de valuación (dólar-MEP): preferimos el resuelto por el job (fetch
    # directo, inmune al caché frío — antes con caché frío caía a config.tc_mep
    # default 1415 y TODOS los holdings .BA se valuaban a un rate stale). Se
    # resuelve ACÁ (antes del guard) para que la ponderación de cobertura use el
    # MISMO rate que la valuación.
    tc_cedear = tc_mep if (tc_mep and tc_mep > 0) else _user_tc_cedear(conn, uid, tc_blue)

    def _cost_usd(p):
        # SSoT: el mismo motor que valúa. Ver position_cost_usd.
        return position_cost_usd(p, broker_ccy.get(p['broker'], 'USD'),
                                 tc_blue, tc_cedear)

    def _has_price(p):
        if p.get('price_override') is not None:
            return True
        # Mismo símbolo con el que se valúa (CEDEAR/sub-broker '· USD' → .BA):
        # si no, la cobertura miraría el ticker US que ya no fetcheamos para esos.
        return prices.get(position_price_key(p, _ars_names, _ar_usd_names)) is not None

    non_cash = [p for p in positions if not p['is_cash']]
    total_cost = sum(_cost_usd(p) for p in non_cash)
    priced_cost = sum(_cost_usd(p) for p in non_cash if _has_price(p))
    coverage = (priced_cost / total_cost) if total_cost > 0 else 1.0

    # QUÉ símbolos quedaron sin precio, y cuánto pesan.
    #
    # El job ya sabía esto y no lo decía: el guard de abajo reportaba el
    # PORCENTAJE que faltaba pero nunca QUÉ faltaba, así que desde los logs se
    # veía "112 cuentas rechazadas" sin una sola pista de por qué. Y las carteras
    # argentinas comparten los mismos papeles: es esperable que un puñado de
    # símbolos sin cotización explique a casi todas esas cuentas. Sin esta lista
    # hay que adivinar cuál; con la lista, el arreglo es de la fuente de precios
    # y sirve para todas a la vez.
    #
    # ⚠️ USA `position_price_key`, el MISMO símbolo con el que `_has_price`
    # decide. Cualquier otro (el ticker "a secas", por ejemplo) nombraría un
    # papel que no es el que falló — para un CEDEAR pagado por MEP el que se
    # busca es el `.BA`, no el de Nueva York — y mandaría a arreglar el precio
    # equivocado.
    _sin_precio = {}
    _tipo_de = {}
    for p in non_cash:
        if _has_price(p):
            continue
        sym = position_price_key(p, _ars_names, _ar_usd_names)
        _sin_precio[sym] = _sin_precio.get(sym, 0.0) + _cost_usd(p)
        _tipo_de.setdefault(sym, p.get('asset_type'))
    sin_precio = sorted(_sin_precio.items(), key=lambda kv: -kv[1])

    # ── El papel que no vuelve no puede bloquear para siempre ────────────────
    # Ver `_falta_estructural`. La cobertura que DECIDE deja afuera lo que está
    # probadamente muerto; la que se GUARDA en la fila es la real, sin excluir
    # nada, para que ningún lector se coma el número sin saber cuánto se midió.
    try:
        from main import _fetch_data912_bonds as _u_bonos
        _universo = _u_bonos() or {}
    except Exception:
        _universo = {}
    estructural = {
        sym for sym, _ in sin_precio
        if _falta_estructural(_tipo_de.get(sym), sym[:-3] if sym.endswith('.BA') else sym, _universo)
    }
    costo_estructural = sum(c for sym, c in sin_precio if sym in estructural)
    cobertura_efectiva = ((priced_cost + costo_estructural) / total_cost) if total_cost > 0 else 1.0

    MIN_COVERAGE = 0.95
    if non_cash and cobertura_efectiva < MIN_COVERAGE:
        # Un decimal, no cero: con `:.0%` una cobertura de 94,96 % se imprimía
        # como "95% < 95%" y el renglón parecía un bug del código en vez de un
        # redondeo. Seis de las 112 cuentas de la corrida del 15/09 salían así.
        _detalle = ", ".join(f"{sym} (US$ {int(costo)})" for sym, costo in sin_precio[:6])
        log.warning(
            f"user={uid}: cobertura de precios {cobertura_efectiva:.1%} < {MIN_COVERAGE:.0%} "
            f"— NO escribo snapshot {target_date} (evita dato subvaluado)"
            + (f" · sin precio: {_detalle}" if _detalle else "")
        )
        return {'ok': False, 'reason': 'low_price_coverage',
                'coverage': round(coverage, 3),
                'sin_precio': [s for s, _ in sin_precio],
                'total_value': 0, 'total_invested': 0, 'net_deposited': 0,
                'symbols_fetched': len(all_symbols)}

    # 3. Calcular total_value e invested por broker, sumar (tc_cedear ya resuelto
    # arriba, antes del guard de cobertura — mismo rate para ponderar y valuar).
    total_value = 0.0
    total_invested = 0.0
    by_asset = defaultdict(float)  # foto por activo (USD) para atribución MtM
    for b in brokers:
        bpos = [p for p in positions if p['broker'] == b['name']]
        r = compute_broker_value_usd(bpos, prices, b['currency'], tc_blue,
                                     broker_name=b['name'], cedear_rate=tc_cedear)
        total_value += r['value']
        total_invested += r['invested']
        # Valor por activo — reusa la MISMA valuación canónica, posición por
        # posición (mismo patrón que el frontend computeBrokerValue([p])).
        for p in bpos:
            if p.get('is_cash'):
                continue
            rp = compute_broker_value_usd([p], prices, b['currency'], tc_blue,
                                          broker_name=b['name'], cedear_rate=tc_cedear)
            by_asset[p['asset']] += rp['value']
    holdings = [{'asset': a, 'value_usd': round(v, 2)} for a, v in by_asset.items()]
    holdings_json = json.dumps(holdings) if holdings else None

    # 4. Calcular net_deposited desde monthly_entries
    net_deposited = compute_net_deposited(monthly)

    # 5. UPSERT en snapshots. El turno del usuario ACÁ y no antes: lo de arriba
    # salió a Yahoo, y pedirlo al principio tenía la cuenta tomada durante esa
    # espera. Es la misma ventana que tenía SQLite (lee, busca precios, escribe).
    if tomar_turno is not None:
        tomar_turno(conn, uid)
    # Y con el turno tomado, la MISMA regla del principio («sin brokers o sin
    # posiciones no hay foto»), preguntada de nuevo: lo de arriba se leyó sin el
    # turno y después se salió a la red, y en esa ventana la persona pudo vaciar
    # la cuenta («Empezar de cero», borrar su último broker). Escribir igual
    # dejaba una foto 'cron' con la cartera de ANTES que ya nadie borraba: la del
    # navegador no pisa una del cron, la reconstrucción sólo toca las suyas y el
    # cron siguiente saltea la cuenta por vacía (auditoría del 07/11, medido).
    if not cuenta_con_cartera(conn, uid):
        log.info(f"user={uid}: la cuenta se vació mientras se valuaba, no se escribe la foto")
        return {'ok': False, 'reason': 'no_data', 'total_value': 0,
                'total_invested': 0, 'net_deposited': 0, 'symbols_fetched': len(all_symbols)}
    # SQLite UPSERT syntax: INSERT...ON CONFLICT(user_id, date) DO UPDATE
    # Phase C: stampamos fx_to_usd_blue (= tc_blue del día) para que cuando
    # el user mire la curva en ARS, cada punto use SU PROPIO blue (no el de hoy).
    conn.execute("""
        -- `base`/`apto` se ESTAMPAN acá (ronda 11): el que escribe la fila es el
        -- único que conoce el contexto, y así los ~40 lectores no tienen que
        -- deducirlo cada uno a su manera. Un cierre del cron es posiciones ×
        -- precio real y es un CIERRE: base de mercado y apto para fijar picos.
        INSERT INTO snapshots (user_id, date, total_value, total_invested, net_deposited, fx_to_usd_blue, holdings_json, source, base, apto, mtm_coverage)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'cron', 'mercado', 1, ?)
        ON CONFLICT(user_id, date) DO UPDATE SET
            total_value = excluded.total_value,
            total_invested = excluded.total_invested,
            net_deposited = excluded.net_deposited,
            fx_to_usd_blue = COALESCE(excluded.fx_to_usd_blue, snapshots.fx_to_usd_blue),
            holdings_json = COALESCE(excluded.holdings_json, snapshots.holdings_json),
            -- El cron SÍ pisa una foto intradía del browser: su cierre es la
            -- medición buena del día.
            source = 'cron',
            base = 'mercado',
            apto = 1,
            mtm_coverage = excluded.mtm_coverage
    """, (uid, target_date, total_value, total_invested, net_deposited, tc_blue, holdings_json,
          round(coverage, 4)))

    # Una foto reconstruida de fin de mes que quedó ADENTRO de lo que el cron ya
    # midió (la de junio, si el cron no corrió el 30/6 y midió el 29 y hoy) deja
    # de ser un cierre: valúa otra cosa que el cron y le mete a la curva —y a los
    # bordes de mes de Reportes— dos saltos que nadie vivió (ver "LA COSTURA" en
    # twr.py). La reconstrucción de fin de mes se escribe ANTES de que exista la
    # medición que la cubre: el único que se entera a tiempo es el que mide.
    try:
        from twr import marcar_reconstrucciones_superadas
        marcar_reconstrucciones_superadas(conn, uid)
    except Exception:
        log.exception("snapshot: no se pudieron marcar las reconstrucciones superadas de %s", uid)

    return {
        'ok': True,
        'sin_precio': [s for s, _ in sin_precio],
        'estructural': sorted(estructural),
        'cobertura': round(coverage, 4),
        'total_value': round(total_value, 2),
        'total_invested': round(total_invested, 2),
        'net_deposited': round(net_deposited, 2),
        'symbols_fetched': len(all_symbols),
        'date': target_date,
    }


# Cache in-memory para live portfolio value — TTL 60s por user.
# Evita re-fetchear yfinance en cada call del endpoint /reports/period cuando
# el user navega tabs día/semana/año rápido. Key = (uid, broker).
_LIVE_VALUE_CACHE: dict = {}
_LIVE_VALUE_TTL_SEC = 60


def compute_live_portfolio_value(
    conn: sqlite3.Connection,
    uid: int,
    tc_blue: float,
    crypto_yf: dict,
    precios: Optional[dict] = None,
    tope: float = _yahoo.TOPE_PANTALLA_SEG,
    pedir_faltantes: bool = True,
    fresh_since: Optional[str] = None,
) -> Optional[float]:
    """Calcula el total_value LIVE del portfolio sumando positions × precios
    actuales — sin persistir nada. Útil cuando se necesita "valor de hoy"
    pero el snapshot del día todavía no se generó por cron.

    Cachea por 60s para evitar fetches repetidos a yfinance en navegación rápida.
    Devuelve None si no hay positions o falla el fetch de precios.

    `precios`: cotizaciones que el llamador YA bajó hace instantes (el chat las
    baja para valuar la cartera y medía después los 30 días con otra bajada
    idéntica, segundos más tarde, antes de empezar a responder). Si vienen, no
    se vuelven a pedir; las que falten se piden igual, y los guards de abajo
    —reintento, último precio conocido, cobertura— corren exactamente igual.

    `tope`: lo máximo que se espera a Yahoo entre la bajada y el reintento. Es
    el valor que ve una persona (el ✦ del inicio, Mervall-E AI): con Yahoo colgado,
    los precios que no llegaron los completa el último conocido de abajo.

    `pedir_faltantes=False` + `fresh_since`: para quien PUBLICA el valor como el
    de hoy (el resumen de la cartera de las 18:30, `resumen_cartera`). Los
    precios son sólo los de `precios` (los que esa corrida acaba de bajar, ya
    con su reintento: `completar_precios`), no se vuelve a pedir nada por esta
    cartera, y el último conocido rellena sólo con lo guardado desde
    `fresh_since`. Lo que falte lo ve el piso de cobertura y devuelve None.
    Sin esto, con Yahoo caído el último precio de AYER rellenaba todo, la
    cobertura daba 100 % y el mail decía «así cerró tu cartera hoy: +0,0 %»
    (auditoría del 2026-12-03). No usa el caché de 60 s: un valor calculado
    para la pantalla, con precios de cualquier edad, no le sirve.
    """
    import time as _time
    _plazo = _time.monotonic() + tope
    cache_key = (uid, tc_blue)
    usar_cache = fresh_since is None
    cached = _LIVE_VALUE_CACHE.get(cache_key) if usar_cache else None
    if cached is not None:
        cached_at, cached_val = cached
        if _time.time() - cached_at < _LIVE_VALUE_TTL_SEC:
            return cached_val
    brokers, positions = leer_cartera(conn, uid)
    if not brokers or not positions:
        return None

    all_symbols = build_price_symbols(positions, brokers)
    if not all_symbols:
        return None

    if precios or not pedir_faltantes:
        prices = {s: (precios or {}).get(s) for s in all_symbols}
    else:
        try:
            prices = fetch_prices_for_symbols(all_symbols, crypto_yf, tope=tope)
        except Exception as e:
            log.warning(f"compute_live_portfolio_value: fetch_prices failed: {e}")
            return None

    # AUDIT M-11 (variaciones): las MISMAS 3 defensas que el cron. Sin esto, un
    # fetch flaky de yfinance dejaba posiciones a costo EN SILENCIO y Reportes
    # mostraba una "pérdida del período" fantasma (−10% de un momento a otro),
    # cacheada 60s. (1) retry de los faltantes; (2) last-known price en vez de
    # costo; (3) guard de cobertura → None (el caller cae al snapshot).
    missing = [s for s in all_symbols if prices.get(s) is None]
    if missing and pedir_faltantes:
        try:
            retry = fetch_prices_for_symbols(missing, crypto_yf,
                                             tope=max(0.0, _plazo - _time.monotonic()))
            for s, v in retry.items():
                if v is not None:
                    prices[s] = v
        except Exception:
            pass
    # SIN límite de edad, a diferencia del cron — y la asimetría es deliberada.
    # Esto no escribe nada: es el valor VIVO que se muestra en pantalla, y ahí
    # un precio viejo es mejor que un agujero (sin él la posición cae a costo y
    # el total pega un salto que el usuario lee como pérdida). Lo que no se
    # puede es dejar que ese número se convierta en una medición guardada: de
    # eso se ocupa `take_snapshot_for_user`, que sí filtra. Ver MAX_PRICE_AGE_HOURS.
    # (Con `fresh_since`, el que publica «hoy» filtra también: ver el docstring.)
    apply_last_known_prices(conn, prices, fresh_since=fresh_since)

    tc_cedear = _user_tc_cedear(conn, uid, tc_blue)

    broker_ccy = {b['name']: b['currency'] for b in brokers}
    _ars_names, _ar_usd_names = _broker_name_sets(brokers)

    def _cost_usd(p):
        # SSoT: el mismo motor que valúa. Ver position_cost_usd.
        return position_cost_usd(p, broker_ccy.get(p['broker'], 'USD'),
                                 tc_blue, tc_cedear)

    def _has_price(p):
        if p.get('price_override') is not None:
            return True
        return prices.get(position_price_key(p, _ars_names, _ar_usd_names)) is not None

    non_cash = [p for p in positions if not p['is_cash']]
    total_cost = sum(_cost_usd(p) for p in non_cash)
    priced_cost = sum(_cost_usd(p) for p in non_cash if _has_price(p))
    coverage = (priced_cost / total_cost) if total_cost > 0 else 1.0
    if non_cash and coverage < 0.95:
        log.warning(
            f"compute_live_portfolio_value: cobertura {coverage:.0%} < 95% "
            f"(uid={uid}) — devuelvo None (el caller cae al snapshot)"
        )
        return None

    total_value = sum(v for _, v in valuar_lotes(positions, brokers, prices, tc_blue, tc_cedear))
    result = round(total_value, 2)
    if usar_cache:
        _LIVE_VALUE_CACHE[cache_key] = (_time.time(), result)
    return result


def leer_cartera(conn, uid: int) -> tuple:
    """(brokers, positions) con los que se valúa la cartera ENTERA: todas las
    filas de `positions`, efectivo incluido. El efectivo guarda el saldo en
    `invested` y la cantidad en 0 (NULL en Postgres): un filtro por cantidad lo
    deja afuera. Pasó (A0, 29/10): «tu plata» del análisis técnico pedía
    `quantity > 0` y con la mitad en efectivo decía «100 % alcista». La usan
    `compute_live_portfolio_value` y `senales_semana.cartera`."""
    brokers = [dict(r) for r in conn.execute(
        "SELECT id, name, currency, parent_broker_id FROM brokers WHERE user_id=?", (uid,)
    ).fetchall()]
    positions = [dict(r) for r in conn.execute(
        "SELECT id, broker, asset, asset_type, is_cash, invested, quantity, commissions, price_override, currency "
        "FROM positions WHERE user_id=?",
        (uid,)
    ).fetchall()]
    return brokers, positions


def valuar_lotes(positions: list, brokers: list, prices: dict, tc_blue: float,
                 tc_cedear: float) -> list:
    """[(posición, valor_usd)] de cada lote, con el motor (`compute_broker_value_usd`)
    y la moneda de su broker. Un lote de un broker que no existe (huérfano) no
    se valúa: no se sabe en qué moneda está. La suma es el valor de la cartera
    de `compute_live_portfolio_value`; lote por lote, el peso de cada activo
    (`senales_semana.cartera`)."""
    moneda = {b['name']: b['currency'] for b in brokers}
    out = []
    for p in positions:
        if p['broker'] not in moneda:
            continue
        try:
            r = compute_broker_value_usd([p], prices, moneda[p['broker']], tc_blue,
                                         broker_name=p['broker'], cedear_rate=tc_cedear)
        except Exception as e:
            log.warning(f"valuar_lotes: {p.get('asset')} de {p['broker']} falló: {e}")
            continue
        out.append((p, r['value']))
    return out


# ─── Job runner: itera todos los usuarios activos ────────────────────────────

def run_daily_snapshot(
    db_path: str,
    fetch_tc_blue,
    crypto_yf: dict,
    target_date: Optional[str] = None,
    fetch_tc_mep=None,
    abrir=None,
    tomar_turno=None,
) -> dict:
    """Función entry-point del scheduler. Itera todos los usuarios activos y
    toma snapshot para cada uno. Manejo de errores per-user — si uno falla,
    los demás siguen.

    Args:
        db_path: path al SQLite file. Sólo se usa si no viene `abrir` (los tests
            que arman su propia base SQLite).
        abrir: callable que abre la conexión de la app (`main.get_db`). Los tres
            disparadores de producción lo pasan: sin esto, en Postgres la foto se
            leía y se guardaba en el archivo SQLite congelado y la app —que lee de
            Postgres— se quedaba sin la foto de ayer, sin un error a la vista.
        tomar_turno: `main._tomar_turno_de_la_puerta`. La foto de cada usuario va
            en su propia transacción y con su turno, pedido justo antes de
            escribir (ver `take_snapshot_for_user`): en Postgres, sin él, la foto
            se metía en el medio de un import o de un borrado del mismo usuario
            (tests/test_turno_en_todas_las_puertas.py explica el porqué).
        fetch_tc_blue: callable que devuelve el blue rate actual (float) — HOY
            solo para el stamp display fx_to_usd_blue / fx_rates_daily (la
            valuación va al MEP).
        crypto_yf: dict {ticker: 'ticker-USD'} para mapping
        target_date: fecha YYYY-MM-DD (default: hoy ART — ver el bloque
            de abajo; el día argentino, no el UTC)
        fetch_tc_mep: callable que devuelve el dólar-MEP actual (float). Si se
            pasa y NO resuelve, el job ABORTA (fail-closed): sin MEP confiable,
            valuar con config stale (default 1415) corrompería TODA la serie de
            snapshots de esa corrida (~±15% fantasma). Si es None (callers
            legacy/tests), cada user cae a _user_tc_cedear como siempre.

    Returns:
        dict resumen: {users_processed, ok, failed, target_date, errors}
    """
    # ⚠️ EL DÍA ARGENTINO, NO EL UTC.
    #
    # Este job corre a las 02:59 UTC *a propósito*: eso es 23:59 en Buenos
    # Aires, o sea el cierre del día que el usuario acaba de terminar de vivir.
    # Con `utcnow()` la etiqueta decía el día SIGUIENTE, y la serie entera
    # quedaba corrida: el cierre del viernes archivado como sábado.
    #
    # No era cosmético — el desfasaje llegaba al borde de todos los períodos.
    # Medido: el reporte de septiembre arrancaba en el cierre del 30 de agosto
    # (una rueda de más adentro del mes) y el reporte anual de 2026 cerraba con
    # la rueda del 30 de diciembre, porque el cierre real del 31 quedaba
    # etiquetado 2027-01-01, fuera del período.
    #
    # La conversión existía desde 2026-05-31 en `take_snapshot_for_user`, pero
    # como este runner siempre pasa `target` no-None, esa rama nunca corrió.
    # Un fix escrito y no propagado: la causa raíz más frecuente del repo.
    target = target_date or hoy_art()
    log.info(f"Iniciando daily snapshot job para fecha={target}")

    tc_blue = None
    try:
        tc_blue = fetch_tc_blue()
    except Exception as e:
        log.error(f"Falló fetch del blue, abortando job: {e}")
        return {'ok': False, 'reason': 'blue_fetch_failed', 'error': str(e)}

    if not tc_blue or tc_blue <= 0:
        log.error(f"Blue rate inválido ({tc_blue}), abortando job")
        return {'ok': False, 'reason': 'invalid_blue', 'tc_blue': tc_blue}

    # Dólar-MEP del job (valuación). Fetch directo → inmune al caché frío del
    # server recién reiniciado (M-7 del audit: con caché frío TODOS los holdings
    # .BA se valuaban a config.tc_mep default 1415 → snapshot −15% en un día
    # plano + "P&L Día +17%" fantasma a la mañana). Fail-closed si no resuelve.
    tc_mep = None
    if fetch_tc_mep is not None:
        try:
            tc_mep = fetch_tc_mep()
        except Exception as e:
            log.error(f"Falló fetch del MEP, abortando job (fail-closed): {e}")
            return {'ok': False, 'reason': 'mep_fetch_failed', 'error': str(e)}
        if not tc_mep or tc_mep <= 0:
            log.error(f"MEP inválido ({tc_mep}), abortando job (fail-closed)")
            return {'ok': False, 'reason': 'invalid_mep', 'tc_mep': tc_mep}

    if abrir is not None:
        conn = abrir()
    else:
        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        # Mismas pragmas que el path de requests (get_db): esperar el lock (no fallar
        # al instante con "database is locked") y WAL para no bloquear lectores.
        # (Audit M-OPS2.)
        conn.execute("PRAGMA busy_timeout=5000")
        conn.execute("PRAGMA journal_mode=WAL")

    try:
        # Phase C: persist el blue de HOY en fx_rates_daily. Idempotent —
        # si ya existe, hace overwrite con el nuevo valor (presumiblemente
        # más actualizado). Si la tabla no existe (migration pendiente en
        # un deploy mid-rollout), capturamos el error y seguimos.
        try:
            conn.execute(
                """INSERT INTO fx_rates_daily (date, blue_venta, source)
                   VALUES (?, ?, 'snapshot_cron')
                   ON CONFLICT(date) DO UPDATE SET
                     blue_venta = excluded.blue_venta,
                     source = excluded.source,
                     fetched_at = datetime('now')""",
                (target, float(tc_blue)),
            )
            conn.commit()
        except ERR_OPERACIONAL as e:
            log.warning(f"fx_rates_daily insert falló (migration pendiente?): {e}")

        # Shadows del plan asesor REVOCADOS (sin vínculo activo, sin login):
        # excluirlos del cron — acumulaban un snapshot por noche para siempre
        # (audit). Fallback a la query vieja si la tabla aún no existe.
        try:
            # Punto de guardado: en Postgres esta consulta fallando (una base a
            # medio migrar, sin `managed_by` o sin `advisor_clients`) abortaba la
            # transacción, y entonces la consulta vieja de abajo —el plan B que
            # existe PARA ese caso— levantaba `InFailedSqlTransaction`, que no es
            # ERR_OPERACIONAL: se caía el cron de la noche para TODOS.
            import pgsesion as _ps
            with _ps.si_falla_se_deshace_solo_esto(conn, "listar_usuarios_del_cron"):
                user_ids = [r[0] for r in conn.execute(
                    """SELECT id FROM users u
                       WHERE NOT (u.managed_by IS NOT NULL AND u.approved = 0
                                  AND NOT EXISTS (SELECT 1 FROM advisor_clients ac
                                                  WHERE ac.client_uid = u.id
                                                    AND ac.status = 'active'))"""
                ).fetchall()]
        except ERR_OPERACIONAL:
            user_ids = [r[0] for r in conn.execute(
                "SELECT id FROM users WHERE id IS NOT NULL"
            ).fetchall()]
        log.info(f"Procesando {len(user_ids)} usuarios con blue={tc_blue}")

        ok_count = 0
        failed_count = 0
        errors = []
        # El resumen que faltaba: qué símbolos dejaron sin foto a cuánta gente.
        # Se cuenta POR CUENTA RECHAZADA, que es la pregunta que importa — un
        # símbolo sin precio en una cuenta que igual pasó el 95 % no rompió nada
        # hoy (pero se informa aparte, porque es el próximo rechazo).
        rechazadas = 0
        culpables = {}
        ok_con_hueco = 0
        # NO envolvemos todo el loop en UNA transacción: eso mantenía el lock de
        # escritura abierto a través del fetch de red de TODOS los users (minutos),
        # y cualquier write concurrente (wipe-broker, import, compra) fallaba con
        # "database is locked". Commiteamos POR-USER → el lock se toma solo para el
        # write breve de cada uno y se libera entre fetches. Bonus: un user que
        # falla no rollbackea a los demás. (Audit M-OPS1.)
        for uid in user_ids:
            try:
                result = take_snapshot_for_user(conn, uid, tc_blue, crypto_yf, target,
                                                tc_mep=tc_mep, tomar_turno=tomar_turno)
                conn.commit()
                huecos = result.get('sin_precio') or []
                if result['ok']:
                    ok_count += 1
                    if huecos:
                        ok_con_hueco += 1
                    log.info(f"user={uid}: snapshot ok — value=${result['total_value']}")
                else:
                    if result.get('reason') == 'low_price_coverage':
                        rechazadas += 1
                        for sym in huecos:
                            culpables[sym] = culpables.get(sym, 0) + 1
                    log.info(f"user={uid}: skipped ({result.get('reason')})")
            except Exception as e:
                try:
                    conn.rollback()
                except Exception:
                    pass
                failed_count += 1
                errors.append({'user_id': uid, 'error': str(e)})
                log.error(f"user={uid}: snapshot falló — {e}")

        log.info(f"Job terminado: ok={ok_count}, failed={failed_count}")

        # ⚠️ ESTE RENGLÓN ES EL QUE CONVIERTE "112 CUENTAS RECHAZADAS" EN UNA
        # LISTA DE COMPRAS. Se escribe siempre que haya alguna cuenta rechazada,
        # ordenado por a cuánta gente afecta cada símbolo: el primero de la lista
        # es el precio que más conviene arreglar. Antes esta información existía
        # dentro del job y se tiraba.
        if rechazadas:
            ranking = sorted(culpables.items(), key=lambda kv: -kv[1])
            detalle = " · ".join(f"{sym} ({n} cuentas)" for sym, n in ranking[:25])
            resto = len(ranking) - 25
            log.warning(
                f"SIN PRECIO — {rechazadas} cuentas sin foto hoy por cobertura. "
                f"Símbolos que las explican, de mayor a menor: {detalle}"
                + (f" · y {resto} símbolos más" if resto > 0 else "")
            )
        if ok_con_hueco:
            log.info(
                f"SIN PRECIO (no bloqueante) — {ok_con_hueco} cuentas guardaron "
                f"su foto igual, pero con algún símbolo sin precio adentro."
            )
        return {
            'ok': True,
            'target_date': target,
            'users_processed': len(user_ids),
            'snapshots_ok': ok_count,
            'snapshots_failed': failed_count,
            'tc_blue': tc_blue,
            'errors': errors,
        }
    finally:
        conn.close()
