## Backend

> [!NOTE]
>
> - サーバーサイドの設計に関しては，[DESIGN.md](docs/DESIGN.md) を参照してください．
> - 設計に対する質問・意見に関しては，気にせずにIssueを送ってください．

## APIキーの取得と環境変数の設定方法

### APIキーの取得

自身のGoogleアカウントで，[Google AI Studio](https://aistudio.google.com) にアクセスし，APIキーを作成してください．
作成したAPIキーを自分で管理してください．(誰にも見せないようにしてください)

### `.dev.vars` での環境変数の設定

`backend/.dev.vars` を作成し，`.dev.vars.example` の記載例に従ってください．以下の例は，APIキーを `XXXX` としたときのものです．

```txt
LLM_API_KEY=XXXX
USE_MOCK=false
```

この状態で，`bun dev` を実行すると環境変数が読み込まれます．

`.dev.vars` はローカル開発専用です．本番の `LLM_API_KEY` は Cloudflare に登録します．(手順は [docs/20261216_deployment.md](../docs/20261216_deployment.md) を参照)

## テストの実行方法

`backend/test/` 以下の `*.test.ts` を [Bun のテストランナー](https://bun.sh/docs/cli/test) で実行します．
テストはモック (`USE_MOCK=true`) で動くため，APIキーや `.dev.vars` は不要です．

```bash
cd backend
bun run test
```

特定のファイルだけ実行する場合は，ファイル名を指定します．

```bash
bun test test/tasks.test.ts
```

### テストを書くとき

- ファイル名は `*.test.ts` とし，`test/` に置いてください．
- `test/helpers.ts` の共通関数を使うと，サーバを起動せずに API を呼び出せます．
  - `createTestEnv(overrides?)`: テスト用の環境変数 (`c.env` に入るもの) を作ります．`Bindings` に項目が増えたら，ここにも追加してください．
  - `postJson(path, body, env?)`: JSON を POST します．
- モックは入力のタイトルが `MOCK_LLM_ERROR` / `MOCK_LLM_TIMEOUT` のとき，それぞれ `502 LLM_ERROR` / `504 LLM_TIMEOUT` を返します．
- `test/` はデプロイされないため `bun:test` を使って構いませんが，`src/` では `Bun.*` を使わないでください．
