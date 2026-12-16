import { z } from 'zod'

// 誉め
const TASK_TITLE_MESSAGE = 'taskTitle は 1~100 文字で入力してください'
const PARENT_TITLE_MESSAGE = 'parentTitle は 1~100 文字で入力してください'
const PRAISE_MESSAGE = 'message は 1~200 文字で入力してください'

// タスク分割
const SPLIT_TASK_TITLE_MESSAGE = 'title は 1~100 文字で入力してください'
const SUBTASK_MESSAGE = 'subtasks は 2~5 件で作成してください'
const SUBTASK_TITLE_MESSAGE = 'subtasks[].title が 1~100 文字ではありません'

// RSES-J
export const RSES_ITEM_COUNT = 10
export const RSES_ITEM_SCORE_MIN = 1
export const RSES_ITEM_SCORE_MAX = 4
export const RSES_TOTAL_SCORE_MIN = RSES_ITEM_SCORE_MIN * RSES_ITEM_COUNT // 10
export const RSES_TOTAL_SCORE_MAX = RSES_ITEM_SCORE_MAX * RSES_ITEM_COUNT // 40
const RSES_ANSWERS_MESSAGE = `answers は ${RSES_ITEM_COUNT} 件で入力してください`
const RSES_ITEM_SCORES_MESSAGE = `itemScores は ${RSES_ITEM_COUNT} 件ではありません`
const RSES_ITEM_SCORE_MESSAGE = `itemScores[] は ${RSES_ITEM_SCORE_MIN}~${RSES_ITEM_SCORE_MAX} の整数ではありません`
const RSES_TOTAL_SCORE_MESSAGE = `totalScore は ${RSES_TOTAL_SCORE_MIN}~${RSES_TOTAL_SCORE_MAX} の整数ではありません`

// 誉めのスキーマ定義

// 口調のルール（gentle / energetic / polite の3種類しか許さない）
export const toneSchema = z.enum(['gentle', 'energetic', 'polite'], {
  message: 'tone は gentle / energetic / polite のいずれかを指定してください',
})

// 入力値のルール
export const praiseInputSchema = z.object({
  taskTitle: z
    .string('taskTitle は文字列で入力してください')
    .trim()
    .min(1, TASK_TITLE_MESSAGE)
    .max(100, TASK_TITLE_MESSAGE),

  parentTitle: z
    .string('parentTitle は文字列で入力してください')
    .trim()
    .min(1, PARENT_TITLE_MESSAGE)
    .max(100, PARENT_TITLE_MESSAGE)
    .optional(),

  // デフォルトで gentle にする
  tone: toneSchema.default('gentle'),
})

// 返却値のルール
export const praiseOutputSchema = z.object({
  message: z
    .string('message は文字列で入力してください')
    .trim()
    .min(1, PRAISE_MESSAGE)
    .max(200, PRAISE_MESSAGE),
})

// タスク分割のスキーマ定義

export const splitInputSchema = z.object({
  title: z
    .string('title は文字列で入力してください')
    .trim() // 空白だけのタイトルを弾くため
    .min(1, SPLIT_TASK_TITLE_MESSAGE)
    .max(100, SPLIT_TASK_TITLE_MESSAGE),

  description: z
    .string('description は文字列で入力してください')
    .max(500, 'description は 500 文字以内で入力してください')
    .optional(),
})

// サブタスク1件分
export const subtaskSchema = z.object({
  title: z
    .string('subtasks[].title が文字列ではありません')
    .trim()
    .min(1, SUBTASK_TITLE_MESSAGE)
    .max(100, SUBTASK_TITLE_MESSAGE),

  description: z
    .string('subtasks[].description が文字列ではありません')
    .trim()
    .max(500, 'subtasks[].description は 0~500 文字ではありません'),
})

export const splitOutputSchema = z.object({
  subtasks: z
    .array(subtaskSchema, SUBTASK_MESSAGE)
    .min(2, SUBTASK_MESSAGE)
    .max(5, SUBTASK_MESSAGE),
})

// RSES-J (ローゼンバーグ自尊感情尺度 日本語版，10項目・4件法) のスキーマ定義
// 入力は「どのくらいそう思うか」の回答そのものであり，出力は逆転項目を処理した後の得点

// 1問分の回答 (同意の度合い / 弱い順)
export const rsesAnswerSchema = z.enum(
  ['strongly_disagree', 'disagree', 'agree', 'strongly_agree'],
  {
    message:
      'answers[] は strongly_disagree / disagree / agree / strongly_agree のいずれかを指定してください',
  },
)

// 入力値のルール
// `answers[i]` が設問 `i+1` の回答 (全問必須)
export const rsesInputSchema = z.object({
  answers: z
    .array(rsesAnswerSchema, RSES_ANSWERS_MESSAGE)
    .length(RSES_ITEM_COUNT, RSES_ANSWERS_MESSAGE),
})

const rsesItemScoreSchema = z
  .int(RSES_ITEM_SCORE_MESSAGE)
  .min(RSES_ITEM_SCORE_MIN, RSES_ITEM_SCORE_MESSAGE)
  .max(RSES_ITEM_SCORE_MAX, RSES_ITEM_SCORE_MESSAGE)

// 返却値のルール．得点が高いほど自尊感情が高い
export const rsesOutputSchema = z
  .object({
    // 逆転処理後の各設問の得点．`itemScores[i]` が設問 `i+1`
    itemScores: z
      .array(rsesItemScoreSchema, RSES_ITEM_SCORES_MESSAGE)
      .length(RSES_ITEM_COUNT, RSES_ITEM_SCORES_MESSAGE),

    totalScore: z
      .int(RSES_TOTAL_SCORE_MESSAGE)
      .min(RSES_TOTAL_SCORE_MIN, RSES_TOTAL_SCORE_MESSAGE)
      .max(RSES_TOTAL_SCORE_MAX, RSES_TOTAL_SCORE_MESSAGE),
  })
  .refine(
    ({ itemScores, totalScore }) =>
      itemScores.reduce((sum, score) => sum + score, 0) === totalScore,
    {
      message: 'totalScore が itemScores の合計と一致しません',
      path: ['totalScore'],
    },
  )

// RSES-Jの回答の記録 (Workerで採点し，GAS経由でスプレッドシートに1回答1行で書き込む)

export const RSES_RECORD_SCHEMA_VERSION = 1
export const RSES_RECORD_KIND = 'rses-j-response'
// UTC-12:00 ~ UTC+14:00
const UTC_OFFSET_MINUTES_MIN = -12 * 60
const UTC_OFFSET_MINUTES_MAX = 14 * 60

const RESPONSE_ID_MESSAGE = 'responseId はUUIDで入力してください'
const PARTICIPANT_ID_MESSAGE = 'participantId はUUIDで入力してください'
const ANSWERED_AT_MESSAGE =
  'answeredAt はUTC ISO 8601形式で入力してください'
const UTC_OFFSET_MESSAGE = `utcOffsetMinutes は ${UTC_OFFSET_MINUTES_MIN}~${UTC_OFFSET_MINUTES_MAX} の整数で入力してください`

// アプリの動作モード (開発中に作ったデータを分析時に除外するため)
export const appModeSchema = z.enum(['production', 'development'], {
  message: 'appMode は production / development のいずれかを指定してください',
})

// 入力値のルール (フロントエンド -> Worker)
// 得点はクライアントから受け取らず，Worker が `answers` から計算する
export const rsesSubmissionInputSchema = rsesInputSchema.extend({
  // 回答1回ごとの ID．再送されてもGAS側で同じ行を2回書かないために使う
  responseId: z.uuid(RESPONSE_ID_MESSAGE),
  // 端末ごとの参加者ID (`frontend/src/lib/participant.ts`)
  participantId: z.uuid(PARTICIPANT_ID_MESSAGE),
  // 「回答を完了する」を押した日時 (端末の時間)．Z付きのUTCだけを許容
  answeredAt: z.iso.datetime(ANSWERED_AT_MESSAGE),
  // 端末のタイムゾーン (`-new Date().getTimezoneOffset()`)
  utcOffsetMinutes: z
    .int(UTC_OFFSET_MESSAGE)
    .min(UTC_OFFSET_MINUTES_MIN, UTC_OFFSET_MESSAGE)
    .max(UTC_OFFSET_MINUTES_MAX, UTC_OFFSET_MESSAGE),
  appMode: appModeSchema,
})

// GASからの返却値のルール
// GASのWebアプリはエラーでも 200 を返すため，成否は本文の `ok` で判断する
export const gasWriteResponseSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    // 同じ `responseId` の行がすでにあり，書き込まなかった
    duplicate: z.boolean(),
  }),
  z.object({
    ok: z.literal(false),
    // `unauthorized / invalid_input / internal_error` など．ログに残すだけなので文字列で受ける
    error: z.string(),
  }),
])

export type Tone = z.infer<typeof toneSchema>
export type PraiseInput = z.infer<typeof praiseInputSchema>
export type PraiseOutput = z.infer<typeof praiseOutputSchema>

export type Subtask = z.infer<typeof subtaskSchema>
export type SplitInput = z.infer<typeof splitInputSchema>
export type SplitOutput = z.infer<typeof splitOutputSchema>

export type RsesAnswer = z.infer<typeof rsesAnswerSchema>
export type RsesInput = z.infer<typeof rsesInputSchema>
export type RsesOutput = z.infer<typeof rsesOutputSchema>

export type AppMode = z.infer<typeof appModeSchema>
export type RsesSubmissionInput = z.infer<typeof rsesSubmissionInputSchema>
export type GasWriteResponse = z.infer<typeof gasWriteResponseSchema>

// スプレッドシートの1行分 (Worker -> GAS)．
// Workerが組み立てるので型だけ定義する
// GAS側で `itemScores` を item1~item10 の列に展開し，受信日時の列を足す
export type RsesRecord = RsesSubmissionInput &
  RsesOutput & {
    schemaVersion: typeof RSES_RECORD_SCHEMA_VERSION
    kind: typeof RSES_RECORD_KIND
  }

// GASへの送信本文 (Worker -> GAS)
// `doPost(e)` ではリクエストヘッダーを読めないため，共有シークレットは本文に入れる
export type GasWriteRequest = {
  token: string
  record: RsesRecord
}
