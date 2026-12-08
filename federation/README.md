# ブログの ActivityPub Worker

公開アカウントは `@blog@c30.life`。Pages がブログを表示し、同じホストの WebFinger・NodeInfo と `/ap/*` はこの Worker が処理する。署名鍵は Worker Secret、フォロー・配信履歴・受け取った反応は非公開ブログ用 R2 バケットの `_ap/` 以下に保存する。

## 配信するもの

- 公開記事は `Article` として配信する。`name` にタイトル、`url` に記事の URL、`content` に description と本文 (サイトと同じ Markdown を、Fediverse で崩れにくい HTML に絞ったもの、`content.ts`) を入れる。本文中の画像と `image` は最大 4 枚まで添付する。
  - Misskey は「【タイトル】本文 URL」、Mastodon は「タイトル URL」とリンクカードで表示する (本文は出ない)。
- 新規公開は `Create`、編集は `updated` 付きの `Update`、削除・下書きへの戻しは `Delete`。
- 投稿日時は `publishAt` があればその時刻、なければ `date` (時刻が無ければ日本時間の 0:00)。

配信の流れは R2 のイベント通知 (`.md` の作成・削除) → キュー `c30-blog-federation` → Worker。再試行を使い切ったメッセージは DLQ `c30-blog-federation-dlq` に残る。

## 予約公開

frontmatter の `publishAt` (例 `publishAt: 2026-12-08T09:00`、タイムゾーンが無ければ日本時間) が未来の記事は、その時刻まで一覧・記事ページ・API・ActivityPub から隠れる。編集画面の「予約公開」で設定できる。

保存時に `_ap/scheduled/<id>` に印を付け、5 分ごとの cron (`wrangler.toml` の `[triggers]`) が時刻の来た記事をキューに入れて配信する。そのため配信は最大 5 分ほど遅れる。

## 受け取る反応

リアクション (`Like`・`EmojiReact`、Misskey のカスタム絵文字を含む)、リノート (`Announce`)、公開の返信と引用 (`Create` の Note) を `_ap/interactions/<postId>/` に保存し、`Undo`・`Delete`・`Update` は送った本人からのものだけ反映する (`interactions.ts`)。

記事ページは `GET /ap/posts/<id>/interactions` (JSON、30 秒キャッシュ) を読んで「Fediverse の反応」を表示する。

## 初回の本番設定

リポジトリのルートから、対象の Cloudflare アカウントで実行する。Worker のルートには c30.life のプロキシ済み DNS とゾーンへのアクセスが必要。`wrangler.toml` は `.gitignore` の対象なので、手元のものを残しておくこと。

```powershell
pnpm exec wrangler queues create c30-blog-federation
pnpm exec wrangler queues create c30-blog-federation-dlq
```

初回だけ RSA 鍵を生成し、標準入力で Secret に渡す。Worker の新規作成を求められたら作成する。既に鍵がある場合はその鍵を引き継ぐ。再デプロイごとに鍵を生成すると既存のフォロワーが署名を検証できなくなる。

```powershell
node -e "const {privateKey}=require('node:crypto').generateKeyPairSync('rsa',{modulusLength:3072});process.stdout.write(JSON.stringify({...privateKey.export({format:'jwk'}),alg:'RS256',key_ops:['sign']}))" | pnpm exec wrangler secret put AP_PRIVATE_JWK --config federation/wrangler.toml
pnpm exec wrangler deploy --config federation/wrangler.toml
pnpm exec wrangler r2 bucket notification create c30-life-blog --event-types object-create object-delete --suffix .md --queue c30-blog-federation
```

Pages の変更も通常の手順 (`pnpm deploy`) でデプロイする。R2 通知は登録後の変更から処理する。公開済みの過去記事を一括で配信する処理はない。

## 確認

```powershell
curl.exe -fsS "https://c30.life/.well-known/webfinger?resource=acct:blog@c30.life"
curl.exe -fsS -H "Accept: application/activity+json" https://c30.life/ap/blog
```

Misskey または Mastodon でアカウントを検索してフォローし、テスト記事の公開・更新・削除がフォロー元に届くことを確認する。

## ローカルでの連合テスト

`AP_LOCAL=1` のときだけ有効になる設定 (Worker の `.dev.vars`):

| 変数 | 内容 |
| --- | --- |
| `AP_LOCAL` | `1` でローカルテスト用の動作にする (プライベートアドレスへの配信を許可、ログを出す) |
| `AP_LOCAL_ORIGIN` | Worker の公開 URL (例 `https://blog.test`)。既定は `http://127.0.0.1:8787` |
| `AP_LOCAL_SITE_UPSTREAM` | Fedify が扱わないパスを渡す Pages 開発サーバー (例 `http://blog-site:8788`)。1 つのホストでサイトと ActivityPub を出せる |
| `AP_PRIVATE_JWK` | テスト用の署名鍵 |

ローカルの R2 には本番のイベント通知が無いので、Pages 側の `.dev.vars` に `AP_LOCAL_PUBLISH_URL` (例 `https://blog.test/ap/_local/publish`) を入れると、編集画面での保存・削除のたびに Worker へ配信を頼む。手動で頼むときは次のとおり (`?as=update` で `Update` として送り直す)。

```sh
curl -X POST "https://blog.test/ap/_local/publish/<id>"
curl -X POST "https://blog.test/ap/_local/publish/<id>?as=update"
```

予約公開の cron は `wrangler dev --test-scheduled` で起動し、Worker の中から `http://localhost:<port>/cdn-cgi/handler/scheduled` を開くと動く (Host が localhost でないと拒否される)。
