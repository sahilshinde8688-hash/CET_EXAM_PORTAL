import { Lottie } from 'lottie-react'
import maintenanceAnimation from '../assets/maintenance-animation.json'
import maintenanceBackground from '../assets/maintenance-background.json'
import '../maintenanceScreen.css'

const maintenanceScene = {
  ...maintenanceBackground,
  op: Math.max(...maintenanceBackground.layers.map(layer => layer.op)),
}

interface MaintenanceScreenProps {
  message: string
}

export default function MaintenanceScreen({ message }: MaintenanceScreenProps) {
  return (
    <main className="maintenance-screen" role="status" aria-label="CET NOVA is temporarily unavailable">
      <section className="maintenance-screen__content">
        <img className="maintenance-screen__logo" src="/cet-nova-final-logo.jpeg" alt="CET NOVA" />
        <header className="maintenance-screen__header">
          <h1>We're Improving Your Experience</h1>
          <h2>We'll Be Back Soon</h2>
          {message.trim() && <p className="maintenance-screen__announcement">{message}</p>}
        </header>
        <div className="maintenance-screen__illustrations" aria-hidden="true">
          <div className="maintenance-screen__illustration maintenance-screen__illustration--scene">
            <Lottie src={maintenanceScene} loop autoplay />
          </div>
          <div className="maintenance-screen__illustration maintenance-screen__illustration--animation">
            <Lottie src={maintenanceAnimation} loop autoplay />
          </div>
        </div>
      </section>
    </main>
  )
}
