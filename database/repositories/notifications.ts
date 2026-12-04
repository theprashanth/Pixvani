import type { AppNotification } from '../../shared/types'
import type { Db } from '../connection'

interface Row { id: number; level: string; title: string; body: string | null; read: number; created_at: string }
const map = (r: Row): AppNotification => ({ id: r.id, level: r.level as AppNotification['level'], title: r.title, body: r.body, read: !!r.read, createdAt: r.created_at })

export function addNotification(db: Db, level: AppNotification['level'], title: string, body: string | null = null): AppNotification {
  const res = db.prepare('INSERT INTO notifications (level, title, body) VALUES (?, ?, ?)').run(level, title, body)
  return map(db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(res.lastInsertRowid)) as unknown as Row)
}

export function listNotifications(db: Db, limit = 50): AppNotification[] {
  return (db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT ?').all(limit) as unknown as Row[]).map(map)
}

export function markAllNotificationsRead(db: Db): void {
  db.prepare('UPDATE notifications SET read = 1 WHERE read = 0').run()
}
