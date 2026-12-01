import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { KnowledgeService } from './knowledge.js';
import { localDate } from './types.js';
import { validateDreamTime } from './scheduler.js';

const execute = promisify(execFile);
async function notify(body: string) {
  if (process.platform !== 'darwin') throw new Error('当前仅支持 macOS 本地通知');
  await execute('osascript', ['-e', 'on run argv\ndisplay notification (item 1 of argv) with title "记忆助手"\nend run', '--', body], { timeout: 10000 });
}

export class ReminderService {
  constructor(readonly knowledge: KnowledgeService, readonly send = notify) {}
  configure(projectId: string, enabled: boolean, time = '09:00') {
    validateDreamTime(time);
    const store = this.knowledge.memory.store; store.project(projectId);
    store.db.prepare('INSERT OR REPLACE INTO memory_reminder_settings VALUES(?,?,?)').run(projectId, Number(enabled), time);
  }
  async tick(now = new Date()) {
    const store = this.knowledge.memory.store;
    const timezone = this.knowledge.memory.timezone;
    const localTime = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
    for (const setting of store.db.prepare('SELECT * FROM memory_reminder_settings WHERE enabled=1').all()) {
      const projectId = String(setting.projectId);
      const brief = this.knowledge.brief(projectId, now);
      if (localTime >= String(setting.time)) {
        const project = store.project(projectId);
        const id = `daily:${projectId}:${localDate(now, timezone)}`;
        store.db.prepare('INSERT OR IGNORE INTO memory_notifications VALUES(?,?,NULL,?,?,?,NULL)')
          .run(id, projectId, 'daily', `${project.name}：${brief.candidates} 条记忆待确认，${brief.notifications.length} 条未读提醒。打开记忆中心查看来源与待办。`, now.toISOString());
      }
      const pending = store.db.prepare(`SELECT n.id,n.body FROM memory_notifications n WHERE n.projectId=? AND n.acknowledgedAt IS NULL
        AND NOT EXISTS(SELECT 1 FROM memory_notification_deliveries d WHERE d.notificationId=n.id) ORDER BY n.createdAt LIMIT 5`).all(projectId);
      for (const item of pending) {
        // Persist before side effect. An interrupted attempt remains explicit instead of being blindly resent.
        store.db.prepare('INSERT INTO memory_notification_deliveries VALUES(?,?,?)').run(String(item.id), 'sending', now.toISOString());
        try { await this.send(String(item.body)); store.db.prepare("UPDATE memory_notification_deliveries SET state='delivered' WHERE notificationId=?").run(String(item.id)); }
        catch { store.db.prepare("UPDATE memory_notification_deliveries SET state='failed' WHERE notificationId=?").run(String(item.id)); }
      }
    }
  }
}
