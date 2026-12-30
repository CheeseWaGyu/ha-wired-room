# ha-wired-room

Home Assistant のエンティティを、lofi / cozy / cutecore / weirdcore な仮想空間の
オブジェクトとして配置して操作できる Ingress アドオン「wired_room」。

- 空間で利用できるエンティティの境界（allowlist）は管理者だけが決める
- 空間の編集・閲覧・操作は一般ユーザーもできる
- ピクセルアートの立体オブジェクト、ゲーミング部屋＋ベッドの背景
- 文字表示切替、日本語/English 切替、オブジェクト状態で変わる lofi 音楽レイヤー

インストールと設計の詳細は [wired_room/README.md](wired_room/README.md) を参照。

`mock.html` / `index.html` は見た目のモック（単体HTML）、
`build-frontend.py` はモックからアドオンのフロントエンドを生成するスクリプト。
