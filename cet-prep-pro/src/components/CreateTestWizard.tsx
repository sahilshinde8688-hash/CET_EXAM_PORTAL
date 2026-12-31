import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, Check, CheckCircle2,
  CircleHelp, Clock3, Eye, FileSpreadsheet, FileUp, ImagePlus, LoaderCircle,
  Plus, Save, Search, Settings2, Trash2, Upload, X,
} from 'lucide-react'
import type { AuthUser, CetTaxonomySubject, MockTest, Question } from '../lib/api'
import { mockTestAssignmentsAPI, mockTestsAPI, questionsAPI, usersAPI } from '../lib/api'
import { addQuestionIdsWithinLimit, MAX_TEST_QUESTIONS } from '../lib/mockTestQuestionLimit'
import { getFixedMarksForSubject, getQuestionMarks } from '../lib/questionMarks'
import RichQuestionContent from './RichQuestionContent'
import '../create-test.css'

type TestCategory =
  | 'Full Length Mock Test'
  | 'Subject-wise Test'
  | 'Chapter-wise Test'
  | 'Topic-wise Test'
  | 'Practice Test'
  | 'Previous Year Question Paper'
  | 'Custom Test'

type QuestionType =
  | 'Single Correct MCQ'
  | 'Multiple Correct MCQ'
  | 'Numerical Answer'
  | 'Assertion and Reason'
  | 'Match the Following'
  | 'Passage-Based Questions'
  | 'Image-Based Questions'

type TestSection = {
  id: string
  name: string
  subject: string
  questionIds: string[]
  duration: number | ''
  positiveMarks: number
  negativeMarks: number
}

type TestConfiguration = {
  version: 1
  revision: number
  versions: Array<{
    revision: number
    savedAt: string
    status: MockTest['status']
    questions: number
    marks: number
  }>
  description: string
  abstract: string
  category: TestCategory
  targetClass: string
  chapters: string[]
  instructions: string
  thumbnailUrl: string
  startsAt: string
  endsAt: string
  availability: 'all' | 'assigned'
  calculatorAllowed: boolean
  questionNavigation: boolean
  randomizeQuestions: boolean
  randomizeOptions: boolean
  showResultsImmediately: boolean
  allowReview: boolean
  sections: TestSection[]
}

type DraftForm = {
  title: string
  subject: string
  examinationType: string
  difficulty: Question['difficulty']
  duration: number
  maxAttempts: number
  config: TestConfiguration
}

type CreateTestWizardProps = {
  onClose: () => void
  onSaved: () => Promise<void> | void
  initialQuestionIds?: string[]
  initialTest?: MockTest | null
  duplicate?: boolean
}

const CATEGORIES: TestCategory[] = [
  'Full Length Mock Test', 'Subject-wise Test', 'Chapter-wise Test', 'Topic-wise Test',
  'Practice Test', 'Previous Year Question Paper', 'Custom Test',
]
const EXAMINATIONS = ['MHT-CET', 'JEE Main', 'NEET', 'Custom Examination']
const QUESTION_TYPES: QuestionType[] = [
  'Single Correct MCQ', 'Multiple Correct MCQ', 'Numerical Answer',
  'Assertion and Reason', 'Match the Following', 'Passage-Based Questions', 'Image-Based Questions',
]
const DIFFICULTIES: Question['difficulty'][] = ['Easy', 'Medium', 'Hard']
const STEPS = ['Basics', 'Questions', 'Timing', 'Students', 'Preview & Publish']
const createId = () => `section-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const toDateTimeLocal = (date: Date) => {
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

const createSection = (name = 'Section A'): TestSection => ({
  id: createId(),
  name,
  subject: '',
  questionIds: [],
  duration: '',
  positiveMarks: 4,
  negativeMarks: 1,
})

const createEmptyForm = (): DraftForm => ({
  title: '',
  subject: '',
  examinationType: 'MHT-CET',
  difficulty: 'Medium',
  duration: 180,
  maxAttempts: 1,
  config: {
    version: 1,
    revision: 1,
    versions: [],
    description: '',
    abstract: '',
    category: 'Full Length Mock Test',
    targetClass: '',
    chapters: [],
    instructions: '',
    thumbnailUrl: '',
    startsAt: '',
    endsAt: '',
    availability: 'all',
    calculatorAllowed: false,
    questionNavigation: true,
    randomizeQuestions: false,
    randomizeOptions: false,
    showResultsImmediately: true,
    allowReview: true,
    sections: [createSection()],
  },
})

const formatDate = (value: string) => {
  if (!value) return 'Not scheduled'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

const getQuestionType = (question: Question): QuestionType => {
  const type = QUESTION_TYPES.find(item => item.toLowerCase() === question.questionType?.toLowerCase())
  return type || (question.imageUrl ? 'Image-Based Questions' : 'Single Correct MCQ')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

const formFromTest = (test: MockTest, duplicate: boolean): DraftForm => {
  const empty = createEmptyForm()
  const config = isRecord(test.config) ? test.config : {}
  const parsedSections: TestSection[] = Array.isArray(config.sections) ? config.sections.flatMap((item, index) => {
    if (!isRecord(item)) return []
    return [{
      id: typeof item.id === 'string' ? item.id : createId(),
      name: typeof item.name === 'string' ? item.name : `Section ${String.fromCharCode(65 + index)}`,
      subject: typeof item.subject === 'string' ? item.subject : '',
      questionIds: Array.isArray(item.questionIds) ? item.questionIds.filter((id): id is string => typeof id === 'string') : [],
      duration: typeof item.duration === 'number' ? item.duration : '' as const,
      positiveMarks: Number(item.positiveMarks) > 0 ? Number(item.positiveMarks) : 4,
      negativeMarks: Number(item.negativeMarks) >= 0 ? Number(item.negativeMarks) : 1,
    }]
  }) : []
  let duplicateQuestionLimit = MAX_TEST_QUESTIONS
  const sections = duplicate
    ? parsedSections.map(section => {
      const questionIds = section.questionIds.slice(0, duplicateQuestionLimit)
      duplicateQuestionLimit -= questionIds.length
      return { ...section, questionIds }
    })
    : parsedSections
  const category = CATEGORIES.find(value => value === config.category) || empty.config.category
  const examinationType = EXAMINATIONS.find(value => value === test.examType) || 'MHT-CET'
  return {
    title: duplicate ? `Copy of ${test.title}` : test.title,
    subject: test.subject,
    examinationType,
    difficulty: DIFFICULTIES.find(value => value === test.difficulty) || 'Medium',
    duration: test.duration,
    maxAttempts: test.maxAttempts || 1,
    config: {
      ...empty.config,
      revision: duplicate ? 1 : Number.isInteger(config.revision) && Number(config.revision) > 0 ? Number(config.revision) : 1,
      versions: duplicate || !Array.isArray(config.versions)
        ? []
        : config.versions.filter(isRecord).flatMap(item => {
          const status = (['active', 'scheduled', 'draft'] as const).find(value => value === item.status)
          if (!Number.isInteger(item.revision) || typeof item.savedAt !== 'string' || !status) return []
          return [{
            revision: Number(item.revision),
            savedAt: item.savedAt,
            status,
            questions: Number(item.questions) || 0,
            marks: Number(item.marks) || 0,
          }]
        }),
      description: typeof config.description === 'string' ? config.description : '',
      abstract: typeof config.abstract === 'string' ? config.abstract : '',
      category,
      targetClass: typeof config.targetClass === 'string' ? config.targetClass : '',
      chapters: Array.isArray(config.chapters)
        ? config.chapters.filter((chapter): chapter is string => typeof chapter === 'string')
        : [],
      instructions: typeof config.instructions === 'string' ? config.instructions : '',
      thumbnailUrl: typeof config.thumbnailUrl === 'string' ? config.thumbnailUrl : '',
      availability: !duplicate && config.availability === 'assigned' ? 'assigned' : 'all',
      calculatorAllowed: config.calculatorAllowed === true,
      questionNavigation: config.questionNavigation !== false,
      randomizeQuestions: config.randomizeQuestions === true,
      randomizeOptions: config.randomizeOptions === true,
      showResultsImmediately: config.showResultsImmediately !== false,
      allowReview: config.allowReview !== false,
      sections: sections.length
        ? sections
        : [{
          ...empty.config.sections[0],
          questionIds: duplicate
            ? (test.questionIds || []).slice(0, MAX_TEST_QUESTIONS)
            : test.questionIds || [],
        }],
    },
  }
}

export default function CreateTestWizard({ onClose, onSaved, initialQuestionIds = [], initialTest = null, duplicate = false }: CreateTestWizardProps) {
  const [form, setForm] = useState<DraftForm>(() => initialTest ? formFromTest(initialTest, duplicate) : createEmptyForm())
  const [step, setStep] = useState(0)
  const [questions, setQuestions] = useState<Question[]>([])
  const [chapterCatalog, setChapterCatalog] = useState<CetTaxonomySubject[]>([])
  const [questionsLoading, setQuestionsLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savedTestId, setSavedTestId] = useState(() => initialTest && !duplicate ? initialTest._id : '')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [subjectFilter, setSubjectFilter] = useState(() => initialTest?.subject || '')
  const [chapterFilter, setChapterFilter] = useState('')
  const [selectedChapters, setSelectedChapters] = useState<string[]>(() =>
    initialTest && isRecord(initialTest.config) && Array.isArray(initialTest.config.chapters)
      ? initialTest.config.chapters.filter((chapter): chapter is string => typeof chapter === 'string')
      : [],
  )
  const [topicFilter, setTopicFilter] = useState('')
  const [difficultyFilter, setDifficultyFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [marksFilter, setMarksFilter] = useState('')
  const [questionMode, setQuestionMode] = useState<'bank' | 'manual' | 'import'>('bank')
  const [previewQuestion, setPreviewQuestion] = useState<Question | null>(null)
  const [examDevice, setExamDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [previewStarted, setPreviewStarted] = useState(false)
  const [previewSubmitted, setPreviewSubmitted] = useState(false)
  const [examQuestionIndex, setExamQuestionIndex] = useState(0)
  const [examAnswers, setExamAnswers] = useState<Record<string, number>>({})
  const [examMarked, setExamMarked] = useState<Record<string, boolean>>({})
  const [examTimeRemaining, setExamTimeRemaining] = useState(form.duration * 60)
  const [availableStudents, setAvailableStudents] = useState<AuthUser[]>([])
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([])
  const [studentSearch, setStudentSearch] = useState('')
  const [studentsLoading, setStudentsLoading] = useState(false)
  const [studentsLoaded, setStudentsLoaded] = useState(false)
  const [studentsLoadError, setStudentsLoadError] = useState('')
  const [manualQuestion, setManualQuestion] = useState({
    text: '',
    subject: '',
    chapter: '',
    topic: '',
    difficulty: 'Medium' as Question['difficulty'],
    type: 'Single Correct MCQ' as QuestionType,
    options: ['', '', '', ''],
    correctIndex: 0,
    solution: '',
    marks: 4,
    negativeMarks: 1,
    imageUrl: '',
  })
  const importInputRef = useRef<HTMLInputElement>(null)
  const pdfInputRef = useRef<HTMLInputElement>(null)
  const thumbnailInputRef = useRef<HTMLInputElement>(null)
  const questionImageInputRef = useRef<HTMLInputElement>(null)

  const selectedIds = useMemo(() => new Set(form.config.sections.flatMap(section => section.questionIds)), [form.config.sections])
  const selectedQuestions = useMemo(() => questions.filter(question => selectedIds.has(question._id)), [questions, selectedIds])
  const totalQuestions = selectedIds.size
  const configuredQuestionCount = form.config.sections.reduce((sum, section) => sum + section.questionIds.length, 0)
  const questionsById = useMemo(() => new Map(questions.map(question => [question._id, question])), [questions])
  const getSectionMarks = (section: TestSection) => section.questionIds.reduce((sum, questionId) => {
    const question = questionsById.get(questionId)
    return sum + getQuestionMarks(
      question?.subject || section.subject || form.subject,
      question?.marks ?? section.positiveMarks,
    )
  }, 0)
  const totalMarks = form.config.sections.reduce((sum, section) => sum + getSectionMarks(section), 0)
  const currentSection = form.config.sections[0]
  const filteredQuestions = useMemo(() => questions.filter(question => {
    const query = search.trim().toLowerCase()
    return (!query || `${question.text} ${question.topic} ${question.chapter || ''} ${question._id}`.toLowerCase().includes(query))
      && (!subjectFilter || question.subject === subjectFilter)
      && (form.config.targetClass !== '11' || question.classLevel === '11')
      && (form.config.targetClass !== '12' || question.classLevel === '12')
      && (chapterFilter
        ? question.chapter === chapterFilter
        : !selectedChapters.length || selectedChapters.includes(question.chapter || ''))
      && (!topicFilter || question.topic === topicFilter)
      && (!difficultyFilter || question.difficulty === difficultyFilter)
      && (!typeFilter || getQuestionType(question) === typeFilter)
      && (!marksFilter || Number(question.marks) === Number(marksFilter))
  }), [questions, search, subjectFilter, chapterFilter, selectedChapters, topicFilter, difficultyFilter, typeFilter, marksFilter, form.config.targetClass])
  const selectedFilteredCount = useMemo(() =>
    filteredQuestions.filter(question => selectedIds.has(question._id)).length,
  [filteredQuestions, selectedIds])
  const filteredStudents = useMemo(() => {
    const query = studentSearch.trim().toLowerCase()
    const targetClass = form.config.targetClass
    return availableStudents.filter(student =>
      (targetClass !== '11' || student.classLevel === 'Class 11')
      && (targetClass !== '12' || student.classLevel === 'Class 12')
      && (!query || [student.name, student.email, student.mhcetId, student._id, student.id]
        .some(value => String(value || '').toLowerCase().includes(query))),
    )
  }, [availableStudents, studentSearch, form.config.targetClass])
  const availableChapters = useMemo(() => {
    const normalizedSubject = form.subject.trim().toLowerCase()
    const taxonomy = chapterCatalog.find(subject =>
      subject.name.trim().toLowerCase() === normalizedSubject
      || (normalizedSubject === 'mathematics' && subject.name.trim().toLowerCase() === 'math')
    )
    const questionChapters = questions
      .filter(question => question.subject.trim().toLowerCase() === normalizedSubject)
      .filter(question => {
        if (form.config.targetClass === '11') return question.classLevel === '11'
        if (form.config.targetClass === '12') return question.classLevel === '12'
        return true
      })
      .map(question => question.chapter)
      .filter((chapter): chapter is string => Boolean(chapter))
    return [...new Set([
      ...(taxonomy?.chapters.map(chapter => chapter.name) || []),
      ...questionChapters,
    ])]
  }, [chapterCatalog, questions, form.subject, form.config.targetClass])

  const selectedBySubject = useMemo(() => selectedQuestions.reduce<Record<string, number>>((summary, question) => {
    summary[question.subject || 'Other'] = (summary[question.subject || 'Other'] || 0) + 1
    return summary
  }, {}), [selectedQuestions])
  const selectedByDifficulty = useMemo(() => selectedQuestions.reduce<Record<string, number>>((summary, question) => {
    summary[question.difficulty || 'Medium'] = (summary[question.difficulty || 'Medium'] || 0) + 1
    return summary
  }, {}), [selectedQuestions])
  const previewQuestions = useMemo(() => form.config.sections.flatMap(section =>
    section.questionIds
      .map(id => questions.find(question => question._id === id))
      .filter((question): question is Question => Boolean(question)),
  ), [form.config.sections, questions])

  const updateForm = (updates: Partial<DraftForm>) => setForm(previous => ({ ...previous, ...updates }))
  const updateConfig = (updates: Partial<TestConfiguration>) => setForm(previous => ({
    ...previous,
    config: { ...previous.config, ...updates },
  }))
  const updateSection = (id: string, updates: Partial<TestSection>) => updateConfig({
    sections: form.config.sections.map(section => section.id === id ? { ...section, ...updates } : section),
  })

  const addChapter = (chapter: string) => {
    if (!chapter || selectedChapters.includes(chapter)) return
    setSelectedChapters(previous => [...previous, chapter])
    setChapterFilter('')
    setTopicFilter('')
  }

  const removeChapter = (chapter: string) => {
    setSelectedChapters(previous => previous.filter(item => item !== chapter))
    setChapterFilter('')
    setTopicFilter('')
  }

  useEffect(() => {
    let active = true
    questionsAPI.getAllAdmin({ isActive: true })
      .then(items => {
        if (!active) return
        setQuestions(items.map(question => ({
          ...question,
          marks: getQuestionMarks(question.subject, question.marks),
        })))
        if (initialQuestionIds.length) {
          setForm(previous => ({
            ...previous,
            config: {
              ...previous.config,
              sections: previous.config.sections.map((section, index) => ({
                ...section,
                questionIds: index === 0 ? addQuestionIdsWithinLimit([], initialQuestionIds) : [],
              })),
            },
          }))
        }
      })
      .catch(loadError => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load the question bank.')
      })
      .finally(() => { if (active) setQuestionsLoading(false) })
    return () => { active = false }
  }, [initialQuestionIds, initialTest])

  useEffect(() => {
    questionsAPI.getCetTaxonomy()
      .then(data => setChapterCatalog(data.subjects))
      .catch(loadError => setError(loadError instanceof Error ? loadError.message : 'Could not load the chapter list.'))
  }, [])

  useEffect(() => {
    setPreviewStarted(false)
    setPreviewSubmitted(false)
    setExamQuestionIndex(0)
    setExamAnswers({})
    setExamMarked({})
    setExamTimeRemaining(form.duration * 60)
  }, [step, form.duration])

  useEffect(() => {
    if (step !== 4 || !previewStarted || previewSubmitted || examTimeRemaining <= 0) return
    const timer = window.setInterval(() => setExamTimeRemaining(previous => Math.max(0, previous - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [step, previewStarted, previewSubmitted, examTimeRemaining])

  useEffect(() => {
    if (step === 4 && previewStarted && examTimeRemaining === 0) setPreviewSubmitted(true)
  }, [step, previewStarted, examTimeRemaining])

  useEffect(() => {
    if (step !== 3 || studentsLoaded) return
    let active = true
    setStudentsLoading(true)
    setStudentsLoadError('')
    usersAPI.getAll('approved')
      .then(users => {
        if (!Array.isArray(users)) throw new Error('The student list response was invalid.')
        if (active) {
          const approvedStudents = users.filter(user =>
            String(user.role || '').toLowerCase() === 'student'
            && String(user.status || '').toLowerCase() === 'approved')
          const approvedIds = new Set(approvedStudents.map(student => String(student.id || student._id)))
          setAvailableStudents(approvedStudents)
          setSelectedStudentIds(current => current.filter(id => approvedIds.has(id)))
        }
      })
      .catch(loadError => {
        if (active) setStudentsLoadError(loadError instanceof Error ? loadError.message : 'Could not load approved students.')
      })
      .finally(() => {
        if (active) {
          setStudentsLoaded(true)
          setStudentsLoading(false)
        }
      })
    return () => { active = false }
  }, [step, studentsLoaded])

  const assignQuestion = (question: Question) => {
    if (!currentSection || selectedIds.has(question._id)) return
    if (configuredQuestionCount >= MAX_TEST_QUESTIONS) {
      setError(`A test can contain no more than ${MAX_TEST_QUESTIONS} questions.`)
      return
    }
    updateSection(currentSection.id, {
      questionIds: [...currentSection.questionIds, question._id],
    })
    setError('')
  }

  const removeQuestion = (questionId: string) => updateConfig({
    sections: form.config.sections.map(section => ({
      ...section,
      questionIds: section.questionIds.filter(id => id !== questionId),
    })),
  })

  const selectFilteredQuestions = (selected: boolean) => {
    if (!currentSection) return
    if (!selected) {
      const ids = new Set(filteredQuestions
        .filter(question => selectedIds.has(question._id))
        .map(question => question._id))
      updateSection(currentSection.id, {
        questionIds: currentSection.questionIds.filter(id => !ids.has(id)),
      })
      return
    }
    const candidates = filteredQuestions.filter(question => !selectedIds.has(question._id)).map(question => question._id)
    const remaining = Math.max(0, MAX_TEST_QUESTIONS - configuredQuestionCount)
    const ids = addQuestionIdsWithinLimit([], candidates.slice(0, remaining))
    updateSection(currentSection.id, {
      questionIds: [...currentSection.questionIds, ...ids],
    })
    if (ids.length < candidates.length) {
      setError(`A test can contain no more than ${MAX_TEST_QUESTIONS} questions. The remaining available questions were not selected.`)
    } else {
      setError('')
    }
  }

  const readImage = async (file: File, target: 'thumbnail' | 'question') => {
    if (file.size > 10 * 1024 * 1024) {
      setError('Images must be 10 MB or smaller.')
      return
    }
    try {
      const { imageUrl } = await questionsAPI.uploadQuestionImage(file)
      if (target === 'thumbnail') updateConfig({ thumbnailUrl: imageUrl })
      else setManualQuestion(previous => ({ ...previous, imageUrl }))
      setError('')
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'The image could not be uploaded.')
    }
  }

  const createBankQuestion = async (question: Omit<Question, '_id' | 'createdAt'>) => {
    const normalizedQuestion = {
      ...question,
      marks: getQuestionMarks(question.subject, question.marks),
    }
    const created = await questionsAPI.create(normalizedQuestion)
    setQuestions(previous => [created, ...previous])
    assignQuestion(created)
  }

  const saveManualQuestion = async () => {
    if (!manualQuestion.text.trim()) {
      setError('Enter the question statement before adding it.')
      return
    }
    const rawOptions = manualQuestion.options.map(option => option.trim())
    const lastOptionIndex = rawOptions.reduce((last, option, index) => option ? index : last, -1)
    const options = manualQuestion.type === 'Numerical Answer' ? [] : rawOptions.slice(0, lastOptionIndex + 1)
    if (manualQuestion.type !== 'Numerical Answer' && options.length < 2) {
      setError('Add at least two answer options.')
      return
    }
    if (options.some(option => !option)) {
      setError('Fill in each option or remove empty options before saving.')
      return
    }
    if (options.length && manualQuestion.correctIndex >= options.length) {
      setError('Choose a correct answer that has an option.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await createBankQuestion({
        subject: manualQuestion.subject || form.subject || 'General',
        chapter: manualQuestion.chapter,
        topic: manualQuestion.topic || 'General',
        text: manualQuestion.text.trim(),
        imageUrl: manualQuestion.imageUrl,
        options,
        solution: manualQuestion.solution,
        correctIndex: manualQuestion.correctIndex,
        marks: getQuestionMarks(manualQuestion.subject || form.subject, manualQuestion.marks),
        negativeMarks: Number(manualQuestion.negativeMarks),
        difficulty: manualQuestion.difficulty,
        questionType: manualQuestion.type,
        isActive: true,
      })
      setManualQuestion({
        text: '', subject: '', chapter: '', topic: '', difficulty: 'Medium',
        type: 'Single Correct MCQ', options: ['', '', '', ''], correctIndex: 0,
        solution: '', marks: 4, negativeMarks: 1, imageUrl: '',
      })
      setQuestionMode('bank')
      setNotice('Question saved to the question bank and added to this section.')
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'The question could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  const saveImportedQuestion = async (question: Omit<Question, '_id' | 'createdAt'>) => createBankQuestion(question)

  const importSpreadsheet = async (file: File) => {
    setSaving(true)
    setError('')
    setNotice('')
    let imported = 0
    let skipped = 0
    let failed = 0
    const failures: string[] = []
    try {
      const preview = await questionsAPI.upload(file)
      const candidates = preview.questions.filter(question =>
        question.selected !== false && question.duplicateAction !== 'skip',
      )
      skipped = preview.questions.filter(question => question.duplicateAction === 'skip').length

      if (!candidates.length) {
        setNotice(preview.duplicateCount
          ? 'No new questions were imported because duplicate questions were found.'
          : 'No valid questions were found in the spreadsheet.')
      }

      const createdIds: string[] = []
      for (let offset = 0; offset < candidates.length; offset += 300) {
        const batch = await questionsAPI.importBatch(candidates.slice(offset, offset + 300))
        imported += batch.imported
        imported += batch.replaced
        failed += batch.failed
        skipped += batch.skipped
        createdIds.push(...(batch.importedIds || []), ...(batch.replacedIds || []))
        batch.errors.forEach(error => failures.push(`Row ${error.questionNumber}: ${error.message}`))
      }

      if (createdIds.length) {
        const importedQuestions = await questionsAPI.getAllAdmin({ isActive: true })
        const idSet = new Set(createdIds)
        const newQuestions = importedQuestions.filter(question => idSet.has(question._id))
        setQuestions(previous => {
          const knownIds = new Set(previous.map(question => question._id))
          return [...newQuestions.filter(question => !knownIds.has(question._id)), ...previous]
        })
        if (currentSection) {
          updateSection(currentSection.id, {
            questionIds: addQuestionIdsWithinLimit(currentSection.questionIds, createdIds),
          })
        }
      }

      const summary = [`${imported} question${imported === 1 ? '' : 's'} imported and added to the active section.`]
      if (skipped) summary.push(`${skipped} duplicate${skipped === 1 ? '' : 's'} skipped.`)
      if (failed) summary.push(`${failed} failed.`)
      setNotice(summary.join(' '))
      if (failures.length) setError(failures.slice(0, 5).join(' '))
      setQuestionMode('bank')
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'The spreadsheet could not be read.')
    } finally {
      setSaving(false)
    }
  }

  const importPdf = async (file: File) => {
    setSaving(true)
    setError('')
    setNotice('Extracting questions from the PDF…')
    let imported = 0
    const failures: string[] = []
    try {
      const result = await questionsAPI.extractPdf(file)
      for (const extracted of result.questions) {
        const options = Object.entries(extracted.options || {})
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([, value]) => value)
          .filter(Boolean)
        try {
          await saveImportedQuestion({
            subject: extracted.subject || form.subject || 'General',
            chapter: extracted.chapter || '',
            topic: extracted.topic || 'General',
            text: extracted.question,
            options,
            correctIndex: Number(extracted.correctIndex) || 0,
            solution: extracted.solution || '',
            marks: 4,
            negativeMarks: 1,
            difficulty: extracted.difficulty || 'Medium',
            questionType: extracted.questionType || 'Single Correct MCQ',
            imageUrl: extracted.imageUrl || '',
            isActive: true,
          })
          imported += 1
        } catch (importError) {
          failures.push(`Question ${extracted.questionNumber}: ${importError instanceof Error ? importError.message : 'import failed'}`)
        }
      }
      setNotice(`${imported} question${imported === 1 ? '' : 's'} extracted and added to the active section.`)
      if (failures.length) setError(failures.slice(0, 5).join(' '))
      setQuestionMode('bank')
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'The PDF could not be processed.')
    } finally {
      setSaving(false)
    }
  }

  const handleFile = (event: ChangeEvent<HTMLInputElement>, callback: (file: File) => void) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void callback(file)
  }

  const validateStep = () => {
    if (step === 0) {
      if (!form.title.trim() || !form.subject.trim()) return 'Enter a test title and choose a subject.'
      if (!form.config.targetClass) return 'Choose Class 11, Class 12 or both classes.'
      if (!form.config.category || !form.examinationType) return 'Choose a test category and examination type.'
    }
    if (step === 1) {
      if (totalQuestions < 1) return 'Add at least one question before continuing.'
    }
    if (step === 2) {
      if (!Number.isInteger(form.duration) || form.duration < 1) return 'Duration must be a whole number greater than zero.'
      if (!Number.isInteger(form.maxAttempts) || form.maxAttempts < 1) return 'Maximum attempts must be at least one.'
      if (form.config.startsAt && form.config.endsAt
        && new Date(form.config.endsAt).getTime() <= new Date(form.config.startsAt).getTime()) {
        return 'The end date must be later than the start date.'
      }
    }
    setError('')
    return ''
  }

  const goNext = () => {
    const validation = validateStep()
    if (validation) {
      setError(validation)
      return
    }
    setStep(previous => Math.min(STEPS.length - 1, previous + 1))
  }

  const saveTest = async (status: MockTest['status']) => {
    setError('')
    const assignToSelectedStudents = form.config.availability === 'assigned' && status !== 'draft'
    if (!form.title.trim() || !form.subject.trim()) {
      setStep(0)
      setError('A test title and subject are required before saving.')
      return
    }
    if (configuredQuestionCount > MAX_TEST_QUESTIONS || totalQuestions > MAX_TEST_QUESTIONS) {
      setStep(1)
      setError(`A test can contain no more than ${MAX_TEST_QUESTIONS} questions.`)
      return
    }
    if (status !== 'draft' && totalQuestions < 1) {
      setStep(1)
      setError('Add at least one question before publishing or scheduling.')
      return
    }
    if (assignToSelectedStudents && studentsLoading) {
      setError('Wait for the student list to finish loading before publishing.')
      return
    }
    if (assignToSelectedStudents && studentsLoadError) {
      setError('Reload the approved student list before publishing.')
      return
    }
    if (assignToSelectedStudents && !selectedStudentIds.length) {
      setError('Select at least one student to assign this test to.')
      return
    }
    if (!Number.isInteger(form.duration) || form.duration < 1 || !Number.isInteger(form.maxAttempts) || form.maxAttempts < 1) {
      setStep(2)
      setError('Set a valid duration and maximum attempt count.')
      return
    }
    if (status === 'scheduled') {
      if (!form.config.startsAt || new Date(form.config.startsAt).getTime() <= Date.now()) {
        setStep(2)
        setError('Choose a future start date and time for a scheduled test.')
        return
      }
      if (form.config.endsAt && new Date(form.config.endsAt).getTime() <= new Date(form.config.startsAt).getTime()) {
        setStep(2)
        setError('The test end date must be later than its start date.')
        return
      }
    }
    if (status === 'active' && form.config.startsAt && new Date(form.config.startsAt).getTime() > Date.now()) {
      setStep(2)
      setError('This test has a future start time. Use Schedule for later or clear the start date to publish now.')
      return
    }
    const assignmentStart = form.config.startsAt ? new Date(form.config.startsAt) : new Date()
    const defaultEnd = new Date(assignmentStart.getTime() + 7 * 60 * 60 * 1000)
    const assignmentEnd = form.config.endsAt
      ? new Date(form.config.endsAt)
      : defaultEnd
    if (assignToSelectedStudents && (
      !Number.isFinite(assignmentStart.getTime())
      || !Number.isFinite(assignmentEnd.getTime())
      || assignmentStart >= assignmentEnd
      || assignmentEnd.getTime() <= Date.now()
    )) {
      setStep(2)
      setError('Set a valid assignment end date later than the start date.')
      return
    }
    setSaving(true)
    try {
      const effectiveEnd = form.config.endsAt || (status !== 'draft' ? toDateTimeLocal(defaultEnd) : '')
      const savedConfig: TestConfiguration = {
        ...form.config,
        chapters: selectedChapters,
        endsAt: effectiveEnd,
        revision: savedTestId ? form.config.revision + 1 : form.config.revision,
        versions: savedTestId
          ? [...form.config.versions, {
            revision: form.config.revision,
            savedAt: new Date().toISOString(),
            status,
            questions: totalQuestions,
            marks: totalMarks,
          }]
          : form.config.versions,
      }
      const payload = {
        title: form.title.trim(),
        subject: form.subject.trim(),
        examType: form.examinationType,
        difficulty: form.difficulty,
        questions: totalQuestions,
        duration: form.duration,
        maxAttempts: form.maxAttempts,
        questionIds: [...selectedIds],
        status: assignToSelectedStudents ? 'draft' : status,
        scheduledDate: status === 'scheduled' ? new Date(form.config.startsAt).toISOString() : undefined,
        createdBy: 'Administrator',
        config: savedConfig,
      }
      const savedTest = savedTestId
        ? await mockTestsAPI.update(savedTestId, payload)
        : await mockTestsAPI.create(payload)
      setSavedTestId(savedTest._id)
      if (assignToSelectedStudents) {
        const { assignments } = await mockTestAssignmentsAPI.getAdminAssignments()
        const existingAssignment = assignments.find(assignment =>
          assignment.mockTestId === savedTest._id && assignment.status === 'active',
        )
        if (existingAssignment) {
          const currentRecipients = [...existingAssignment.studentIds].map(String).sort()
          const requestedRecipients = [...selectedStudentIds].map(String).sort()
          if (currentRecipients.length !== requestedRecipients.length
            || currentRecipients.some((id, index) => id !== requestedRecipients[index])) {
            throw new Error('An assignment already exists for this test with different students. Manage recipients in Assignment Management.')
          }
        } else {
          await mockTestAssignmentsAPI.create({
            mockTestId: savedTest._id,
            assignedTo: 'students',
            studentIds: selectedStudentIds,
            startDateTime: assignmentStart.toISOString(),
            endDateTime: assignmentEnd.toISOString(),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
            visibility: assignmentStart.getTime() > Date.now() ? 'scheduled' : 'available',
            resultVisibility: 'immediate',
            attemptLimit: form.maxAttempts,
            randomizeQuestions: form.config.randomizeQuestions,
            randomizeOptions: form.config.randomizeOptions,
            allowBackNavigation: true,
            allowResume: true,
          })
        }
        await mockTestsAPI.update(savedTest._id, { status: 'active' })
      }
      setForm(previous => ({ ...previous, config: savedConfig }))
      setNotice(assignToSelectedStudents
        ? 'Test assigned to the selected students successfully.'
        : status === 'draft' ? 'Draft saved successfully.' : status === 'scheduled' ? 'Test scheduled successfully.' : 'Test published successfully.')
      await onSaved()
      onClose()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The test could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  const renderBasics = () => (
    <div className="ctw-grid ctw-grid--two">
      <label className="ctw-field ctw-field--wide">Test title <span aria-hidden="true">*</span>
        <input autoFocus value={form.title} maxLength={140} onChange={event => updateForm({ title: event.target.value })} placeholder="e.g. MHT-CET Full Length Mock 01" />
      </label>
      <label className="ctw-field ctw-field--wide">Description
        <textarea value={form.config.description} rows={3} onChange={event => updateConfig({ description: event.target.value })} placeholder="Set expectations and context for students" />
      </label>
      <label className="ctw-field ctw-field--wide">Abstract / summary <small>(optional)</small>
        <textarea value={form.config.abstract} rows={2} maxLength={320} onChange={event => updateConfig({ abstract: event.target.value })} placeholder="Write a short summary of what this mock test covers" />
        <small>{form.config.abstract.length}/320 characters</small>
      </label>
      <label className="ctw-field">Test category
        <select value={form.config.category} onChange={event => updateConfig({ category: event.target.value as TestCategory })}>
          {CATEGORIES.map(category => <option key={category}>{category}</option>)}
        </select>
      </label>
      <label className="ctw-field">Examination type
        <select value={form.examinationType} onChange={event => updateForm({ examinationType: event.target.value })}>
          {EXAMINATIONS.map(exam => <option key={exam}>{exam}</option>)}
        </select>
      </label>
      <label className="ctw-field">Target class <span aria-hidden="true">*</span>
        <select value={form.config.targetClass} onChange={event => updateConfig({ targetClass: event.target.value })}>
          <option value="">Select class</option><option value="11">Class 11</option><option value="12">Class 12</option><option value="11 &amp; 12">Class 11 &amp; 12</option>
        </select>
      </label>
      <label className="ctw-field">Subject <span aria-hidden="true">*</span>
        <select value={form.subject} onChange={event => {
          updateForm({ subject: event.target.value })
          setSubjectFilter(event.target.value)
          setChapterFilter('')
          setSelectedChapters([])
        }}>
          <option value="">Select a subject</option>
          {[...new Set([...questions.map(question => question.subject), 'Physics', 'Chemistry', 'Mathematics', 'Biology'])].filter(Boolean).map(subject => <option key={subject}>{subject}</option>)}
          <option>Mixed</option>
        </select>
      </label>
      <div className="ctw-field ctw-field--wide">
        <span>Chapter(s) <small>(select one or more)</small></span>
        <div className="ctw-chapter-picker">
          {selectedChapters.length ? selectedChapters.map(chapter =>
            <span className="ctw-chapter-chip" key={chapter}>{chapter}<button type="button" aria-label={`Remove ${chapter}`} onClick={() => removeChapter(chapter)}><X size={13} /></button></span>,
          ) : <small className="ctw-chapter-empty">No chapters selected. All chapters will be available.</small>}
          <select
            aria-label="Add chapter"
            value=""
            disabled={!form.subject}
            onChange={event => addChapter(event.target.value)}
          >
            <option value="">Add a chapter...</option>
            {availableChapters.filter(chapter => !selectedChapters.includes(chapter)).map(chapter =>
              <option key={chapter}>{chapter}</option>,
            )}
          </select>
        </div>
      </div>
      <label className="ctw-field">Difficulty
        <select value={form.difficulty} onChange={event => updateForm({ difficulty: event.target.value as Question['difficulty'] })}>
          {DIFFICULTIES.map(difficulty => <option key={difficulty}>{difficulty}</option>)}
        </select>
      </label>
      <label className="ctw-field ctw-field--wide">Test instructions
        <textarea rows={4} value={form.config.instructions} onChange={event => updateConfig({ instructions: event.target.value })} placeholder="Explain the rules students need to know before starting." />
      </label>
      <div className="ctw-field ctw-field--wide">
        <span>Test thumbnail <small>(optional)</small></span>
        <div className="ctw-upload-row">
          <button type="button" className="ctw-button ctw-button--subtle" onClick={() => thumbnailInputRef.current?.click()}><ImagePlus size={16} />{form.config.thumbnailUrl ? 'Replace image' : 'Upload image'}</button>
          {form.config.thumbnailUrl && <img className="ctw-thumbnail" src={form.config.thumbnailUrl} alt="Test thumbnail preview" />}
          <input ref={thumbnailInputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => handleFile(event, file => readImage(file, 'thumbnail'))} />
        </div>
      </div>
    </div>
  )

  const renderConfiguration = () => (
    <div className="ctw-config-layout">
      <div className="ctw-grid ctw-grid--two">
        <label className="ctw-field">Duration (minutes)
          <input type="number" min={1} value={form.duration} onChange={event => updateForm({ duration: Number(event.target.value) })} />
        </label>
        <label className="ctw-field">Maximum attempts
          <input type="number" min={1} step={1} value={form.maxAttempts} onChange={event => updateForm({ maxAttempts: Number(event.target.value) })} />
        </label>
        <label className="ctw-field">Start date &amp; time <small>(schedule later)</small>
          <input type="datetime-local" value={form.config.startsAt} onChange={event => updateConfig({ startsAt: event.target.value })} />
        </label>
        <label className="ctw-field">End date &amp; time
          <input type="datetime-local" value={form.config.endsAt} onChange={event => updateConfig({ endsAt: event.target.value })} />
        </label>
      </div>
      <div className="ctw-settings-list">
        <h3>Exam behavior</h3>
        {([
          ['randomizeQuestions', 'Randomize questions', 'Use a different question order for each student.'],
          ['randomizeOptions', 'Randomize answer options', 'Shuffle choices for each student.'],
        ] as const).map(([key, label, description]) => (
          <label className="ctw-switch-row" key={key}>
            <span><strong>{label}</strong><small>{description}</small></span>
            <input type="checkbox" checked={form.config[key]} onChange={event => updateConfig({ [key]: event.target.checked })} />
          </label>
        ))}
      </div>
    </div>
  )

  const renderQuestions = () => (
    <div className="ctw-question-layout">
      <div className="ctw-bank-panel">
        <div className="ctw-mode-tabs" role="tablist" aria-label="Question source">
          <button type="button" className={questionMode === 'bank' ? 'is-active' : ''} onClick={() => setQuestionMode('bank')}><BookOpen size={16} />Question bank</button>
          <button type="button" className={questionMode === 'manual' ? 'is-active' : ''} onClick={() => setQuestionMode('manual')}><Plus size={16} />New question</button>
          <button type="button" className={questionMode === 'import' ? 'is-active' : ''} onClick={() => setQuestionMode('import')}><Upload size={16} />Import</button>
        </div>
        {questionMode === 'bank' && (
          <>
            <div className="ctw-filter-grid">
              <label className="ctw-search"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search questions, topics or IDs" /></label>
              <select aria-label="Filter by subject" value={form.subject} disabled>
                <option value={form.subject}>{form.subject}</option>
              </select>
              <select aria-label="Filter by chapter" value={chapterFilter} onChange={event => { setChapterFilter(event.target.value); setTopicFilter('') }}>
                <option value="">{selectedChapters.length ? 'All selected chapters' : 'All chapters'}</option>
                {(selectedChapters.length ? selectedChapters : availableChapters).map(chapter => <option key={chapter}>{chapter}</option>)}
              </select>
              <select aria-label="Filter by topic" value={topicFilter} onChange={event => setTopicFilter(event.target.value)}>
                <option value="">All topics</option>{[...new Set(questions.filter(question =>
                  (!subjectFilter || question.subject === subjectFilter)
                  && (chapterFilter
                    ? question.chapter === chapterFilter
                    : !selectedChapters.length || selectedChapters.includes(question.chapter || '')),
                ).map(question => question.topic).filter(Boolean))].map(topic => <option key={topic}>{topic}</option>)}
              </select>
              <select aria-label="Filter by difficulty" value={difficultyFilter} onChange={event => setDifficultyFilter(event.target.value)}><option value="">All difficulties</option>{DIFFICULTIES.map(value => <option key={value}>{value}</option>)}</select>
              <select aria-label="Filter by type" value={typeFilter} onChange={event => setTypeFilter(event.target.value)}><option value="">All types</option>{QUESTION_TYPES.map(value => <option key={value}>{value}</option>)}</select>
              <select aria-label="Filter by marks" value={marksFilter} onChange={event => setMarksFilter(event.target.value)}><option value="">Any marks</option>{[1, 2, 3, 4, 5, 6].map(value => <option key={value} value={value}>{value} marks</option>)}</select>
            </div>
            <div className="ctw-selection-toolbar">
              <span>{filteredQuestions.length} questions · {selectedFilteredCount} selected in filter · {configuredQuestionCount}/{MAX_TEST_QUESTIONS} in this test</span>
              <div className="ctw-selection-actions">
                <button type="button" className="ctw-text-button" disabled={!filteredQuestions.length || configuredQuestionCount >= MAX_TEST_QUESTIONS} onClick={() => selectFilteredQuestions(true)}>Select all filtered</button>
                <button type="button" className="ctw-text-button ctw-text-button--muted" disabled={!selectedFilteredCount} onClick={() => selectFilteredQuestions(false)}>Unselect all filtered</button>
              </div>
            </div>
            {questionsLoading ? <div className="ctw-empty"><LoaderCircle className="ctw-spin" />Loading the active question bank…</div>
              : filteredQuestions.length ? <div className="ctw-question-list">
                {filteredQuestions.map(question => {
                  const selected = selectedIds.has(question._id)
                  return <article className={`ctw-question-card${selected ? ' is-selected' : ''}`} key={question._id}>
                    <label className="ctw-question-check"><input type="checkbox" checked={selected} onChange={() => selected ? removeQuestion(question._id) : assignQuestion(question)} /><span>{question.subject} · {question.chapter || 'Unclassified'} · {question.difficulty}</span></label>
                    <div className="ctw-question-statement"><RichQuestionContent content={question.text} /></div>
                    <div className="ctw-question-meta"><span>{getQuestionType(question)}</span><span>{getQuestionMarks(question.subject, question.marks)} marks</span><button type="button" className="ctw-text-button" onClick={() => setPreviewQuestion(question)}><Eye size={14} />Preview</button>
                      {!selected && <button type="button" className="ctw-text-button" onClick={() => assignQuestion(question)}>Add</button>}
                    </div>
                  </article>
                })}
              </div> : <div className="ctw-empty"><CircleHelp size={20} />No active questions match these filters.</div>}
          </>
        )}
        {questionMode === 'manual' && (
          <div className="ctw-manual-form">
            <label className="ctw-field ctw-field--wide">Question statement<textarea rows={4} value={manualQuestion.text} onChange={event => setManualQuestion(previous => ({ ...previous, text: event.target.value }))} placeholder="Enter the question. Math notation and plain text are supported." /></label>
            <div className="ctw-grid ctw-grid--two">
              <label className="ctw-field">Question type<select value={manualQuestion.type} onChange={event => setManualQuestion(previous => ({ ...previous, type: event.target.value as QuestionType }))}>{QUESTION_TYPES.map(type => <option key={type}>{type}</option>)}</select></label>
              <label className="ctw-field">Difficulty<select value={manualQuestion.difficulty} onChange={event => setManualQuestion(previous => ({ ...previous, difficulty: event.target.value as Question['difficulty'] }))}>{DIFFICULTIES.map(value => <option key={value}>{value}</option>)}</select></label>
              <label className="ctw-field">Subject<input value={manualQuestion.subject} onChange={event => setManualQuestion(previous => ({ ...previous, subject: event.target.value }))} placeholder={form.subject || 'Physics'} /></label>
              <label className="ctw-field">Chapter<input value={manualQuestion.chapter} onChange={event => setManualQuestion(previous => ({ ...previous, chapter: event.target.value }))} /></label>
              <label className="ctw-field">Topic<input value={manualQuestion.topic} onChange={event => setManualQuestion(previous => ({ ...previous, topic: event.target.value }))} /></label>
              <label className="ctw-field">Marks<input type="number" min={0.25} step={0.25} value={getQuestionMarks(manualQuestion.subject || form.subject, manualQuestion.marks)} readOnly={getFixedMarksForSubject(manualQuestion.subject || form.subject) !== undefined} onChange={event => setManualQuestion(previous => ({ ...previous, marks: Number(event.target.value) }))} /></label>
              <label className="ctw-field">Negative marks<input type="number" min={0} step={0.25} value={manualQuestion.negativeMarks} onChange={event => setManualQuestion(previous => ({ ...previous, negativeMarks: Number(event.target.value) }))} /></label>
            </div>
            {manualQuestion.type !== 'Numerical Answer' &&             <div className="ctw-options-editor"><strong>Answer options</strong>{manualQuestion.options.map((option, index) => <div key={index}><input value={option} onChange={event => setManualQuestion(previous => ({ ...previous, options: previous.options.map((item, itemIndex) => itemIndex === index ? event.target.value : item) }))} placeholder={`Option ${String.fromCharCode(65 + index)}`} /><label><input type="radio" name="ctw-correct-answer" checked={manualQuestion.correctIndex === index} onChange={() => setManualQuestion(previous => ({ ...previous, correctIndex: index }))} />Correct</label><button type="button" className="ctw-icon-button" aria-label="Remove option" disabled={manualQuestion.options.length <= 2} onClick={() => setManualQuestion(previous => ({ ...previous, options: previous.options.filter((_, optionIndex) => optionIndex !== index), correctIndex: previous.correctIndex > index ? previous.correctIndex - 1 : Math.min(previous.correctIndex, previous.options.length - 2) }))}><Trash2 size={14} /></button></div>)}<button type="button" className="ctw-text-button" onClick={() => setManualQuestion(previous => ({ ...previous, options: [...previous.options, ''] }))}><Plus size={14} />Add option</button></div>}
            <label className="ctw-field ctw-field--wide">Detailed solution<textarea rows={3} value={manualQuestion.solution} onChange={event => setManualQuestion(previous => ({ ...previous, solution: event.target.value }))} /></label>
            <div className="ctw-upload-row"><button type="button" className="ctw-button ctw-button--subtle" onClick={() => questionImageInputRef.current?.click()}><ImagePlus size={16} />Attach question image</button>{manualQuestion.imageUrl && <img className="ctw-thumbnail" src={manualQuestion.imageUrl} alt="Question attachment preview" />}<input ref={questionImageInputRef} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={event => handleFile(event, file => readImage(file, 'question'))} /></div>
            <button type="button" className="ctw-button ctw-button--primary" disabled={saving} onClick={() => void saveManualQuestion()}>{saving ? <LoaderCircle className="ctw-spin" size={16} /> : <Save size={16} />}Save question and add to section</button>
          </div>
        )}
        {questionMode === 'import' && (
          <div className="ctw-import-options">
            <div className="ctw-import-card"><FileSpreadsheet size={22} /><h3>Excel or CSV</h3><p>Import questions with columns for question, subject, chapter, topic, options A–D, correct answer, marks, difficulty and solution.</p><button type="button" className="ctw-button ctw-button--subtle" disabled={saving} onClick={() => importInputRef.current?.click()}><Upload size={16} />Choose spreadsheet</button></div>
            <div className="ctw-import-card"><FileUp size={22} /><h3>Question paper PDF</h3><p>Use the existing PDF extraction service to read questions and answer options into the question bank.</p><button type="button" className="ctw-button ctw-button--subtle" disabled={saving} onClick={() => pdfInputRef.current?.click()}><Upload size={16} />Choose PDF</button></div>
            <input ref={importInputRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={event => handleFile(event, importSpreadsheet)} />
            <input ref={pdfInputRef} type="file" accept=".pdf" hidden onChange={event => handleFile(event, importPdf)} />
            {saving && <p className="ctw-import-progress"><LoaderCircle className="ctw-spin" size={16} />{notice || 'Importing questions…'}</p>}
          </div>
        )}
      </div>
    </div>
  )

  const renderPreview = () => (
    <div className="ctw-preview-layout">
      <div className="ctw-preview-controls">
        <div><strong>Student exam preview</strong><small>Interactive preview with configured instructions, timer and question palette.</small></div>
        <div className="ctw-device-switch">
          <button type="button" className={examDevice === 'desktop' ? 'is-active' : ''} onClick={() => setExamDevice('desktop')}>Desktop</button>
          <button type="button" className={examDevice === 'mobile' ? 'is-active' : ''} onClick={() => setExamDevice('mobile')}>Mobile</button>
        </div>
      </div>
      <div className={`ctw-exam-shell ctw-exam-shell--${examDevice}`}>
        <header>
          <span>{form.title || 'Untitled examination'}</span>
          <strong><Clock3 size={15} />{String(Math.floor(examTimeRemaining / 60)).padStart(2, '0')}:{String(examTimeRemaining % 60).padStart(2, '0')}</strong>
        </header>
        {previewStarted && previewQuestions.length > 0 && !previewSubmitted ? (() => {
          const currentQuestion = previewQuestions[examQuestionIndex] || previewQuestions[0]
          const section = form.config.sections.find(item => item.questionIds.includes(currentQuestion._id))
          return (
            <div className="ctw-exam-body">
              <nav aria-label="Question palette">
                {previewQuestions.map((question, index) => (
                  <button
                    type="button"
                    key={question._id}
                    onClick={() => setExamQuestionIndex(index)}
                    className={`${examQuestionIndex === index ? 'is-active ' : ''}${examMarked[question._id] ? 'is-marked ' : ''}${examAnswers[question._id] !== undefined ? 'is-answered' : ''}`.trim()}
                  >{index + 1}</button>
                ))}
              </nav>
              <article>
                <small>{section?.name || 'Section'} · Question {examQuestionIndex + 1}</small>
                <RichQuestionContent content={currentQuestion.text} />
                {currentQuestion.imageUrl && <img className="ctw-exam-question-image" src={currentQuestion.imageUrl} alt={currentQuestion.imageAltText || 'Question illustration'} />}
                {currentQuestion.options.map((option, index) => (
                  <label key={index}>
                    <input
                      type="radio"
                      name={`ctw-preview-answer-${currentQuestion._id}`}
                      checked={examAnswers[currentQuestion._id] === index}
                      onChange={() => setExamAnswers(previous => ({ ...previous, [currentQuestion._id]: index }))}
                    />
                    <RichQuestionContent content={option} />
                  </label>
                ))}
                <div className="ctw-exam-actions">
                  <button type="button" className="ctw-button ctw-button--subtle" disabled={examQuestionIndex === 0} onClick={() => setExamQuestionIndex(index => Math.max(0, index - 1))}><ArrowLeft size={15} />Previous</button>
                  <button type="button" className={`ctw-button ${examMarked[currentQuestion._id] ? 'ctw-button--marked' : 'ctw-button--subtle'}`} onClick={() => setExamMarked(previous => ({ ...previous, [currentQuestion._id]: !previous[currentQuestion._id] }))}>{examMarked[currentQuestion._id] ? 'Marked for review' : 'Mark for review'}</button>
                  {examQuestionIndex < previewQuestions.length - 1
                    ? <button type="button" className="ctw-button ctw-button--primary" onClick={() => setExamQuestionIndex(index => Math.min(previewQuestions.length - 1, index + 1))}>Save &amp; next<ArrowRight size={15} /></button>
                    : <button type="button" className="ctw-button ctw-button--primary" onClick={() => setPreviewSubmitted(true)}>Submit preview<Check size={15} /></button>}
                </div>
              </article>
            </div>
          )
        })() : previewSubmitted ? (
          <div className="ctw-preview-instructions">
            <CheckCircle2 size={26} color="var(--color-success)" /><h2>Preview submitted</h2><p>This was a local preview. No student result was recorded.</p>
            <div className="ctw-preview-stats">
              <span><strong>{Object.keys(examAnswers).length}</strong>Answered</span>
              <span><strong>{previewQuestions.length - Object.keys(examAnswers).length}</strong>Unanswered</span>
              <span><strong>{Object.values(examMarked).filter(Boolean).length}</strong>For review</span>
            </div>
            <button type="button" className="ctw-button ctw-button--subtle" onClick={() => { setPreviewSubmitted(false); setPreviewStarted(false) }}>Return to instructions</button>
          </div>
        ) : (
          <div className="ctw-preview-instructions">
            <span className="ctw-preview-brand">CETNova · {form.examinationType}</span>
            <h2>{form.title || 'Your test title'}</h2>
            <p>{form.config.description || 'Review these instructions before you begin.'}</p>
            <div className="ctw-instructions-copy">{form.config.instructions || `• The test has a fixed time limit.
• Check your answers before submitting.
• Your progress is saved as you move between questions.`}</div>
            <div className="ctw-preview-stats">
              <span><strong>{totalQuestions}</strong>Questions</span>
              <span><strong>{totalMarks}</strong>Marks</span>
              <span><strong>{form.duration}</strong>Minutes</span>
            </div>
            {previewQuestions.length
              ? <button type="button" className="ctw-button ctw-button--primary" onClick={() => setPreviewStarted(true)}>Begin examination<ArrowRight size={15} /></button>
              : <p>Add questions to preview the exam navigation.</p>}
          </div>
        )}
      </div>
    </div>
  )

  const renderStudents = () => (
    <div className="ctw-student-picker">
      <header className="ctw-student-picker-header">
        <div><h4>{form.config.targetClass === '11' ? 'Class 11 students' : form.config.targetClass === '12' ? 'Class 12 students' : 'Approved students'}</h4><p>{form.config.targetClass === '11' || form.config.targetClass === '12' ? `Showing students assigned to ${form.config.targetClass === '11' ? 'Class 11' : 'Class 12'}.` : 'Showing all approved students.'}</p></div>
        <strong>{filteredStudents.length} shown · {selectedStudentIds.length} selected</strong>
      </header>
      <div className="ctw-student-picker-tools">
        <input type="search" value={studentSearch} onChange={event => setStudentSearch(event.target.value)} placeholder="Search by name, email or student ID" aria-label="Search students" />
        <button type="button" className="ctw-button ctw-button--subtle" disabled={studentsLoading || !filteredStudents.length} onClick={() => setSelectedStudentIds(current => [...new Set([...current, ...filteredStudents.map(student => String(student.id || student._id))])])}>Select shown</button>
        <button type="button" className="ctw-button ctw-button--subtle" disabled={studentsLoading || !selectedStudentIds.length} onClick={() => setSelectedStudentIds([])}>Clear selected</button>
      </div>
      {studentsLoadError && <p className="ctw-student-picker-error" role="alert">{studentsLoadError}</p>}
      <div className="ctw-student-picker-list" aria-label="Available students">
        {studentsLoading ? <p className="ctw-student-picker-empty">Loading approved students…</p>
          : studentsLoadError ? <p className="ctw-student-picker-empty">Reload the student list to try again.</p>
          : !availableStudents.length ? <p className="ctw-student-picker-empty">No approved students are available.</p>
          : !filteredStudents.length ? <p className="ctw-student-picker-empty">No students match this class and search.</p>
          : filteredStudents.map(student => {
            const studentId = String(student.id || student._id)
            const selected = selectedStudentIds.includes(studentId)
            return <label className="ctw-student-picker-row" key={studentId}>
              <input type="checkbox" checked={selected} onChange={() => setSelectedStudentIds(current => selected ? current.filter(id => id !== studentId) : [...current, studentId])} />
              <span><strong>{student.name}</strong><small>{student.email}{student.mhcetId ? ` · ID: ${student.mhcetId}` : ''}</small></span>
              <small>{student.classLevel || 'Class not set'}{student.branch ? ` · ${student.branch}` : ''}</small>
            </label>
          })}
      </div>
    </div>
  )

  const renderPublish = () => (
    <div className="ctw-publish">
      <div className="ctw-publish-intro">
        <CheckCircle2 size={22} />
        <div><h3>Everything ready?</h3><p>Review the examination details before saving, publishing or scheduling it.</p></div>
      </div>
      <section className="ctw-publish-audience" aria-labelledby="ctw-audience-heading">
        <div className="ctw-publish-section-heading">
          <div><h3 id="ctw-audience-heading">Who can see this test?</h3><p>Choose whether it appears for everyone or only for selected students.</p></div>
        </div>
        <div className="ctw-publish-audience-options">
          <label className={`ctw-publish-audience-card${form.config.availability === 'all' ? ' is-selected' : ''}`}>
            <input
              type="radio"
              name="ctw-test-availability"
              value="all"
              checked={form.config.availability === 'all'}
              onChange={() => { updateConfig({ availability: 'all' }); setError('') }}
            />
            <span><strong>Publish for all students</strong><small>Show the test in the Mock Tests list for all students.</small></span>
          </label>
          <label className={`ctw-publish-audience-card${form.config.availability === 'assigned' ? ' is-selected' : ''}`}>
            <input
              type="radio"
              name="ctw-test-availability"
              value="assigned"
              checked={form.config.availability === 'assigned'}
              onChange={() => { updateConfig({ availability: 'assigned' }); setError('') }}
            />
            <span><strong>Assign to selected students</strong><small>Only selected students will see this test in Assigned Tests.</small></span>
          </label>
        </div>
        {form.config.availability === 'assigned' && (
          <div className="ctw-student-picker">
            <header className="ctw-student-picker-header">
              <div><h4>Select students</h4><p>Choose the approved students who should have access.</p></div>
              <strong>{selectedStudentIds.length} selected</strong>
            </header>
            <div className="ctw-student-picker-tools">
              <input
                type="search"
                value={studentSearch}
                onChange={event => setStudentSearch(event.target.value)}
                placeholder="Search by name, email or student ID"
                aria-label="Search students"
              />
              <button
                type="button"
                className="ctw-button ctw-button--subtle"
                disabled={studentsLoading || !filteredStudents.length}
                onClick={() => setSelectedStudentIds(current => [...new Set([
                  ...current,
                  ...filteredStudents.map(student => String(student.id || student._id)),
                ])])}
              >Select shown</button>
              <button
                type="button"
                className="ctw-button ctw-button--subtle"
                disabled={studentsLoading || !selectedStudentIds.length}
                onClick={() => {
                  const visibleIds = new Set(filteredStudents.map(student => String(student.id || student._id)))
                  setSelectedStudentIds(current => current.filter(id => !visibleIds.has(id)))
                }}
              >Clear shown</button>
              <button type="button" className="ctw-button ctw-button--subtle" disabled={studentsLoading} onClick={() => setStudentsLoaded(false)}>
                Reload students
              </button>
            </div>
            {studentsLoadError && <p className="ctw-student-picker-error" role="alert">{studentsLoadError}</p>}
            <div className="ctw-student-picker-list" aria-label="Available students">
              {studentsLoading ? <p className="ctw-student-picker-empty">Loading approved students…</p>
                : studentsLoadError ? <p className="ctw-student-picker-empty">Reload the student list to try again.</p>
                : !availableStudents.length ? <p className="ctw-student-picker-empty">No approved students are available.</p>
                  : !filteredStudents.length ? <p className="ctw-student-picker-empty">No students match your search.</p>
                    : filteredStudents.map(student => {
                      const studentId = String(student.id || student._id)
                      const selected = selectedStudentIds.includes(studentId)
                      return (
                        <label className="ctw-student-picker-row" key={studentId}>
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => setSelectedStudentIds(current =>
                              selected ? current.filter(id => id !== studentId) : [...current, studentId],
                            )}
                          />
                          <span><strong>{student.name}</strong><small>{student.email}{student.mhcetId ? ` · ID: ${student.mhcetId}` : ''}</small></span>
                          {student.branch && <small>{student.branch}</small>}
                        </label>
                      )
                    })}
            </div>
            {!studentsLoading && !studentsLoadError && !selectedStudentIds.length && (
              <p className="ctw-student-picker-hint">Select at least one student before publishing this test.</p>
            )}
          </div>
        )}
      </section>
      <div className="ctw-publish-summary">
        <div><small>Test · Version {form.config.revision}</small><strong>{form.title || 'Untitled test'}</strong><span>{form.config.category} · {form.examinationType}</span></div>
        <div><small>Questions &amp; marks</small><strong>{totalQuestions} questions · {totalMarks} marks</strong><span>{form.config.sections.length} section{form.config.sections.length === 1 ? '' : 's'}</span></div>
        <div><small>Duration</small><strong>{form.duration} minutes</strong><span>{form.maxAttempts} attempt{form.maxAttempts === 1 ? '' : 's'}</span></div>
        <div><small>Schedule</small><strong>{form.config.startsAt ? formatDate(form.config.startsAt) : 'Available immediately'}</strong><span>{form.config.endsAt ? `Closes ${formatDate(form.config.endsAt)}` : 'Closes 7 hours after start'}</span></div>
        <div><small>Target students</small><strong>{form.config.targetClass ? `Class ${form.config.targetClass}` : 'All eligible students'}</strong><span>{form.config.availability === 'assigned' ? `${selectedStudentIds.length} selected student${selectedStudentIds.length === 1 ? '' : 's'}` : 'Open to all students'}</span></div>
        <div className="ctw-publish-sections"><small>Sections</small>{form.config.sections.map(section => <span key={section.id}><strong>{section.name}</strong> · {section.subject || 'Mixed subject'} · {section.questionIds.length} questions · {getSectionMarks(section)} marks</span>)}</div>
      </div>
      <div className="ctw-publish-actions">
        <button type="button" className="ctw-button ctw-button--subtle" disabled={saving} onClick={() => void saveTest('draft')}><Save size={16} />Save as draft</button>
        <button type="button" className="ctw-button ctw-button--subtle" disabled={saving} onClick={() => void saveTest('scheduled')}><Clock3 size={16} />Schedule for later</button>
        <button type="button" className="ctw-button ctw-button--primary" disabled={saving || form.config.availability === 'assigned' && (studentsLoading || Boolean(studentsLoadError) || !selectedStudentIds.length)} onClick={() => void saveTest('active')}>{saving ? <LoaderCircle className="ctw-spin" size={16} /> : <Check size={16} />}{form.config.availability === 'assigned' ? 'Assign test' : 'Publish immediately'}</button>
      </div>
    </div>
  )

  const renderPreviewAndPublish = () => (
    <>
      {renderPreview()}
      {renderPublish()}
    </>
  )
  const stepContent = [renderBasics, renderQuestions, renderConfiguration, renderStudents, renderPreviewAndPublish][step]()

  return (
    <div className="ctw-overlay">
      <section className="ctw-dialog" aria-labelledby="ctw-title">
        <header className="ctw-header"><div><span className="ctw-eyebrow">CETNova · EXAM BUILDER</span><h1 id="ctw-title">Create a test</h1></div><div className="ctw-header-actions"><button type="button" className="ctw-icon-button" aria-label="Close test builder" disabled={saving} onClick={onClose}><X size={20} /></button></div></header>
        <div className="ctw-stepper" aria-label="Test creation progress">{STEPS.map((label, index) => <button type="button" key={label} className={`ctw-step${step === index ? ' is-active' : ''}${step > index ? ' is-complete' : ''}`} onClick={() => { if (index < step) setStep(index); else if (index === step + 1) goNext() }}><span>{step > index ? <Check size={14} /> : index + 1}</span><small>{label}</small></button>)}</div>
        <main className="ctw-main"><div className="ctw-content"><div className="ctw-step-heading"><span>STEP {step + 1} OF {STEPS.length} · VERSION {form.config.revision}</span><h2>{STEPS[step]}</h2><p>{['Name the test, choose subject and class, then see its chapters.', 'Choose chapter, topic and questions for the selected subject.', 'Set the exam timing and end window.', 'Review and select the students who should see the test.', 'Preview the exam, review settings and publish.'][step]}</p></div>
          {error && <div className="ctw-alert ctw-alert--error" role="alert">{error}</div>}
          {notice && !error && <div className="ctw-alert ctw-alert--success" role="status">{notice}</div>}
          {stepContent}
          <div className="ctw-mobile-summary"><strong>{totalQuestions} questions</strong><span>{totalMarks} marks</span><span>{form.duration} min</span></div>
          <div className="ctw-footer"><button type="button" className="ctw-button ctw-button--subtle" onClick={step ? () => setStep(previous => previous - 1) : onClose}>{step ? <><ArrowLeft size={16} />Back</> : 'Cancel'}</button><div className="ctw-footer-right">{step < STEPS.length - 1 && <button type="button" className="ctw-button ctw-button--primary" onClick={goNext}>Continue<ArrowRight size={16} /></button>}{step === STEPS.length - 1 && saving && <span className="ctw-saving"><LoaderCircle className="ctw-spin" size={16} />Saving test…</span>}</div></div>
        </div>
        <aside className="ctw-summary">
          <div className="ctw-summary-card">
            <div className="ctw-summary-heading"><span><Settings2 size={16} />Live summary</span><span className="ctw-live-dot" /></div>
            <h3>{form.title || 'Untitled test'}</h3>
            <p>{form.subject || 'Choose a subject'} · {form.examinationType}</p>
            <div className="ctw-summary-metrics">
              <span><strong>{totalQuestions}</strong>Questions</span>
              <span><strong>{totalMarks}</strong>Marks</span>
              <span><strong>{form.duration}</strong>Minutes</span>
            </div>
            <div className="ctw-summary-sections">{form.config.sections.map(section => <div key={section.id}><span>{section.name || 'Section'}</span><strong>{section.questionIds.length} Q · {getSectionMarks(section)} marks</strong></div>)}</div>
            <div className="ctw-summary-distribution"><strong>Subject distribution</strong>{Object.entries(selectedBySubject).map(([subject, count]) => <span key={subject}>{subject}<b>{count}</b></span>)}{!Object.keys(selectedBySubject).length && <small>Add questions to see the breakdown.</small>}</div>
            <div className="ctw-summary-distribution"><strong>Difficulty</strong>{Object.entries(selectedByDifficulty).map(([difficulty, count]) => <span key={difficulty}>{difficulty}<b>{count}</b></span>)}{!Object.keys(selectedByDifficulty).length && <small>Difficulty breakdown appears as questions are added.</small>}</div>
            <div className="ctw-summary-footer"><span><Clock3 size={14} />{form.config.startsAt ? formatDate(form.config.startsAt) : 'Available immediately'}</span><span>{form.maxAttempts} attempt{form.maxAttempts === 1 ? '' : 's'}</span></div>
          </div>
          {step === 0 && (
            <div className="ctw-summary-tip">
              <strong>Make it clear for students</strong>
              <p>Use a specific test title and a short description to set expectations before they begin.</p>
            </div>
          )}
        </aside></main>
      </section>
      {previewQuestion && <div className="ctw-preview-modal" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setPreviewQuestion(null) }}><section role="dialog" aria-modal="true" aria-labelledby="ctw-question-preview"><header><h2 id="ctw-question-preview">Question preview</h2><button type="button" className="ctw-icon-button" onClick={() => setPreviewQuestion(null)} aria-label="Close question preview"><X size={18} /></button></header><RichQuestionContent content={previewQuestion.text} />{previewQuestion.imageUrl && <img src={previewQuestion.imageUrl} alt={previewQuestion.imageAltText || 'Question illustration'} />}{previewQuestion.options.map((option, index) => <div className="ctw-preview-option" key={index}>{String.fromCharCode(65 + index)}. <RichQuestionContent content={option} /></div>)}{previewQuestion.solution && <details><summary>Solution</summary><RichQuestionContent content={previewQuestion.solution} /></details>}</section></div>}
    </div>
  )
}
