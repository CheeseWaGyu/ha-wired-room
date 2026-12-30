"""Ingress ユーザーの判定。

Supervisor は Ingress セッションのユーザー情報を X-Remote-User-* ヘッダーで
渡す（muse-mail viewer で 2026-12-18 に実機確認: X-Remote-User-Groups に
system-admin が入る）。ただしヘッダーを信用してよいのは、送信元が
Supervisor（172.30.32.2）のときだけ。それ以外の経路で来た同名ヘッダーは
偽装として無視する。

WIRED_DEV=1 のときだけ開発用ユーザーを使う（?as=user で一般ユーザー、
それ以外は管理者）。どちらでもなければ未認証（401）。
管理者判定ができない場合は一般ユーザー扱い（fail-closed）。
"""
import re
from dataclasses import dataclass

SUPERVISOR_IP = "172.30.32.2"


@dataclass
class User:
    user_id: str
    name: str
    display_name: str
    is_admin: bool
    dev: bool = False

    def as_dict(self):
        return {
            "user_id": self.user_id,
            "name": self.name,
            "display_name": self.display_name,
            "is_admin": self.is_admin,
            "dev": self.dev,
        }


def _split_groups(value):
    if not value:
        return set()
    return {g for g in re.split(r"[,\s;]+", value.strip()) if g}


def parse_user(headers, remote_addr, query, admin_users, dev_enabled):
    """headers は大文字小文字を区別しない get を持つもの（http.client の
    HTTPMessage 等）。query は dict[str, list[str]]（parse_qs 形式）。"""
    if remote_addr == SUPERVISOR_IP:
        user_id = headers.get("X-Remote-User-Id")
        if user_id:
            name = headers.get("X-Remote-User-Name") or ""
            display = headers.get("X-Remote-User-Display-Name") or name or user_id
            groups = _split_groups(headers.get("X-Remote-User-Groups"))
            is_admin = (
                "system-admin" in groups
                or user_id in admin_users
                or (bool(name) and name in admin_users)
            )
            return User(user_id=user_id, name=name, display_name=display,
                        is_admin=is_admin, dev=False)
    if dev_enabled:
        as_user = (query.get("as") or [""])[0] == "user"
        if as_user:
            return User("dev-user", "dev-user", "Dev User", is_admin=False, dev=True)
        return User("dev-admin", "dev-admin", "Dev Admin", is_admin=True, dev=True)
    return None
