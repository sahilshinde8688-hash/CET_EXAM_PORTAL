import { useEffect, useState } from 'react'
import { Lottie } from 'lottie-react'
import '../maintenanceScreen.css'

const maintenanceAnimationUrl = new URL('../assets/maintenance-animation.json', import.meta.url).href
const maintenanceBackgroundUrl = new URL('../assets/maintenance-background.json', import.meta.url).href

interface MaintenanceAnimationData {
  op: number
  layers: Array<{ op: number }>
  [key: string]: unknown
}

interface MaintenanceScreenProps {
  message: string
}

export default function MaintenanceScreen({ message }: MaintenanceScreenProps) {
  const [maintenanceBackgroundSrc, setMaintenanceBackgroundSrc] = useState('')

  useEffect(() => {
    let active = true
    let objectUrl: string | null = null
    void fetch(maintenanceBackgroundUrl)
      .then(async response => {
        if (!response.ok) throw new Error(`Animation request failed with status ${response.status}`)
        const background = await response.json() as MaintenanceAnimationData
        if (!Array.isArray(background.layers) || background.layers.length === 0) {
          throw new Error('Maintenance background animation has no layers')
        }
        const scene = {
          ...background,
          op: Math.max(...background.layers.map(layer => layer.op)),
        }
        objectUrl = URL.createObjectURL(new Blob([JSON.stringify(scene)], { type: 'application/json' }))
        if (active) setMaintenanceBackgroundSrc(objectUrl)
        else URL.revokeObjectURL(objectUrl)
      })
      .catch(error => {
        console.error('Failed to load maintenance background animation:', error)
      })

    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [])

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
            {maintenanceBackgroundSrc && <Lottie src={maintenanceBackgroundSrc} loop autoplay />}
          </div>
          <div className="maintenance-screen__illustration maintenance-screen__illustration--animation">
            <Lottie src={maintenanceAnimationUrl} loop autoplay />
          </div>
        </div>
      </section>
    </main>
  )
}
