import { describe, expect, test } from 'bun:test'
import type { TaskEditFields } from '../src/lib/taskEdit'
import { changedFields, withEditedStart } from '../src/lib/taskEdit'

const original: TaskEditFields = {
  title: 'レポートを書く',
  start: '2026-12-02',
  end: '2026-12-02',
  deadline: '',
}

describe('changedFields', () => {
  test('何も変えていなければ、更新内容は空', () => {
    expect(changedFields(original, { ...original })).toEqual({})
  })

  test('名前だけを変えたら、予定・締切は送らない（別のタブの変更を戻さない）', () => {
    expect(
      changedFields(original, { ...original, title: '新しい名前' }),
    ).toEqual({ title: '新しい名前' })
  })

  test('予定の開始日だけを変えても、終了日と組で送る', () => {
    expect(
      changedFields(original, {
        ...original,
        start: '2026-12-01',
      }),
    ).toEqual({
      scheduledStartDate: '2026-12-01',
      scheduledEndDate: '2026-12-02',
    })
  })

  test('予定を空にしたら null（予定なし）として送る', () => {
    expect(
      changedFields(original, { ...original, start: '', end: '' }),
    ).toEqual({ scheduledStartDate: null, scheduledEndDate: null })
  })

  test('締切の設定と解除', () => {
    const withDeadline = { ...original, deadline: '2026-12-10' }
    expect(changedFields(original, withDeadline)).toEqual({
      deadlineDate: '2026-12-10',
    })
    expect(changedFields(withDeadline, original)).toEqual({
      deadlineDate: null,
    })
  })

  test('開始日を消したら終了日も空になり、終了日より後にしたら終了日を開始日にそろえる', () => {
    expect(withEditedStart(original, '')).toEqual({
      ...original,
      start: '',
      end: '',
    })
    expect(withEditedStart(original, '2026-12-05')).toEqual({
      ...original,
      start: '2026-12-05',
      end: '2026-12-05',
    })
    expect(withEditedStart(original, '2026-12-01')).toEqual({
      ...original,
      start: '2026-12-01',
      end: '2026-12-02',
    })
  })
})
