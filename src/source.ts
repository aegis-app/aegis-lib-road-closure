// ==========================================
// 📡 道路通行止めの取得 (MLIT 一覧 + NEXCO東日本 RSS)
// ==========================================
// 📌 礼節ポリシー: 一覧は API ではなく公開ページのため、
// 取得は地域ページ10枚 + RSS 1本に限る (詳細ページの
// 大量取得はしない)。地域取得は同時実行数を絞り (既定3)、
// ハブ側の巡回間隔は10分を想定する (DESIGN.md)
// 📌 部分成功の作法: 1地域・1都道府県の失敗は全体を止め
// ない (failures に記録)。空の一覧は正常 (通行止め無し)。
// 全ての取得が失敗した場合だけ例外にする
import { createFetchText, describeError, type FetchTextFn } from "aegis-lib-core";
import {
  MLIT_REGIONS,
  NEXCO_RSS_URL,
  mlitListUrl,
  nexcoItemToDraft,
  parseMlitListPage,
  parseNexcoRss,
} from "./convert.js";
import type { RoadClosureDraft } from "./types.js";

// 📦 取得の失敗記録 (スコープ単位)
export interface RoadClosureFailure {
  // 🏷️ 失敗したスコープ ("mlit:<地域名>" / "mlit:<都道府県名>"
  // / "nexco-east-rss")
  scope: string;
  message: string;
}

// 📦 通行止めスナップショット (利用側がハブのストアへ流す形)
export interface RoadClosureSnapshot {
  // 📥 現在有効な通行止めの下書き全件 (キーで重複排除済み)
  drafts: RoadClosureDraft[];
  // ✅ 取得に成功した MLIT 地域名
  fetchedRegions: string[];
  // ❌ 取得・解析に失敗したスコープと理由
  failures: RoadClosureFailure[];
}

// 📦 取得オプション
export interface RoadClosureFetchOptions {
  // 🔄 MLIT 地域ページの同時取得数 (既定3)
  concurrency?: number;
  // 🗾 対象地域コード (既定は全10地域)
  regionCodes?: string[];
  // 📰 NEXCO東日本 RSS を含めるか (既定 true)
  includeNexcoRss?: boolean;
  // 🧪 取得関数の差し替え口 (テスト用)
  fetchText?: FetchTextFn;
  // 🕐 取得時刻 (ISO 8601。テスト用に差し替え可能)
  fetchedAt?: string;
}

// ❌ 全ての取得が失敗したときの例外
export class RoadClosureSourceError extends Error {
  readonly failures: RoadClosureFailure[];
  constructor(failures: RoadClosureFailure[]) {
    super(
      `道路通行止めの取得に全て失敗しました: ${failures
        .map((f) => `${f.scope}: ${f.message}`)
        .join("; ")}`,
    );
    this.name = "RoadClosureSourceError";
    this.failures = failures;
  }
}

// 🌐 既定の取得関数 (core の fetch-text。ページが大きいため
// タイムアウトは30秒に延ばす)
const defaultFetchText: FetchTextFn = createFetchText({
  label: "道路情報ページ",
  logTag: "road-closure",
  timeoutMs: 30000,
});

// 🛣️ 道路通行止めソース
export class RoadClosureSource {
  private readonly options: RoadClosureFetchOptions;

  constructor(options: RoadClosureFetchOptions = {}) {
    this.options = options;
  }

  // 📡 現在の通行止め全件を取得する
  async fetchSnapshot(): Promise<RoadClosureSnapshot> {
    const fetchText = this.options.fetchText ?? defaultFetchText;
    const fetchedAt = this.options.fetchedAt ?? new Date().toISOString();
    const concurrency = Math.max(
      1,
      Math.trunc(this.options.concurrency ?? 3),
    );
    const regionCodes = this.options.regionCodes ?? MLIT_REGIONS.map((r) => r.code);
    const failures: RoadClosureFailure[] = [];
    const draftsByKey = new Map<string, RoadClosureDraft>();
    const fetchedRegions: string[] = [];

    // 🏛️ MLIT 地域ページ (同時実行数を絞って順に巡回)
    const regionNameByCode = new Map(MLIT_REGIONS.map((r) => [r.code, r.name]));
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < regionCodes.length) {
        const code = regionCodes[next++];
        const regionName = regionNameByCode.get(code) ?? code;
        try {
          const html = await fetchText(mlitListUrl(code));
          const parsed = parseMlitListPage(html, code, { fetchedAt });
          for (const draft of parsed.drafts) {
            if (!draftsByKey.has(draft.key)) draftsByKey.set(draft.key, draft);
          }
          failures.push(...parsed.failures);
          fetchedRegions.push(regionName);
        } catch (error) {
          failures.push({
            scope: `mlit:${regionName}`,
            message: describeError(error),
          });
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, regionCodes.length) }, worker),
    );

    // 📰 NEXCO東日本 発表 RSS (補助経路。失敗しても MLIT 分は返す)
    let rssOk = false;
    if (this.options.includeNexcoRss ?? true) {
      try {
        const xml = await fetchText(NEXCO_RSS_URL);
        for (const item of parseNexcoRss(xml)) {
          const draft = nexcoItemToDraft(item, { fetchedAt });
          if (draft && !draftsByKey.has(draft.key)) {
            draftsByKey.set(draft.key, draft);
          }
        }
        rssOk = true;
      } catch (error) {
        failures.push({
          scope: "nexco-east-rss",
          message: describeError(error),
        });
      }
    }

    // ❌ 何も取得できなかった場合だけ例外 (部分成功は正常)
    const attempted = regionCodes.length + ((this.options.includeNexcoRss ?? true) ? 1 : 0);
    const succeeded = fetchedRegions.length + (rssOk ? 1 : 0);
    if (attempted > 0 && succeeded === 0) {
      throw new RoadClosureSourceError(failures);
    }
    return {
      drafts: [...draftsByKey.values()],
      fetchedRegions,
      failures,
    };
  }
}

// 📡 既定設定で1回だけ取得する便利関数
export function fetchRoadClosureSnapshot(
  options: RoadClosureFetchOptions = {},
): Promise<RoadClosureSnapshot> {
  return new RoadClosureSource(options).fetchSnapshot();
}
