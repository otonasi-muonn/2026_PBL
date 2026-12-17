# デプロイ環境と CI/CD

## 概要

**main にマージすると，検査 (lint・テスト・ビルド) に通った場合だけ自動で本番に反映されます．** 開発者がデプロイのために操作することはありません．

```txt
ブラウザ ── https://2026-pbl.<サブドメイン>.workers.dev ── Cloudflare Worker "2026-pbl"
                                                          ├─ /api/*   → Hono (backend/src)
                                                          └─ それ以外 → frontend/dist (Static Assets)
```

- フロントエンドと API を **1 つの Worker から同じオリジンで配信** するため，CORS や API の URL の設定は不要です．
- 存在しないパスには `index.html` を返します (SPA)．`/api/*` は常に Worker (Hono) が処理します．
- ローカル開発は従来どおりです (README の「開発サーバーの起動」)．本番用のビルドは不要です．

## CI/CD の流れ

ワークフローは [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) の 1 つだけです．

| きっかけ                | 実行されるジョブ                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| PR の作成・更新         | `check`: frontend / backend の lint・format・ビルド・テスト + 本番設定でのデプロイ確認 (dry run)                                      |
| main への push (マージ) | `check` → 成功したときだけ `deploy` (main の最新コミットか確認 → フロントエンドをビルドしてデプロイ → 公開URLの応答確認 (smoke test)) |

- **失敗したとき**: GitHub の Actions タブで赤くなったステップのログを見ます．どこで失敗したかによって本番の状態が違います．

  | 失敗したステップ                                                   | 本番の状態                                                                                                          |
  | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
  | `check` のいずれか，`Check that this is the latest commit on main` | **変わらない** (直前のバージョンのまま)                                                                             |
  | `Deploy to Cloudflare Workers`                                     | 通常は変わらない．確実に確かめるには Cloudflare の Deployments で最新のバージョン (メッセージがコミット SHA) を見る |
  | `Smoke test`                                                       | **新しいバージョンが公開済み** で，自動では戻らない (下の「smoke test が失敗したとき」)                             |

- 同じブランチ・PR の実行は 1 つずつ順番に行います．さらに `deploy` は **main の最新コミットのときだけ** 公開するため，古い実行を Re-run しても古いコミットで本番が上書きされることはありません (「main の最新コミットではない」と表示されて失敗し，本番は変わりません)．続けてマージした場合も古い方の実行がこの理由で失敗することがありますが，最新のコミットはその実行でデプロイされるため対処は不要です．
- デプロイの履歴と公開URLは，リポジトリの **Environments → production** で確認できます．

## 設定の置き場所

| 種類                                                                | 置き場所                                                | 変更方法                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------- |
| 環境変数 (モデル名など)                                             | `backend/wrangler.jsonc` の `env.production.vars`       | PR → マージで反映                           |
| レート制限 (10 回/分・IP 単位)                                      | `backend/wrangler.jsonc` の `env.production.ratelimits` | PR → マージで反映                           |
| ルーティング (Static Assets)                                        | `backend/wrangler.jsonc` の `env.production.assets`     | PR → マージで反映                           |
| 静的ファイルのセキュリティヘッダ                                    | `frontend/public/_headers`                              | PR → マージで反映                           |
| シークレット (`LLM_API_KEY`・`GAS_WEBAPP_URL`・`GAS_SHARED_SECRET`) | Cloudflare (Worker の Settings → Variables and Secrets) | 管理者がダッシュボードで更新 (デプロイ不要) |
| デプロイ用の認証情報                                                | GitHub の Environment `production` の secrets           | 管理者のみ                                  |

- `vars` と `ratelimits` はトップレベル (ローカル開発用) から `env.production` に **引き継がれない** ため，本番にも全ての項目を書きます．
- ダッシュボードで環境変数 (vars) を変更しても，次のデプロイで `wrangler.jsonc` の値に戻ります．値は Git で管理してください．(シークレットはデプロイしても消えません)

## 初回セットアップ (管理者が 1 回だけ行う)

1. **Cloudflare**: アカウントを用意し，ダッシュボードの **Workers & Pages** を開いて `workers.dev` のサブドメインを確認します (未登録なら登録)．
2. **API トークン**: My Profile → API Tokens → Create Token → テンプレート **「Edit Cloudflare Workers」** を選び，Account Resources を対象のアカウントだけに絞って作成します．
3. **Account ID**: ダッシュボードのアカウントのホーム (または Workers & Pages の画面) に表示される Account ID を控えます．
4. **GitHub**: リポジトリの Settings → Environments → New environment で **`production`** を作成し，
   - Deployment branches and tags: **Selected branches** → `main` を追加 (main 以外からデプロイ用の認証情報を使えなくするため)
   - Environment secrets に以下を登録します．

   | 名前                    | 値                        |
   | ----------------------- | ------------------------- |
   | `CLOUDFLARE_API_TOKEN`  | 手順 2 で作成したトークン |
   | `CLOUDFLARE_ACCOUNT_ID` | 手順 3 の Account ID      |

5. **初回デプロイ**: この設定の PR を main にマージすると自動でデプロイされます．(マージ済みで失敗していた場合は，Actions の該当の実行で **Re-run jobs**)
6. **`LLM_API_KEY` の登録**: Cloudflare ダッシュボード → Workers & Pages → `2026-pbl` → Settings → Variables and Secrets → Add で，Type を **Secret**，名前を `LLM_API_KEY` にして Google AI Studio の API キーを登録し，Deploy します．
   - CLI の場合: `cd backend && bunx wrangler login && bunx wrangler secret put LLM_API_KEY --env production`
   - 登録するまでは AI 機能がフォールバック (固定の褒め言葉・手動での分割) で動きます．
   - 同じ手順で `GAS_WEBAPP_URL` と `GAS_SHARED_SECRET` も Secret として登録します．**登録するまでは RSES-J の回答がスプレッドシートに保存されません** (採点結果だけ返り，Workers Logs に `GAS is not configured` が出ます)．
7. **確認**: 公開URL (Actions の `deploy` ジョブ，または Environments → production に表示) を開き，`/api/health` が `{"status":"ok"}` を返すこと，AI 分割が動くことを確認します．

## 運用

### ログを見る

- Cloudflare ダッシュボード → Workers & Pages → `2026-pbl` → **Observability** (Workers Logs)．API のエラー (`console.error`) はここに残ります．保存期間はプランによります (無料プランは数日)．
- リアルタイムで見る場合: `cd backend && bunx wrangler tail --env production`
- 研究用アプリのため，リクエストごとの自動ログ (IPアドレス・位置情報などを含む invocation logs) は無効にしています．保存されるのはアプリが出力するログ (メソッド・パス・ステータス・処理時間・エラーの種類) だけで，利用者の入力 (タスク名・説明・アンケートの回答) や LLM の応答・エラー本文は含めません (`backend/test/logging.test.ts` で確認)．
  - パスはクエリ文字列 (`?` 以降) も含めて記録されるため，利用者の入力は URL に載せず，POST の本文で送ってください．

### ロールバック

- **基本**: 問題のコミットを revert する PR を main にマージします．自動で再デプロイされ，Git と本番が一致したままになります．
- **緊急時**: Cloudflare ダッシュボード → `2026-pbl` → Deployments で以前のバージョンを選び Rollback します．各バージョンのメッセージにはコミットの SHA が記録されています．ただし，次に main へマージすると最新のコードが再デプロイされます．

### smoke test が失敗したとき

デプロイは完了しているため，**新しいバージョンが公開されたまま** になっています (自動では戻りません)．

1. 公開URLを開き，`/api/health` が `{"status":"ok"}` を返すか，画面が表示されるかを確認します．
2. 問題がある場合は Workers Logs で原因を確認し，上の「ロールバック」で戻します．
3. 一時的な不調で今は正常な場合は対処不要です．(そのコミットが main の最新なら，Re-run で再デプロイして確認し直せます)

### 手動でデプロイする (通常は不要)

権限のある Cloudflare アカウントで `cd backend && bunx wrangler login && bun run deploy` を実行します．(`bun run deploy` はフロントエンドのビルドも行います) 本番と Git がずれる原因になるため，緊急時以外は main へのマージで反映してください．

### レート制限について

API は IP アドレスごとに 10 回/分までです (静的ファイルは対象外)．学内 Wi-Fi のように **複数人が同じ IP を共有** していると合算されるため，実験などで同じ場所から多人数が同時に使う場合は `429` (クライアントではフォールバック表示) が増えます．その場合は `env.production.ratelimits` の `limit` を見直してください．

## トラブルシューティング

| 症状                                                   | 原因と対処                                                                                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `deploy` が認証エラー (`CLOUDFLARE_API_TOKEN` など)    | GitHub の Environment `production` の secrets が未登録・誤り，またはトークンの権限不足                     |
| `deploy` が `workers.dev` のサブドメインに関するエラー | Cloudflare で `workers.dev` のサブドメインが未登録 (初回セットアップの手順 1)                              |
| `Check that this is the latest commit on main` が失敗  | 古い実行の Re-run，または後から新しいコミットがマージされた．本番は変わっていないため対処不要              |
| `Smoke test` が失敗                                    | 新しいバージョンは公開済み．「smoke test が失敗したとき」を参照                                            |
| AI 機能が常にフォールバックになる                      | `LLM_API_KEY` が未登録・誤り．Workers Logs に `LLM API returned 400` / `401` / `403` などが出る            |
| PR の `Check deploy (dry run)` が失敗                  | `backend/wrangler.jsonc` の誤り，または Workers でバンドルできない import (`node:*` など) が `src/` にある |

## 設計判断

| 判断                                                              | 理由                                                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 既存の GitHub Actions にデプロイを追加 (新しいサービスは使わない) | 「検査に通ったら公開」を 1 つのワークフローで表現でき，失敗の原因を 1 か所で追える                                       |
| `test.yml` を `ci.yml` に統合                                     | バックエンドのテストが 2 つのワークフローで重複して実行されていたため                                                    |
| CORS と `ALLOWED_ORIGIN` を削除                                   | 本番・開発とも同一オリジンのため不要．公開URLが決まる前に設定が必要な値を無くした (DESIGN.md で予定されていた変更)       |
| Static Assets は `env.production` だけに設定                      | トップレベルに置くと，フロントエンドを未ビルドの状態で `wrangler dev` が起動できなくなり，ローカル開発の手順が変わるため |
| 本番に `ratelimits` を追加                                        | 引き継がれない設定のため本番に無く，`RATE_LIMITER` が未定義で API が 500 になる状態だった                                |
| `LLM_API_KEY` は Cloudflare にだけ保存                            | CI (GitHub) が LLM のキーに触れずに済み，キーの差し替えにデプロイが不要                                                  |
| PR で本番設定の dry run を実行                                    | 設定ミスやバンドルできないコードを，マージ前に見つけるため                                                               |
| デプロイ後の smoke test・バージョンへのコミット SHA の記録        | 公開後の不具合にすぐ気付き，どのコミットが動いているかを Cloudflare 側からも追えるようにするため                         |
| `bun run deploy` にフロントエンドのビルドを含める                 | 手動でデプロイした場合も，古いビルド結果を公開してしまわないようにするため                                               |
