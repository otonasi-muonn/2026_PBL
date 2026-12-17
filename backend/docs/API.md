# API仕様 (クライアント開発者向け)

設計の詳細や背景は `backend/docs/DESIGN.md` を参照してください．

| メソッド | パス               | 概要           | 現在の実装                                                     |
| -------- | ------------------ | -------------- | -------------------------------------------------------------- |
| POST     | `/api/tasks/split` | タスクの分割   | AI (Gemini) で生成．モック時は決まったサブタスク3件を返す      |
| POST     | `/api/praise`      | 誉め言葉の生成 | AI (Gemini) で生成．モック時は口調ごとに決まった誉め言葉を返す |
| GET      | `/api/health`      | 疎通確認       | `{ "status": "ok" }` を返す                                    |

- **デフォルトはモック** です (`backend/wrangler.jsonc` の `USE_MOCK` が `"true"`)．AIを使うには，下の [起動方法](#起動方法){class=""} のとおり `backend/.dev.vars` で切り替えてください．

## 共通仕様

- リクエスト・レスポンスはすべて**JSON**です．リクエストには `Content-Type: application/json` を必ず付けてください (付けないと `400`)．
- URL は **`/api/...` の相対パス** で書いてください．開発中は Vite proxy が [`http://localhost:8787`](http://localhost:8787) に転送するので，CORSを気にする必要はありません．
- 文字列の前後の空白は取り除いてから文字数を数えます (`description` を除く)．空白だけの文字列は0文字扱いで `400` になります．
- 仕様にないフィールドを送っても無視されます (エラーにはなりません)．

### 起動方法

```bash
cd backend && bun run dev    # http://localhost:8787
cd frontend && bun run dev   # http://localhost:5173 (こちらをブラウザで開く)
```

AIを使う場合は，`backend/.dev.vars` に次を書いてからバックエンドを起動してください．(`USE_MOCK` が `"true"` 以外ならAI，`"true"` か未指定ならモックになります)

```bash
LLM_API_KEY=<Gemini の API キー>
USE_MOCK=false
```

### エラー時のレスポンス

`200` 以外のときは，どのエンドポイントでも次の形式で返ります．

```jsonc
{
  "error": {
    "code": "INVALID_INPUT",
    "message": "title は 1~100 文字で入力してください", // 日本語．画面にそのまま出してもよい
  },
}
```

| HTTP | `code`          | 発生条件                                                 |
| ---- | --------------- | -------------------------------------------------------- |
| 400  | `INVALID_INPUT` | 入力が仕様を満たさない，JSON が壊れている                |
| 413  | `TOO_LARGE`     | ボディが大きすぎる (4KB 超．**未実装**)                  |
| 429  | `RATE_LIMITED`  | リクエストが多すぎる (IPごとに **10** 回/分．**未実装**) |
| 502  | `LLM_ERROR`     | AIの呼び出しに失敗した，AIの出力が仕様を満たさなかった   |
| 504  | `LLM_TIMEOUT`   | AIの応答がタイムアウトした (サーバ側の制限時間は下表)    |
| 502  | `GAS_ERROR`     | RSES-Jの回答をスプレッドシートに書き込めなかった         |
| 504  | `GAS_TIMEOUT`   | スプレッドシートへの書き込みがタイムアウトした (8秒)     |
| 500  | `INTERNAL`      | その他のサーバ内部エラー                                 |
| 404  | `NOT_FOUND`     | パスが存在しない                                         |

### フォールバック (必ず実装する)

AIは失敗することがあるため，**`200` 以外のレスポンス・ネットワークエラー・クライアント側のタイムアウトは，すべてフォールバックしてください．**

| エンドポイント     | クライアントのタイムアウト | サーバ側の制限時間 | 失敗したときの動作                                           |
| ------------------ | -------------------------- | ------------------ | ------------------------------------------------------------ |
| `/api/tasks/split` | **35 秒**                  | 30 秒              | 分割せずに親タスクのみ登録し，「分割できませんでした」と表示 |
| `/api/praise`      | **15 秒**                  | 10 秒              | 固定の誉め言葉リストからランダムに表示 (口調ごとに用意)      |

- タイムアウトは `fetch(url, { signal: AbortSignal.timeout(ms) })` で設定します．
- タイムアウトはどちらもサーバ側の方が短いので，通常はサーバの `504` が先に返ります
- サーバ側の制限時間は，メインのモデルと予備のモデル (混雑時に切り替える) の合計です．
- `400` もフォールバック扱いになり，原因がユーザに伝わりません．**入力欄でも同じ文字数制限をチェックしてください．**

> 文字数は **Unicode のコードポイント数** で数えます．絵文字 `😀` は 1 文字です．  
> JS の `str.length` は絵文字を 2 と数えるので，**`[...str.trim()].length`** でチェックしてください．  
> (HTML の `maxLength` は `str.length` 基準なので，絵文字が多いとサーバより厳しくなりますが，問題はないはずです)

## `POST /api/tasks/split`

大きなタスクを，すぐ着手できる小さなサブタスクに分割します．

### リクエスト

| フィールド    | 型     | 必須 | 制限        | 説明                       |
| ------------- | ------ | ---- | ----------- | -------------------------- |
| `title`       | string | ○    | 1\~100 文字 | 分割したいタスクのタイトル |
| `description` | string |      | 0\~500 文字 | 補足 (締め切り・条件など)  |

```json
{
  "title": "卒業研究の中間発表スライドを作る",
  "description": "来週金曜まで．15分の発表"
}
```

### レスポンス (200)

| フィールド               | 型     | 制限        |
| ------------------------ | ------ | ----------- |
| `subtasks`               | array  | 2\~5 件     |
| `subtasks[].title`       | string | 1\~100 文字 |
| `subtasks[].description` | string | 0\~500 文字 |

```json
{
  "subtasks": [
    {
      "title": "必要な情報を集める",
      "description": "「卒業研究の中間発表スライドを作る」を進めるために必要な情報や資料を集める。"
    },
    {
      "title": "構成と手順を整理する",
      "description": "「卒業研究の中間発表スライドを作る」の作業手順と成果物の構成をまとめる。"
    }
  ]
}
```

- サブタスクにIDは付いていません．保存するときにクライアント側でUUIDなどを振ってください．
- 上の例はモックの出力です．AIを使う場合は，入力に合わせた内容が返ります (同じ入力でも毎回変わります)．
- `subtasks[].description` は空文字 `""` の場合があります．

## `POST /api/praise`

タスクを達成したときの誉め言葉を生成します．

### リクエスト

| フィールド    | 型     | 必須 | 制限                                         | 説明                     |
| ------------- | ------ | ---- | -------------------------------------------- | ------------------------ |
| `taskTitle`   | string | ○    | 1\~100 文字                                  | 達成したタスクのタイトル |
| `parentTitle` | string |      | 1\~100 文字 (空文字は不可．無いなら省略する) | 親タスクのタイトル       |
| `tone`        | string |      | `gentle` / `energetic` / `polite`            | 口調．省略時は `gentle`  |

| `tone`      | 口調                          |
| ----------- | ----------------------------- |
| `gentle`    | 穏やかで寄り添う (デフォルト) |
| `energetic` | 元気で勢いのある              |
| `polite`    | 丁寧で落ち着いた敬語          |

```json
{
  "taskTitle": "発表の構成を箇条書きで書き出す",
  "parentTitle": "卒業研究の中間発表スライドを作る",
  "tone": "gentle"
}
```

### レスポンス (200)

| フィールド | 型     | 制限        |
| ---------- | ------ | ----------- |
| `message`  | string | 1\~200 文字 |

```json
{
  "message": "構成が固まれば後はぐっと楽になりますね！最初の一歩，お見事です．"
}
```

- 上の例はAIの出力のイメージです．AIを使う場合は，`tone` の口調で書かれた誉め言葉が返ります (同じ入力でも毎回変わります)．
- モックは，`tone` ごとに決まった文面に `taskTitle` を埋め込んだ誉め言葉を返します (同じ入力なら毎回同じ結果)．

## 開発用: エラーを再現する入力

フォールバックの動作確認用に，モックは特定の入力でわざとエラーを返すようにしています．(リリース時に削除するかは未定)

**モックのとき (`USE_MOCK` が `"true"`) だけ** 有効です．AIを使っているときは，普通のタスク名としてAIに渡されます．

| エンドポイント     | フィールド  | 値                 | 結果                |
| ------------------ | ----------- | ------------------ | ------------------- |
| `/api/tasks/split` | `title`     | `MOCK_LLM_ERROR`   | `502` `LLM_ERROR`   |
| `/api/tasks/split` | `title`     | `MOCK_LLM_TIMEOUT` | `504` `LLM_TIMEOUT` |
| `/api/praise`      | `taskTitle` | `MOCK_LLM_ERROR`   | `502` `LLM_ERROR`   |
| `/api/praise`      | `taskTitle` | `MOCK_LLM_TIMEOUT` | `504` `LLM_TIMEOUT` |

```bash
curl -i -X POST http://localhost:5173/api/tasks/split \
  -H 'Content-Type: application/json' \
  -d '{"title":"MOCK_LLM_ERROR"}'

curl -i -X POST http://localhost:5173/api/praise \
  -H 'Content-Type: application/json' \
  -d '{"taskTitle":"MOCK_LLM_TIMEOUT"}'
```

## スプレッドシート書き込みAPI (GAS)

RSES-Jの回答を，共有ドライブのスプレッドシート `PBL1-rses-ss` に1回答1行で書き込むためのGAS Webアプリです．
実装は [`gas/rsesWebhook.gs`](../../gas/rsesWebhook.gs) にあります．

- **Worker (サーバ) から呼び出すためのAPIです．** フロントエンドから直接呼ばないでください．
  - フロントエンドは回答 (`answers` など) を `POST /api/questionnaires/rses-j/score` に送ります．Workerが採点してからGASに書き込み，書き込めたら採点結果を返します ([`/score` との連携](#score-との連携))．
- 送信内容の型は `backend/src/schemas.ts` の `GasWriteRequest`，返却値は `gasWriteResponseSchema` です．

### 環境変数

Workerの `backend/.dev.vars` に次を書いてください．

```shell
GAS_WEBAPP_URL=<GASのWebアプリのURL>
GAS_SHARED_SECRET=<APIキー>
```

| 変数                | 説明                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `GAS_WEBAPP_URL`    | GASでデプロイしたWebアプリのURL (`https://script.google.com/macros/s/<デプロイID>/exec` の形式) |
| `GAS_SHARED_SECRET` | 呼び出しに必要なAPIキー．`potato-8192` から受け取ってください                                   |

### リクエスト

`GAS_WEBAPP_URL` に `POST` します．

> GASの `doPost()` ではリクエストヘッダを読めません．
> そのため，APIキーもヘッダではなく **JSONボディの `token`** に入れてください．

| フィールド                | 型       | 説明                                                                                                   |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------ |
| `token`                   | string   | APIキー (`GAS_SHARED_SECRET`)                                                                          |
| `record.schemaVersion`    | number   | 固定値 `1`                                                                                             |
| `record.kind`             | string   | 固定値 `"rses-j-response"`                                                                             |
| `record.responseId`       | string   | 回答1回ごとのUUID．**再送するときは同じ値を使う** (重複書き込みの防止用)                               |
| `record.participantId`    | string   | 参加者 (端末) ごとのUUID                                                                               |
| `record.answeredAt`       | string   | 「回答を完了する」を押した日時．Z付きUTCのISO 8601 (例: `2026-12-17T03:00:00.000Z`)                    |
| `record.utcOffsetMinutes` | number   | 端末のタイムゾーン (`-new Date().getTimezoneOffset()`．日本なら `540`)                                 |
| `record.appMode`          | string   | `"development"` (開発中) / `"production"` (本番)．分析時に開発データを除くため                         |
| `record.answers`          | string[] | 10件．`answers[i]` が設問 `i+1` の回答 (`strongly_disagree` / `disagree` / `agree` / `strongly_agree`) |
| `record.itemScores`       | number[] | 10件．逆転処理後の各設問の得点 (1\~4)                                                                  |
| `record.totalScore`       | number   | `itemScores` の合計 (10\~40)                                                                           |

- GAS側では `token`・`responseId`・`answers`・`itemScores` の有無しか確認しません．**値の検証と採点はWorker側で行ってから送ってください．**
  (`rsesSubmissionInputSchema` で入力を検証し，`scoreRses()` で採点する)
- `kind` はスプレッドシートには書き込まれません．

```json
{
  "token": "<GAS_SHARED_SECRET>",
  "record": {
    "schemaVersion": 1,
    "kind": "rses-j-response",
    "responseId": "8f6c2b1e-3a4d-4c5b-9e7f-0a1b2c3d4e5f",
    "participantId": "1d2e3f40-5a6b-4c7d-8e9f-a0b1c2d3e4f5",
    "answeredAt": "2026-12-17T03:00:00.000Z",
    "utcOffsetMinutes": 540,
    "appMode": "development",
    "answers": [
      "agree",
      "agree",
      "agree",
      "agree",
      "agree",
      "agree",
      "agree",
      "agree",
      "agree",
      "agree"
    ],
    "itemScores": [3, 2, 3, 3, 2, 2, 3, 2, 2, 3],
    "totalScore": 25
  }
}
```

#### 呼び出し時の注意

- GASのWebアプリは，`POST` に対して **302 で別のURLにリダイレクト** してから結果を返します．リダイレクトは必ずたどってください．
  - `fetch()` はデフォルトでたどります (`redirect: 'follow'`)．
  - `curl` では `-L` を付けてください．
- GASの応答は遅いことがあります (数秒程度)．Worker側のタイムアウトは **8秒** です (フロントエンドのタイムアウト10秒より短くしている)．

### レスポンス

> **エラーでもHTTPステータスは常に `200` です．**
> 成否はステータスではなく，本文の `ok` で判断してください．

| 本文                                         | 意味                                                   | 対応                                   |
| -------------------------------------------- | ------------------------------------------------------ | -------------------------------------- |
| `{ "ok": true, "duplicate": false }`         | 書き込んだ                                             | -                                      |
| `{ "ok": true, "duplicate": true }`          | 同じ `responseId` の行がすでにあるので書き込まなかった | 成功として扱う (再送が届いただけ)      |
| `{ "ok": false, "error": "unauthorized" }`   | `token` が違う (またはGAS側にAPIキーが未設定)          | 再送しても直らない．環境変数を確認する |
| `{ "ok": false, "error": "invalid_input" }`  | JSONが壊れている，`record` の必須項目が無い            | 再送しても直らない．送信内容を確認する |
| `{ "ok": false, "error": "busy" }`           | 他の書き込みが終わらず，10秒待っても順番が来なかった   | 同じ `responseId` のまま再送してよい   |
| `{ "ok": false, "error": "internal_error" }` | GAS内部のエラー (スプレッドシートが開けないなど)       | 同じ `responseId` のまま再送してよい   |

- 本文がJSONでない (GoogleのエラーページのHTMLなど) こともあります．`gasWriteResponseSchema` で検証し，失敗したら書き込み失敗として扱ってください．
- 同じ `responseId` は2行目以降に書き込まれないので，**失敗したときは同じ `responseId` で何度再送しても安全** です．

### `/score` との連携

`POST /api/questionnaires/rses-j/score` の処理の流れは次のとおりです (`backend/src/routes/questionnaires.ts`)．

1. `rsesSubmissionInputSchema` で入力を検証する (失敗したら `400 INVALID_INPUT`．GASは呼ばない)
2. `scoreRses()` で採点する
3. `writeRsesRecord()` (`backend/src/services/writeRsesRecord.ts`) でGASに書き込む
4. 書き込めたら (`duplicate: true` を含む) `200` で採点結果 (`itemScores` / `totalScore`) を返す

| GASの結果                                                         | `/score` の応答   |
| ----------------------------------------------------------------- | ----------------- |
| `ok: true` (`duplicate` は問わない)                               | `200` (採点結果)  |
| `ok: false`，JSONでない本文，仕様外のJSON，HTTPエラー，通信エラー | `502 GAS_ERROR`   |
| 8秒以内に応答が無い                                               | `504 GAS_TIMEOUT` |

- 書き込みに失敗したときは採点結果を返しません．クライアントは **同じ `responseId` のまま再送** してください (重複して書き込まれることはありません)．
- `GAS_WEBAPP_URL` と `GAS_SHARED_SECRET` のどちらかが未設定のときは，書き込みを省略して採点結果だけを返します (ログに警告が出ます)．ローカル開発・テスト用です．**本番では必ず両方を登録してください．**
- ログに出るのはエラーの種類 (`GAS write failed: unauthorized` など) だけで，回答やAPIキーは出ません．

### 書き込まれるデータ形式

スプレッドシートの `rses-j` シートに，1回答につき1行追加されます．
シートが無いときは，1行目に見出しを付けて自動で作られます (見出し行は固定表示)．

| 列      | 見出し                  | 内容                                     |
| ------- | ----------------------- | ---------------------------------------- |
| A       | `receivedAt`            | GASが受け取った日時 (UTC ISO 8601)       |
| B       | `responseId`            | `record.responseId` (重複の確認に使う列) |
| C       | `participantId`         | `record.participantId`                   |
| D       | `answeredAt`            | `record.answeredAt`                      |
| E       | `utcOffsetMinutes`      | `record.utcOffsetMinutes`                |
| F       | `appMode`               | `record.appMode`                         |
| G       | `schemaVersion`         | `record.schemaVersion`                   |
| H       | `totalScore`            | `record.totalScore`                      |
| I \~ R  | `item1` \~ `item10`     | `record.itemScores` (逆転処理後の得点)   |
| S \~ AB | `answer1` \~ `answer10` | `record.answers` (回答そのもの)          |

- 分析するときは，`appMode` が `development` の行を除いてください．
- 回答した端末の現地時刻は `answeredAt` + `utcOffsetMinutes` 分で求められます．

### 動作確認 (curl)

`GAS_WEBAPP_URL` と `GAS_SHARED_SECRET` を環境変数に設定してから実行してください．
`appMode` は `"development"` のままにしてください．

```bash
curl -sS -L -H 'Content-Type: application/json' \
  --data-binary @- "$GAS_WEBAPP_URL" <<EOF
{
  "token": "$GAS_SHARED_SECRET",
  "record": {
    "schemaVersion": 1,
    "kind": "rses-j-response",
    "responseId": "$(cat /proc/sys/kernel/random/uuid)",
    "participantId": "$(cat /proc/sys/kernel/random/uuid)",
    "answeredAt": "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)",
    "utcOffsetMinutes": 540,
    "appMode": "development",
    "answers": ["agree","agree","agree","agree","agree","agree","agree","agree","agree","agree"],
    "itemScores": [3,2,3,3,2,2,3,2,2,3],
    "totalScore": 25
  }
}
EOF
```

成功すると `{"ok":true,"duplicate":false}` が返り，シートに1行追加されます．

### GAS側の設定 (管理者向け)

| スクリプト プロパティ | 必須 | 説明                                                                                         |
| --------------------- | ---- | -------------------------------------------------------------------------------------------- |
| `SHARED_SECRET`       | x    | Workerの `GAS_SHARED_SECRET` と同じ値                                                        |
| `SPREADSHEET_ID`      |      | 書き込み先のスプレッドシートID．省略するとスクリプトが紐付いたスプレッドシートに書き込まれる |
