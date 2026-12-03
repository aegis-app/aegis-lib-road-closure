// ==========================================
// 🔄 道路通行止めの変換 (一覧 HTML / 発表 RSS → 下書き)
// ==========================================
// 📌 変換は純粋関数として実装し、実キャプチャのフィクスチャで
// 期待値 JSON と完全一致させる (SPLIT-PLAN §7.2)。Python 版
// (aegis-lib-road-closure-py) は本ファイルの移植であり、
// 出力の一致を契約テストで固定する
import type {
  RoadClosureCategory,
  RoadClosureDraft,
  RoadClass,
} from "./types.js";

// ------------------------------------------
// 📍 出典の定数
// ------------------------------------------

// 🏛️ 国土交通省「道路情報提供システム」 (政府標準利用規約。
// 出典明記で再利用可)。一覧ページは地域 (地方整備局等) 単位で
// 静的 HTML として5分間隔で再生成される
export const MLIT_BASE_URL = "https://www.road-info-prvs.mlit.go.jp/roadinfo/pc";

// 🗾 地域コード (サイト側の整備局コード 81〜90) と地域名
export const MLIT_REGIONS: readonly { code: string; name: string }[] = [
  { code: "81", name: "北海道地方" },
  { code: "82", name: "東北地方" },
  { code: "83", name: "関東甲信地方" },
  { code: "84", name: "北陸地方" },
  { code: "85", name: "中部地方" },
  { code: "86", name: "近畿地方" },
  { code: "87", name: "中国地方" },
  { code: "88", name: "四国地方" },
  { code: "89", name: "九州地方" },
  { code: "90", name: "沖縄地方" },
];

// 📄 地域別「現在の通行規制」一覧ページの URL
export function mlitListUrl(regionCode: string): string {
  return `${MLIT_BASE_URL}/pcTukokiseiList_${regionCode}_1.html`;
}

// 🗾 都道府県名 (JIS X 0401 のコード順)。一覧の tbody ID 末尾
// 2桁がこのコードに対応する
export const PREFECTURES: readonly string[] = [
  "北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県",
  "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
  "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県",
  "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県",
  "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県",
  "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県",
  "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県",
];

// 📡 NEXCO東日本 (ドラぷら) 「道路交通情報」のお知らせ RSS。
// 公式発表 (記者発表・緊急広報) のタイトルとリンクのみを使う。
// 交通情報そのものの再表示は規約で禁止されているため、
// iHighway 等の交通情報サイトは一切対象にしない (DESIGN.md)
export const NEXCO_RSS_URL = "https://www.driveplaza.com/cms/news/traffic.xml";
export const NEXCO_ADMINISTRATOR = "NEXCO東日本";

// ------------------------------------------
// 🧹 テキスト整形 (Python 版と一致させる)
// ------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

// 🏷️ HTML エンティティの復号 (名前付きの主要なもの + 数値参照)
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith("#")) {
      const isHex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return whole;
    }
    return NAMED_ENTITIES[body] ?? whole;
  });
}

// 🧹 空白の正規化 (全角空白・改行・タブを含む連続空白を半角
// 空白1つへ畳み、前後を落とす)
export function normalizeText(text: string): string {
  return decodeHtmlEntities(text).replace(/\s+/g, " ").trim();
}

// 🏷️ タグを取り除いてテキストだけにする
export function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, "");
}

// ------------------------------------------
// 🗝️ 同一視キー
// ------------------------------------------
// 📌 キーは "road-closure:<管理者>:<路線>:<区間>" (タスク指定)。
// 各部は空白 (全角含む) を全て取り除き、区間接続符を「～」へ
// 統一して決定的にする。表示用の各フィールド自体は出典の
// 表記を保持し、正規化はキー導出のときだけ行う
export function normalizeKeyPart(text: string): string {
  return normalizeText(text)
    .replace(/[ 　]/g, "")
    .replace(/⇔/g, "～")
    .replace(/⇒/g, "～")
    .replace(/→/g, "～")
    .replace(/〜/g, "～");
}

export function buildRoadClosureKey(parts: {
  administrator: string;
  roadName: string;
  section: string;
}): string {
  return [
    "road-closure",
    normalizeKeyPart(parts.administrator),
    normalizeKeyPart(parts.roadName),
    normalizeKeyPart(parts.section),
  ].join(":");
}

// ------------------------------------------
// 📌 原因 → 分類の導出
// ------------------------------------------
// 📌 判定は上から順に最初に当たった規則を使う。出典の原因
// 表記は自由文のため、未知の表記は other に落ちる (元表記は
// causeText に残るので情報は失われない)

// 🌨️ 気象・災害系とみなすキーワード (MLIT 規制原因向け)
const WEATHER_DISASTER_WORDS = [
  "災害", "積雪", "雪", "凍結", "気象", "土砂", "落石", "倒木",
  "冠水", "土石流", "地震", "強風", "大雨", "豪雨", "雨", "風",
  "波", "津波", "雪崩", "損壊", "陥没", "崩壊", "流出", "火災",
];

// 🏗️ MLIT の規制原因表記 → 分類
export function categorizeMlitCause(causeText: string): RoadClosureCategory {
  const t = causeText;
  if (t.includes("事故")) return "accident";
  if (t.includes("落下")) return "debris";
  if (t.includes("故障車")) return "vehicle";
  // 🚨 緊急・復旧系の工事は計画工事と区別する
  if (t.includes("緊急")) return "emergency-work";
  if (t.includes("復旧") && (t.includes("工事") || t.includes("作業"))) {
    return "emergency-work";
  }
  // 🚨 災害に伴う工事 (災害工事・災害復旧作業) も緊急工事扱い
  if (t.includes("災害") && (t.includes("工事") || t.includes("作業"))) {
    return "emergency-work";
  }
  if (WEATHER_DISASTER_WORDS.some((w) => t.includes(w))) {
    return "weather-disaster";
  }
  if (t.includes("工事") || t.includes("作業")) return "planned-work";
  return "other";
}

// 📰 NEXCO 発表タイトル → 分類と、その根拠表記
export function categorizeNexcoTitle(title: string): {
  category: RoadClosureCategory;
  causeText: string;
} {
  const rules: { words: string[]; category: RoadClosureCategory }[] = [
    { words: ["事故"], category: "accident" },
    { words: ["落下"], category: "debris" },
    { words: ["故障車"], category: "vehicle" },
    { words: ["緊急工事", "緊急作業", "復旧工事"], category: "emergency-work" },
    {
      words: ["大雪", "雪", "大雨", "降雨", "雨", "強風", "台風", "災害", "地震"],
      category: "weather-disaster",
    },
    { words: ["工事", "作業"], category: "planned-work" },
    { words: ["緊急"], category: "emergency-work" },
  ];
  for (const rule of rules) {
    for (const word of rule.words) {
      if (title.includes(word)) {
        return { category: rule.category, causeText: word };
      }
    }
  }
  return { category: "other", causeText: "通行止め" };
}

// ------------------------------------------
// 🕐 日時の整形
// ------------------------------------------

// 📅 MLIT 一覧の日付 ("2026/09/03") + 時刻 ("09:00") →
// ISO 8601 JST ("2026-09-03T09:00:00+09:00")。日付が
// "--/--/--" 等で読めない場合は null。日付が読めて時刻だけ
// 読めない場合はその日の 00:00 として扱う (開始日だけが
// 分かる規制が実際に存在するため)
export function mlitDateTime(dateText: string, timeText: string): string | null {
  const d = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(dateText.trim());
  if (!d) return null;
  const t = /^(\d{2}):(\d{2})$/.exec(timeText.trim());
  const hh = t ? t[1] : "00";
  const mm = t ? t[2] : "00";
  return `${d[1]}-${d[2]}-${d[3]}T${hh}:${mm}:00+09:00`;
}

const RFC822_MONTHS: Record<string, string> = {
  Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06",
  Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12",
};

// 📅 RSS の pubDate (RFC 822) → ISO 8601 JST。読めなければ null
export function rfc822ToJstIso(text: string): string | null {
  const m =
    /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s*(\d{2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s+([+-]\d{4})/.exec(
      text.trim(),
    );
  if (!m) return null;
  const offsetMin =
    (Number.parseInt(m[7].slice(1, 3), 10) * 60 +
      Number.parseInt(m[7].slice(3, 5), 10)) *
    (m[7].startsWith("-") ? -1 : 1);
  const utcMs =
    Date.UTC(
      Number.parseInt(m[3], 10),
      Number.parseInt(RFC822_MONTHS[m[2]], 10) - 1,
      Number.parseInt(m[1], 10),
      Number.parseInt(m[4], 10),
      Number.parseInt(m[5], 10),
      Number.parseInt(m[6], 10),
    ) -
    offsetMin * 60000;
  const jst = new Date(utcMs + 9 * 3600000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())}` +
    `T${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}:${pad(jst.getUTCSeconds())}+09:00`
  );
}

// ------------------------------------------
// 🏛️ MLIT 一覧ページの解析
// ------------------------------------------
// 📌 ページ構造 (2026-12-03 実キャプチャで確認):
// - 地域ページ = 都道府県ごとの節の集まり。各節に道路種別
//   ごとの表 (高速道路 kousoku / 国道 kokudo / 都道府県道
//   todofuken) と、冬期通行規制の表 (Toki) がある
// - 表の tbody ID が "<種別>Table(Toki)?<都道府県コード2桁>"
// - 規制1件 = 2つの <tr> (行クラスは roadClosed* = 通行止、
//   other* = その他の規制)。本種別では roadClosed 行だけを
//   対象にする (DESIGN.md のスコープ判断)
// - セルは class smt_ud1〜ud9: ud1=規制種別ラベル、ud2=路線名、
//   ud3=始：地点、ud4=終：地点、ud5=開始/終了の日付、
//   ud6=開始/終了の時刻、ud7=規制延長、ud8=規制原因、ud9=備考
// - 関東・近畿・中国・九州の各地域ページには都道府県道の表が
//   無い (県道は当該地域では本システムの対象外。カバレッジの
//   限界として DESIGN.md に明記)

export interface MlitParseResult {
  drafts: RoadClosureDraft[];
  // ❌ 都道府県単位の解析失敗 (その都道府県だけを落とし、
  // ページ内の他都道府県は通常どおり返す)
  failures: { scope: string; message: string }[];
}

const TBODY_RE =
  /<tbody id="(kousoku|kokudo|todofuken)Table(Toki)?(\d{2})">([\s\S]*?)<\/tbody>/g;
const TR_BLOCK_RE =
  /<tr class="(roadClosed|other|noRoadClosed)[^"]*">[\s\S]*?<\/tr>/g;

const ROAD_CLASS_BY_GROUP: Record<string, RoadClass> = {
  kousoku: "expressway",
  kokudo: "national",
  todofuken: "prefectural",
};

const ADMINISTRATOR_BY_GROUP: Record<string, string> = {
  kousoku: "国土交通省（高速道路）",
  kokudo: "国土交通省",
};

// 🏷️ セル (td.smt_udN) のテキストを取り出す。ホバー表示用の
// 全文 span.strFull がある場合はそちらが全文なので優先する
function cellText(rowHtml: string, cellClass: string): string | null {
  const re = new RegExp(
    `<td[^>]*class="[^"]*${cellClass}[^"]*"[^>]*>([\\s\\S]*?)</td>`,
  );
  const m = re.exec(rowHtml);
  if (!m) return null;
  const full = /<span[^>]*class="[^"]*strFull[^"]*"[^>]*>([\s\S]*?)<\/span>/.exec(
    m[1],
  );
  return normalizeText(stripTags(full ? full[1] : m[1]));
}

function cellTexts(rowHtml: string, cellClass: string): string[] {
  const re = new RegExp(
    `<td[^>]*class="[^"]*${cellClass}[^"]*"[^>]*>([\\s\\S]*?)</td>`,
    "g",
  );
  const out: string[] = [];
  for (const m of rowHtml.matchAll(re)) {
    const full = /<span[^>]*class="[^"]*strFull[^"]*"[^>]*>([\s\S]*?)<\/span>/.exec(
      m[1],
    );
    out.push(normalizeText(stripTags(full ? full[1] : m[1])));
  }
  return out;
}

// 📍 地点セル ("始：古河市上片田" / "終：…") の接頭辞を落とす
function stripPointPrefix(text: string | null, prefix: string): string | null {
  if (text === null) return null;
  const t = text.startsWith(prefix) ? text.slice(prefix.length) : text;
  const trimmed = t.trim();
  return trimmed === "" ? null : trimmed;
}

// 🏛️ 地域別一覧ページ1枚 → 通行止めの下書き群
export function parseMlitListPage(
  html: string,
  regionCode: string,
  options: { fetchedAt: string },
): MlitParseResult {
  const drafts: RoadClosureDraft[] = [];
  const failures: { scope: string; message: string }[] = [];
  const sourceUrl = mlitListUrl(regionCode);
  for (const tbodyMatch of html.matchAll(TBODY_RE)) {
    const [, group, toki, prefCode, body] = tbodyMatch;
    const prefIndex = Number.parseInt(prefCode, 10) - 1;
    const prefecture = PREFECTURES[prefIndex];
    if (prefecture === undefined) {
      failures.push({
        scope: `mlit:${regionCode}/${prefCode}`,
        message: `未知の都道府県コードです: ${prefCode}`,
      });
      continue;
    }
    try {
      drafts.push(
        ...parseMlitTable(body, {
          group,
          winter: toki === "Toki",
          prefecture,
          sourceUrl,
          fetchedAt: options.fetchedAt,
        }),
      );
    } catch (error) {
      failures.push({
        scope: `mlit:${prefecture}`,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { drafts, failures };
}

// 📋 1つの表 (tbody) → その表の通行止めの下書き群
function parseMlitTable(
  body: string,
  ctx: {
    group: string;
    winter: boolean;
    prefecture: string;
    sourceUrl: string;
    fetchedAt: string;
  },
): RoadClosureDraft[] {
  // 🧩 規制1件 = 開始行 (詳細 ID を埋め込む行) + 継続行
  // (終地点・時刻の行) の2つの <tr>。開始行に継続行を
  // 連結してから1件として解析する
  const blocks: { kind: string; html: string }[] = [];
  for (const m of body.matchAll(TR_BLOCK_RE)) {
    blocks.push({ kind: m[1], html: m[0] });
  }
  const drafts: RoadClosureDraft[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.kind !== "roadClosed") continue;
    if (!block.html.includes("tukoKiseiDetail")) continue;
    const next = blocks[i + 1];
    const chunk =
      next && !next.html.includes("tukoKiseiDetail")
        ? block.html + next.html
        : block.html;
    const draft = parseMlitRow(chunk, ctx);
    if (draft) drafts.push(draft);
  }
  return drafts;
}

// 🚧 規制1件分 (開始行+継続行を含む HTML 断片) → 下書き
function parseMlitRow(
  chunk: string,
  ctx: {
    group: string;
    winter: boolean;
    prefecture: string;
    sourceUrl: string;
    fetchedAt: string;
  },
): RoadClosureDraft | null {
  const roadName = cellText(chunk, "smt_ud2");
  if (!roadName) return null;
  const sectionStart = stripPointPrefix(cellText(chunk, "smt_ud3"), "始：");
  const sectionEnd = stripPointPrefix(cellText(chunk, "smt_ud4"), "終：");
  const dates = cellTexts(chunk, "smt_ud5");
  const times = cellTexts(chunk, "smt_ud6");
  const startedAt = mlitDateTime(dates[0] ?? "", times[0] ?? "");
  const liftPlannedAt = mlitDateTime(dates[1] ?? "", times[1] ?? "");
  const causeText = cellText(chunk, "smt_ud8") ?? "";
  const lengthText = cellText(chunk, "smt_ud7");
  const lengthMatch = lengthText ? /^([\d.]+)/.exec(lengthText) : null;
  const lengthKm = lengthMatch ? Number.parseFloat(lengthMatch[1]) : null;
  const note = cellText(chunk, "smt_ud9");
  const section =
    sectionStart && sectionEnd && sectionStart !== sectionEnd
      ? `${sectionStart}～${sectionEnd}`
      : (sectionStart ?? sectionEnd ?? "");
  if (section === "") return null;
  const administrator =
    ctx.group === "todofuken"
      ? ctx.prefecture
      : (ADMINISTRATOR_BY_GROUP[ctx.group] ?? "国土交通省");
  const category = categorizeMlitCause(causeText);
  return {
    kind: "road-closure",
    key: buildRoadClosureKey({ administrator, roadName, section }),
    provider: "mlit",
    administrator,
    roadName,
    routeCode: null,
    direction: null,
    section,
    sectionStart,
    sectionEnd,
    category,
    causeText,
    status: "active",
    startedAt,
    liftPlannedAt,
    announcedAt: null,
    prefecture: ctx.prefecture,
    roadClass: ROAD_CLASS_BY_GROUP[ctx.group] ?? null,
    winter: ctx.winter,
    lengthKm: lengthKm !== null && Number.isFinite(lengthKm) ? lengthKm : null,
    note: note === "" ? null : note,
    title: `${roadName} ${section} 通行止（${causeText}）`,
    time: startedAt ?? ctx.fetchedAt,
    sourceUrl: ctx.sourceUrl,
  };
}

// ------------------------------------------
// 📰 NEXCO東日本 発表 RSS の解析
// ------------------------------------------

export interface NexcoRssItem {
  title: string;
  link: string;
  publishedAt: string | null;
}

// 🏷️ RSS 2.0 の <item> を取り出す (タイトル・リンク・日付のみ)
export function parseNexcoRss(xml: string): NexcoRssItem[] {
  const items: NexcoRssItem[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const body = m[1];
    const pick = (tag: string): string | null => {
      const mm = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(body);
      if (!mm) return null;
      const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(mm[1].trim());
      return normalizeText(cdata ? cdata[1] : mm[1]);
    };
    const title = pick("title");
    const link = pick("link");
    if (!title || !link) continue;
    const pubDate = pick("pubDate");
    items.push({
      title,
      link,
      publishedAt: pubDate ? rfc822ToJstIso(pubDate) : null,
    });
  }
  return items;
}

// 📌 RSS からイベント化する発表の条件: 通行止め・閉鎖の実施
// 発表に限る。解除・可能性・見込み・渋滞予測などの発表は
// 「現在の通行止め」ではないため対象外 (解除の検知はハブ側が
// MLIT スナップショットの消失で行う。DESIGN.md)
export function isNexcoClosureTitle(title: string): boolean {
  if (title.includes("解除")) return false;
  if (title.includes("可能性")) return false;
  if (title.includes("渋滞予測")) return false;
  return title.includes("通行止") || title.includes("閉鎖");
}

const ROAD_NAME_SUFFIXES = [
  "自動車道",
  "中央連絡道",
  "連絡道",
  "高速道路",
  "道路",
  "新道",
  "ライン",
  "バイパス",
  "道",
];

// 📰 発表タイトル → 路線名・方向・区間の抽出。路線名が
// 確実に取れない発表 (地方単位の総括発表など) は null を
// 返し、イベント化しない (キー [管理者:路線:区間] を
// 組めないため。DESIGN.md)
// 📌 路線番号の括弧は 【 】 (U+3010/U+3011) で、正規表現内
// ではエスケープ表記にする
export function parseNexcoTitle(title: string): {
  roadName: string;
  routeCode: string | null;
  direction: string | null;
  section: string;
  sectionStart: string | null;
  sectionEnd: string | null;
} | null {
  let rest = normalizeText(title);
  // 🧹 先頭の報数表記 (（第1報） 等) を落とす
  rest = rest.replace(/^（[^）]*報[^）]*）\s*/, "");
  // 🔢 路線番号 (E5・C4 等、先頭の 【…】 が対象。複合は / 連結)
  const codes: string[] = [];
  rest = rest.replace(/^((?:\u3010[^\u3011]+\u3011)+)\s*/, (whole) => {
    for (const c of whole.matchAll(/\u3010([^\u3011]+)\u3011/g)) {
      codes.push(c[1]);
    }
    return "";
  });
  let routeCode: string | null = codes.length > 0 ? codes.join("/") : null;
  // 🔢 括弧なしの先頭路線番号 (例: "C4 首都圏中央連絡自動車道")
  if (routeCode === null) {
    const bare = /^([A-Z]{1,2}\d{1,3}[A-Z]?)\s+/.exec(rest);
    if (bare) {
      routeCode = bare[1];
      rest = rest.slice(bare[0].length);
    }
  }
  // 🧩 "札幌南 IC" のような空白入り IC 表記を詰める
  rest = rest.replace(/([^\s])\s+(IC|JCT|PA|SA|インターチェンジ)/g, "$1$2");
  // 🛣️ 路線名 = 先頭から空白・括弧までの語句で、道路らしい
  // 語尾で終わるもの (国道N号も路線名として認める)
  const headMatch = /^([^\s（]+)/.exec(rest);
  if (!headMatch) return null;
  const roadName = headMatch[1];
  const isRoadName =
    ROAD_NAME_SUFFIXES.some((s) => roadName.endsWith(s)) ||
    /^国道[0-9０-９]+号$/.test(roadName);
  if (!isRoadName) return null;
  // 🧭 方向
  let direction: string | null = null;
  if (rest.includes("内・外回り")) direction = "内・外回り";
  else if (rest.includes("内外回り")) direction = "内・外回り";
  else if (rest.includes("両方向")) direction = "両方向";
  else if (rest.includes("上り線")) direction = "上り";
  else if (rest.includes("下り線")) direction = "下り";
  else if (rest.includes("上下線")) direction = "上下";
  else if (rest.includes("内回り")) direction = "内回り";
  else if (rest.includes("外回り")) direction = "外回り";
  else {
    const going = /(東行き|西行き|南行き|北行き)/.exec(rest);
    if (going) direction = going[1];
  }
  // 📍 区間 (IC・JCT 等の対、無ければ単独の IC 等)
  const pair =
    /([^\s（）]+?(?:IC|JCT|PA|SA|インターチェンジ))\s*(?:⇔|～|〜|⇒|→)\s*([^\s（）]+?(?:IC|JCT|PA|SA|インターチェンジ))/.exec(
      rest,
    );
  if (pair) {
    return {
      roadName,
      routeCode,
      direction,
      section: `${pair[1]}～${pair[2]}`,
      sectionStart: pair[1],
      sectionEnd: pair[2],
    };
  }
  const single = /([^\s（）]+?(?:IC|JCT|インターチェンジ))/.exec(rest);
  if (single) {
    return {
      roadName,
      routeCode,
      direction,
      section: single[1],
      sectionStart: single[1],
      sectionEnd: null,
    };
  }
  return null;
}
// 📰 RSS アイテム → 下書き (対象外・抽出不能は null)
export function nexcoItemToDraft(
  item: NexcoRssItem,
  options: { fetchedAt: string },
): RoadClosureDraft | null {
  if (!isNexcoClosureTitle(item.title)) return null;
  const parsed = parseNexcoTitle(item.title);
  if (!parsed) return null;
  const { category, causeText } = categorizeNexcoTitle(item.title);
  return {
    kind: "road-closure",
    key: buildRoadClosureKey({
      administrator: NEXCO_ADMINISTRATOR,
      roadName: parsed.roadName,
      section: parsed.section,
    }),
    provider: "nexco-east-rss",
    administrator: NEXCO_ADMINISTRATOR,
    roadName: parsed.roadName,
    routeCode: parsed.routeCode,
    direction: parsed.direction,
    section: parsed.section,
    sectionStart: parsed.sectionStart,
    sectionEnd: parsed.sectionEnd,
    category,
    causeText,
    status: "active",
    startedAt: null,
    liftPlannedAt: null,
    announcedAt: item.publishedAt,
    prefecture: null,
    roadClass: "expressway",
    winter: false,
    lengthKm: null,
    note: null,
    title: item.title,
    time: item.publishedAt ?? options.fetchedAt,
    sourceUrl: item.link,
  };
}
