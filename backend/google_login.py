"""«Continuar con Google»: verificar la credencial que manda el navegador.

El botón de Google (Google Identity Services, en pages/Login.jsx) le da al
navegador un `credential`: un JWT firmado por Google con el mail de la persona.
El navegador nos lo pasa tal cual a `/api/auth/google` (main.py) y ACÁ se decide
si es de verdad. Nada de lo que trae se cree antes de pasar por esto: el mail
de ese JWT es el que abre una cuenta o entra a una que ya existe.

Lo que se verifica, todo, y si algo falla la credencial no sirve:
  · la firma, contra las llaves públicas de Google (JWKS), que se guardan en
    memoria el tiempo que dice Google (`Cache-Control: max-age`);
  · `iss` = Google (con o sin https://, Google usa las dos);
  · `aud` = NUESTRO client ID (`GOOGLE_CLIENT_ID`). Sin esto, un JWT que Google
    le dio a OTRO sitio para la misma persona serviría para entrar acá;
  · que no esté vencido (`exp`);
  · `email_verified` verdadero: Google confirmó que el mail es de esa persona.

Sin dependencias nuevas: `python-jose[cryptography]` (ya se usa para las
sesiones) y `httpx` (ya declarado en requirements.txt).

Corre con: cd backend && python3 -m pytest tests/test_login_con_google.py
"""
import json
import logging
import re
import threading
import time
from typing import Optional

log = logging.getLogger(__name__)

JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
EMISORES = ("accounts.google.com", "https://accounts.google.com")
# Si Google no dice cuánto guardar las llaves, una hora. Las rota cada varios
# días y publica la nueva antes de usarla.
_JWKS_TTL_DEFAULT_S = 3600
# Un `kid` desconocido puede ser una llave recién rotada: se vuelve a pedir la
# lista, pero no más de una vez cada este tiempo (un JWT inventado con un kid
# raro no puede hacernos pegarle a Google en cada pedido).
_JWKS_REFRESCO_MINIMO_S = 300
# Margen para relojes desfasados entre Google y este servidor.
_MARGEN_RELOJ_S = 60

_lock = threading.Lock()
_cache = {"llaves": None, "vence": 0.0, "pedidas_en": 0.0}


class CredencialInvalida(Exception):
    """El JWT no es de Google, no es para nosotros, venció o el mail no está
    verificado. Se contesta 401 sin más detalle."""


class GoogleNoDisponible(Exception):
    """No se pudieron leer las llaves de Google (red caída, Google contestó
    mal). No es culpa de la persona: se contesta 503 y puede reintentar."""


def _max_age(cache_control: Optional[str]) -> int:
    m = re.search(r"max-age=(\d+)", cache_control or "")
    return int(m.group(1)) if m else _JWKS_TTL_DEFAULT_S


def _pedir_jwks() -> tuple:
    """Lee las llaves públicas de Google. Devuelve (lista de llaves, segundos
    que valen). Aparte para que los tests lo reemplacen sin red."""
    import httpx
    try:
        r = httpx.get(JWKS_URL, timeout=5.0)
        r.raise_for_status()
        llaves = r.json().get("keys") or []
    except Exception as ex:
        raise GoogleNoDisponible(f"no se pudieron leer las llaves de Google: {ex}") from ex
    if not isinstance(llaves, list) or not llaves:
        raise GoogleNoDisponible("Google devolvió una lista de llaves vacía")
    return llaves, _max_age(r.headers.get("cache-control"))


def _llaves(forzar: bool = False) -> list:
    ahora = time.time()
    with _lock:
        vigentes = _cache["llaves"] is not None and ahora < _cache["vence"]
        puede_refrescar = ahora - _cache["pedidas_en"] >= _JWKS_REFRESCO_MINIMO_S
        if vigentes and not (forzar and puede_refrescar):
            return _cache["llaves"]
        if forzar and not puede_refrescar and _cache["llaves"] is not None:
            return _cache["llaves"]
        try:
            llaves, ttl = _pedir_jwks()
        except GoogleNoDisponible:
            # Si había unas guardadas (vencidas), sirven mejor que nada: Google
            # avisa las rotaciones con días de anticipación.
            if _cache["llaves"] is not None:
                log.warning("JWKS de Google no disponible; uso las guardadas")
                return _cache["llaves"]
            raise
        _cache.update(llaves=llaves, vence=ahora + ttl, pedidas_en=ahora)
        return llaves


def olvidar_llaves() -> None:
    """Vacía la memoria de llaves (para los tests)."""
    with _lock:
        _cache.update(llaves=None, vence=0.0, pedidas_en=0.0)


def _llave_para(kid: Optional[str]) -> dict:
    for forzar in (False, True):
        for k in _llaves(forzar=forzar):
            if isinstance(k, dict) and k.get("kid") == kid:
                return k
    raise CredencialInvalida("la credencial está firmada con una llave que Google no publica")


def _verdadero(v) -> bool:
    # Google lo manda como booleano; tokens viejos lo mandaban como texto.
    return v is True or (isinstance(v, str) and v.strip().lower() == "true")


def verificar_credencial(credential: str, client_id: str) -> dict:
    """Verifica el `credential` de Google Identity Services.

    Devuelve {"email", "name", "sub"} con el mail en minúsculas. Levanta
    `CredencialInvalida` o `GoogleNoDisponible`."""
    from jose import jwt
    from jose.exceptions import JOSEError

    if not client_id:
        raise GoogleNoDisponible("falta GOOGLE_CLIENT_ID")
    if not isinstance(credential, str) or credential.count(".") != 2:
        raise CredencialInvalida("la credencial no tiene forma de JWT")
    try:
        cabecera = jwt.get_unverified_header(credential)
    except (JOSEError, ValueError, json.JSONDecodeError) as ex:
        raise CredencialInvalida(f"cabecera ilegible: {ex}") from ex
    if cabecera.get("alg") != "RS256":
        # Sólo RS256: es lo que firma Google. Aceptar el `alg` que diga el propio
        # token es el agujero clásico de los JWT (alg=none, o HS256 con la llave
        # pública como secreto).
        raise CredencialInvalida(f"algoritmo inesperado: {cabecera.get('alg')!r}")
    llave = _llave_para(cabecera.get("kid"))
    try:
        claims = jwt.decode(
            credential,
            llave,
            algorithms=["RS256"],
            audience=client_id,
            # El emisor se mira abajo, a mano: Google usa dos formas y no
            # dependemos de si esta versión de jose acepta una lista.
            options={"verify_iss": False, "verify_at_hash": False,
                     "leeway": _MARGEN_RELOJ_S},
        )
    except JOSEError as ex:
        raise CredencialInvalida(f"no pasó la verificación: {ex}") from ex
    except Exception as ex:  # llave rara, claims mal formados
        raise CredencialInvalida(f"no se pudo verificar: {ex}") from ex

    if claims.get("iss") not in EMISORES:
        raise CredencialInvalida(f"emisor inesperado: {claims.get('iss')!r}")
    # jose no exige que `aud` esté: si falta, no compara. Acá sí se exige.
    aud = claims.get("aud")
    auds = aud if isinstance(aud, list) else [aud]
    if client_id not in auds:
        raise CredencialInvalida("la credencial es para otra aplicación")
    if not isinstance(claims.get("exp"), (int, float)):
        raise CredencialInvalida("la credencial no dice cuándo vence")
    if not _verdadero(claims.get("email_verified")):
        raise CredencialInvalida("Google no verificó ese mail")
    email = claims.get("email")
    if not isinstance(email, str) or not email.strip():
        raise CredencialInvalida("la credencial no trae mail")
    nombre = claims.get("name") or claims.get("given_name")
    return {
        "email": email.strip().lower(),
        "name": nombre.strip() if isinstance(nombre, str) and nombre.strip() else None,
        "sub": claims.get("sub"),
    }
