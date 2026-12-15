import { Clock3 } from 'lucide-react'
import StudentTopbar from './StudentTopbar'
import type { MobileNavigationProps, Page } from './Sidebar'
import '../performance.css'

interface Props extends MobileNavigationProps {
  page: Page
  onNavigate?: (page: Page) => void
}

const copy: Record<string, { title: string; description: string }> = {
  weaknesses: { title: 'Weakness Intelligence', description: 'Chapter-level weakness detection will appear here once question-wise records are available.' },
  mistakes: { title: 'Mistake Notebook', description: 'Your incorrect answers and revision notes can be reviewed after the test review becomes available.' },
  revision: { title: 'Adaptive Revision', description: 'Personalised revision scheduling is being prepared from your strongest and weakest recorded topics.' },
}

export default function ComingSoon({ page, onNavigate, mobileNavOpen, onOpenMobileNav }: Props) {
  const item = copy[page] || copy.weaknesses
  return (
    <div className="db-root">
      <main className="db-main">
        <StudentTopbar pageTitle={item.title} onNavigate={onNavigate} mobileNavOpen={mobileNavOpen} onOpenMobileNav={onOpenMobileNav} />
        <div className="performance-content">
          <section className="coming-soon">
            <span><Clock3 size={28} /></span>
            <p>COMING SOON</p>
            <h1>{item.title}</h1>
            <span>{item.description}</span>
            <button type="button" onClick={() => onNavigate?.('mocktests')}>Practice now</button>
          </section>
        </div>
      </main>
    </div>
  )
}
