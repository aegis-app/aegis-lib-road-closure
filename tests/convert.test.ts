// ==========================================
// 🧪 テスト: 道路通行止めの変換 (MLIT 一覧 / NEXCO RSS)
// ==========================================
// 📌 フィクスチャは 2026-12-03 に実際に取得した一覧 HTML と
// RSS (tests/fixtures/、出典は各 CAPTURE.md)。期待値 JSON
// (tests/fixtures/expected/) は Node 版の出力そのもので、
// Python 版の契約テストも同じものを参照する
import assert from "node:assert/strict";
import { readFileSync} from "node:fs";
import test from "node:test";
import {
buildRoadClosureKey,
categorizeMlitCause,
categorizeNexcoTitle,
isNexcoClosureTitle,
mlitDateTime,
mlitListUrl,
nexcoItemToDraft,
normalizeKeyPart,
parseMlitListPage,
parseNexcoRss,
parseNexcoTitle,
rfc822ToJstIso,
} from "../src/convert.js";

const FETCHED_AT = "2026-12-03T14:12:00+09:00";

function fixture(kind: string, name: string): string {
return readFileSync(
new URL(`../../tests/fixtures/${kind}/${name}`, import.meta.url),
"utf-8",
);
}

function expected(name: string): unknown {
return JSON.parse(
readFileSync(
new URL(`../../tests/fixtures/expected/${name}`, import.meta.url),
"utf-8",
),
);
}

for (const code of ["82", "83", "89", "90"]) {
test(`MLIT 一覧: 地域 ${code} の実ページが期待値と完全一致する`, () => {
const result = parseMlitListPage(fixture("mlit", `list_${code}.html`), code, {
fetchedAt: FETCHED_AT,
});
assert.deepEqual(result.failures, []);
assert.deepEqual(result.drafts, expected(`mlit_${code}.json`));
});
}

test("MLIT 一覧: 東北は災害系の通行止めを含む", () => {
const result = parseMlitListPage(fixture("mlit", "list_82.html"), "82", {
fetchedAt: FETCHED_AT,
});
assert.equal(result.drafts.length, 349);
const categories = new Set(result.drafts.map((d) => d.category));
assert.ok(categories.has("weather-disaster"));
assert.ok(categories.has("planned-work"));
assert.ok(result.drafts.some((d) => d.winter));
assert.ok(result.drafts.some((d) => d.roadClass === "prefectural"));
});

test("MLIT 一覧: 関東甲信・九州には都道府県道の表が無い (対象外)", () => {
for (const code of ["83", "89"]) {
const result = parseMlitListPage(fixture("mlit", `list_${code}.html`), code, {
fetchedAt: FETCHED_AT,
});
assert.ok(result.drafts.every((d) => d.roadClass!== "prefectural"));
}
});

test("MLIT 一覧: 空ページは空結果 (エラーにしない)", () => {
const result = parseMlitListPage("<html><body></body></html>", "82", {
fetchedAt: FETCHED_AT,
});
assert.deepEqual(result, { drafts: [], failures: []});
});

test("MLIT 一覧: 未知の都道府県コードはその表だけ失敗にする", () => {
const html =
'<tbody id="kokudoTable99"><tr class="roadClosedKokudoKisei_99"></tr></tbody>';
const result = parseMlitListPage(html, "82", { fetchedAt: FETCHED_AT});
assert.deepEqual(result.drafts, []);
assert.equal(result.failures.length, 1);
assert.equal(result.failures[0].scope, "mlit:82/99");
});

test("mlitListUrl: 地域コードから一覧 URL を組む", () => {
assert.equal(
mlitListUrl("82"),
"https://www.road-info-prvs.mlit.go.jp/roadinfo/pc/pcTukokiseiList_82_1.html",
);
});

test("mlitDateTime: 日付+時刻を JST ISO へ。読めない日付は null", () => {
assert.equal(
mlitDateTime("2026/09/03", "09:00"),
"2026-09-03T09:00:00+09:00",
);
assert.equal(mlitDateTime("--/--/--", "--:--"), null);
assert.equal(
mlitDateTime("2026/09/03", "--:--"),
"2026-09-03T00:00:00+09:00",
);
});

test("原因分類 (MLIT): 表記ごとの決定規則", () => {
assert.equal(categorizeMlitCause("事故"), "accident");
assert.equal(categorizeMlitCause("落下物"), "debris");
assert.equal(categorizeMlitCause("故障車"), "vehicle");
assert.equal(categorizeMlitCause("緊急工事"), "emergency-work");
assert.equal(categorizeMlitCause("災害工事"), "emergency-work");
assert.equal(categorizeMlitCause("積雪"), "weather-disaster");
assert.equal(categorizeMlitCause("災害等"), "weather-disaster");
assert.equal(categorizeMlitCause("土砂崩れ"), "weather-disaster");
assert.equal(categorizeMlitCause("道路損壊"), "weather-disaster");
assert.equal(categorizeMlitCause("道路工事"), "planned-work");
assert.equal(categorizeMlitCause("除草作業"), "planned-work");
assert.equal(categorizeMlitCause("その他"), "other");
assert.equal(categorizeMlitCause("不明"), "other");
});

test("RSS: 実フィードのアイテム抽出が期待値と完全一致する", () => {
const items = parseNexcoRss(fixture("nexco", "traffic.xml"));
assert.deepEqual(items, expected("nexco_items.json"));
});

test("RSS: 実フィードからの下書きが期待値と完全一致する", () => {
const items = parseNexcoRss(fixture("nexco", "traffic.xml"));
const drafts = items
.map((item) => nexcoItemToDraft(item, { fetchedAt: FETCHED_AT}))
.filter((d) => d!== null);
assert.deepEqual(drafts, expected("nexco_rss.json"));
});

test("RSS: 対象タイトルの判定 (解除・可能性・予測は対象外)", () => {
assert.equal(
isNexcoClosureTitle("\u3010E5\u3011道央自動車道 緊急夜間通行止めのお知らせ"),
true,
);
assert.equal(
isNexcoClosureTitle("\u3010E5\u3011道央自動車道 夜間ランプ閉鎖のお知らせ"),
true,
);
assert.equal(
isNexcoClosureTitle("東北地方の降雨による通行止め解除のお知らせ"),
false,
);
assert.equal(
isNexcoClosureTitle("強風により通行止めとなる可能性があります"),
false,
);
assert.equal(
isNexcoClosureTitle("年末年始期間の高速道路における渋滞予測について"),
false,
);
assert.equal(
isNexcoClosureTitle("\u3010E51\u3011東関東自動車道 緊急工事に伴う車線規制のお知らせ"),
false,
);
});

test("RSS タイトル解析: IC 対・方向・路線番号", () => {
const parsed = parseNexcoTitle(
    "\u3010E5\u3011道央自動車道 長万部IC⇔豊浦IC（両方向）緊急夜間通行止めのお知らせ",
);
assert.deepEqual(parsed, {
roadName: "道央自動車道",
routeCode: "E5",
direction: "両方向",
section: "長万部IC～豊浦IC",
sectionStart: "長万部IC",
sectionEnd: "豊浦IC",
});
});

test("RSS タイトル解析: 括弧なし路線番号と下り線", () => {
const parsed = parseNexcoTitle(
"C4 首都圏中央連絡自動車道 内外回り 牛久阿見IC～阿見東IC間 緊急通行止めのお知らせ",
);
assert.equal(parsed?.roadName, "首都圏中央連絡自動車道");
assert.equal(parsed?.routeCode, "C4");
assert.equal(parsed?.direction, "内・外回り");
assert.equal(parsed?.section, "牛久阿見IC～阿見東IC");
const down = parseNexcoTitle(
"\u3010E51\u3011東関東自動車道 下り線 佐倉IC～酒々井IC間 緊急工事に伴う通行止めのお知らせ",
);
assert.equal(down?.direction, "下り");
});

test("RSS タイトル解析: 路線名が取れない総括発表は null", () => {
assert.equal(
parseNexcoTitle("（第1報） 東北地方の降雨による通行止めのお知らせ"),
null,
);
assert.equal(
parseNexcoTitle("大雨による通行止めのお知らせ"),
null,
);
});

test("原因分類 (RSS): タイトル表記ごとの決定規則", () => {
assert.equal(
categorizeNexcoTitle("事故捜査に伴う夜間通行止め").category,
"accident",
);
assert.equal(
categorizeNexcoTitle("大型重量物の落下による通行止め").category,
"debris",
);
assert.equal(
categorizeNexcoTitle("緊急工事に伴う通行止め").category,
"emergency-work",
);
assert.equal(
categorizeNexcoTitle("雪による通行止め").category,
"weather-disaster",
);
assert.equal(
categorizeNexcoTitle("舗装補修工事を行います 夜間通行止め").category,
"planned-work",
);
});

test("rfc822ToJstIso: RFC 822 を JST ISO へ", () => {
assert.equal(
rfc822ToJstIso("Wed, 02 Dec 2026 17:28:44 +0900"),
"2026-12-02T17:28:44+09:00",
);
assert.equal(
rfc822ToJstIso("Wed, 02 Dec 2026 08:28:44 +0000"),
"2026-12-02T17:28:44+09:00",
);
assert.equal(rfc822ToJstIso("not a date"), null);
});

test("キー正規化: 空白除去と接続符の統一", () => {
assert.equal(normalizeKeyPart("松浦市今福町 浦免"), "松浦市今福町浦免");
assert.equal(normalizeKeyPart("長万部IC⇔豊浦IC"), "長万部IC～豊浦IC");
assert.equal(
buildRoadClosureKey({
administrator: "NEXCO東日本",
roadName: "道央自動車道",
section: "長万部IC⇔豊浦IC",
}),
"road-closure:NEXCO東日本:道央自動車道:長万部IC～豊浦IC",
);
});
