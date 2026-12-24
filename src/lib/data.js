// scripts/fetch-notion.mjs が生成した JSON を読み込むだけの薄い層。
// データの形は fetch-notion.mjs の assemble() を参照。
import pcs from '../data/pcs.json';
import played from '../data/played.json';
import own from '../data/own.json';
import rulebooks from '../data/rulebooks.json';
import site from '../data/site.json';
import updates from '../data/updates.json';
import links from '../data/links.json';

export { pcs, played, own, rulebooks, site, updates, links };

// システム名 -> チップの色（Notion の select 色を少し落としたもの）
export const SYSTEM_COLORS = {
  'CoC': '#8a5a44', 'N◎VA': '#b06a8a', '聖杯戦争TRPG': '#5b7fa6',
  'ステラナイツ': '#a68a3c', 'マギロギ': '#7a6aa8', 'インセイン': '#5f9271',
  '少女展爛会': '#c08a4e', '少女展覧会': '#c08a4e', '少年展覧会': '#7d7d7d',
  'ネクロニカ': '#9a9a9a', '呪印感染': '#6e6e6e', 'アンサング・デュエット': '#8a6aa8',
  'Ventangle': '#8a6aa8', 'ダブルクロス': '#a85a5a', '神我狩': '#b07a4e',
  'ログ・ホライズンTRPG': '#a85a5a', 'フタリソウサ': '#b06a8a',
  'トーチベアラー': '#5b7fa6', 'ケダモノオペラ': '#b07a4e',
};

// 配列をキーでグループ化（出現順を保持）
export function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const k = row[key] || 'その他';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  return [...groups.entries()];
}
