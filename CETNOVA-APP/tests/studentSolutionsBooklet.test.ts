import { describe, expect, it } from 'vitest';

import type { StudentExamReview } from '../services/apiClient';
import {
  createBookletFileName,
  createStudentSolutionsBookletHtml,
} from '../services/studentSolutionsBooklet';

const review: StudentExamReview = {
  result: {
    _id: 'result-1',
    testName: 'MHT-CET Full Mock',
    subject: 'Mock Test',
    score: 8,
    totalMarks: 10,
    percentile: 84.5,
    duration: 900,
    attemptedAt: '2026-12-25T10:00:00.000Z',
    correct: 1,
    incorrect: 1,
    unanswered: 0,
    totalQuestions: 2,
    subjectWiseScores: [],
    answers: { 'question-1': 0, 'question-2': 0 },
  },
  questions: [
    {
      _id: 'question-1',
      text: 'Evaluate $2 + 2$.',
      options: ['4', '5'],
      correctIndex: 0,
      solution: 'Add the two numbers.',
      subject: 'Maths',
    },
    {
      _id: 'question-2',
      text: 'Choose <script>alert("unsafe")</script> the correct option.',
      options: ['Incorrect', 'Correct'],
      correctIndex: 1,
      subject: 'Physics',
    },
  ],
};

describe('student solutions PDF booklet HTML', () => {
  it('includes every reviewed question, verified answers, student responses, and solutions', () => {
    const html = createStudentSolutionsBookletHtml(review, {
      id: 'student-1',
      name: 'CET Student',
      email: 'student@example.com',
      role: 'student',
      mhcetId: 'MHC-1234',
    });

    expect(html).toContain('Question 1');
    expect(html).toContain('Question 2');
    expect(html).toContain('Correct answer');
    expect(html).toContain('Your answer');
    expect(html).toContain('Add the two numbers.');
    expect(html).toContain('Quick answer key');
    expect(html).toContain('CET Student');
    expect(html).not.toContain('alert("unsafe")');
  });

  it('rejects a booklet when any question is missing its verified answer', () => {
    expect(() => createStudentSolutionsBookletHtml({
      ...review,
      questions: [{ ...review.questions[0]!, correctIndex: -1 }],
    }, null)).toThrow('A question is missing its verified answer key.');
  });

  it('creates a safe PDF filename from the test and student names', () => {
    expect(createBookletFileName(review, {
      id: 'student-1',
      name: 'CET Student',
      email: 'student@example.com',
      role: 'student',
    })).toBe('CETNova_MHT-CET_Full_Mock_CET_Student.pdf');
  });
});
