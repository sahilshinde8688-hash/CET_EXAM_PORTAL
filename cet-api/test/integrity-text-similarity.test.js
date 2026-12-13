const test = require('node:test')
const assert = require('node:assert/strict')
const { compareText } = require('../services/integrityTextSimilarity')

test('comparison finds normalized overlapping passages and labels high overlap cautiously', () => {
  const submission = 'Photosynthesis converts light energy into chemical energy in plants. The process uses chlorophyll and releases oxygen.'
  const reference = 'PHOTOSYNTHESIS converts light energy into chemical energy in plants! The process uses chlorophyll, and releases oxygen.'

  const [finding] = compareText(submission, reference)

  assert.ok(finding)
  assert.equal(finding.findingType, 'duplicate_answer')
  assert.ok(finding.overlapPercent >= 65)
  assert.match(finding.submissionPassage, /light energy into chemical energy/i)
  assert.equal(finding.sourcePassage.length > 0, true)
})

test('comparison does not score short answers or generic isolated words', () => {
  assert.deepEqual(compareText('Yes, it is correct.', 'Yes, this is correct.'), [])
  assert.deepEqual(compareText('A long but unrelated sentence about algebraic identities and equations.', 'A long but unrelated sentence about photosynthesis and leaves.'), [])
})

test('comparison reports partial overlap as a review signal rather than proof', () => {
  const submission = 'In a healthy ecosystem, diverse plant species provide food and shelter for insects, birds, and small mammals. Seasonal changes influence how these organisms interact.'
  const reference = 'Diverse plant species provide food and shelter for insects, birds, and small mammals in a healthy ecosystem. This variety keeps populations balanced.'

  const [finding] = compareText(submission, reference)

  assert.ok(finding)
  assert.equal(finding.findingType, 'similarity')
  assert.ok(finding.overlapPercent > 0)
  assert.ok(finding.overlapPercent < 65)
})

test('comparison normalizes multilingual prose and discloses its method version', () => {
  const submission = 'La fotosíntesis transforma la energía luminosa en energía química dentro de las plantas. La clorofila participa en este proceso y libera oxígeno.'
  const reference = 'LA FOTOSÍNTESIS transforma la energía luminosa en energía química dentro de las plantas; la clorofila participa en este proceso y libera oxígeno.'

  const [finding] = compareText(submission, reference)

  assert.ok(finding)
  assert.equal(finding.methodVersion, 'word-shingle-v1')
  assert.equal(finding.findingType, 'duplicate_answer')
})

test('comparison can tokenize a whitespace-free language without treating formula symbols as prose', () => {
  const chinese = '光合作用将光能转化为植物中的化学能。叶绿素参与这一过程并释放氧气。'
  const formulas = 'x + y = z; a + b = c; m + n = p; x + y = z; a + b = c; m + n = p;'

  assert.equal(compareText(chinese, chinese)[0]?.findingType, 'duplicate_answer')
  assert.deepEqual(compareText(formulas, formulas), [])
})
