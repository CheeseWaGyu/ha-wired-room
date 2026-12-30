"""Home Assistant への接続。

本番: Supervisor プロキシ http://supervisor/core/api へ SUPERVISOR_TOKEN で
REST（GET /states、POST /services/{domain}/{service}）。HA トークンは
アドオンの外に出ない。

SUPERVISOR_TOKEN が無い場合（ローカル開発）は、メモリ内状態を持つ
デモ用フェイク HA で動く。アクションで状態が変化するので、ローカルで
そのまま触って確認できる。
"""
import copy
import json
import math
import os
import threading
import urllib.error
import urllib.request

# フロントへ渡してよい属性だけを通す（位置情報などの漏れを防ぐ）
ATTR_WHITELIST = {
    "friendly_name", "device_class", "unit_of_measurement",
    "brightness", "rgb_color", "color_temp_kelvin",
    "current_position", "current_tilt_position",
    "volume_level", "media_title", "media_artist", "source",
    "current_temperature", "temperature", "min_temp", "max_temp",
    "target_temp_step", "hvac_modes",
    "percentage", "percentage_step",
    "min", "max", "step", "options",
    "battery_level",
}
NUMERIC_ATTRIBUTES = {
    "brightness", "color_temp_kelvin", "current_position",
    "current_tilt_position", "volume_level", "current_temperature",
    "temperature", "min_temp", "max_temp", "target_temp_step",
    "percentage", "percentage_step", "min", "max", "step",
    "battery_level",
}


def _numeric_attribute(value):
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if not math.isfinite(number):
        return None
    return int(number) if number.is_integer() else number


class HAError(Exception):
    pass


def filter_entity(entity):
    attrs = entity.get("attributes") or {}
    entity_id = entity.get("entity_id", "")
    filtered_attrs = {}
    for key in ATTR_WHITELIST:
        if key not in attrs:
            continue
        value = attrs[key]
        if key in NUMERIC_ATTRIBUTES:
            value = _numeric_attribute(value)
            if value is None:
                continue
        filtered_attrs[key] = value
    return {
        "entity_id": entity_id,
        "state": entity.get("state", "unknown"),
        "name": attrs.get("friendly_name") or entity_id,
        "domain": entity_id.split(".", 1)[0] if "." in entity_id else "",
        "device_class": attrs.get("device_class"),
        "attributes": filtered_attrs,
    }


class RealHA:
    def __init__(self, token, base=None):
        self.token = token
        self.base = (base or os.environ.get("WIRED_HA_BASE")
                     or "http://supervisor/core/api").rstrip("/")

    def _request(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            self.base + path, data=data, method=method,
            headers={
                "Authorization": f"Bearer {self.token}",
                "Content-Type": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                raw = resp.read()
        except (urllib.error.URLError, OSError) as e:
            raise HAError(f"HA request failed: {e}") from e
        if not raw:
            return None
        try:
            return json.loads(raw)
        except ValueError as e:
            raise HAError("HA returned non-JSON response") from e

    def get_states(self):
        states = self._request("GET", "/states")
        if not isinstance(states, list):
            raise HAError("HA /states did not return a list")
        return states

    def call_service(self, domain, service, entity_id, data):
        body = {"entity_id": entity_id}
        body.update(data or {})
        return self._request("POST", f"/services/{domain}/{service}", body)


def _e(entity_id, state, name, **attrs):
    attrs["friendly_name"] = name
    return {"entity_id": entity_id, "state": state, "attributes": attrs}


class FakeHA:
    """デモ用フェイク HA。モックの仮エンティティに、境界外ドメインの
    例（person / camera / alarm_control_panel）も混ぜてある。"""

    def __init__(self):
        self._lock = threading.Lock()
        self._entities = {e["entity_id"]: e for e in [
            _e("light.star_lamp", "on", "星ランプ", brightness=178),
            _e("light.moon_lamp", "off", "月ランプ"),
            _e("cover.lace_curtain", "closed", "レースカーテン", current_position=0),
            _e("media_player.crt_tv", "playing", "ブラウン管テレビ",
               volume_level=0.46, media_title="ゆめのなかのラジオ"),
            _e("sensor.room_temperature", "21.5", "室温",
               device_class="temperature", unit_of_measurement="°C"),
            _e("sensor.room_humidity", "48", "湿度",
               device_class="humidity", unit_of_measurement="%"),
            _e("binary_sensor.presence", "on", "在室", device_class="occupancy"),
            _e("vacuum.maru_robot", "cleaning", "まるロボ", battery_level=82),
            _e("switch.candy_button", "on", "キャンディボタン"),
            _e("switch.goodnight", "off", "おやすみスイッチ"),
            _e("lock.front_door", "locked", "玄関ドア"),
            _e("climate.bedroom", "heat", "寝室エアコン",
               current_temperature=21.5, temperature=22.0,
               min_temp=16, max_temp=30, target_temp_step=0.5),
            _e("fan.circulator", "on", "サーキュレーター", percentage=40),
            _e("script.goodnight_scene", "off", "おやすみシーン"),
            _e("button.doorbell_chime", "unknown", "チャイム"),
            _e("input_boolean.guest_mode", "off", "ゲストモード"),
            _e("number.brightness_preset", "70", "明るさプリセット",
               min=1, max=100, step=1),
            _e("select.scene_mode", "cozy", "シーンモード",
               options=["cozy", "focus", "party", "sleep"]),
            # 境界に入れられないドメインの例（カタログには出るが追加不可）
            _e("person.someone", "home", "だれか"),
            _e("camera.living_room", "idle", "リビングカメラ"),
            _e("alarm_control_panel.home", "disarmed", "警備"),
        ]}

    def get_states(self):
        with self._lock:
            return copy.deepcopy(list(self._entities.values()))

    def call_service(self, domain, service, entity_id, data):
        with self._lock:
            ent = self._entities.get(entity_id)
            if ent is None:
                raise HAError(f"unknown entity: {entity_id}")
            attrs = ent["attributes"]
            data = data or {}
            if service == "toggle":
                ent["state"] = "off" if ent["state"] == "on" else "on"
                if domain == "light" and ent["state"] == "on":
                    attrs.setdefault("brightness", 178)
            elif service == "turn_on":
                ent["state"] = "on"
                if "brightness_pct" in data:
                    attrs["brightness"] = round(data["brightness_pct"] / 100 * 255)
            elif service == "turn_off":
                ent["state"] = "off"
            elif service == "open_cover":
                ent["state"] = "open"
                attrs["current_position"] = 100
            elif service == "close_cover":
                ent["state"] = "closed"
                attrs["current_position"] = 0
            elif service == "set_cover_position":
                pos = data.get("position", 0)
                attrs["current_position"] = pos
                ent["state"] = "open" if pos > 0 else "closed"
            elif service == "media_play_pause":
                ent["state"] = "paused" if ent["state"] == "playing" else "playing"
            elif service == "volume_set":
                attrs["volume_level"] = data.get("volume_level", 0)
            elif service == "start":
                ent["state"] = "cleaning"
            elif service == "return_to_base":
                ent["state"] = "docked"
            elif service == "lock":
                ent["state"] = "locked"
            elif service == "unlock":
                ent["state"] = "unlocked"
            elif service == "set_temperature":
                attrs["temperature"] = data.get("temperature")
            elif service == "set_percentage":
                attrs["percentage"] = data.get("percentage")
                ent["state"] = "on" if data.get("percentage") else "off"
            elif service == "set_value":
                ent["state"] = str(data.get("value"))
            elif service == "select_option":
                ent["state"] = data.get("option")
            elif service == "press":
                pass
            else:
                raise HAError(f"fake HA does not implement {domain}.{service}")
            return [copy.deepcopy(ent)]


def supervisor_token():
    """SUPERVISOR_TOKEN を環境変数、無ければ s6 の環境ファイルから読む。

    HA ベースイメージでは Supervisor の環境変数は with-contenv 経由でしか
    入らないため、run.sh の shebang が本筋。ここは保険。
    """
    for name in ("SUPERVISOR_TOKEN", "HASSIO_TOKEN"):
        token = os.environ.get(name)
        if token:
            return token
    for name in ("SUPERVISOR_TOKEN", "HASSIO_TOKEN"):
        try:
            with open(f"/run/s6/container_environment/{name}") as f:
                token = f.read().strip()
            if token:
                return token
        except OSError:
            pass
    return None


def make_ha():
    token = supervisor_token()
    if token and os.environ.get("WIRED_FAKE_HA") != "1":
        return RealHA(token), False
    return FakeHA(), True
