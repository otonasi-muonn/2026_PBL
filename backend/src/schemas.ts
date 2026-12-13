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

export type Tone = z.infer<typeof toneSchema>
export type PraiseInput = z.infer<typeof praiseInputSchema>
export type PraiseOutput = z.infer<typeof praiseOutputSchema>

export type Subtask = z.infer<typeof subtaskSchema>
export type SplitInput = z.infer<typeof splitInputSchema>
export type SplitOutput = z.infer<typeof splitOutputSchema>

export type RsesAnswer = z.infer<typeof rsesAnswerSchema>
export type RsesInput = z.infer<typeof rsesInputSchema>
export type RsesOutput = z.infer<typeof rsesOutputSchema>
