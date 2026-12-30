"""wired_room の境界ポリシー。

allowlist（空間で利用できるエンティティの境界）と、ドメイン別アクション表。
クライアントから任意の HA サービス名は受け付けない。アクション名から
サービスへの対応はここで固定し、パラメータは範囲検証してから渡す。
"""
import math
import re

ALLOWED_DOMAINS = {
    "light", "switch", "cover", "media_player", "sensor", "binary_sensor",
    "climate", "fan", "vacuum", "lock", "script", "button",
    "input_boolean", "number", "select",
}

ENTITY_ID_RE = re.compile(r"^[a-z_]+\.[a-z0-9_]+$")
MAX_ALLOWLIST = 200
MAX_OBJECTS = 100
MAX_LABEL = 20
VARIANTS = {"", "star", "moon", "candy", "sleep", "fan"}
# オブジェクトの見た目（ドメインと独立に選べる。"" は自動）
ART_KINDS = {"", "star", "moon", "cover", "media", "sensor", "binary",
             "vacuum", "candy", "sleep", "lock", "fan"}
# 操作サービスが無いドメイン（mode は read 固定）
READ_ONLY_DOMAINS = {"sensor", "binary_sensor"}


class PolicyError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def _is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _num_param(params, key, lo, hi):
    v = params.get(key)
    if not _is_number(v) or not (lo <= v <= hi):
        raise PolicyError(f"parameter {key} must be a number in [{lo}, {hi}]")
    return v


# アクション名 -> (サービスドメイン, サービス名, パラメータ変換関数 or None)
# 変換関数は params を受け取り、HA サービスデータ（entity_id 以外）を返す。
def _brightness(p):
    return {"brightness_pct": int(_num_param(p, "brightness", 1, 100))}


def _position(p):
    return {"position": int(_num_param(p, "position", 0, 100))}


def _volume(p):
    return {"volume_level": _num_param(p, "volume", 0, 100) / 100.0}


def _temperature(p):
    return {"temperature": _num_param(p, "temperature", 5, 35)}


def _percentage(p):
    return {"percentage": int(_num_param(p, "percentage", 0, 100))}


def _value(p):
    return {"value": _num_param(p, "value", -1e9, 1e9)}


def _option(p):
    v = p.get("option")
    if not isinstance(v, str) or not (1 <= len(v) <= 100):
        raise PolicyError("parameter option must be a string of 1-100 chars")
    return {"option": v}


ACTIONS = {
    "light": {
        "toggle": ("light", "toggle", None),
        "turn_on": ("light", "turn_on", None),
        "turn_off": ("light", "turn_off", None),
        "set_brightness": ("light", "turn_on", _brightness),
    },
    "switch": {
        "toggle": ("switch", "toggle", None),
        "turn_on": ("switch", "turn_on", None),
        "turn_off": ("switch", "turn_off", None),
    },
    "input_boolean": {
        "toggle": ("input_boolean", "toggle", None),
        "turn_on": ("input_boolean", "turn_on", None),
        "turn_off": ("input_boolean", "turn_off", None),
    },
    "cover": {
        "open": ("cover", "open_cover", None),
        "close": ("cover", "close_cover", None),
        "set_position": ("cover", "set_cover_position", _position),
    },
    "media_player": {
        "play_pause": ("media_player", "media_play_pause", None),
        "set_volume": ("media_player", "volume_set", _volume),
    },
    "vacuum": {
        "start": ("vacuum", "start", None),
        "return": ("vacuum", "return_to_base", None),
    },
    "lock": {
        "lock": ("lock", "lock", None),
        "unlock": ("lock", "unlock", None),
    },
    "script": {
        "press": ("script", "turn_on", None),
    },
    "button": {
        "press": ("button", "press", None),
    },
    "climate": {
        "set_temperature": ("climate", "set_temperature", _temperature),
    },
    "fan": {
        "toggle": ("fan", "toggle", None),
        "set_percentage": ("fan", "set_percentage", _percentage),
    },
    "number": {
        "set_value": ("number", "set_value", _value),
    },
    "select": {
        "select_option": ("select", "select_option", _option),
    },
}


def domain_of(entity_id):
    return entity_id.split(".", 1)[0] if isinstance(entity_id, str) and "." in entity_id else ""


def validate_allowlist(entries):
    """allowlist エントリ列を検証して正規化する。lock は confirm 強制。"""
    if not isinstance(entries, list) or len(entries) > MAX_ALLOWLIST:
        raise PolicyError(f"allowlist must be a list of at most {MAX_ALLOWLIST} entries")
    seen = set()
    out = []
    for e in entries:
        if not isinstance(e, dict):
            raise PolicyError("allowlist entry must be an object")
        entity_id = e.get("entity_id")
        if not isinstance(entity_id, str) or not ENTITY_ID_RE.match(entity_id):
            raise PolicyError(f"invalid entity_id: {entity_id!r}")
        domain = domain_of(entity_id)
        if domain not in ALLOWED_DOMAINS:
            raise PolicyError(f"domain not allowed in the space: {domain}")
        if entity_id in seen:
            raise PolicyError(f"duplicate entity_id: {entity_id}")
        seen.add(entity_id)
        mode = e.get("mode", "control")
        if mode not in ("read", "control"):
            raise PolicyError("mode must be 'read' or 'control'")
        confirm = e.get("confirm", False)
        if not isinstance(confirm, bool):
            raise PolicyError("confirm must be a boolean")
        if domain == "lock":
            confirm = True
        if domain in READ_ONLY_DOMAINS:
            mode = "read"
        out.append({"entity_id": entity_id, "mode": mode, "confirm": confirm})
    return out


def validate_objects(objects, allowlist_ids):
    """配置オブジェクト列を検証する。allowlist 外のエンティティは置けない。"""
    if not isinstance(objects, list) or len(objects) > MAX_OBJECTS:
        raise PolicyError(f"objects must be a list of at most {MAX_OBJECTS} entries")
    seen = set()
    out = []
    for o in objects:
        if not isinstance(o, dict):
            raise PolicyError("object must be an object")
        entity_id = o.get("entity_id")
        if entity_id not in allowlist_ids:
            raise PolicyError(f"entity not in allowlist: {entity_id!r}", status=403)
        if entity_id in seen:
            raise PolicyError(f"duplicate object for entity: {entity_id}")
        seen.add(entity_id)
        x = _num_param(o, "x", 0, 100)
        y = _num_param(o, "y", 0, 100)
        scale = _num_param(o, "scale", 9, 32)
        skin = o.get("skin", 0)
        if not isinstance(skin, int) or isinstance(skin, bool) or not (0 <= skin <= 4):
            raise PolicyError("skin must be an integer in [0, 4]")
        label = o.get("label", "")
        if not isinstance(label, str) or len(label) > MAX_LABEL:
            raise PolicyError(f"label must be a string of at most {MAX_LABEL} chars")
        variant = o.get("variant", "")
        if variant not in VARIANTS:
            raise PolicyError(f"invalid variant: {variant!r}")
        art = o.get("art", "")
        if art not in ART_KINDS:
            raise PolicyError(f"invalid art: {art!r}")
        out.append({
            "entity_id": entity_id,
            "x": round(float(x), 1),
            "y": round(float(y), 1),
            "scale": round(float(scale), 1),
            "skin": skin,
            "label": label,
            "variant": variant,
            "art": art,
        })
    return out


def resolve_action(domain, action, params):
    """(domain, action, params) -> (service_domain, service, data)。"""
    table = ACTIONS.get(domain)
    if not table or action not in table:
        raise PolicyError(f"action not allowed: {domain}.{action}")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        raise PolicyError("params must be an object")
    svc_domain, service, convert = table[action]
    data = convert(params) if convert else {}
    return svc_domain, service, data
