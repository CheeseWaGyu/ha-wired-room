# wired_room（仮想空間）

Home Assistant のエンティティを、ピクセルアートのオブジェクトとして
置ける仮想空間の WebUI アドオン。lofi / cozy / cutecore / weirdcore、
サンリオ×lain の雰囲気。ゲーミング部屋＋ベッドの背景に、星ランプや
レースカーテン、ブラウン管テレビ、幽霊さん（在室）などが並び、
タップで操作できる。lofi の生成シーケンサー付きで、部屋の状態が
音楽レイヤーになる（点灯中のライト=コード、再生中のメディア=ベース、
on のスイッチ=メロディ、在室=ベル、カーテン開度=雨音）。

## 権限モデル

- **境界（allowlist）は管理者だけが決める。** 空間で利用できる
  エンティティは、管理者がカタログから選んで追加したものだけ。
  デフォルトは空で、何も露出しない。
- **空間の編集・閲覧・操作は一般ユーザーもできる。** 配置の変更、
  名前・色・姿の変更、許可された範囲での操作は全員可。
- エンティティごとに `read`（読み取り専用）/ `control`（操作可）と
  `confirm`（操作前に確認ダイアログ）を設定できる。`lock` は
  confirm が強制的に有効になる。
- 境界に入れられるドメインは限定されている:
  `light, switch, cover, media_player, sensor, binary_sensor, climate,
  fan, vacuum, lock, script, button, input_boolean, number, select`。
  `alarm_control_panel / camera / device_tracker / person` などは不可。
- 操作はドメイン別アクション表にあるものだけを通す。クライアントから
  任意の HA サービス名は指定できない。パラメータは範囲検証する。
- フロントへ渡す属性はホワイトリストで絞る（位置情報などは出ない）。
- 操作は `/data/audit.jsonl` に記録される（日時・ユーザー・
  entity・action・結果）。
- 注意: これは「この空間の中」の境界。HA 自体の権限分離ではない
  （一般ユーザーも HA の他画面からはエンティティを操作できる）。

## 管理者判定

Ingress の `X-Remote-User-*` ヘッダーを使う。`X-Remote-User-Groups`
に `system-admin` が含まれていれば管理者（muse-mail viewer で
2026-12-18 に実機確認済みの方式）。ヘッダーを信用するのは送信元が
Supervisor（172.30.32.2）のときだけ。判定できない場合は一般ユーザー
扱い（fail-closed）。

フォールバックとして、アドオン options の `admin_users` に HA の
ユーザーIDまたはユーザー名を入れると、その人も管理者扱いになる。

## インストール

### リポジトリから（将来）

GitHub リポジトリ（`repository.yaml` の URL、未作成）を HA の
アドオンストアにリポジトリとして追加し、「wired_room」を
インストールする。

### ローカルアドオンとして

1. `wired_room/` フォルダを HA の `/addons/wired_room/` にコピーする
   （Samba / SSH / Studio Code Server など）。
2. 設定 → アドオン → アドオンストア → ⋮ → 「更新を確認」で
   ローカルアドオンとして現れるのでインストールする。
3. 起動して、サイドバーの「wired_room」を開く
   （`panel_admin: false` なので一般ユーザーにも表示される）。
4. 管理者で開き、下部の境界パネルからエンティティを追加する。
   追加したものは自動で部屋に置かれる。配置は「へんしゅう」モードで
   ドラッグして調整する。

データは `/data/state.json`（allowlist + 配置、HA バックアップに
含まれる）と `/data/audit.jsonl` に保存される。共有空間は1つ
（個人空間は将来）。

## ローカル開発

SUPERVISOR_TOKEN が無い環境では、デモ用フェイク HA（メモリ内状態、
アクションで変化）で動く。

```sh
cd ha-virtual-room
WIRED_DEV=1 WIRED_DATA_DIR=/tmp/wired-demo WIRED_PORT=8099 \
  python3 wired_room/app/main.py
# http://127.0.0.1:8099/        … 開発用管理者
# http://127.0.0.1:8099/?as=user … 開発用一般ユーザー
```

- `WIRED_DEV=1` のときだけ開発用ユーザーになる。それ以外で
  Ingress ヘッダーが無ければ 401。
- フロントの見た目資産（CSS / SKINS / STR / drawShape）は
  `mock.html` が正本。変更したら `python3 build-frontend.py` で
  `wired_room/app/static/index.html` と `art.js` を再生成する
  （生成物もコミット対象）。`app.js` は手書き。
- テスト: `python3 -m unittest discover -s wired_room/tests -v`

## 未検証事項

- 実機 HA での Ingress 表示（パネル、相対URL、ポーリング）。
- 実機での `X-Remote-User-Groups` ヘッダー（方式自体は muse-mail
  viewer で確認済みだが、このアドオンでは未確認）。
- Supervisor 経由 REST（`http://supervisor/core/api` +
  SUPERVISOR_TOKEN）での状態取得とサービス呼び出し。
- 実エンティティの属性形（brightness / current_position /
  volume_level / climate / fan など）の実機での見え方。
- スマホ実機でのドラッグ配置・視差・lofi 再生。
