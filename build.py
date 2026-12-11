#!/usr/bin/env python3
"""source/ の Notion 取得データから静的 HTML を生成する。

生成物: index.html / characters/*.html / assets/images/*.svg
（画像は webp を base64 で埋め込んだ SVG。GitHub への push が
 テキストファイルのみ対応のため、バイナリを避ける目的）
手で直すもの: assets/scss/style.scss, assets/js/filter.js（このスクリプトは触らない）
使い方: python3 fetch.py && python3 build.py && npm run build:css
"""
import base64, html, io, json, pathlib, re, datetime
ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "source"

# Notion の select 色を少し落としたもの（System / system 共通）
SYSTEM_COLORS = {
    "CoC": "#8a5a44", "N◎VA": "#b06a8a", "聖杯戦争TRPG": "#5b7fa6",
    "ステラナイツ": "#a68a3c", "マギロギ": "#7a6aa8", "インセイン": "#5f9271",
    "少女展爛会": "#c08a4e", "少女展覧会": "#c08a4e", "少年展覧会": "#7d7d7d",
    "ネクロニカ": "#9a9a9a", "呪印感染": "#6e6e6e", "アンサング・デュエット": "#8a6aa8",
    "Ventangle": "#8a6aa8", "ダブルクロス": "#a85a5a", "神我狩": "#b07a4e",
    "ログ・ホライズンTRPG": "#a85a5a", "フタリソウサ": "#b06a8a",
    "トーチベアラー": "#5b7fa6", "ケダモノオペラ": "#b07a4e",
}

def load(name):
    return json.loads((SRC / name).read_text(encoding="utf-8"))

def clean(text):
    """Notion のリッチテキスト装飾タグを落として素の文字列にする。"""
    return re.sub(r"</?[a-zA-Z][^>]*>", "", text or "").strip()

def esc(text):
    return html.escape(clean(text), quote=True)

def inline(text):
    """段落内のインライン記法（リンク・強調・改行）だけ HTML 化する。"""
    text = text.replace("<br />", "\n").replace("<br/>", "\n")
    out = []
    for part in re.split(r"(\[[^\]]+\]\(https?://[^)]+\))", text):
        m = re.fullmatch(r"\[([^\]]+)\]\((https?://[^)]+)\)", part)
        if m:
            out.append(f'<a href="{html.escape(m.group(2), quote=True)}" '
                       f'target="_blank" rel="noopener">{esc(m.group(1))}</a>')
        else:
            part = re.sub(r"</?b>", "\x00", part)          # <b> は後で戻す
            part = html.escape(part)
            part = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", part)
            part = part.replace("\x00", "<strong>", 1)
            while "\x00" in part:
                part = part.replace("\x00", "</strong>", 1)
                if "\x00" in part:
                    part = part.replace("\x00", "<strong>", 1)
            out.append(part.replace("\n", "<br>\n"))
    return "".join(out)

# ---------- 画像 ----------
try:
    IMAGE_FILES = load("images.json")   # notion-file-block://... -> 原本ファイル名
except FileNotFoundError:
    IMAGE_FILES = {}

def image_paths(ref):
    """(詳細用, サムネ用) のサイト内パス。原本が無ければ None。"""
    name = IMAGE_FILES.get(ref)
    if not name or not (SRC / "images" / name).exists():
        return None
    stem = pathlib.Path(name).stem
    return f"assets/images/{stem}.svg", f"assets/images/thumbs/{stem}.svg"

def build_images():
    from PIL import Image
    out_dir = ROOT / "assets/images"; (out_dir / "thumbs").mkdir(parents=True, exist_ok=True)
    done = 0
    for name in set(IMAGE_FILES.values()):
        src = SRC / "images" / name
        if not src.exists():
            continue
        stem = pathlib.Path(name).stem
        for dest, width in [(out_dir / f"{stem}.svg", 1200),
                            (out_dir / "thumbs" / f"{stem}.svg", 480)]:
            if dest.exists() and dest.stat().st_mtime >= src.stat().st_mtime:
                continue
            with Image.open(src) as im:
                im = im.convert("RGBA") if im.mode in ("RGBA", "LA", "P") else im.convert("RGB")
                if im.width > width:
                    im = im.resize((width, round(im.height * width / im.width)))
                buf = io.BytesIO()
                im.save(buf, "WEBP", quality=82)
                b64 = base64.b64encode(buf.getvalue()).decode()
                dest.write_text(
                    f'<svg xmlns="http://www.w3.org/2000/svg" '
                    f'width="{im.width}" height="{im.height}" '
                    f'viewBox="0 0 {im.width} {im.height}">'
                    f'<image width="{im.width}" height="{im.height}" '
                    f'href="data:image/webp;base64,{b64}"/></svg>\n',
                    encoding="utf-8")
        done += 1
    print(f"images optimized: {done}")

# ---------- Notion 本文 -> HTML ----------
def content_of(page_text):
    m = re.search(r"<content>(.*?)</content>", page_text, re.S)
    return m.group(1) if m else ""

def first_image_ref(page_text):
    m = re.search(r'<image source="(notion-file-block://[^"]+)"', content_of(page_text))
    return m.group(1) if m else None

def blocks_to_html(body, prefix=""):
    """Notion-flavored Markdown のうち PClog で使われている記法だけ変換する。
    columns / toggle / image / 見出し / リスト / 段落。"""
    lines = body.splitlines()
    out, i = [], 0
    while i < len(lines):
        line = lines[i].strip()
        i += 1
        if not line or line == "<p />":
            continue
        if line == "<columns>":
            inner, depth = [], 1
            while i < len(lines):
                if lines[i].strip() == "<columns>":
                    depth += 1
                if lines[i].strip() == "</columns>":
                    depth -= 1
                    if depth == 0:
                        i += 1; break
                inner.append(lines[i]); i += 1
            cols = re.split(r'<column ratio="([\d.]+)">', "\n".join(inner))
            # cols = ['', ratio, body, ratio, body, ...]
            parts = ['<div class="columns">']
            for ratio, col_body in zip(cols[1::2], cols[2::2]):
                col_body = col_body.replace("</column>", "")
                parts.append(f'<div class="column" style="--ratio:{ratio}">')
                parts.append(blocks_to_html(col_body, prefix))
                parts.append("</div>")
            parts.append("</div>")
            out.append("\n".join(parts))
            continue
        m = re.match(r'<toggle(?: heading="h(\d)")?>', line)
        if m:
            inner = []
            while i < len(lines) and lines[i].strip() != "</toggle>":
                inner.append(lines[i]); i += 1
            i += 1
            inner = [l for l in inner]
            while inner and not inner[0].strip():
                inner.pop(0)
            summary = clean(inner.pop(0)) if inner else "詳細"
            out.append('<details class="toggle">'
                       f"<summary>{html.escape(summary)}</summary>"
                       + blocks_to_html("\n".join(inner), prefix) + "</details>")
            continue
        m = re.fullmatch(r'<image source="(notion-file-block://[^"]+)" ?/>', line)
        if m:
            paths = image_paths(m.group(1))
            if paths:
                out.append(f'<figure class="pc-figure"><img src="{prefix}{paths[0]}" '
                           f'alt="" loading="lazy"></figure>')
            continue
        m = re.match(r"(#{1,3}) (.+)", line)
        if m:
            level = len(m.group(1)) + 1
            out.append(f"<h{level}>{inline(m.group(2))}</h{level}>")
            continue
        if line.startswith("- "):
            items = [line[2:]]
            while i < len(lines) and lines[i].strip().startswith("- "):
                items.append(lines[i].strip()[2:]); i += 1
            out.append("<ul>" + "".join(f"<li>{inline(x)}</li>" for x in items) + "</ul>")
            continue
        # 段落: 空行かブロック開始までつなぐ
        para = [line]
        while i < len(lines):
            nxt = lines[i].strip()
            if (not nxt or nxt.startswith(("<columns>", "<toggle", "<image", "# ", "## ", "- "))
                    or nxt in ("</columns>", "</toggle>", "<p />")):
                break
            para.append(nxt); i += 1
        out.append(f"<p>{inline(chr(10).join(para))}</p>")
    return "\n".join(out)

# ---------- ページ共通 ----------
def page_shell(title, body, prefix=""):
    return f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<meta name="description" content="だいこんが昔作ったキャラの一覧とかをメインにTRPG周りの諸々まとめです">
<link rel="stylesheet" href="{prefix}assets/css/style.css">
</head>
<body>
{body}
</body>
</html>
"""

def system_chip(system):
    if not system:
        return ""
    color = SYSTEM_COLORS.get(system, "#888")
    return (f'<span class="system-chip" style="--chip:{color}">'
            f'{html.escape(system)}</span>')

def main():
    pcs = load("pclist.json")
    played = load("scenario-played.json")
    own = load("scenario-own.json")
    rulebooks = load("rulebooks.json")
    build_images()

    # キャラの詳細ページ本文を読み込む
    for pc in pcs:
        pid = pc["url"].rstrip("/").split("/")[-1]
        pc["_id"] = pid
        pc["_file"] = f"characters/{pid[-8:]}.html"  # ID末尾8桁（先頭は作成時期で被る）
        pc["_name"] = clean(pc.get("Page"))
        pc["_page"] = load(f"pc-pages/{pid}.json")
    assert len({pc["_file"] for pc in pcs}) == len(pcs), "file name collision"
    pc_by_url = {pc["url"]: pc for pc in pcs}

    # シナリオ <-> キャラ の対応（公開ビューに出ているシナリオだけ）
    scenarios = played + own
    for sc in scenarios:
        sc["_name"] = clean(sc.get("name"))
        chars = json.loads(sc.get("Character") or "[]")
        sc["_pcs"] = [pc_by_url[u] for u in chars if u in pc_by_url]
    for pc in pcs:
        pc["_scenarios"] = [sc for sc in scenarios if pc in sc["_pcs"]]

    # ----- キャラ詳細ページ -----
    (ROOT / "characters").mkdir(exist_ok=True)
    for idx, pc in enumerate(pcs):
        meta = [system_chip(pc.get("System"))]
        if pc.get("Slug"):
            meta.append(f'<span class="pc-slug">{esc(pc["Slug"])}</span>')
        links = []
        if pc.get("userDefined:URL"):
            links.append(f'<a href="{html.escape(pc["userDefined:URL"], quote=True)}" '
                         'target="_blank" rel="noopener">キャラクターシート</a>')
        if pc.get("imgTxt"):
            credit = esc(pc["imgTxt"])
            if pc.get("imgUrl"):
                credit = (f'<a href="{html.escape(pc["imgUrl"], quote=True)}" '
                          f'target="_blank" rel="noopener">{credit}</a>')
            links.append(f'<span class="pc-credit">画像: {credit}</span>')
        scenario_html = ""
        if pc["_scenarios"]:
            items = "".join(
                f'<li>{html.escape(sc["_name"])} {system_chip(sc.get("system"))}</li>'
                for sc in pc["_scenarios"])
            scenario_html = f'<section class="pc-scenarios"><h2>登場シナリオ</h2><ul>{items}</ul></section>'
        prev_next = []
        if idx > 0:
            p = pcs[idx - 1]
            prev_next.append(f'<a class="prev" href="{p["_id"][-8:]}.html">← {html.escape(p["_name"])}</a>')
        if idx < len(pcs) - 1:
            n = pcs[idx + 1]
            prev_next.append(f'<a class="next" href="{n["_id"][-8:]}.html">{html.escape(n["_name"])} →</a>')
        body = f"""<aside class="site-sidebar">
  <a class="site-title" href="../index.html">PC<span>log</span></a>
  <p class="site-subtitle">Character Gallery</p>
  <nav>
    <a href="../index.html#pc">Gallery</a>
    <a href="../index.html#scenario">Scenario</a>
    <a href="../index.html#rulebooks">Rulebooks</a>
  </nav>
</aside>
<div class="page">
<main class="pc-page">
  <p class="back-link"><a href="../index.html#pc">← PC一覧へ戻る</a></p>
  <h1>{html.escape(pc["_name"])}</h1>
  <p class="pc-meta">{''.join(meta)}</p>
  {'<p class="pc-links">' + ' / '.join(links) + '</p>' if links else ''}
  <div class="pc-body">
{blocks_to_html(content_of(pc["_page"]["text"]), prefix="../")}
  </div>
  {scenario_html}
  <nav class="prev-next">{''.join(prev_next)}</nav>
</main>
<footer class="site-footer">PClog — だいこんのTRPGキャラ置き場</footer>
</div>"""
        (ROOT / pc["_file"]).write_text(
            page_shell(f'{pc["_name"]} | PClog', body, prefix="../"), encoding="utf-8")

    # ----- トップページ -----
    systems = []
    for pc in pcs:
        if pc.get("System") and pc["System"] not in systems:
            systems.append(pc["System"])
    system_options = [f'<option value="">すべてのシステム（{len(pcs)}）</option>']
    for s in systems:
        n = sum(1 for pc in pcs if pc.get("System") == s)
        system_options.append(
            f'<option value="{html.escape(s, quote=True)}">{html.escape(s)}（{n}）</option>')

    cards = []
    for pc in pcs:
        ref = first_image_ref(pc["_page"]["text"])
        paths = image_paths(ref) if ref else None
        if paths:
            thumb = f'<img src="{paths[1]}" alt="" loading="lazy">'
        else:
            thumb = f'<span class="pc-thumb-placeholder">{html.escape(pc["_name"][:1])}</span>'
        search_text = " ".join(filter(None, [pc["_name"], clean(pc.get("Slug")), pc.get("System") or ""]))
        cards.append(f"""<li class="pc-card" data-system="{html.escape(pc.get('System') or '', quote=True)}" data-search="{html.escape(search_text, quote=True)}">
  <a href="{pc['_file']}">
    <span class="pc-thumb">{thumb}</span>
    <span class="pc-card-overlay">
      <span class="pc-card-name">{html.escape(pc['_name'])}</span>
      <span class="pc-card-meta">{system_chip(pc.get('System'))}</span>
    </span>
  </a>
</li>""")

    def scenario_list(rows, links=True):
        items = []
        for sc in rows:
            pc_links = "、".join(
                f'<a href="{pc["_file"]}">{html.escape(pc["_name"])}</a>' for pc in sc["_pcs"]) if links else "" 
            memo = f'<span class="scenario-memo">{esc(sc["memo"])}</span>' if sc.get("memo") else ""
            name = html.escape(sc["_name"])
            if links and sc.get("userDefined:URL"):
                name = (f'<a href="{html.escape(sc["userDefined:URL"], quote=True)}" '
                        f'target="_blank" rel="noopener">{name}</a>')
            items.append(f'<li><span class="scenario-name">{name}</span>{memo}'
                         f'{f"<span class=scenario-pcs>{pc_links}</span>" if pc_links else ""}</li>')
        return '<ul class="scenario-list">' + "".join(items) + "</ul>"

    played_by_system = {}
    for sc in played:
        played_by_system.setdefault(sc.get("system") or "その他", []).append(sc)
    played_html = "".join(
        f'<h3>{html.escape(system)}</h3>' + scenario_list(rows, links=False)
        for system, rows in played_by_system.items())

    rb_groups = {}
    for rb in rulebooks:
        rb_groups.setdefault(rb.get("プレイ状況") or "その他", []).append(rb)
    rb_html = []
    for status, rows in rb_groups.items():
        items = []
        for rb in rows:
            supplements = [s.strip(" •・") for s in
                           re.split(r"<br ?/>", rb.get("サプリ所持状況") or "") if s.strip(" •・")]
            sup = (f'<span class="rulebook-supplements">{" / ".join(html.escape(s) for s in supplements)}</span>'
                   if supplements else "")
            items.append(f'<li><span class="rulebook-name">{esc(rb.get("システム名"))}</span>{sup}</li>')
        rb_html.append(f"<h3>{html.escape(status)}</h3>"
                       '<ul class="rulebook-list">' + "".join(items) + "</ul>")

    today = datetime.date.today().isoformat()
    body = f"""<aside class="site-sidebar">
  <a class="site-title" href="index.html">PC<span>log</span></a>
  <p class="site-subtitle">Character Gallery</p>
  <nav>
    <a href="#pc">Gallery</a>
    <a href="#scenario">Scenario</a>
    <a href="#rulebooks">Rulebooks</a>
  </nav>
</aside>
<div class="page">
<main>
  <section class="hero">
    <p class="hero-eyebrow">TRPG CHARACTER GALLERY</p>
    <h1>あの時、遊んだ<br><span>キャラクター</span>たち。</h1>
    <p>だいこんが昔作ったキャラの一覧とかをメインにTRPG周りの諸々まとめです</p>
    <p class="hero-note">キャラクタの詳細ページではシナリオのネタバレに配慮していないので見るときは気をつけてください、とくにCoCとかN◎VAとかインセインとか</p>
  </section>

  <section id="pc" class="section">
    <h2>PC一覧</h2>
    <div class="pc-tools">
      <label class="system-select"><span>システム</span>
        <select id="pc-system">{''.join(system_options)}</select>
      </label>
      <label class="search-box"><span>検索</span>
        <input type="search" id="pc-search" placeholder="名前・二つ名・システム">
      </label>
    </div>
    <p class="pc-count"><span id="pc-count">{len(pcs)}</span> 件</p>
    <ul class="pc-grid">
{chr(10).join(cards)}
    </ul>
    <p class="pc-empty" id="pc-empty" hidden>該当するPCがいないよ〜</p>
  </section>

  <section id="scenario" class="section">
    <h2>プレイ済シナリオ</h2>
    {played_html}
    <h2>自作シナリオ</h2>
    {scenario_list(own)}
  </section>

  <section id="rulebooks" class="section">
    <h2>ルルブ所持状況</h2>
    {''.join(rb_html)}
  </section>
</main>
<footer class="site-footer">
  PClog — Notion から生成（最終生成 {today}）
</footer>
</div>
<script src="assets/js/filter.js"></script>"""
    (ROOT / "index.html").write_text(page_shell("PClog", body), encoding="utf-8")
    print(f"built: index + {len(pcs)} character pages")

if __name__ == "__main__":
    main()
