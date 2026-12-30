import json
import pathlib
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "app"))

import ha as ha_mod
import main
from store import Store


class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.store = Store(cls.tmp.name)
        app = main.App(cls.store, ha_mod.FakeHA(), set(),
                       dev_enabled=True, fake_ha=True)
        cls.server = main.create_server("127.0.0.1", 0, app)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever,
                                      daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.tmp.cleanup()

    def call(self, method, path, body=None, as_user=False):
        url = f"http://127.0.0.1:{self.port}{path}"
        if as_user:
            url += "?as=user"
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            url, data=data, method=method,
            headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    def test_numeric_entity_attributes_are_validated(self):
        entity = ha_mod.filter_entity({
            "entity_id": "climate.room",
            "state": "heat",
            "attributes": {
                "min_temp": '"><img src=x onerror=alert(1)>',
                "max_temp": "30",
                "target_temp_step": float("inf"),
                "temperature": 21.5,
            },
        })
        self.assertEqual(entity["attributes"], {
            "max_temp": 30,
            "temperature": 21.5,
        })

    def test_01_me_and_empty_space(self):
        status, me = self.call("GET", "/api/me")
        self.assertEqual(status, 200)
        self.assertTrue(me["is_admin"])
        status, me = self.call("GET", "/api/me", as_user=True)
        self.assertFalse(me["is_admin"])
        status, space = self.call("GET", "/api/space")
        self.assertEqual(space["allowlist"], [])  # デフォルトは何も露出しない
        self.assertEqual(space["entities"], {})

    def test_01b_catalog_is_slim(self):
        status, data = self.call("GET", "/api/catalog")
        self.assertEqual(status, 200)
        self.assertTrue(data["entities"])
        for item in data["entities"]:
            self.assertNotIn("attributes", item)
            self.assertIn("allowed_domain", item)

    def test_02_regular_user_cannot_change_allowlist_or_catalog(self):
        status, _ = self.call("PUT", "/api/allowlist",
                              {"entries": [{"entity_id": "light.star_lamp"}]},
                              as_user=True)
        self.assertEqual(status, 403)
        status, _ = self.call("GET", "/api/catalog", as_user=True)
        self.assertEqual(status, 403)

    def test_03_admin_sets_allowlist(self):
        entries = [
            {"entity_id": "light.star_lamp", "mode": "control", "confirm": False},
            {"entity_id": "sensor.room_temperature", "mode": "read", "confirm": False},
            {"entity_id": "lock.front_door", "mode": "control", "confirm": False},
        ]
        status, space = self.call("PUT", "/api/allowlist", {"entries": entries})
        self.assertEqual(status, 200)
        lock = next(e for e in space["allowlist"]
                    if e["entity_id"] == "lock.front_door")
        self.assertTrue(lock["confirm"])  # lock は確認強制
        self.assertIn("light.star_lamp", space["entities"])
        self.assertNotIn("switch.candy_button", space["entities"])

    def test_04_blocked_domain_rejected(self):
        status, _ = self.call(
            "PUT", "/api/allowlist",
            {"entries": [{"entity_id": "camera.living_room"}]})
        self.assertEqual(status, 400)

    def test_05_objects_validation_and_regular_user_edit(self):
        objects = [{"entity_id": "light.star_lamp", "x": 17, "y": 30,
                    "scale": 17, "skin": 0, "label": "", "variant": "star"}]
        # 一般ユーザーも配置編集できる
        status, space = self.call("PUT", "/api/objects",
                                  {"objects": objects}, as_user=True)
        self.assertEqual(status, 200)
        self.assertEqual(len(space["objects"]), 1)
        # allowlist 外は置けない
        status, _ = self.call(
            "PUT", "/api/objects",
            {"objects": [{"entity_id": "switch.candy_button",
                          "x": 50, "y": 50, "scale": 16}]},
            as_user=True)
        self.assertEqual(status, 403)

    def test_06_action_roundtrip_fake_ha(self):
        status, res = self.call(
            "POST", "/api/action",
            {"entity_id": "light.star_lamp", "action": "turn_off"},
            as_user=True)
        self.assertEqual(status, 200)
        self.assertEqual(res["entity"]["state"], "off")
        status, res = self.call(
            "POST", "/api/action",
            {"entity_id": "light.star_lamp", "action": "set_brightness",
             "params": {"brightness": 50}}, as_user=True)
        self.assertEqual(status, 200)
        self.assertEqual(res["entity"]["state"], "on")
        self.assertEqual(res["entity"]["attributes"]["brightness"], 128)

    def test_07_action_outside_allowlist_and_readonly(self):
        status, _ = self.call(
            "POST", "/api/action",
            {"entity_id": "switch.candy_button", "action": "toggle"})
        self.assertEqual(status, 403)
        status, _ = self.call(
            "POST", "/api/action",
            {"entity_id": "sensor.room_temperature", "action": "toggle"})
        self.assertEqual(status, 403)

    def test_08_confirm_required_for_lock(self):
        status, _ = self.call(
            "POST", "/api/action",
            {"entity_id": "lock.front_door", "action": "unlock"})
        self.assertEqual(status, 400)
        status, res = self.call(
            "POST", "/api/action",
            {"entity_id": "lock.front_door", "action": "unlock",
             "confirmed": True})
        self.assertEqual(status, 200)
        self.assertEqual(res["entity"]["state"], "unlocked")

    def test_09_audit_log_and_persistence(self):
        audit = pathlib.Path(self.tmp.name, "audit.jsonl").read_text()
        self.assertIn("light.star_lamp", audit)
        self.assertIn("lock.front_door", audit)
        # 再読み込みしても状態が残る
        store2 = Store(self.tmp.name)
        snap = store2.snapshot()
        self.assertEqual(len(snap["allowlist"]), 3)
        self.assertEqual(len(snap["objects"]), 1)

    def test_10_static_and_states(self):
        with urllib.request.urlopen(
                f"http://127.0.0.1:{self.port}/", timeout=5) as resp:
            body = resp.read().decode()
        self.assertIn("wired_room", body)
        self.assertIn('src="app.js"', body)  # 相対URL（Ingress配下対応）
        status, states = self.call("GET", "/api/states", as_user=True)
        self.assertEqual(status, 200)
        self.assertEqual(set(states["entities"]),
                         {"light.star_lamp", "sensor.room_temperature",
                          "lock.front_door"})


if __name__ == "__main__":
    unittest.main()
