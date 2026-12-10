"""Haiku 4.5 contra Haiku 5.5, lado a lado, con los prompts REALES de Rendi.

Manda los mismos 5 paquetes de ejemplo (números inventados, ningún dato de
ninguna persona) a cada modelo, por la misma función que usa producción
(`ai.llm.analyze`), y arma una página con las respuestas una al lado de la otra,
más lo que costó y lo que tardó cada una.

  · 2 análisis ✦ de pantalla (el Inicio): uno de plan Free (DESCRIBIR) y uno Pro
    (INTERPRETAR) — son dos instrucciones distintas.
  · 3 resúmenes de fundamentales: una empresa que crece mucho, una estable y
    una que pierde plata.

Con --metricas, en lugar de esos 5, las dos lecturas de Métricas («Analizar mi
cartera» del Diagnóstico y «Analizar mi perfil»). Esos paquetes los arma el MISMO
código que en producción (ai/builders/), sobre las bases de ejemplo de las pruebas;
lo que en producción sale de los precios del día va inventado y marcado.

Ojo (10/12/2026): el ✦ «Analizar» de cada pantalla ya NO usa Haiku: abre la
conversación con Mervall-E (Sonnet). Haiku lo usan sólo el resumen de la ficha de
fundamentales y las dos lecturas de Métricas. Los 2 casos del Inicio quedan como
referencia, pero no miden algo que Haiku haga hoy en vivo.

Configuraciones:
  · Haiku 4.5 tal como corre hoy (techo 2.500, sin razonamiento).
  · Haiku 5.5 tal como queda con el cambio (razonamiento "low", techo 6.000).
  · Con --tambien-medium: Haiku 5.5 en su nivel de fábrica ("medium"), para ver
    si razonar más mejora algo que valga lo que cuesta.

Cuesta centavos de dólar: 5 paquetes × 2-3 configuraciones = 10-15 llamados, la
mayoría de ellos de Haiku 5.5 a US$0,002.

Necesita ANTHROPIC_API_KEY. Si no está en el entorno, la lee de backend/.env
(de esta copia o de ~/Documents/trading). Nunca la imprime.

Uso:
  cd backend && python3 scripts/comparar_haiku.py --salida ~/Documents/rendi-archivo/haiku
  cd backend && python3 scripts/comparar_haiku.py --pedir-clave --salida ~/Documents/rendi-archivo/haiku
  cd backend && python3 scripts/comparar_haiku.py --solo-paquetes   # no llama a nadie
"""
from __future__ import annotations

import argparse
import html
import json
import os
import sys
import tempfile
import time
from datetime import date
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))
# Las instrucciones viven en ai/prompts.py, que no toca la base; igual no se
# deja que nada abra la base de desarrollo por accidente.
os.environ.setdefault("DB_PATH", tempfile.mktemp(suffix=".db"))


# ─── Los paquetes (forma idéntica a la que arman los builders; números inventados) ──

def _pantalla(hoy_usd, hoy_pct, mes_usd, mes_pct, valor_inicio):
    from ai.builders import rendimiento_pantalla as rp
    return {
        "hoy": rp.leer({"usd": hoy_usd, "pct": hoy_pct}),
        "este_mes": rp.leer({"usd": mes_usd, "pct": mes_pct, "valor_inicio": valor_inicio,
                             "dias": 10, "desde": "2026-12-01"}),
        "rango": "1M",
        "rango_rendimiento": rp.leer({"usd": mes_usd * 1.4, "pct": mes_pct * 1.4,
                                      "valor_inicio": valor_inicio, "dias": 30}),
    }


def _dashboard(value, twr30, twr_life, pantalla, best, worst, cash, n, vs_sp, vs_inf,
               sesgo, sev, frase, anomalias):
    from ai.builders import rendimiento_pantalla as rp
    return {
        "screen": "dashboard", "period": "30d",
        "portfolio": {
            "value_usd": value, "twr_30d_pct": twr30, "twr_lifetime_pct": twr_life,
            "en_pantalla": pantalla,
            "nota_rendimientos": (
                "en_pantalla son las cifras que el usuario está viendo (la card 'Hoy', "
                "'Este mes' y el chip de la curva en el rango elegido): si hablás de cuánto "
                "ganó o perdió, usá ésas. twr_30d_pct es otra medida (rendimiento por tiempo "
                "de 30 días, hasta el último cierre guardado) y es la que se compara con el "
                "S&P en benchmarks. " + rp.NOTA_PERIODO + " " + rp.NOTA_HOY),
            "best_position": best, "worst_position": worst,
            "cash_pct": cash, "positions_count": n,
        },
        "benchmarks": {"vs_sp500_30d_pp": vs_sp, "vs_inflation_ar_30d_pp": vs_inf},
        "behavioral": {"dominant_code": sesgo, "severity": sev, "one_liner": frase},
        "anomalies": anomalias,
    }


def _cat(key, label, score, metrics=None):
    return {"key": key, "label": label, "score": score, "metrics": metrics or []}


def _fund(ticker, nombre, sector, overall, etiqueta, val, crec, rent, salud, val_metric,
          metrics, upside, rec, n_an, precio, objetivo):
    return {
        "ticker": ticker, "company_name": nombre, "sector": sector, "currency": "USD",
        "overall_score": overall, "overall_label": etiqueta,
        "categories": [
            _cat("valuation", "Valuación", val, [val_metric]),
            _cat("growth", "Crecimiento", crec),
            _cat("profitability", "Rentabilidad", rent),
            _cat("health", "Salud Financiera", salud),
        ],
        "metrics": metrics,
        "opportunity": {"available": True, "kind": "analyst", "value_pct": upside,
                        "label": "Oportunidad" if upside > 15 else "Precio justo",
                        "caption": f"{upside:.0f}% de upside vs el precio objetivo de los analistas"},
        "analysts": {"available": True, "recommendation_key": rec[0], "recommendation_label": rec[1],
                     "n_analysts": n_an, "target_mean_usd": objetivo,
                     "current_price_usd": precio, "upside_pct": upside},
        "price": None,
    }


def paquetes():
    """(clave, título, tipo, tier, paquete)."""
    return [
        ("inicio_free", "Inicio · plan Free (describir)", "pantalla", "free",
         _dashboard(18450, 0.0123, 0.214, _pantalla(-85.2, -0.0046, 310.4, 0.0171, 18100),
                    {"asset": "MELI", "pnl_pct": 0.384}, {"asset": "GGAL", "pnl_pct": -0.121},
                    0.082, 7, -0.0041, 0.0094, "concentration", "medium",
                    "Una sola posición pesa más de un cuarto de la cartera.",
                    ["concentration_top1_28pct"])),
        ("inicio_pro", "Inicio · plan Pro (interpretar)", "pantalla", "pro",
         _dashboard(64200, -0.0612, 0.087, _pantalla(-412.0, -0.0064, -2950.0, -0.0439, 67150),
                    {"asset": "SPY", "pnl_pct": 0.112}, {"asset": "TSLA", "pnl_pct": -0.274},
                    0.031, 12, -0.0735, -0.0518, "overtrade", "high",
                    "Hiciste 23 operaciones en 30 días, el triple que tu promedio.",
                    ["drawdown_30d_high", "overtrade_30d"])),
        ("fund_nvda", "Fundamentales · empresa que crece mucho", "fundamentales", "pro",
         _fund("NVDA", "NVIDIA Corporation", "Technology", 85, "Excelente", 44, 100, 100, 93,
               {"name": "P/E (precio/ganancias)", "value_label": "32.88", "status": "amber",
                "reference": "vs forward 28.1"},
               {"trailing_pe": 32.88, "forward_pe": 28.1, "peg_ratio": 1.2, "dividend_yield_pct": 0.47,
                "payout_ratio_pct": 1.9, "roe_pct": 114.28, "profit_margin_pct": 62.96,
                "revenue_growth_pct": 100.04, "debt_to_equity": 0.41, "market_cap_usd": 3.2e12,
                "beta": 1.7, "week_52_high_usd": 153.0, "week_52_low_usd": 86.0},
               50.0, ("strong_buy", "Compra fuerte"), 58, 198.7, 298.0)),
        ("fund_ko", "Fundamentales · empresa estable que paga dividendos", "fundamentales", "plus",
         _fund("KO", "The Coca-Cola Company", "Consumer Defensive", 66, "Bueno", 52, 41, 88, 61,
               {"name": "P/E (precio/ganancias)", "value_label": "24.10", "status": "amber",
                "reference": "vs forward 22.3"},
               {"trailing_pe": 24.1, "forward_pe": 22.3, "peg_ratio": 3.4, "dividend_yield_pct": 2.95,
                "payout_ratio_pct": 71.0, "roe_pct": 39.5, "profit_margin_pct": 23.4,
                "revenue_growth_pct": 3.1, "debt_to_equity": 1.62, "market_cap_usd": 2.9e11,
                "beta": 0.58, "week_52_high_usd": 74.4, "week_52_low_usd": 60.6},
               8.0, ("buy", "Compra"), 24, 68.9, 74.4)),
        ("fund_pierde", "Fundamentales · empresa que pierde plata", "fundamentales", "free",
         _fund("RIVN", "Rivian Automotive, Inc.", "Consumer Cyclical", 31, "Débil", 38, 47, 5, 34,
               {"name": "P/S (precio/ventas)", "value_label": "2.60", "status": "amber",
                "reference": "sin ganancias para un P/E"},
               {"trailing_pe": None, "forward_pe": None, "peg_ratio": None, "dividend_yield_pct": None,
                "payout_ratio_pct": None, "roe_pct": -41.2, "profit_margin_pct": -78.5,
                "revenue_growth_pct": 12.6, "debt_to_equity": 0.88, "market_cap_usd": 1.3e10,
                "beta": 1.95, "week_52_high_usd": 18.9, "week_52_low_usd": 9.4},
               21.0, ("hold", "Mantener"), 27, 12.4, 15.0)),
    ]


def paquetes_metricas():
    """(clave, título, pantalla del registro, tier, paquete) de las dos lecturas de Métricas.

    El paquete lo arma el builder real sobre las bases de ejemplo de las pruebas
    (tests/test_ai_insights_summary.py y tests/test_ai_profile_crosses.py). En esas
    bases no hay precios: lo que en producción sale de ellos (ganancia sin realizar,
    caída, S&P del período, peso de cada posición) va inventado abajo, a mano."""
    sys.path.insert(0, str(BACKEND / "tests"))
    from test_ai_insights_summary import _conn as base_diagnostico
    from test_ai_profile_crosses import _conn as base_perfil, _PROFILE
    from ai.builders.insights_summary import build as armar_diagnostico
    from ai.builders.profile_summary import build as armar_perfil

    def diagnostico(hallazgos, veredictos, tenencias, n, total, exposicion, ganancia, caida, sp, inflacion):
        p = armar_diagnostico(base_diagnostico(), 1, archetype="completo", findings=hallazgos,
                              verdicts=veredictos, months_tracked=17, missing_prices=[])
        # ── inventado: en producción sale de los precios del día ──
        p["current_holdings_top"] = [
            {"ticker": t, "market_value_usd": round(total * w / 100, 2), "share_pct": w,
             "unrealized_pnl_usd": round(total * w / 100 * g / (100 + g), 2),
             "unrealized_pnl_pct": g, "broker": b, "status": "open"}
            for t, w, g, b in tenencias]
        p["context"].update(n_positions=n, total_equity_usd=total)
        p["exposure"] = exposicion
        p["unrealized_pnl_total_usd"] = ganancia
        p["drawdown"].update(caida, insufficient_data=False)
        p["drawdown"].pop("reason", None)
        p["vs_benchmarks"] = {"sp500_pct": sp, "inflation_ar_pct": inflacion}
        p["investor_profile"] = dict(_PROFILE)   # main.py lo suma si hizo el test
        return p

    def perfil(posiciones, ventas):
        ops = [(f"2026-{m:02d}-1{m % 9}", "Venta") for m in range(12 - ventas, 12)]
        ops.append(("2026-05-05", "Compra"))
        p = armar_perfil(base_perfil(positions=posiciones, operations=ops), 1)
        p["investor_profile"] = dict(_PROFILE)
        return p

    return [
        ("diag_pro", "Métricas · Analizar mi cartera · plan Pro", "insights.summary", "pro",
         diagnostico(
             [{"category": "Riesgo", "severity": "urgent", "text": "**Concentración**: NVDA es el 38 % de la cartera."},
              {"category": "Comportamiento", "severity": "warning", "text": "Vendiste INTC con ganancia y esa plata quedó en efectivo."},
              {"category": "Moneda", "severity": "info", "text": "El 20 % está en activos argentinos."}],
             [{"label": "S&P 500", "pct": -3.2, "desde": "2025-07"},
              {"label": "Inflación", "pct": 6.2, "desde": "2025-07"},
              {"label": "Dólar", "pct": 4.1, "desde": "2025-07"}],
             [("NVDA", 38.0, 42.0, "Schwab"), ("MELI", 22.0, 15.0, "Schwab"), ("GGAL", 12.0, -9.0, "Balanz")],
             7, 32500.0, {"cash_pct": 18.0, "ar_pct": 20.0, "us_pct": 62.0, "crypto_pct": 0.0}, 4850.0,
             {"medido_desde": "2025-07-01", "medido_hasta": "2026-12-09", "incluye_hoy": True,
              "current_pct": -4.2, "max_pct": -18.5, "max_date": "2025-04-08", "days_since_peak": 12},
             14.8, 27.4)),
        ("diag_free", "Métricas · Analizar mi cartera · plan Free", "insights.summary", "free",
         diagnostico(
             [{"category": "Riesgo", "severity": "urgent", "text": "**Concentración**: GGAL es el 45 % de la cartera."},
              {"category": "Moneda", "severity": "warning", "text": "El 75 % está en activos argentinos."}],
             [{"label": "Inflación", "pct": -6.4, "desde": "2025-11"},
              {"label": "Dólar", "pct": 3.0, "desde": "2025-11"},
              {"label": "S&P 500", "pct": -9.1, "desde": "2025-11"}],
             [("GGAL", 45.0, -12.0, "Balanz"), ("YPF", 30.0, 8.0, "Balanz")],
             2, 5400.0, {"cash_pct": 25.0, "ar_pct": 75.0, "us_pct": 0.0, "crypto_pct": 0.0}, -190.0,
             {"medido_desde": "2025-11-01", "medido_hasta": "2026-12-09", "incluye_hoy": True,
              "current_pct": -11.0, "max_pct": -16.0, "max_date": "2026-10-02", "days_since_peak": 69},
             12.1, 22.0)),
        ("perfil_pro", "Métricas · Analizar mi perfil · plan Pro", "profile.summary", "pro",
         perfil([("BTC", 9000, 0), ("AAPL", 6000, 0), ("ETH", 4000, 0), ("USDT", 1500, 0)], 6)),
    ]


CONFIGS = [
    # (clave, título, modelo, effort, max_tokens)
    ("h45", "Haiku 4.5 (hoy)", "claude-haiku-4-5", None, 2500),
    ("h55_low", "Haiku 5.5 · razonamiento bajo (el cambio)", "claude-haiku-5-5", "low", 6000),
]
CONFIG_MEDIUM = ("h55_med", "Haiku 5.5 · razonamiento de fábrica", "claude-haiku-5-5", "medium", 6000)


# ─── La clave ────────────────────────────────────────────────────────────────

def _cargar_clave():
    if os.environ.get("ANTHROPIC_API_KEY", "").strip():
        return "entorno"
    for env in (BACKEND / ".env", Path.home() / "Documents/trading/backend/.env"):
        if env.exists():
            for linea in env.read_text().splitlines():
                if linea.startswith("ANTHROPIC_API_KEY="):
                    os.environ["ANTHROPIC_API_KEY"] = linea.split("=", 1)[1].strip().strip("'\"")
                    return str(env)
    return None


def _probar_clave():
    """Consulta gratis (no gasta tokens): ¿la clave anda y ve los dos modelos?"""
    import anthropic
    c = anthropic.Anthropic()
    for m in ("claude-haiku-4-5", "claude-haiku-5-5"):
        try:
            c.models.retrieve(m)
        except anthropic.AuthenticationError:
            sys.exit("✋ La clave de Anthropic da 401 (vencida o inválida). No se gastó nada.")
        except anthropic.NotFoundError:
            sys.exit(f"✋ La clave anda pero no ve el modelo {m}. No se gastó nada.")


# ─── Correr ──────────────────────────────────────────────────────────────────

def correr(configs, casos):
    from ai import llm
    from ai.prompts import render_dashboard_prompt, render_fundamentals_prompt, is_descriptive_tier
    from ai.registry import REGISTRY
    from ai.schema import AnalysisResult
    # El formato de salida del resumen vive en main.py; se usa ése y no una
    # copia (DB_PATH ya apunta a una base temporal: el import no toca datos).
    from main import FundamentalsAISummary

    filas = []
    for clave, titulo, tipo, tier, paquete in casos:
        if tipo == "pantalla":
            sistema, salida = render_dashboard_prompt(tier=tier), AnalysisResult
        elif tipo == "fundamentales":
            sistema, salida = render_fundamentals_prompt(tier=tier), FundamentalsAISummary
        else:   # una pantalla del registro, igual que /api/ai/analyze
            sistema, salida = REGISTRY[tipo][1](tier=tier), AnalysisResult
        fila = {"clave": clave, "titulo": titulo, "tier": tier, "paquete": paquete, "resultados": {}}
        for ck, ctitulo, modelo, effort, techo in configs:
            print(f"  {titulo} → {ctitulo} …", flush=True)
            t0 = time.monotonic()
            try:
                r = llm.analyze(system_prompt=sistema, packet=paquete, output_model=salida,
                                model=modelo, effort=effort, max_tokens=techo,
                                descriptive=is_descriptive_tier(tier))
                fila["resultados"][ck] = {
                    "ok": True, "segundos": round(time.monotonic() - t0, 1),
                    "salida": r.output.model_dump(),
                    "entrada": r.input_tokens, "salida_tokens": r.output_tokens,
                    "cache_escrita": r.cache_creation_input_tokens,
                    "cache_leida": r.cache_read_input_tokens,
                    "usd": r.cost_usd_cents / 10_000,
                }
            except Exception as ex:
                fila["resultados"][ck] = {"ok": False, "segundos": round(time.monotonic() - t0, 1),
                                          "error": f"{type(ex).__name__}: {ex}"[:400]}
        filas.append(fila)
    return filas


# ─── La página ───────────────────────────────────────────────────────────────

def _txt(s):
    return html.escape(str(s))


def _respuesta(res):
    if not res.get("ok"):
        return f'<p class="err">No salió: {_txt(res["error"])}</p>'
    s = res["salida"]
    if "tldr" in s:
        partes = [f'<p class="tldr">{_txt(s["tldr"])}</p>']
        for sec in s.get("sections", []):
            partes.append(f'<h4>{_txt(sec.get("title"))}</h4><p>{_txt(sec.get("body"))}</p>')
        for f in s.get("follow_ups", []):
            partes.append(f'<p class="fu">↳ {_txt(f)}</p>')
    else:
        partes = [f'<p class="tldr">{_txt(s["intro"])}</p>', "<h4>A favor</h4><ul>"]
        partes += [f"<li>{_txt(p)}</li>" for p in s.get("pros", [])]
        partes += ["</ul><h4>En contra</h4><ul>"]
        partes += [f"<li>{_txt(c)}</li>" for c in s.get("cons", [])]
        partes.append("</ul>")
    return "".join(partes)


def _datos(res):
    if not res.get("ok"):
        return f'{res["segundos"]} s'
    return (f'US$ {res["usd"]:.4f} · {res["segundos"]} s · '
            f'{res["entrada"] + res["cache_escrita"] + res["cache_leida"]:,} tok. entrada · '
            f'{res["salida_tokens"]:,} tok. salida').replace(",", ".")


def pagina(filas, configs):
    tot = {ck: sum(f["resultados"][ck].get("usd", 0) for f in filas) for ck, *_ in configs}
    seg = {ck: sum(f["resultados"][ck]["segundos"] for f in filas) / len(filas) for ck, *_ in configs}
    fallas = {ck: sum(1 for f in filas if not f["resultados"][ck]["ok"]) for ck, *_ in configs}
    resumen = "".join(
        f"<tr><td>{_txt(t)}</td><td>US$ {tot[ck]:.4f}</td><td>US$ {tot[ck] / len(filas):.4f}</td>"
        f"<td>{seg[ck]:.1f} s</td><td>{fallas[ck]}</td></tr>"
        for ck, t, *_ in configs)
    bloques = []
    for f in filas:
        cols = "".join(
            f'<div class="col"><div class="cab">{_txt(t)}</div>'
            f'<div class="dat">{_datos(f["resultados"][ck])}</div>{_respuesta(f["resultados"][ck])}</div>'
            for ck, t, *_ in configs)
        bloques.append(
            f'<section><h2>{_txt(f["titulo"])}</h2>'
            f'<details><summary>Ver el paquete que recibió cada modelo</summary>'
            f'<pre>{_txt(json.dumps(f["paquete"], ensure_ascii=False, indent=2))}</pre></details>'
            f'<div class="fila" style="grid-template-columns:repeat({len(configs)},minmax(0,1fr))">{cols}</div>'
            f'</section>')
    return f"""<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Haiku 4.5 vs 5.5</title>
<style>
:root{{--bg:#fff;--fg:#14181f;--mut:#5b6472;--line:#e3e6eb;--card:#f6f7f9;--neg:#b42318}}
@media (prefers-color-scheme:dark){{:root{{--bg:#0e1218;--fg:#e8ebf0;--mut:#9aa3b2;--line:#252b35;--card:#151a22;--neg:#f97066}}}}
body{{background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;margin:0;padding:24px 16px;max-width:1200px;margin:auto}}
h1{{font-size:22px;margin:0 0 4px}} .sub{{color:var(--mut);margin:0 0 20px}}
table{{border-collapse:collapse;width:100%;margin-bottom:28px}} td,th{{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;font-variant-numeric:tabular-nums}}
section{{margin-bottom:36px}} h2{{font-size:17px;margin:0 0 8px}}
.fila{{display:grid;gap:12px}} @media (max-width:760px){{.fila{{grid-template-columns:1fr!important}}}}
.col{{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}}
.cab{{font-weight:600}} .dat{{color:var(--mut);font-size:13px;margin-bottom:8px;font-variant-numeric:tabular-nums}}
.tldr{{font-weight:500}} h4{{margin:10px 0 2px;font-size:14px}} .fu{{color:var(--mut)}} .err{{color:var(--neg)}}
pre{{white-space:pre-wrap;font-size:12px;background:var(--card);padding:10px;border-radius:8px;overflow-x:auto}}
details{{margin-bottom:10px;color:var(--mut)}}
</style></head><body>
<h1>Haiku 4.5 contra Haiku 5.5</h1>
<p class="sub">Mismos {len(filas)} paquetes (números inventados), mismas instrucciones que producción. Medido el {date.today().isoformat()}.</p>
<table><tr><th>Configuración</th><th>Total</th><th>Por análisis</th><th>Tarda (promedio)</th><th>Fallas</th></tr>{resumen}</table>
{''.join(bloques)}
</body></html>"""


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--salida", default=f"comparacion_haiku_{date.today().isoformat()}")
    ap.add_argument("--tambien-medium", action="store_true")
    ap.add_argument("--metricas", action="store_true",
                    help="las dos lecturas de Métricas en lugar del Inicio y fundamentales")
    ap.add_argument("--solo-paquetes", action="store_true")
    ap.add_argument("--pedir-clave", action="store_true",
                    help="pide la clave al arrancar (no se ve al pegarla y no se guarda en ningún lado)")
    a = ap.parse_args()

    casos = paquetes_metricas() if a.metricas else paquetes()
    if a.solo_paquetes:
        for clave, titulo, tipo, tier, paquete in casos:
            print(f"── {titulo} ({tipo}, plan {tier})")
            print(json.dumps(paquete, ensure_ascii=False, indent=2))
        return

    if a.pedir_clave:
        import getpass
        clave = getpass.getpass("Pegá la clave de Anthropic (no se va a ver nada al pegarla) y apretá Enter: ")
        os.environ["ANTHROPIC_API_KEY"] = clave.strip()
    origen = _cargar_clave()
    if not origen:
        sys.exit("✋ No hay ANTHROPIC_API_KEY (ni en el entorno ni en backend/.env).")
    _probar_clave()
    configs = CONFIGS + ([CONFIG_MEDIUM] if a.tambien_medium else [])
    filas = correr(configs, casos)
    out = Path(a.salida).expanduser()
    out.mkdir(parents=True, exist_ok=True)
    (out / "resultados.json").write_text(json.dumps(filas, ensure_ascii=False, indent=2))
    (out / "comparacion.html").write_text(pagina(filas, configs))
    print(f"\n✓ Listo: {out / 'comparacion.html'}")


if __name__ == "__main__":
    main()
