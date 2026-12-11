import { describe, expect, it } from 'vitest'
import { renderMathWithKaTeX } from './mathDisplay'

describe('solution PDF mathematics rendering', () => {
  it('typesets derivatives, fractions, powers, and roots with KaTeX markup', () => {
    const rendered = renderMathWithKaTeX(String.raw`y=(1+2x)^{-3},\quad \frac{dy}{dx}=-6(1+2x)^{-4}+\sqrt{x_1^2}`)

    expect(rendered).toContain('class="katex"')
    expect(rendered).toContain('mfrac')
    expect(rendered).toContain('msupsub')
    expect(rendered).toContain('sqrt')
  })

  it('typesets integrals, limits, sums, and Greek symbols', () => {
    const rendered = renderMathWithKaTeX(String.raw`\lim_{x\to\infty}\sum_{n=1}^{N}\int_0^1 \alpha_n x^n\,dx`)

    expect(rendered).toContain('class="katex"')
    expect(rendered).toContain('mop')
    expect(rendered).not.toContain('Equation could not be rendered')
  })
})
