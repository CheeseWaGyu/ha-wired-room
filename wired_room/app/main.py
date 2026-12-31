#!/usr/bin/env python3
"""wired_room アドオン本体（Python 標準ライブラリのみ）。

Ingress（8099）で配信する仮想空間 WebUI のバックエンド。
- 境界（allowlist）は管理者だけが変更できる
- 空間の編集・閲覧・操作は認証済み全員ができる
- HA への操作は policy.ACTIONS の表にあるものだけを通す
"""
import json
import logging
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import auth as auth_mod
import ha as ha_mod
import policy
from store import Store

log = logging.getLogger("wired_room")
STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/art.js": ("art.js", "text/javascript; charset=utf-8"),
}
MAX_BODY = 256 * 1024


def load_options():
    """アドオン options（/data/options.json）と環境変数から設定を読む。"""
    options = {}
    for path in (os.environ.get("WIRED_OPTIONS"), "/data/options.json"):
        if path and os.path.isfile(path):
            try:
                with open(path, encoding="utf-8") as f:
                    options = json.load(f) or {}
                break
            except (OSError, ValueError):
                pass
    admin_users = options.get("admin_users") or []
    if isinstance(admin_users, str):
        admin_users = [admin_users]
    env_admins = os.environ.get("WIRED_ADMIN_USERS", "")
    admin_users = set(admin_users) | {a.strip() for a in env_admins.split(",") if a.strip()}
    return {
        "admin_users": admin_users,
        "log_level": options.get("log_level") or os.environ.get("WIRED_LOG_LEVEL", "info"),
    }


def default_data_dir():
    env = os.environ.get("WIRED_DATA_DIR")
    if env:
        return env
    if os.path.isdir("/data") and os.access("/data", os.W_OK):
        return "/data"
    return os.path.join(os.getcwd(), "data")


class App:
    def __init__(self, store, ha, admin_users, dev_enabled, fake_ha=False):
        self.store = store
        self.ha = ha
        self.admin_users = admin_users
        self.dev_enabled = dev_enabled
        self.fake_ha = fake_ha

    def allowed_entities(self, allowlist):
        """allowlist 分だけの状態（フィルタ済み属性）。HA に無いものは
        unavailable として返すので、オブジェクトは消えずに残る。"""
        try:
            states = {e["entity_id"]: e for e in self.ha.get_states()}
        except ha_mod.HAError:
            states = {}
        out = {}
        for entry in allowlist:
            eid = entry["entity_id"]
            if eid in states:
                out[eid] = ha_mod.filter_entity(states[eid])
            else:
                out[eid] = {
                    "entity_id": eid, "state": "unavailable", "name": eid,
                    "domain": policy.domain_of(eid), "device_class": None,
                    "attributes": {},
                }
        return out

    def space_payload(self, user):
        state = self.store.snapshot()
        me = user.as_dict()
        me["fake_ha"] = self.fake_ha
        return {
            "allowlist": state["allowlist"],
            "objects": state["objects"],
            "entities": self.allowed_entities(state["allowlist"]),
            "me": me,
        }


def make_handler(app):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):
            log.debug("%s - %s", self.address_string(), fmt % args)

        # ---- helpers ----
        def _send_json(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _error(self, status, message):
            self._send_json(status, {"error": message})

        def _read_json(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                raise policy.PolicyError("request body too large", status=413)
            raw = self.rfile.read(length) if length else b"{}"
            try:
                data = json.loads(raw or b"{}")
            except ValueError:
                raise policy.PolicyError("invalid JSON body")
            if not isinstance(data, dict):
                raise policy.PolicyError("JSON body must be an object")
            return data

        def _user(self, query):
            return auth_mod.parse_user(
                self.headers, self.client_address[0], query,
                app.admin_users, app.dev_enabled,
            )

        def _require_user(self, query):
            user = self._user(query)
            if user is None:
                self._error(401, "unauthorized")
            return user

        # ---- routes ----
        def do_GET(self):
            parsed = urlparse(self.path)
            path, query = parsed.path, parse_qs(parsed.query)
            if path in STATIC_FILES:
                return self._serve_static(path)
            if path == "/api/me":
                user = self._require_user(query)
                if user:
                    me = user.as_dict()
                    me["fake_ha"] = app.fake_ha
                    self._send_json(200, me)
                return
            if path == "/api/catalog":
                user = self._require_user(query)
                if not user:
                    return
                if not user.is_admin:
                    return self._error(403, "admin only")
                try:
                    states = app.ha.get_states()
                except ha_mod.HAError as e:
                    log.warning("catalog: HA states failed: %s", e)
                    return self._error(502, str(e))
                catalog = []
                for e in states:
                    item = ha_mod.filter_entity(e)
                    # カタログは選択用なので属性は渡さない（軽量化）
                    catalog.append({
                        "entity_id": item["entity_id"],
                        "name": item["name"],
                        "domain": item["domain"],
                        "state": item["state"],
                        "allowed_domain":
                            item["domain"] in policy.ALLOWED_DOMAINS,
                    })
                catalog.sort(key=lambda x: x["entity_id"])
                return self._send_json(200, {"entities": catalog})
            if path == "/api/space":
                user = self._require_user(query)
                if user:
                    self._send_json(200, app.space_payload(user))
                return
            if path == "/api/states":
                user = self._require_user(query)
                if user:
                    state = app.store.snapshot()
                    self._send_json(200, {
                        "entities": app.allowed_entities(state["allowlist"]),
                    })
                return
            self._error(404, "not found")

        def do_PUT(self):
            parsed = urlparse(self.path)
            path, query = parsed.path, parse_qs(parsed.query)
            try:
                if path == "/api/allowlist":
                    user = self._require_user(query)
                    if not user:
                        return
                    if not user.is_admin:
                        return self._error(403, "admin only")
                    body = self._read_json()
                    entries = policy.validate_allowlist(body.get("entries"))
                    app.store.set_allowlist(entries)
                    return self._send_json(200, app.space_payload(user))
                if path == "/api/objects":
                    user = self._require_user(query)
                    if not user:
                        return
                    body = self._read_json()
                    state = app.store.snapshot()
                    allowed = {e["entity_id"] for e in state["allowlist"]}
                    objects = policy.validate_objects(body.get("objects"), allowed)
                    app.store.set_objects(objects)
                    return self._send_json(200, app.space_payload(user))
            except policy.PolicyError as e:
                log.warning("PUT %s rejected: %s", path, e.message)
                return self._error(e.status, e.message)
            self._error(404, "not found")

        def do_POST(self):
            parsed = urlparse(self.path)
            path, query = parsed.path, parse_qs(parsed.query)
            if path != "/api/action":
                return self._error(404, "not found")
            user = self._require_user(query)
            if not user:
                return
            try:
                body = self._read_json()
                entity_id = body.get("entity_id")
                action = body.get("action")
                params = body.get("params") or {}
                state = app.store.snapshot()
                entry = next(
                    (e for e in state["allowlist"] if e["entity_id"] == entity_id),
                    None,
                )
                if entry is None:
                    raise policy.PolicyError(
                        f"entity not in allowlist: {entity_id!r}", status=403)
                if entry["mode"] != "control":
                    raise policy.PolicyError("entity is read-only in this space",
                                             status=403)
                if entry["confirm"] and body.get("confirmed") is not True:
                    raise policy.PolicyError("confirmation required",
                                             status=400)
                domain = policy.domain_of(entity_id)
                svc_domain, service, data = policy.resolve_action(
                    domain, action, params)
            except policy.PolicyError as e:
                return self._error(e.status, e.message)
            try:
                app.ha.call_service(svc_domain, service, entity_id, data)
            except ha_mod.HAError as e:
                app.store.audit(user.user_id, entity_id, action, f"error: {e}")
                return self._error(502, str(e))
            app.store.audit(user.user_id, entity_id, action, "ok")
            entities = app.allowed_entities(state["allowlist"])
            self._send_json(200, {"ok": True, "entity": entities.get(entity_id)})

        def _serve_static(self, path):
            filename, content_type = STATIC_FILES[path]
            full = os.path.join(STATIC_DIR, filename)
            try:
                with open(full, "rb") as f:
                    body = f.read()
            except OSError:
                return self._error(404, "static file missing (run build-frontend.py)")
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(body)

    return Handler


def create_server(host, port, app):
    return ThreadingHTTPServer((host, port), make_handler(app))


def main():
    options = load_options()
    logging.basicConfig(
        level=getattr(logging, str(options["log_level"]).upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    data_dir = default_data_dir()
    store = Store(data_dir)
    ha, fake = ha_mod.make_ha()
    dev = os.environ.get("WIRED_DEV") == "1"
    app = App(store, ha, options["admin_users"], dev, fake_ha=fake)
    host = os.environ.get("WIRED_HOST", "0.0.0.0")
    port = int(os.environ.get("WIRED_PORT", "8099"))
    server = create_server(host, port, app)
    log.info("wired_room listening on %s:%d (data=%s, fake_ha=%s, dev=%s)",
             host, port, data_dir, fake, dev)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
