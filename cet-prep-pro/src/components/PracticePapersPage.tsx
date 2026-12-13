import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  ClipboardList,
  Layers3,
  Menu,
  Sparkles,
} from 'lucide-react'
import type { MobileNavigationProps, NavigationOptions, Page } from './Sidebar'
import './practicePapers.css'

interface PracticePapersPageProps extends MobileNavigationProps {
  onNavigate: (page: Page, options?: NavigationOptions) => void
}

const practiceModes = [
  {
    title: 'Full-length tests',
    description: 'Simulate the complete exam and build confidence with timed practice.',
    tab: 'Full Length',
    icon: ClipboardList,
  },
  {
    title: 'Subject-wise practice',
    description: 'Focus your preparation on Physics, Chemistry, Mathematics, or Biology.',
    tab: 'Subject-wise',
    icon: BookOpen,
  },
  {
    title: 'Chapter-wise practice',
    description: 'Find tests organized around specific chapters and topics.',
    tab: 'Chapter-wise',
    icon: Layers3,
  },
  {
    title: 'Previous-year papers',
    description: 'Browse past papers and practice with questions from earlier exams.',
    tab: 'Previous Year',
    icon: CalendarDays,
  },
] as const

export default function PracticePapersPage({ onNavigate, mobileNavOpen, onOpenMobileNav }: PracticePapersPageProps) {
  const openMode = (tab: typeof practiceModes[number]['tab']) => {
    onNavigate('mocktests', { mockTestsTab: tab })
  }

  return (
    <div className="db-root practice-hub-root">
      <main className="db-main practice-hub-main">
        <div className="practice-hub-content">
          <button
            type="button"
            className="practice-hub-menu"
            onClick={onOpenMobileNav}
            aria-label="Open navigation menu"
            aria-expanded={mobileNavOpen}
            aria-controls="student-navigation-drawer"
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <header className="practice-hub-header">
            <p className="practice-hub-eyebrow">YOUR PREPARATION, YOUR PACE</p>
            <h1>Practice &amp; Papers</h1>
            <p>Choose a format that fits what you want to work on today.</p>
          </header>

          <section className="practice-hub-grid" aria-label="Practice formats">
            {practiceModes.map(({ title, description, tab, icon: Icon }) => (
              <article className="practice-hub-card" key={tab}>
                <span className="practice-hub-icon" aria-hidden="true">
                  <Icon size={22} />
                </span>
                <div className="practice-hub-card-copy">
                  <h2>{title}</h2>
                  <p>{description}</p>
                </div>
                <button
                  type="button"
                  className="practice-hub-link"
                  onClick={() => openMode(tab)}
                >
                  Browse {title.toLowerCase()}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </article>
            ))}
          </section>

          <section className="practice-hub-custom">
            <span className="practice-hub-custom-icon" aria-hidden="true">
              <Sparkles size={21} />
            </span>
            <div>
              <h2>Build a focused practice test</h2>
              <p>Choose a subject, chapter, difficulty, question count, and time limit.</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('mocktests', {
                mockTestsTab: 'Chapter-wise',
                focusCustomPractice: true,
              })}
            >
              Create a practice test
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </section>
        </div>
      </main>
    </div>
  )
}
