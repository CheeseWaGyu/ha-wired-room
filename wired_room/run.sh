#!/usr/bin/with-contenv bashio
# with-contenv 経由で SUPERVISOR_TOKEN が環境変数に入る（ログには出さない）。
# options（admin_users / log_level）は main.py が /data/options.json から読む。
exec python3 /srv/app/main.py
