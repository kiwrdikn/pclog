# PClog

Notion「PClog」ページ（https://app.notion.com/p/PClog-4b415fc212ba459e9fae85bd6b817a71）を
元データに、Astro で生成する静的サイト。GitHub Pages でホスティングする（https://pclog.dikn.me/）。

更新は Notion 側を書き換えて GitHub Actions のワークフローを再実行するだけ。
ビルド時に Notion 公式APIから最新データと画像を取得するので、
コンテンツ更新に GitHub への push は不要。

## テンプレート構成

```
src/
  pages/
    index.astro              トップ（ヒーロー / PC一覧）
    scenario.astro           シナリオ（プレイ済 / 自作）
    rulebooks.astro          ルルブ所持状況
    updates.astro            更新履歴（追加日ごとにキャラ / シナリオ / ルルブをまとめたフィード）
    links.astro              リンク（リンクDBのバナー / サイト名と説明）
    characters/[id].astro    キャラ詳細（URLはNotionページID末尾8桁）
  layouts/
    Layout.astro             全ページ共通の骨格（サイドバー + 本文 + フッター）
  components/
    Sidebar.astro            左固定サイドバー（SPでは上部バー + ハンバーガーメニュー、カレント表示あり）
    PcCard.astro             PC一覧のタイル（Notionのページアイコンを表示）
    ScenarioList.astro       シナリオ一覧（links=false でリンクなし）
    RulebookList.astro       ルルブ一覧
    NotionBlocks.astro       Notionブロックの再帰レンダラ
                             （段落/見出し/リスト/トグル/画像/カラム/引用/区切り線）
    RichText.astro           リッチテキスト断片（太字・斜体・リンク・改行）
    SystemChip.astro         システム名の小さなラベル
  styles/
    style.scss               スタイル原本（色はカスタムプロパティに集約）
  lib/
    data.js                  生成JSONの読み込みとシステム色・グループ化ヘルパー
  data/                      ※生成物（git管理外）
    pcs.json / played.json / own.json / rulebooks.json
    site.json / updates.json / links.json
scripts/
  fetch-notion.mjs           Notion取得 → src/data/*.json + public/images/ 生成
public/
  images/                    ※生成物（git管理外）最適化済みwebpとサムネイル
astro.config.mjs
.github/workflows/deploy.yml  GitHub Pages デプロイ（main push / 手動実行）
public/CNAME                カスタムドメイン（pclog.dikn.me）
.env.example                 環境変数の見本
```

見た目を直すときは `src/styles/style.scss`、
HTML構造を直すときは `src/pages/` と `src/components/` の `.astro` ファイルを編集する。
`.astro` はほぼHTMLそのままに、frontmatter（`---` で囲んだ部分）に
JavaScript/TypeScriptを書ける形式。

## データの流れ

```
Notion（PClog配下の5データベース）
  │  scripts/fetch-notion.mjs が公式APIで取得
  │  - PClist: Published チェック済みのみ、作成日時降順
  │            性別 / 職業 / 状況 / tag も取得。「キャラシ非公開」チェック済みは
  │            キャラシURLを空として扱う
  │  - scenario: プレイ済 = 一般公開 かつ Character 紐付けあり
  │              自作 = status が「大根の自作」
  │  - 手持ちルルブ一覧: プレイ状況順
  │  - tags: PClist の tag リレーション先を {名前, 種別, カテゴリ, システム} に解決。
  │          「非公開」チェック済みのタグは存在しないものとして除外。
  │          種別は「PC特徴」か「システム固有」（空欄はシステムの有無で振り分け）
  │  - リンク: サイト名 / URL / 説明 / バナー画像（URL空欄は除外）
  │  - キャラ詳細ページのブロックと画像も取得し、画像は webp 化
  │  - トップページのタイトル・紹介文・カバー画像も取得（ヒーローに反映）。ページアイコンは favicon になる
  ▼
src/data/*.json + public/images/
  │  Astro がテンプレートに流し込んで静的HTML化
  ▼
dist/ → GitHub Pages で公開
```

`Slug` プロパティは二つ名として詳細ページに表示（PC一覧では非表示、検索対象には残す）。
PC一覧の検索・絞り込みは見出し右のフィルターアイコンから開く。
フリーワード（名前・二つ名・本文・シナリオ名・タグ等、空白区切りAND）に加え、
「システム」（システム＋状況）「PC特徴」「システム固有」のタブ切り替えで
チェックボックス絞り込みができる
（タグは同じカテゴリ内OR、カテゴリをまたぐとAND）。
詳細ページではシステム固有タグを pc-links の下にラベルなしで羅列し、
PC特徴タグだけをページ下部の tag: 行に表示する。
キャラ詳細のURLは名前ではなくNotionページID末尾8桁なので、名前を変えてもURLは変わらない。

## セットアップ（初回のみ）

1. https://www.notion.so/my-integrations でインテグレーションを作成し、トークンを発行
2. Notion の PClog ページで、そのインテグレーションを共有（配下のDBにも権限が伝播する）
3. トークンを環境変数 `NOTION_TOKEN` に設定
   - GitHub: Settings → Secrets and variables → Actions → Repository secrets
   - ローカル: `.env.example` をコピーして `.env` を作り、値を書く
     （`.env` は git 管理外。トークンをリポジトリに入れない）

## ローカル開発

```sh
npm install
npm run dev     # Notion取得 + 開発サーバー
npm run build   # Notion取得 + dist/ へ静的生成
```

`NOTION_TOKEN` が無い環境では、`source/` に取得済みJSONがある場合のみ
そちらから生成するフォールバックが働く（通常は使わない）。

## 更新のしかた

- コンテンツ: Notion を書き換えて、GitHub の Actions タブから
  「Deploy to GitHub Pages」を手動実行（Run workflow）
- デザイン/構造: main からブランチを切って編集し、PR → main へマージで自動デプロイ
  （GitHub Pages にプレビューURLは無いので、確認はローカルの npm run dev で）
