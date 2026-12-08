# aegis-lib-road-closure

道路通行止めの取り込みライブラリ。
国土交通省「道路情報提供システム」の地域別一覧 (現在の
通行止め) と、NEXCO東日本 (ドラぷら) の発表 RSS から、
現在有効な通行止めの全リスト (スナップショット) を作る。
Aegis ハブの27番目の種別 `road-closure` の種別ライブラリ
(ハブへ組み込み済み)。

- 変換 (`convert`): MLIT 一覧 HTML (地域10ページ) の解釈と、
  NEXCO 発表 RSS のタイトル解析。原因表記から分類
  (accident / debris / vehicle / emergency-work /
  weather-disaster / planned-work / other) を導出する
- 巡回 (`source`): `RoadClosureSource#fetchSnapshot()` が
  下書き (RoadClosureDraft) の全件を返す。地域・都道府県
  単位の失敗は failures に記録して部分成功とし、全滅時のみ
  例外。取得は地域ページ10枚 + RSS 1本に限り、同時実行は
  既定3 (礼節ポリシー。詳細ページの大量取得はしない)
- 型 (`types`): `RoadClosureEvent` / `RoadClosureDraft`
  ほか (封筒 `A2sEventBase` は aegis-lib-core が正)

依存: `aegis-lib-core` v0.3.0 (語彙 `road-closure` /
`mlit-road`、ログ・テキスト取得・封筒型)。

JARTIC のデータは含まない (再表示には業務契約が必要)。
NEXCO の交通情報サイトのスクレイピングも行わない
(再表示禁止の規約のため)。根拠は `DESIGN.md`。

Python 版: 兄弟リポジトリ `aegis-lib-road-closure-py`
(同じフィクスチャを契約として、出力の一致を契約テストで
固定している。二言語方針は `https://github.com/aegis-app/aegis-lib-core/blob/main/SPLIT-PLAN.md` 参照)

設計とイベントモデル: `DESIGN.md`

## 使い方

```ts
import { RoadClosureSource } from "aegis-lib-road-closure";

const snapshot = await new RoadClosureSource().fetchSnapshot();
for (const draft of snapshot.drafts) {
  console.log(draft.key, draft.roadName, draft.section, draft.category);
}
console.log("失敗:", snapshot.failures);
```

```python
# Python 版 (aegis-lib-road-closure-py)
from aegis_lib_road_closure import RoadClosureSource

snapshot = RoadClosureSource().fetch_snapshot()
for draft in snapshot.drafts:
    print(draft.key, draft.road_name, draft.section, draft.category)
```

## テスト

```sh
npm test
```

フィクスチャは 2026-12-03 に実際に取得した一覧 HTML と
RSS (出典は `tests/fixtures/mlit/CAPTURE.md` と
`tests/fixtures/nexco/CAPTURE.md`)。
