import { Archive, ArchiveRestore, Download, Eye, FolderInput, FolderOpen, FolderOutput, MoreHorizontal, Pencil, Play, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { Project } from '@shared/types'
import { useApp } from '../stores/app'
import { canStart, isRunning, startLabel } from '../lib/progress'
import { api, call } from '../services/api'
import { Button, ConfirmDialog, Menu, Modal, inputCls, type MenuItem } from './ui'

/** The project "…" menu. Actions whose pipeline stage is not built yet are visibly disabled with the reason. */
export function ProjectActionsMenu({ project, onChanged }: { project: Project; onChanged?: () => void }) {
  const { navigate, toast, refreshProjects, progress } = useApp()
  const [renaming, setRenaming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [name, setName] = useState(project.name)

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) toast('success', ok); await refreshProjects(); onChanged?.() } catch (e) { toast('error', (e as Error).message) }
  }
  const px = api()
  const reviewable = project.status === 'in_review' || project.status === 'ready_to_export' || project.status === 'completed'

  const items: MenuItem[] = [
    { label: 'Open Project', icon: <Eye />, onSelect: () => navigate('projects', { projectId: project.id }) },
    canStart(project.status)
      ? { label: startLabel(project.status), icon: <Play />, disabled: isRunning(progress), hint: 'Another project is processing',
          onSelect: () => void run(() => call(px.projects.get(project.id)).then(() => call(px.processing.start(project.id)))).then(() => navigate('processing', { projectId: project.id })) }
      : { label: 'View Processing', icon: <Play />, onSelect: () => navigate('processing', { projectId: project.id }) },
    { label: 'Review Selections', icon: <FolderInput />, onSelect: () => navigate('selections', { projectId: project.id }), disabled: !reviewable, hint: 'Not analysed yet' },
    { label: 'Export Photos', icon: <Download />, onSelect: () => {}, disabled: true, hint: 'Phase 8' },
    { label: 'Rename Project', icon: <Pencil />, onSelect: () => { setName(project.name); setRenaming(true) } },
    { label: 'Open Source Folder', icon: <FolderOpen />, onSelect: () => void run(() => call(px.projects.openSourceFolder(project.id))) },
    { label: 'Open Destination Folder', icon: <FolderOutput />, onSelect: () => void run(() => call(px.projects.openDestinationFolder(project.id))) },
    project.archived
      ? { label: 'Unarchive Project', icon: <ArchiveRestore />, onSelect: () => void run(() => call(px.projects.setArchived(project.id, false)), 'Project restored') }
      : { label: 'Archive Project', icon: <Archive />, onSelect: () => void run(() => call(px.projects.setArchived(project.id, true)), 'Project archived') },
    { label: 'Remove Project', icon: <Trash2 />, danger: true, onSelect: () => setRemoving(true) }
  ]

  return (
    <>
      <Menu items={items} trigger={(toggle) => (
        <button onClick={(e) => { e.stopPropagation(); toggle() }} aria-label={`Actions for ${project.name}`} className="p-2 rounded-lg text-fg-2 hover:bg-primary-soft hover:text-primary">
          <MoreHorizontal className="size-5" />
        </button>
      )} />
      <Modal open={renaming} onClose={() => setRenaming(false)} title="Rename project" width={440} footer={<>
        <Button variant="secondary" onClick={() => setRenaming(false)}>Cancel</Button>
        <Button disabled={!name.trim()} onClick={() => void run(() => call(px.projects.rename(project.id, name)), 'Project renamed').then(() => setRenaming(false))}>Save</Button>
      </>}>
        <input autoFocus aria-label="Project name" className={inputCls} value={name} maxLength={120} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void run(() => call(px.projects.rename(project.id, name)), 'Project renamed').then(() => setRenaming(false)) }} />
      </Modal>
      <ConfirmDialog open={removing} onClose={() => setRemoving(false)} danger confirmLabel="Remove Project" title={`Remove “${project.name}”?`}
        body={<p className="text-[14px]">This removes the project and its analysis data from Pixvani only. <strong className="text-fg">Your original photographs and any exported files stay exactly where they are.</strong></p>}
        onConfirm={() => run(() => call(px.projects.remove(project.id)))} />
    </>
  )
}
