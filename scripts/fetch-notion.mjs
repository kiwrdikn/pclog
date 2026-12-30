// Notion から PClog のデータを取ってきて src/data/*.json と public/images/ を生成する。
//
// 通常経路: NOTION_TOKEN（Notion インテグレーションのトークン）で公式APIを叩く。
//   インテグレーションに PClog ページ（配下のDB含む）を共有しておくこと。
// フォールバック: トークンが無く、source/ に取得済みJSONがある場合（Muse 環境）は
//   そちらを変換する。Netlify / ローカル更新では通常経路が使われる。
import { Client } from '@notionhq/client';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA_DIR = path.join(ROOT, 'src/data');
const IMAGE_DIR = path.join(ROOT, 'public/images');

// PClog ページに埋め込まれているデータソース（collection:// のID）
const TOP_PAGE_ID = '4b415fc2-12ba-459e-9fae-85bd6b817a71';
const DATA_SOURCES = {
  pclist: '7b847502-e492-46c6-ba44-467f8fd285ef',
  scenario: '78d25668-34b8-4efc-a45b-eb25c3e32e9e',
  rulebooks: '33741dc9-f3cb-4af6-8135-d99ef73b9326',
  tags: '44026f3f-f2e7-800d-bc68-000b7a4f3484',
  links: '44026f3f-f2e7-80e0-a6a1-000b5dba2134',
};

await fs.mkdir(DATA_DIR, { recursive: true });
await fs.mkdir(path.join(IMAGE_DIR, 'thumbs'), { recursive: true });

// ---------- 画像: ダウンロードして webp 化 ----------
const imageJobs = new Map(); // 保存名 -> {source, force, width}
function registerImage(name, source, options = {}) {
  if (!imageJobs.has(name)) imageJobs.set(name, { source, ...options });
  return {
    src: `/images/${name}.webp`,
    thumb: `/images/thumbs/${name}.webp`,
  };
}
async function buildImages() {
  let done = 0;
  for (const [name, { source, force = false, width = 1200 }] of imageJobs) {
    const dest = path.join(IMAGE_DIR, `${name}.webp`);
    const thumb = path.join(IMAGE_DIR, 'thumbs', `${name}.webp`);
    if (!force) {
      try {
        await fs.access(dest); await fs.access(thumb);
        done++; continue; // 既にあるものは再利用（カバー画像は毎回取り直す）
      } catch { /* 生成する */ }
    }
    let input;
    if (source.startsWith('http')) {
      const res = await fetch(source);
      if (!res.ok) { console.warn(`image fetch failed: ${name} ${res.status}`); continue; }
      input = Buffer.from(await res.arrayBuffer());
    } else {
      try { input = await fs.readFile(source); }
      catch { continue; } // 原本が無い画像はプレースホルダ表示になる
    }
    await sharp(input).resize({ width, withoutEnlargement: true })
      .webp({ quality: 82 }).toFile(dest);
    await sharp(input).resize({ width: 480, withoutEnlargement: true })
      .webp({ quality: 82 }).toFile(thumb);
    done++;
  }
  console.log(`images: ${done}/${imageJobs.size}`);
}

// ---------- favicon: Notion トップページのアイコンから生成 ----------
let faviconSource = null; // {url} か {emoji}
async function buildFavicon() {
  if (!faviconSource) { console.log('favicon: アイコン未設定'); return; }
  const dest = path.join(ROOT, 'public/favicon.png');
  try {
    let input;
    if (faviconSource.emoji) {
      input = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">` +
        `<text x="64" y="96" font-size="96" text-anchor="middle">${faviconSource.emoji}</text></svg>`);
    } else {
      const res = await fetch(faviconSource.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      input = Buffer.from(await res.arrayBuffer());
    }
    await sharp(input).resize(128, 128, { fit: 'cover' }).png().toFile(dest);
    console.log('favicon: public/favicon.png');
  } catch (e) {
    console.warn(`favicon 生成失敗: ${e.message}`);
  }
}

// ---------- 共通: 正規化データの組み立て ----------
function assemble({ pcs, played, own, rulebooks, site, links = [] }) {
  const pcById = new Map(pcs.map((pc) => [pc.id, pc]));
  const scenarios = [...played, ...own];
  for (const sc of scenarios) {
    sc.pcs = (sc.characterIds ?? [])
      .map((id) => pcById.get(id))
      .filter(Boolean)
      .map((pc) => ({ name: pc.name, fileId: pc.fileId }));
    delete sc.characterIds;
  }
  for (const pc of pcs) {
    pc.scenarios = scenarios
      .filter((sc) => sc.pcs.some((p) => p.fileId === pc.fileId))
      .map((sc) => ({ name: sc.name, system: sc.system, pcs: sc.pcs }));
    pc.thumb = pc.icon ?? firstImageThumb(pc.blocks);
  }
  // 本文中の他PCへの内部リンク（メンション / Notion URL）はサイト内のPCページへ差し替える
  const rewriteRich = (rich) => {
    for (const r of rich ?? []) {
      if (!r.href) continue;
      const id = r.href.replaceAll('-', '').match(/[0-9a-f]{32}/)?.[0];
      const target = id && pcById.get(id);
      if (target) {
        r.href = `/characters/${target.fileId}/`;
        r.internal = true;
      }
    }
  };
  const rewriteBlocks = (blocks) => (blocks ?? []).flatMap((b) => {
    rewriteRich(b.rich);
    for (const item of b.items ?? []) rewriteRich(item);
    if (b.children) b.children = rewriteBlocks(b.children);
    for (const col of b.columns ?? []) col.children = rewriteBlocks(col.children);
    if (b.type === 'pageLink') {
      const target = pcById.get(b.pageId);
      return target
        ? [{ type: 'paragraph',
             rich: [{ text: target.name, href: `/characters/${target.fileId}/`,
                      internal: true }] }]
        : [];
    }
    return [b];
  });
  for (const pc of pcs) pc.blocks = rewriteBlocks(pc.blocks);
  if (site.intro) for (const rich of site.intro) rewriteRich(rich);

  // 更新履歴: 追加日（JST）ごとにまとめる。日付が分からないものは入れない
  const jstDate = (iso) => {
    const t = Date.parse(iso ?? '');
    return Number.isNaN(t) ? null
      : new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
  };
  const byDate = new Map();
  const addUpdate = (iso, item) => {
    const date = jstDate(iso);
    if (!date) return;
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(item);
  };
  for (const pc of pcs) {
    addUpdate(pc.createdAt,
      { kind: 'pc', name: pc.name, system: pc.system, fileId: pc.fileId });
    delete pc.createdAt;
  }
  for (const sc of scenarios) {
    addUpdate(sc.createdAt, { kind: 'scenario', name: sc.name, system: sc.system });
    delete sc.createdAt;
  }
  for (const rb of rulebooks) {
    addUpdate(rb.createdAt, { kind: 'rulebook', name: rb.name });
    delete rb.createdAt;
  }
  const updates = [...byDate.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, items]) => ({ date, items }));
  return { pcs, played, own, rulebooks, site, updates, links };
}
function firstImageThumb(blocks) {
  for (const b of blocks ?? []) {
    if (b.type === 'image') return b.thumb;
    const inner = b.children ?? b.columns?.flatMap((c) => c.children) ?? [];
    const found = firstImageThumb(inner);
    if (found) return found;
  }
  return null;
}
async function save(data) {
  for (const [name, rows] of Object.entries(data)) {
    await fs.writeFile(path.join(DATA_DIR, `${name}.json`),
      JSON.stringify(rows, null, 2));
    console.log(`${name}: ${Array.isArray(rows) ? rows.length : 'ok'}`);
  }
}

// =====================================================================
// 通常経路: Notion 公式API
// =====================================================================
const plain = (rich) => (rich ?? []).map((r) => r.plain_text).join('').trim();
const richText = (rich) => (rich ?? []).map((r) => ({
  text: r.plain_text,
  bold: r.annotations?.bold ?? false,
  italic: r.annotations?.italic ?? false,
  href: r.href ?? null,
}));

function prop(page, name) { return page.properties?.[name]; }
function propText(page, name) {
  const p = prop(page, name);
  if (!p) return '';
  if (p.type === 'title') return plain(p.title);
  if (p.type === 'rich_text') return plain(p.rich_text);
  if (p.type === 'url') return p.url ?? '';
  if (p.type === 'select') return p.select?.name ?? '';
  if (p.type === 'multi_select') return p.multi_select.map((o) => o.name);
  return '';
}

async function queryAll(notion, dataSourceId, filter, sorts) {
  const rows = [];
  let cursor;
  do {
    const res = await notion.dataSources.query({
      data_source_id: dataSourceId, filter, sorts,
      start_cursor: cursor, page_size: 100,
    });
    rows.push(...res.results);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return rows;
}

async function fetchBlocks(notion, blockId) {
  const blocks = [];
  let cursor;
  do {
    const res = await notion.blocks.children.list({
      block_id: blockId, start_cursor: cursor, page_size: 100,
    });
    blocks.push(...res.results);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);

  const out = [];
  for (const block of blocks) {
    const type = block.type;
    const body = block[type] ?? {};
    if (type === 'paragraph' || type === 'quote' || type === 'callout') {
      if (plain(body.rich_text)) {
        out.push({ type: type === 'paragraph' ? 'paragraph' : 'quote',
                   rich: richText(body.rich_text) });
      }
    } else if (type.startsWith('heading_')) {
      const level = Number(type.at(-1)) + 1;
      if (body.is_toggleable) {
        out.push({ type: 'toggle', summary: plain(body.rich_text), level,
                   children: block.has_children
                     ? await fetchBlocks(notion, block.id) : [] });
      } else {
        out.push({ type: 'heading', level, rich: richText(body.rich_text) });
        if (block.has_children) out.push(...await fetchBlocks(notion, block.id));
      }
    } else if (type === 'bulleted_list_item' || type === 'numbered_list_item') {
      const item = richText(body.rich_text);
      const last = out.at(-1);
      if (last?.type === 'list') last.items.push(item);
      else out.push({ type: 'list', items: [item] });
    } else if (type === 'toggle') {
      out.push({ type: 'toggle', summary: plain(body.rich_text),
                 children: await fetchBlocks(notion, block.id) });
    } else if (type === 'image') {
      const url = body.file?.url ?? body.external?.url;
      if (url) {
        const name = block.id.replaceAll('-', '').slice(-8);
        out.push({ type: 'image', ...registerImage(name, url) });
      }
    } else if (type === 'column_list') {
      const columns = [];
      const cols = await notion.blocks.children.list({ block_id: block.id });
      for (const col of cols.results) {
        columns.push({ ratio: 50, children: await fetchBlocks(notion, col.id) });
      }
      out.push({ type: 'columns', columns });
    } else if (type === 'divider') {
      out.push({ type: 'divider' });
    } else if (type === 'link_to_page' && body.page_id) {
      out.push({ type: 'pageLink', pageId: body.page_id.replaceAll('-', '') });
    }
    // それ以外のブロック種別は現状 PClog では未使用のため無視
  }
  return out;
}

async function fetchFromApi(token) {
  const notion = new Client({ auth: token });

  const pcPages = await queryAll(notion, DATA_SOURCES.pclist,
    { property: 'Published', checkbox: { equals: true } },
    [{ timestamp: 'created_time', direction: 'descending' }]);
  const tagPages = await queryAll(notion, DATA_SOURCES.tags);
  // 「非公開」チェック済みのタグは存在しないものとして扱う（表示・検索とも対象外）。
  // タグの同一性は名前だけでは決まらない（同名タグが複数システムにある）ので、
  // 種別（PC特徴 / システム固有）とカテゴリとシステムも一緒に持つ。
  const tagById = new Map(tagPages
    .filter((page) => !prop(page, '非公開')?.checkbox)
    .map((page) => [
      page.id.replaceAll('-', ''),
      {
        name: plain(Object.values(page.properties)
          .find((p) => p.type === 'title')?.title),
        kind: propText(page, '種別'),
        category: propText(page, 'カテゴリ'),
        system: propText(page, 'システム'),
      },
    ]));
  const pcs = [];
  for (const page of pcPages) {
    const id = page.id.replaceAll('-', '');
    const iconUrl = page.icon?.file?.url ?? page.icon?.external?.url
      ?? page.icon?.custom_icon?.url;
    pcs.push({
      id, fileId: id.slice(-8),
      icon: iconUrl
        ? registerImage(`icon-${id.slice(-8)}`, iconUrl, { force: true, width: 512 }).src
        : null,
      name: propText(page, 'Page'),
      slug: propText(page, 'Slug'),
      system: propText(page, 'System'),
      sheetUrl: prop(page, 'キャラシ非公開')?.checkbox ? '' : propText(page, 'URL'),
      imgCredit: propText(page, 'imgTxt'),
      imgCreditUrl: propText(page, 'imgUrl'),
      gender: propText(page, '性別'),
      occupation: propText(page, '職業'),
      status: propText(page, '状況'),
      tags: (prop(page, 'tag')?.relation ?? [])
        .map((r) => tagById.get(r.id.replaceAll('-', ''))).filter(Boolean),
      createdAt: page.created_time,
      blocks: await fetchBlocks(notion, page.id),
    });
    console.log(`pc: ${pcs.at(-1).name}`);
  }

  const scenarioRows = (pages) => pages.map((page) => ({
    name: propText(page, 'name'),
    system: propText(page, 'system'),
    memo: propText(page, 'memo'),
    url: propText(page, 'URL'),
    characterIds: (prop(page, 'Character')?.relation ?? [])
      .map((r) => r.id.replaceAll('-', '')),
    createdAt: page.created_time,
  }));
  const played = scenarioRows(await queryAll(notion, DATA_SOURCES.scenario, {
    and: [
      { property: 'Character', relation: { is_not_empty: true } },
      { property: 'status', select: { equals: 'たぶん一般に公開されてるシナリオ' } },
    ],
  }));
  const own = scenarioRows(await queryAll(notion, DATA_SOURCES.scenario,
    { property: 'status', select: { equals: '大根の自作' } }));

  const rulebookPages = await queryAll(notion, DATA_SOURCES.rulebooks, undefined,
    [{ property: 'プレイ状況', direction: 'ascending' }]);
  const rulebooks = rulebookPages.map((page) => ({
    createdAt: page.created_time,
    name: propText(page, 'システム名'),
    status: propText(page, 'プレイ状況'),
    supplements: propText(page, 'サプリ所持状況')
      .split('\n').map((s) => s.replace(/^[•・\s]+/, '').trim()).filter(Boolean),
  }));

  const linkPages = await queryAll(notion, DATA_SOURCES.links);
  const links = linkPages.map((page) => {
    const file = prop(page, 'ファイル&メディア')?.files?.[0];
    const bannerUrl = file?.file?.url ?? file?.external?.url;
    const id = page.id.replaceAll('-', '');
    return {
      name: propText(page, 'Name'),
      url: propText(page, 'url'),
      description: propText(page, '説明'),
      banner: bannerUrl
        ? registerImage(`link-${id.slice(-8)}`, bannerUrl, { force: true }).src
        : null,
    };
  }).filter((link) => link.url);

  const topPage = await notion.pages.retrieve({ page_id: TOP_PAGE_ID });
  const titleProp = Object.values(topPage.properties).find((p) => p.type === 'title');
  const topBlocks = await fetchBlocks(notion, TOP_PAGE_ID);
  const intro = [];
  for (const block of topBlocks) {
    if (block.type !== 'paragraph') break;
    intro.push(block.rich);
  }
  const icon = topPage.icon;
  faviconSource = icon?.emoji ? { emoji: icon.emoji }
    : (icon?.file?.url ?? icon?.external?.url ?? icon?.custom_icon?.url)
      ? { url: icon.file?.url ?? icon.external?.url ?? icon.custom_icon.url }
      : null;
  const coverUrl = topPage.cover?.file?.url ?? topPage.cover?.external?.url;
  const cover = coverUrl
    ? registerImage('hero-cover', coverUrl, { force: true, width: 1920 }).src
    : null;
  console.log(`hero cover: ${cover ?? 'なし（Notion側にカバー未設定？）'}`);
  return assemble({ pcs, played, own, rulebooks, links,
    site: { title: plain(titleProp?.title), intro, cover } });
}

// =====================================================================
// フォールバック: source/ の取得済みJSON（Muse 環境用）
// =====================================================================
async function fetchFromCache() {
  const read = async (name) =>
    JSON.parse(await fs.readFile(path.join(ROOT, 'source', name), 'utf8'));
  const clean = (t) => (t ?? '').replace(/<[^>]+>/g, '').trim();
  const relIds = (v) => {
    try { return JSON.parse(v || '[]').map((u) => u.split('/').at(-1)); }
    catch { return []; }
  };

  const pcRows = await read('pclist.json');
  const pcs = [];
  for (const row of pcRows) {
    const id = row.url.split('/').at(-1);
    const page = await read(`pc-pages/${id}.json`);
    const iconUrl = page.icon?.file?.url ?? page.icon?.external?.url
      ?? page.icon?.custom_icon?.url;
    pcs.push({
      id, fileId: id.slice(-8),
      icon: iconUrl
        ? registerImage(`icon-${id.slice(-8)}`, iconUrl, { force: true, width: 512 }).src
        : null,
      name: clean(row.Page), slug: clean(row.Slug), system: row.System ?? '',
      sheetUrl: row['userDefined:URL'] ?? '',
      imgCredit: clean(row.imgTxt), imgCreditUrl: row.imgUrl ?? '',
      gender: '', occupation: '', status: '', tags: [],
      createdAt: row['作成日時'] ?? null,
      blocks: parseCachedBlocks(page.text),
    });
  }
  const scenarioRows = (rows) => rows.map((r) => ({
    name: clean(r.name), system: r.system ?? '', memo: clean(r.memo),
    createdAt: r['日付'] ?? null,
    url: r['userDefined:URL'] ?? '', characterIds: relIds(r.Character),
  }));
  const played = scenarioRows(await read('scenario-played.json'));
  const own = scenarioRows(await read('scenario-own.json'));
  const rulebooks = (await read('rulebooks.json')).map((r) => ({
    name: clean(r['システム名']), status: r['プレイ状況'] ?? '',
    supplements: (r['サプリ所持状況'] ?? '').split(/<br ?\/>/)
      .map((s) => s.replace(/^[•・\s]+/, '').trim()).filter(Boolean),
  }));
  const top = await read('top.json');
  const iconAttr = top.text.match(/<page [^>]*icon="([^"]+)"/)?.[1];
  if (iconAttr) {
    faviconSource = iconAttr.startsWith('http') ? { url: iconAttr } : { emoji: iconAttr };
  }
  const intro = [];
  for (const line of (top.text.match(/<content>([\s\S]*?)<\/content>/)?.[1] ?? '').split('\n')) {
    const text = line.trim();
    if (!text) continue;
    if (text.startsWith('#') || text.startsWith('<')) break;
    intro.push(inlineRich(text));
  }
  return assemble({ pcs, played, own, rulebooks, links: [], site: { title: top.title ?? 'PClog', intro, cover: null } });
}

// Notion-flavored Markdown（キャッシュ形式）の簡易パーサ
function parseCachedBlocks(pageText) {
  const body = pageText.match(/<content>([\s\S]*?)<\/content>/)?.[1] ?? '';
  return parseLines(body.split('\n'));
}
function inlineRich(text) {
  const out = [];
  for (const part of text.split(/(\[[^\]]+\]\(https?:\/\/[^)]+\))/)) {
    const m = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (m) { out.push({ text: m[1], href: m[2] }); continue; }
    for (const seg of part.replace(/<br ?\/>/g, '\n').split(/(<\/?b>)/)) {
      if (seg === '<b>' || seg === '</b>') continue;
      if (seg) out.push({ text: seg.replace(/<[^>]+>/g, '') });
    }
  }
  return out;
}
function parseLines(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++].trim();
    if (!line || line === '<p />') continue;
    if (line === '<columns>') {
      const inner = [];
      let depth = 1;
      while (i < lines.length) {
        const l = lines[i++];
        if (l.trim() === '<columns>') depth++;
        if (l.trim() === '</columns>' && --depth === 0) break;
        inner.push(l);
      }
      const cols = inner.join('\n').split(/<column ratio="([\d.]+)">/);
      const columns = [];
      for (let j = 1; j < cols.length; j += 2) {
        columns.push({ ratio: Number(cols[j]),
          children: parseLines(cols[j + 1].replace('</column>', '').split('\n')) });
      }
      out.push({ type: 'columns', columns });
      continue;
    }
    if (line.startsWith('<toggle')) {
      const inner = [];
      while (i < lines.length && lines[i].trim() !== '</toggle>') inner.push(lines[i++]);
      i++;
      while (inner.length && !inner[0].trim()) inner.shift();
      const summary = (inner.shift() ?? '詳細').replace(/<[^>]+>/g, '').trim();
      out.push({ type: 'toggle', summary, children: parseLines(inner) });
      continue;
    }
    const img = line.match(/^<image source="notion-file-block:\/\/[^/]+\/([^?]+)\?[^"]*name=([^"&]+)"/);
    if (img) {
      const name = img[1].replaceAll('-', '').slice(0, 8);
      const ext = path.extname(decodeURIComponent(img[2])).toLowerCase() || '.png';
      out.push({ type: 'image',
        ...registerImage(name, path.join(ROOT, 'source/images', `${name}${ext}`)) });
      continue;
    }
    const heading = line.match(/^(#{1,3}) (.+)/);
    if (heading) {
      out.push({ type: 'heading', level: heading[1].length + 1,
                 rich: inlineRich(heading[2]) });
      continue;
    }
    if (line.startsWith('- ')) {
      const items = [inlineRich(line.slice(2))];
      while (i < lines.length && lines[i].trim().startsWith('- ')) {
        items.push(inlineRich(lines[i++].trim().slice(2)));
      }
      out.push({ type: 'list', items });
      continue;
    }
    const para = [line];
    while (i < lines.length) {
      const next = lines[i].trim();
      if (!next || next.startsWith('<') || next.startsWith('#') || next.startsWith('- ')) break;
      para.push(next); i++;
    }
    out.push({ type: 'paragraph', rich: inlineRich(para.join('\n')) });
  }
  return out;
}

// ---------- main ----------
const token = process.env.NOTION_TOKEN;
let data;
if (token) {
  data = await fetchFromApi(token);
} else {
  try {
    data = await fetchFromCache();
    console.log('NOTION_TOKEN が無いので source/ のキャッシュから生成しました');
  } catch {
    console.error('NOTION_TOKEN が設定されていません。' +
      '.env に NOTION_TOKEN=... を書くか、環境変数に設定してください。');
    process.exit(1);
  }
}
await buildImages();
await buildFavicon();
await save(data);
