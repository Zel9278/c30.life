# ブログの ActivityPub Worker

公開アカウントは `@blog@c30.life`。Pages がブログを表示し、同じホストの WebFinger と `/ap/*` はこの Worker が処理する。公開記事はタイトル・概要・記事リンクを含む Note として配信する。署名鍵は Worker Secret、フォローと配信履歴は既存の非公開ブログ用 R2 バケットの `_ap/` 以下に保存する。

## 初回の本番設定

リポジトリのルートから、対象の Cloudflare アカウントで実行する。Worker のルートには c30.life のプロキシ済み DNS とゾーンへのアクセスが必要。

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

Pages の変更も通常の手順でデプロイする。R2 通知は登録後の変更から処理する。公開済みの過去記事を一括で配信する処理はない。新規公開・更新・削除／下書き化はキューで処理し、再試行を使い切ったメッセージは DLQ に残る。

## 確認

```powershell
curl.exe -fsS "https://c30.life/.well-known/webfinger?resource=acct:blog@c30.life"
curl.exe -fsS -H "Accept: application/activity+json" https://c30.life/ap/blog
```

Misskey または Mastodon でアカウントを検索してフォローし、テスト記事の公開・更新・削除がフォロー元に届くことを確認する。
