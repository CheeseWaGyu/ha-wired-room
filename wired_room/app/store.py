"""空間状態（allowlist + objects）の保存と監査ログ。

正本は /data/state.json（HA バックアップに含まれる）。書き込みは
一時ファイル + os.replace の原子的置換。操作は /data/audit.jsonl に追記する。
"""
import json
import os
import threading
from datetime import datetime, timezone


class Store:
    def __init__(self, data_dir):
        self.data_dir = data_dir
        self.state_path = os.path.join(data_dir, "state.json")
        self.audit_path = os.path.join(data_dir, "audit.jsonl")
        self._lock = threading.Lock()
        os.makedirs(data_dir, exist_ok=True)
        self._state = self._load()

    def _load(self):
        try:
            with open(self.state_path, encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                return {
                    "allowlist": data.get("allowlist") or [],
                    "objects": data.get("objects") or [],
                }
        except (OSError, ValueError):
            pass
        # デフォルトは空: 何も露出しないところから始める
        return {"allowlist": [], "objects": []}

    def snapshot(self):
        with self._lock:
            return json.loads(json.dumps(self._state))

    def _save_locked(self):
        tmp = self.state_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self._state, f, ensure_ascii=False, indent=1)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, self.state_path)

    def set_allowlist(self, entries):
        with self._lock:
            self._state["allowlist"] = entries
            # 境界の外に出たオブジェクトは配置からも落とす
            allowed = {e["entity_id"] for e in entries}
            self._state["objects"] = [
                o for o in self._state["objects"] if o["entity_id"] in allowed
            ]
            self._save_locked()
            return json.loads(json.dumps(self._state))

    def set_objects(self, objects):
        with self._lock:
            self._state["objects"] = objects
            self._save_locked()
            return json.loads(json.dumps(self._state))

    def audit(self, user_id, entity_id, action, result):
        entry = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "user_id": user_id,
            "entity_id": entity_id,
            "action": action,
            "result": result,
        }
        with self._lock:
            with open(self.audit_path, "a", encoding="utf-8") as f:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")
        return entry
