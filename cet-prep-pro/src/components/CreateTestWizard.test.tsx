// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthUser, MockTest, Question } from '../lib/api'
import CreateTestWizard from './CreateTestWizard'

const apiMocks = vi.hoisted(() => ({
  createTest: vi.fn(),
  updateTest: vi.fn(),
  getQuestions: vi.fn(),
  getTaxonomy: vi.fn(),
  getUsers: vi.fn(),
  getAssignments: vi.fn(),
  createAssignment: vi.fn(),
}))

vi.mock('../lib/api', () => ({
  mockTestsAPI: { create: apiMocks.createTest, update: apiMocks.updateTest },
  mockTestAssignmentsAPI: {
    getAdminAssignments: apiMocks.getAssignments,
    create: apiMocks.createAssignment,
  },
  questionsAPI: {
    getAllAdmin: apiMocks.getQuestions,
    getCetTaxonomy: apiMocks.getTaxonomy,
  },
  usersAPI: { getAll: apiMocks.getUsers },
}))

vi.mock('./RichQuestionContent', () => ({
  default: ({ content }: { content: string }) => <span>{content}</span>,
}))

const question: Question = {
  _id: 'question-1',
  subject: 'Physics',
  topic: 'Motion',
  text: 'Question',
  options: ['A', 'B'],
  correctIndex: 0,
  marks: 1,
  negativeMarks: 0,
  difficulty: 'Easy',
  isActive: true,
}

const student: AuthUser = {
  _id: 'student-1',
  id: 'student-1',
  name: 'Student One',
  email: 'student@example.test',
  role: 'student',
  status: 'approved',
  classLevel: 'Class 12',
}

const savedTest = {
  _id: 'test-1',
  title: 'Physics Mock',
} as MockTest

beforeEach(() => {
  vi.clearAllMocks()
  apiMocks.getQuestions.mockResolvedValue([question])
  apiMocks.getTaxonomy.mockResolvedValue({ subjects: [] })
  apiMocks.getUsers.mockResolvedValue([student])
  apiMocks.getAssignments.mockResolvedValue({ assignments: [] })
  apiMocks.createAssignment.mockResolvedValue({ success: true })
  apiMocks.createTest.mockResolvedValue(savedTest)
  apiMocks.updateTest.mockResolvedValue({ ...savedTest, status: 'active' })
})

afterEach(cleanup)

describe('CreateTestWizard student visibility', () => {
  it('publishes to all students when the public option is selected', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<CreateTestWizard onClose={onClose} onSaved={vi.fn()} initialQuestionIds={['question-1']} />)

    await user.type(
      await screen.findByPlaceholderText('e.g. MHT-CET Full Length Mock 01'),
      'Physics Mock',
    )
    await user.selectOptions(screen.getByLabelText(/Subject/), 'Physics')
    await user.selectOptions(screen.getByLabelText(/Target class/), '12')
    for (let step = 0; step < 4; step += 1) {
      await user.click(screen.getByRole('button', { name: /Continue/ }))
    }
    await user.click(screen.getByRole('button', { name: 'Publish immediately' }))

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(apiMocks.createTest).toHaveBeenCalledWith(expect.objectContaining({
      status: 'active',
      config: expect.objectContaining({ availability: 'all' }),
    }))
    expect(apiMocks.createAssignment).not.toHaveBeenCalled()
  })

  it('creates an assigned-only test for the selected student', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onSaved = vi.fn()
    render(<CreateTestWizard onClose={onClose} onSaved={onSaved} initialQuestionIds={['question-1']} />)

    await user.type(
      await screen.findByPlaceholderText('e.g. MHT-CET Full Length Mock 01'),
      'Physics Mock',
    )
    await user.selectOptions(screen.getByLabelText(/Subject/), 'Physics')
    await user.selectOptions(screen.getByLabelText(/Target class/), '12')
    await user.click(screen.getByRole('button', { name: /Continue/ }))
    await user.click(screen.getByRole('button', { name: /Continue/ }))
    await user.click(screen.getByRole('button', { name: /Continue/ }))
    await user.click(screen.getByRole('button', { name: /Continue/ }))

    await user.click(await screen.findByRole('radio', { name: /Assign to selected students/ }))
    const studentCheckbox = await screen.findByRole('checkbox', { name: /Student One/ })
    await user.click(studentCheckbox)
    await user.click(screen.getByRole('button', { name: 'Assign test' }))

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(apiMocks.createTest).toHaveBeenCalledWith(expect.objectContaining({
      status: 'draft',
      config: expect.objectContaining({ availability: 'assigned' }),
    }))
    expect(apiMocks.createAssignment).toHaveBeenCalledWith(expect.objectContaining({
      mockTestId: 'test-1',
      assignedTo: 'students',
      studentIds: ['student-1'],
      visibility: 'available',
    }))
    expect(apiMocks.updateTest).toHaveBeenCalledWith('test-1', { status: 'active' })
    expect(onSaved).toHaveBeenCalledOnce()
  })
})
