// ==========================================
// 🧪 テスト: 道路通行止めの取得 (部分成功と失敗分離)
// ==========================================
// 📌 取得関数は差し替え口 (fetchText) で偽装し、実フィクスチャ
// を返す。ネットワークには出ない
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  MLIT_REGIONS,
  NEXCO_RSS_URL,
  mlitListUrl,
} from "../src/convert.js";
import {
  RoadClosureSource,
  RoadClosureSourceError,
  fetchRoadClosureSnapshot,
} from "../src/source.js";

const FETCHED_AT = "2026-12-03T14:12:00+09:00";

function fixture(kind: string, name: string): string {
  return readFileSync(
    new URL(`../../tests/fixtures/${kind}/${name}`, import.meta.url),
    "utf-8",
  );
}

// 🧪 URL → 実フィクスチャを返す偽取得関数 (対象外 URL は例外)
function fakeFetchText(failRegions: Set<string> = new Set(), failRss = false) {
  return async (url: string): Promise<string> => {
    if (url === NEXCO_RSS_URL) {
      if (failRss) throw new Error("RSS 取得失敗 (テスト)");
      return fixture("nexco", "traffic.xml");
    }
    for (const region of MLIT_REGIONS) {
      if (url === mlitListUrl(region.code)) {
        if (failRegions.has(region.code)) {
          throw new Error(`地域 ${region.code} 取得失敗 (テスト)`);
        }
        // 📌 フィクスチャがある地域はそれを、無い地域は空ページを返す
        if (["82", "83", "89", "90"].includes(region.code)) {
          return fixture("mlit", `list_${region.code}.html`);
        }
        return "<html><body></body></html>";
      }
    }
    throw new Error(`想定外の URL: ${url}`);
  };
}

test("取得: 全地域+RSS が揃えば下書きはキーで重複排除される", async () => {
  const snapshot = await fetchRoadClosureSnapshot({
    fetchText: fakeFetchText(),
    fetchedAt: FETCHED_AT,
  });
  assert.equal(snapshot.fetchedRegions.length, 10);
  assert.deepEqual(snapshot.failures, []);
  // MLIT 358件 (重複4件を除き354件) + RSS 50件 (重複を除く)
  const keys = new Set(snapshot.drafts.map((d) => d.key));
  assert.equal(keys.size, snapshot.drafts.length);
  assert.ok(snapshot.drafts.length >= 354);
  assert.ok(snapshot.drafts.some((d) => d.provider === "mlit"));
  assert.ok(snapshot.drafts.some((d) => d.provider === "nexco-east-rss"));
});

test("取得: 1地域の失敗は全体を止めない (部分成功)", async () => {
  const snapshot = await fetchRoadClosureSnapshot({
    fetchText: fakeFetchText(new Set(["82"])),
    fetchedAt: FETCHED_AT,
  });
  assert.equal(snapshot.fetchedRegions.length, 9);
  assert.equal(snapshot.failures.length, 1);
  assert.equal(snapshot.failures[0].scope, "mlit:東北地方");
  // 東北の349件は落ちるが、他地域と RSS は残る
  assert.ok(snapshot.drafts.every((d) => d.prefecture !== "青森県"));
  assert.ok(snapshot.drafts.some((d) => d.provider === "nexco-east-rss"));
});

test("取得: RSS の失敗は MLIT 分だけで返す", async () => {
  const snapshot = await fetchRoadClosureSnapshot({
    fetchText: fakeFetchText(new Set(), true),
    fetchedAt: FETCHED_AT,
  });
  assert.equal(snapshot.failures.length, 1);
  assert.equal(snapshot.failures[0].scope, "nexco-east-rss");
  assert.ok(snapshot.drafts.every((d) => d.provider === "mlit"));
});

test("取得: 全て失敗したら RoadClosureSourceError", async () => {
  const source = new RoadClosureSource({
    fetchText: async () => {
      throw new Error("全滅 (テスト)");
    },
    fetchedAt: FETCHED_AT,
  });
  await assert.rejects(source.fetchSnapshot(), RoadClosureSourceError);
});

test("取得: 地域を絞れる (礼節ポリシーの検証用)", async () => {
  const snapshot = await fetchRoadClosureSnapshot({
    fetchText: fakeFetchText(),
    fetchedAt: FETCHED_AT,
    regionCodes: ["90"],
    includeNexcoRss: false,
  });
  assert.deepEqual(snapshot.fetchedRegions, ["沖縄地方"]);
  assert.equal(snapshot.drafts.length, 2);
});
