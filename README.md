# PClog（静的サイト版）

Notion「PClog」ページ（https://app.notion.com/p/PClog-4b415fc212ba459e9fae85bd6b817a71）を
元データにして生成する静的サイト。GitHub に push して Netlify でホスティングする想定。

## 構成

```
index.html                  トップ（PC一覧 / シナリオ / ルルブ）※生成物
characters/<id末尾8桁>.html キャラ詳細ページ ※生成物
assets/
  scss/style.scss           スタイルの原本（手で直すのはここ）
  css/style.css             sass のコンパイル結果 ※生成物
  js/filter.js              PC一覧の絞り込み・検索（素のJS）
  images/                   最適化済み画像 ※生成物
                           （webp を base64 埋め込みした SVG。GitHub push が
                            テキストのみ対応のためバイナリ回避）
fetch.py                    Notion から source/ へ生データ取得
build.py                    source/ から HTML と画像を生成
source/                     Notion 取得データと画像原本（git 管理外）
netlify.toml                Netlify 設定（CSS コンパイル + 公開ディレクトリ）
```

## 更新のしかた（半自動）

Notion 側を書き換えたら、Muse に「PClog 更新して」と頼む。
やっていることはこの3ステップ:

```sh
python3 fetch.py     # Notion の公開ビュー経由で取得（Published のPCだけ等）
python3 build.py     # HTML 生成 + 画像最適化（SVG 化）
npm run build:css    # SCSS -> CSS
```

生成物をコミットして push すれば Netlify が自動デプロイする。
（Netlify 側でも CSS はコンパイルするので、style.scss だけ直した場合は
push するだけで反映される）

## データの扱い

- PC は PClist の公開ビュー（`Published` チェック済み・作成日時降順）そのまま。
  非公開PCはサイトに出ない。
- プレイ済シナリオは「一般公開シナリオ かつ Character 紐付けあり」のビュー、
  自作シナリオは `status = 大根の自作` のビュー。Notion 側の見え方と揃えてある。
- キャラ詳細の本文・画像・トグル・カラムレイアウトは Notion ページから変換。
- 画像クレジットは `imgTxt` / `imgUrl` プロパティ、キャラシリンクは `URL` プロパティ。
- `Slug` プロパティは二つ名として表示（URL には使っていない。
  ページ名は Notion ページID末尾8桁で、名前を変えても URL が変わらない）。

## デザインを直したいとき

- 見た目: `assets/scss/style.scss` を編集して `npm run build:css`
  （`npm run watch:css` で監視コンパイルもできる）
- HTML の構造: `build.py` のテンプレート部分を編集して再生成。
  生成された HTML を直接直しても、次の再生成で消えるので注意。
