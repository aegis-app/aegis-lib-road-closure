// ==========================================
// 🛣️ 道路通行止めのイベント型
// ==========================================
// 📌 国土交通省「道路情報提供システム」の通行規制一覧 (現在の
// 通行止め) と、NEXCO東日本 (ドラぷら) の発表 RSS を単一の
// 種別 road-closure として取り込むための型。封筒
// (A2sEventBase) は aegis-lib-core が正で、本ファイルは
// road-closure 固有の形だけを持つ (SPLIT-PLAN §2)
// 📌 スナップショット型: 本ライブラリは「現在有効な通行止めの
// 全リスト」を毎回返す (川の防災情報の river と同じ作法)。
// 解除の検知 (前回リストからの消失) はハブ側の責務であり、
// ライブラリは status を常に "active" として発行する
// 📌 対象外 (DESIGN.md 参照): JARTIC の渋滞・規制データは
// 業務契約 (Jシステム) が必要なため一切使わない。NEXCO の
// 交通情報サイトのスクレイピングも利用規約 (再表示禁止) の
// ため行わない。補助経路は公式発表 RSS のみ
import type { A2sEventBase } from "aegis-lib-core";

// 📌 通行止めの原因分類。出典の原因表記 (MLIT の規制原因、
// NEXCO 発表タイトル) から決定規則で導く (convert.ts)。
// 元表記は causeText にそのまま残す
export type RoadClosureCategory =
  | "accident" // 事故 (事故捜査・再見分を含む)
  | "debris" // 落下物
  | "vehicle" // 故障車
  | "emergency-work" // 緊急工事・災害復旧工事など急を要する工事
  | "weather-disaster" // 気象・災害 (積雪・凍結・土砂崩れ・災害等)
  | "planned-work" // 計画工事・作業 (工事・除草作業・点検等)
  | "other"; // その他・不明

// 📌 どちらの提供元から来た下書きか。封筒の source (経路) は
// 両提供元とも "mlit-road" で単一に扱う (ハブ配線は DESIGN.md)
export type RoadClosureProvider = "mlit" | "nexco-east-rss";

// 📌 道路種別 (MLIT 一覧のグルーピングに対応)
export type RoadClass = "expressway" | "national" | "prefectural";

export interface RoadClosureEvent extends A2sEventBase {
kind: "road-closure";
// 📌 提供元 (mlit = 道路情報提供システムの一覧、
// nexco-east-rss = ドラぷら発表 RSS)
provider: RoadClosureProvider;
// 🏢 管理者表記。MLIT は一覧のグルーピングからの導出:
// 国道は「国土交通省」、高速道路 (国交省分) は区別して
// 「国土交通省（高速道路）」、都道府県道は都道府県名。
// 実際の道路管理者 (NEXCO・都道府県の道路管理者等) と
// 異なる場合がある (DESIGN.md)。RSS は「NEXCO東日本」
administrator: string;
// 🛣️ 路線名 (例: 国道4号 / 道道3号 札幌夕張線 / 東北自動車道)
roadName: string;
// 🔢 路線番号 (E5 等。RSS タイトルのからのみ得られ、
// MLIT 一覧には無いため MLIT 由来は null)
routeCode: string | null;
// 🧭 方向 (上り / 下り / 上下 / 両方向 / 内・外回り 等)。
// MLIT 一覧表には方向の記載が無いため MLIT 由来は null
// (詳細ページにはあるが、数百件の詳細取得は礼節上行わない。
// DESIGN.md)。RSS はタイトル表記から抽出する
direction: string | null;
// 📍 区間表記 ("<開始地点>～<終了地点>"。開始=終了の地点型は
// 地点のみ)。同一視キーの構成要素
section: string;
// 📍 区間開始地点 (MLIT の「始：」。RSS で抽出できない場合は null)
sectionStart: string | null;
// 📍 区間終了地点 (MLIT の「終：」。同上)
sectionEnd: string | null;
// 📌 原因分類 (causeText からの導出)
category: RoadClosureCategory;
// 📝 出典の原因表記そのまま (MLIT の規制原因 / RSS は分類の
// 根拠となったタイトル内の表記)
causeText: string;
// 📌 常に "active" (スナップショット意味論。解除検知はハブ側)
status: "active";
// 🕐 規制開始日時 (ISO 8601 JST)。出典が示す場合のみ。
// MLIT は一覧の規制開始日時、RSS はタイトルに日時が無いため
// null (発表時刻は announcedAt)
startedAt: string | null;
// 🕐 規制解除予定日時 (ISO 8601 JST)。MLIT 一覧の
// 規制解除予定日時。未定 ("--/--/--") は null
liftPlannedAt: string | null;
// 🕐 発表時刻 (RSS の pubDate。MLIT 由来は null)
announcedAt: string | null;
// 📍 都道府県名 (JIS 順の正式名)。MLIT は一覧の都道府県
// コードから解決する。RSS タイトルからは確実に決められない
// ため null
prefecture: string | null;
// 📌 道路種別。RSS 由来は高速道路扱い ("expressway")
roadClass: RoadClass | null;
// ❄️ 冬期通行規制 (冬期通行止め) の一覧由来かどうか (MLIT)
winter: boolean;
// 📏 規制延長 (km)。MLIT 一覧の記載。RSS 由来は null
lengthKm: number | null;
// 📝 備考 (MLIT 一覧の備考欄。空欄は null)
note: string | null;
// 📰 見出し (MLIT は「<路線名> <区間> 通行止（<原因>）」の
// 組み立て、RSS は発表タイトルそのまま)
title: string;
// 🕐 代表時刻 (= startedAt?? announcedAt?? 取得時刻)
time: string;
// 🔗 出典 URL (MLIT は地域別一覧ページ、RSS は発表記事)
sourceUrl: string;
}

export type RoadClosureDraft = Omit<
RoadClosureEvent,
"id" | "source" | "sources" | "receivedAt" | "updatedAt"
>;
