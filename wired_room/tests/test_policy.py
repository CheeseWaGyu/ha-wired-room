import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "app"))

import auth
import policy


class FakeHeaders(dict):
    def get(self, key, default=None):
        for k, v in self.items():
            if k.lower() == key.lower():
                return v
        return default


class TestAllowlist(unittest.TestCase):
    def test_sensor_mode_forced_read(self):
        entries = policy.validate_allowlist(
            [{"entity_id": "sensor.temp", "mode": "control"},
             {"entity_id": "binary_sensor.presence", "mode": "control"}])
        self.assertEqual([e["mode"] for e in entries], ["read", "read"])

    def test_object_art_validated(self):
        objs = policy.validate_objects(
            [{"entity_id": "sensor.temp", "x": 50, "y": 50, "scale": 16,
              "art": "binary"}],
            {"sensor.temp"})
        self.assertEqual(objs[0]["art"], "binary")
        with self.assertRaises(policy.PolicyError):
            policy.validate_objects(
                [{"entity_id": "sensor.temp", "x": 50, "y": 50,
                  "scale": 16, "art": "dragon"}],
                {"sensor.temp"})

    def test_lock_confirm_forced(self):
        entries = policy.validate_allowlist(
            [{"entity_id": "lock.front_door", "mode": "control", "confirm": False}])
        self.assertTrue(entries[0]["confirm"])

    def test_blocked_domains(self):
        for eid in ("alarm_control_panel.home", "camera.living",
                    "device_tracker.phone", "person.mon"):
            with self.assertRaises(policy.PolicyError):
                policy.validate_allowlist([{"entity_id": eid}])

    def test_bad_mode_and_duplicate(self):
        with self.assertRaises(policy.PolicyError):
            policy.validate_allowlist(
                [{"entity_id": "light.a", "mode": "write"}])
        with self.assertRaises(policy.PolicyError):
            policy.validate_allowlist(
                [{"entity_id": "light.a"}, {"entity_id": "light.a"}])


class TestObjects(unittest.TestCase):
    def test_outside_allowlist_403(self):
        with self.assertRaises(policy.PolicyError) as cm:
            policy.validate_objects(
                [{"entity_id": "light.secret", "x": 50, "y": 50, "scale": 16}],
                {"light.star_lamp"})
        self.assertEqual(cm.exception.status, 403)

    def test_ranges_and_label(self):
        allowed = {"light.star_lamp"}
        base = {"entity_id": "light.star_lamp", "x": 50, "y": 50, "scale": 16}
        policy.validate_objects([base], allowed)
        for bad in ({"x": 101}, {"y": -1}, {"scale": 40}, {"skin": 9},
                    {"label": "x" * 21}, {"variant": "evil"}):
            with self.assertRaises(policy.PolicyError):
                policy.validate_objects([{**base, **bad}], allowed)


class TestActions(unittest.TestCase):
    def test_service_mapping(self):
        self.assertEqual(policy.resolve_action("cover", "open", {}),
                         ("cover", "open_cover", {}))
        self.assertEqual(
            policy.resolve_action("light", "set_brightness", {"brightness": 70}),
            ("light", "turn_on", {"brightness_pct": 70}))
        self.assertEqual(
            policy.resolve_action("media_player", "set_volume", {"volume": 46}),
            ("media_player", "volume_set", {"volume_level": 0.46}))

    def test_arbitrary_service_rejected(self):
        for domain, action in (("light", "turn_on_and_explode"),
                               ("sensor", "toggle"),
                               ("homeassistant", "restart")):
            with self.assertRaises(policy.PolicyError):
                policy.resolve_action(domain, action, {})

    def test_param_ranges(self):
        with self.assertRaises(policy.PolicyError):
            policy.resolve_action("light", "set_brightness", {"brightness": 101})
        with self.assertRaises(policy.PolicyError):
            policy.resolve_action("climate", "set_temperature",
                                  {"temperature": 99})
        with self.assertRaises(policy.PolicyError):
            policy.resolve_action("select", "select_option", {"option": ""})


class TestAuth(unittest.TestCase):
    def test_ingress_admin_group(self):
        headers = FakeHeaders({
            "X-Remote-User-Id": "u1", "X-Remote-User-Name": "mon",
            "X-Remote-User-Groups": "system-users,system-admin",
        })
        user = auth.parse_user(headers, "172.30.32.2", {}, set(), False)
        self.assertTrue(user.is_admin)

    def test_ingress_regular_user_fail_closed(self):
        headers = FakeHeaders({"X-Remote-User-Id": "u2"})
        user = auth.parse_user(headers, "172.30.32.2", {}, set(), False)
        self.assertFalse(user.is_admin)

    def test_spoofed_headers_ignored(self):
        headers = FakeHeaders({
            "X-Remote-User-Id": "u1",
            "X-Remote-User-Groups": "system-admin",
        })
        self.assertIsNone(auth.parse_user(headers, "192.168.0.5", {}, set(), False))

    def test_admin_users_fallback(self):
        headers = FakeHeaders({
            "X-Remote-User-Id": "u3", "X-Remote-User-Name": "mon"})
        user = auth.parse_user(headers, "172.30.32.2", {}, {"mon"}, False)
        self.assertTrue(user.is_admin)

    def test_dev_users(self):
        admin = auth.parse_user(FakeHeaders(), "127.0.0.1", {}, set(), True)
        regular = auth.parse_user(FakeHeaders(), "127.0.0.1",
                                  {"as": ["user"]}, set(), True)
        self.assertTrue(admin.is_admin)
        self.assertFalse(regular.is_admin)


if __name__ == "__main__":
    unittest.main()
