import { describe, expect, it } from 'vitest'
import { isRichQuestionContent, normalizeEscapedQuestionContent } from './questionContent'

describe('escaped rich question content', () => {
  it('restores encoded line-break and paragraph markup for the HTML renderer', () => {
    const encoded = '&lt;p&gt;Differentiate y=(1+2x)^(-3).&lt;br /&gt;Show your steps.&lt;/p&gt;'
    const normalized = normalizeEscapedQuestionContent(encoded)

    expect(normalized).toBe('<p>Differentiate y=(1+2x)^(-3).<br />Show your steps.</p>')
    expect(isRichQuestionContent(encoded)).toBe(true)
  })

  it('does not decode content without an encoded formatting tag', () => {
    const encodedText = 'Use &lt; to compare values.'

    expect(normalizeEscapedQuestionContent(encodedText)).toBe(encodedText)
    expect(isRichQuestionContent(encodedText)).toBe(false)
  })
})
