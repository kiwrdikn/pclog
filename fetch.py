#!/usr/bin/env python3
"""Notion「PClog」からサイト生成用の生データを取得して source/ に保存する。

Muse 環境の notion-cli を使う前提。ビュー経由で取得するので、
Notion 側で公開ビュー（Published フィルタ等）を変えればサイトにも反映される。
再生成の流れ:  python3 fetch.py && python3 build.py
"""
import json, re, subprocess, pathlib, urllib.request
ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "source"; SRC.mkdir(exist_ok=True)
CLI = "/opt/hatch/bin/notion-cli"

# PClog ページに埋め込まれている各データベースの公開ビュー
VIEWS = {
    "pclist":           "view://529dedc9-7d90-40f2-bbbf-6683d62fe09a",  # Published のみ・作成日時降順
    "scenario-played":  "view://d3da39f9-1032-4c11-80ef-1598dea5f11c",  # 一般公開シナリオ・Character あり
    "scenario-own":     "view://0a351e5c-9aac-475f-8b32-ed507e0c67be",  # 大根の自作
    "rulebooks":        "view://650bf1f9-6163-467a-9494-cf00e8ce71bb",
}

def call(tool, args):
    out = subprocess.check_output([CLI, "call-tool", "--name", tool,
        "--arguments-json", json.dumps(args, ensure_ascii=False)], text=True)
    d = json.loads(out)
    if not d.get("ok"):
        raise RuntimeError(f"{tool} failed: {str(d)[:500]}")
    return d

def fetch_view(view_url):
    rows, cursor = [], None
    while True:
        data = {"mode": "view", "view_url": view_url, "page_size": 100}
        if cursor:
            data["start_cursor"] = cursor
        sc = call("notion-query-data-sources", {"data": data})["structured_content"]
        rows += sc["results"]
        if not sc.get("has_more"):
            return rows
        cursor = sc.get("next_cursor")

def save(name, obj):
    (SRC / name).write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")

def main():
    data = {name: fetch_view(url) for name, url in VIEWS.items()}
    for name, rows in data.items():
        save(f"{name}.json", rows)
        print(f"{name}: {len(rows)}", flush=True)
    pages_dir = SRC / "pc-pages"; pages_dir.mkdir(exist_ok=True)
    for i, pc in enumerate(data["pclist"], 1):
        pid = pc["url"].rstrip("/").split("/")[-1]
        d = call("notion-fetch", {"id": pc["url"]})
        save(f"pc-pages/{pid}.json",
             {"properties": pc, "text": d["structured_content"]["text"]})
        print(f"[{i}/{len(data['pclist'])}] {pc.get('Page')}", flush=True)
    fetch_images(data["pclist"])

def fetch_images(pcs):
    """キャラページ内の画像原本を source/images/ に落とす（既存はスキップ）。"""
    refs = {}  # ref -> 保存ファイル名
    for pc in pcs:
        pid = pc["url"].rstrip("/").split("/")[-1]
        text = json.loads((SRC / "pc-pages" / f"{pid}.json").read_text(encoding="utf-8"))["text"]
        for ref in re.findall(r'<image source="(notion-file-block://[^"]+)"', text):
            file_id = ref.split("/")[3].split("?")[0]
            name = re.search(r'[?&]name=([^&]+)', ref)
            ext = pathlib.Path(name.group(1)).suffix if name else ".png"
            refs[ref] = f"{file_id[:8]}{ext.lower()}"
    img_dir = SRC / "images"; img_dir.mkdir(exist_ok=True)
    save("images.json", refs)
    todo = {r: f for r, f in refs.items() if not (img_dir / f).exists()}
    print(f"images: {len(refs)} total, {len(todo)} to download", flush=True)
    todo_refs = list(todo)
    for i in range(0, len(todo_refs), 25):
        batch = todo_refs[i:i + 25]
        try:
            d = call("notion-get-file-download-urls", {"references": batch})
        except RuntimeError as e:
            print(f"  batch failed (tool unavailable?): {str(e)[:120]}", flush=True)
            continue
        for item in d["structured_content"].get("files", []):
            ref, url = item.get("reference"), item.get("url") or item.get("download_url")
            if ref in todo and url:
                urllib.request.urlretrieve(url, img_dir / todo[ref])
        print(f"  {min(i + 25, len(todo_refs))}/{len(todo_refs)}", flush=True)

if __name__ == "__main__":
    main()
