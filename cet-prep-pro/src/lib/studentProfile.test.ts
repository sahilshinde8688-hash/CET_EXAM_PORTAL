import { describe, expect, it } from 'vitest'
import { isStudentDownloadActionActive } from './studentProfile'

describe('student profile download state', () => {
  it('stays inactive when there is no download or no result', () => {
    expect(isStudentDownloadActionActive(null, undefined, 'report')).toBe(false)
    expect(isStudentDownloadActionActive(null, 'result-1', 'report')).toBe(false)
    expect(isStudentDownloadActionActive({ resultId: 'result-1', type: 'report' }, undefined, 'report')).toBe(false)
  })

  it('activates only for the matching result and action', () => {
    const downloading = { resultId: 'result-1', type: 'report' as const }

    expect(isStudentDownloadActionActive(downloading, 'result-1', 'report')).toBe(true)
    expect(isStudentDownloadActionActive(downloading, 'result-2', 'report')).toBe(false)
    expect(isStudentDownloadActionActive(downloading, 'result-1', 'booklet')).toBe(false)
  })
})
