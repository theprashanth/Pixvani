import type { ReactNode } from 'react'
import { Header } from '../components/Header'
import { Button, Card, EmptyState } from '../components/ui'
import { useApp } from '../stores/app'

/** Honest "not built yet" screen for modules scheduled in later phases. No simulated data. */
export function Placeholder({ title, subtitle, icon, heading, body, phase }: { title: string; subtitle: string; icon: ReactNode; heading: string; body: ReactNode; phase: string }) {
  const { navigate, projects } = useApp()
  return (
    <div className="animate-page">
      <Header title={title} subtitle={subtitle} />
      <Card className="p-6">
        <EmptyState icon={icon} title={heading} body={<>{body}<br /><span className="inline-block mt-2 text-[12px] px-2 py-0.5 rounded-full bg-primary-soft text-primary">{phase}</span></>}
          action={projects.length === 0 ? <Button onClick={() => navigate('new-project')}>Create First Project</Button> : <Button variant="secondary" onClick={() => navigate('projects')}>View Projects</Button>} />
      </Card>
    </div>
  )
}
