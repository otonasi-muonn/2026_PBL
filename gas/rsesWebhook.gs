// RSES-Jの回答をスプレッドシートに1回答1行で書き込むWebアプリ
// Workerから `{ token, record }` (`backend/src/schemas.ts` の `GasWriteRequest`) をPOSTで受け取る
//
// 設定:
// 1. スクリプト プロパティ `SHARED_SECRET` を登録する
//    (Workerの `GAS_SHARED_SECRET` と同じ値)
// 2. 発行されたURLをWorkerの `GAS_WEBAPP_URL` に登録する
//
// 返却値 (エラーでも 200 が返る．`backend/src/schemas.ts` の `gasWriteResponseSchema`)
//   { ok: true, duplicate: false } 書き込んだ
//   { ok: true, duplicate: true }  同じ `responseId` の行がすでにある (再送)
//   { ok: false, error: '...' }    `unauthorized / invalid_input / busy / internal_error`

const SHEET_NAME = 'rses-j'
const ITEM_COUNT = 10
const RESPONSE_ID_COLUMN = 2 // 重複を探す列 (B列)

const HEADERS = [
  'receivedAt', // GASが受け取った日時
  'responseId',
  'participantId',
  'answeredAt',
  'utcOffsetMinutes',
  'appMode',
  'schemaVersion',
  'totalScore',
  ...range(ITEM_COUNT).map((i) => `item${i + 1}`), // 逆転処理後の得点
  ...range(ITEM_COUNT).map((i) => `answer${i + 1}`), // 回答
]

function doPost(e) {
  // JSONで返す
  try {
    return handlePost(e)
  } catch (err) {
    console.error(err)
    return respond({ ok: false, error: 'internal_error' })
  }
}

function handlePost(e) {
  let body
  try {
    body = JSON.parse(e.postData.contents)
  } catch (_) {
    return respond({ ok: false, error: 'invalid_input' })
  }

  const secret = getProperty('SHARED_SECRET')
  if (!secret || !body || body.token !== secret) {
    return respond({ ok: false, error: 'unauthorized' })
  }

  const record = body.record
  if (
    !record ||
    typeof record.responseId !== 'string' ||
    !Array.isArray(record.itemScores) ||
    !Array.isArray(record.answers)
  ) {
    return respond({ ok: false, error: 'invalid_input' })
  }

  // 同時に届いた同じ `responseId` を重複して書かないよう，探してから書くまでを排他にする
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(10 * 1000)) {
    return respond({ ok: false, error: 'busy' })
  }
  try {
    const sheet = getSheet()
    if (hasResponse(sheet, record.responseId)) {
      return respond({ ok: true, duplicate: true })
    }
    sheet.appendRow([
      new Date().toISOString(),
      record.responseId,
      record.participantId,
      record.answeredAt,
      record.utcOffsetMinutes,
      record.appMode,
      record.schemaVersion,
      record.totalScore,
      ...record.itemScores,
      ...record.answers,
    ])
    return respond({ ok: true, duplicate: false })
  } finally {
    lock.releaseLock()
  }
}

// シートが無ければ見出し付きで作る
function getSheet() {
  const spreadsheet = getSpreadsheet()
  let sheet = spreadsheet.getSheetByName(SHEET_NAME)
  if (!sheet) {
    sheet = spreadsheet.insertSheet(SHEET_NAME)
    sheet.appendRow(HEADERS)
    sheet.setFrozenRows(1)
  }
  return sheet
}

// `SPREADSHEET_ID` があればそれを開き，無ければスクリプトが紐付いたスプレッドシートを使う
function getSpreadsheet() {
  const id = getProperty('SPREADSHEET_ID')
  const spreadsheet = id
    ? SpreadsheetApp.openById(id)
    : SpreadsheetApp.getActiveSpreadsheet()
  if (!spreadsheet) {
    throw new Error(
      'スプレッドシートが見つかりません．スクリプトプロパティに SPREADSHEET_ID を登録してください',
    )
  }
  return spreadsheet
}

function getProperty(key) {
  return PropertiesService.getScriptProperties().getProperty(key)
}

function hasResponse(sheet, responseId) {
  const lastRow = sheet.getLastRow()
  if (lastRow < 2) return false
  return (
    sheet
      .getRange(2, RESPONSE_ID_COLUMN, lastRow - 1, 1)
      .createTextFinder(responseId)
      .matchEntireCell(true)
      .findNext() !== null
  )
}

function respond(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON,
  )
}

function range(n) {
  return Array.from({ length: n }, (_, i) => i)
}
