import { ArrowRight, Calendar, FolderPlus, ImageIcon, Images } from 'lucide-react'
import { useApp } from '../../stores/app'
import { formatCount, formatDate } from '../../lib/format'
import { Button, Card, EmptyState, SectionTitle, StatusBadge } from '../ui'
import { ProjectActionsMenu } from '../ProjectActions'
import { rowKeys } from '../../lib/a11y'
import { projectHome, thumbUrl } from '../../lib/progress'

export function RecentProjects() {
  const { projects, navigate } = useApp()
  const recent = projects.slice(0, 4)
  return (
    <Card className="p-5 flex flex-col">
      <SectionTitle action={projects.length > 0 && (
        <button onClick={() => navigate('projects')} className="text-primary text-[14px] font-medium flex items-center gap-1.5 hover:underline">View All <ArrowRight className="size-4" /></button>
      )}>Recent Projects</SectionTitle>
      {recent.length === 0 ? (
        <EmptyState icon={<FolderPlus />} title="No projects yet"
          body="Connect your SSD or select a folder to begin finding your best photographs."
          action={<Button onClick={() => navigate('new-project')}>Create First Project</Button>} />
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {recent.map((p) => (
            <li key={p.id} className="flex items-center gap-4 py-3 cursor-pointer hover:bg-bg/60 rounded-lg -mx-2 px-2 outline-none focus-visible:ring-2 focus-visible:ring-primary"
              onClick={() => navigate(projectHome(p.status), { projectId: p.id })} {...rowKeys(() => navigate(projectHome(p.status), { projectId: p.id }))} aria-label={`Open ${p.name}`}>
              <div className="w-[100px] h-[58px] rounded-thumb bg-primary-soft text-primary/60 flex items-center justify-center shrink-0 overflow-hidden">
                {p.coverImageId ? <img src={thumbUrl(p.id, p.coverImageId)} alt="" className="size-full object-cover" /> : <ImageIcon className="size-6" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[16px] font-semibold text-fg truncate">{p.name} <span className="text-fg-2 font-normal">– {p.eventType}</span></div>
                <div className="flex items-center gap-5 text-[13px] text-fg-2 mt-1">
                  <span className="flex items-center gap-1.5"><Calendar className="size-4" />{formatDate(p.eventDate ?? p.createdAt)}</span>
                  <span className="flex items-center gap-1.5"><Images className="size-4" />{formatCount(p.totalPhotos)} photos</span>
                  {p.selectedPhotos > 0 && <span>{formatCount(p.selectedPhotos)} selected</span>}
                </div>
              </div>
              <StatusBadge status={p.status} />
              <div onClick={(e) => e.stopPropagation()}><ProjectActionsMenu project={p} /></div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
