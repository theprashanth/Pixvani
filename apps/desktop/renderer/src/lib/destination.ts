import type { Project } from '@shared/types'
import { api, call } from '../services/api'

/**
 * Asks for a new destination folder for a project and saves it (checked in the main process: it must exist, be
 * writable and be separate from the sources). Resolves to the updated project, or null when the user cancelled.
 */
export async function changeDestination(project: Project): Promise<Project | null> {
  const picked = await call(api().fs.pickFolder({ title: `Where should exports of “${project.name}” go?`, createDirectory: true, defaultPath: project.destinationPath }))
  if (!picked || picked === project.destinationPath) return null
  return call(api().projects.setDestination(project.id, picked))
}
