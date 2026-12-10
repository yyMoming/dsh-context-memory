import { join } from 'node:path';
import { homedir } from 'node:os';
import type { MemoryService } from './service.js';
import { InsightService, type Analyze } from './insights.js';
import { BotmuxConnector } from './botmux.js';
import { AgentService } from './agents.js';
import { KnowledgeService } from './knowledge.js';
import { SessionImporter } from './session-import.js';
import { DocumentImporter } from './documents.js';
import { ReminderService } from './reminders.js';
import { LarkUserGroups, type UserGroupOptions } from './lark-user-groups.js';
import { InsightStatisticsService } from './statistics.js';
import { BotMemoryReader, type BotReadAccess, type ScheduledReadAccess } from './bot-memory.js';
import { TaskService } from './tasks.js';
import { BotTasks } from './bot-tasks.js';

export class MemoryRuntime {
  readonly insights: InsightService;
  readonly botmux: BotmuxConnector;
  readonly agents: AgentService;
  knowledge: KnowledgeService;
  readonly sessions: SessionImporter;
  readonly documents: DocumentImporter;
  reminders: ReminderService;
  readonly userGroups: LarkUserGroups;
  readonly statistics: InsightStatisticsService;
  readonly botMemory: BotMemoryReader;
  tasks: TaskService;
  readonly botTasks: BotTasks;
  private nextTaskReview = 0;
  readonly insightRunning = new Set<string>();
  readonly insightErrors = new Map<string, string>();
  bridgeOnline = false;
  bridgeError: string | null = null;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly controller = new AbortController();
  private refreshing = false;
  constructor(readonly memory: MemoryService, analyze?: Analyze,
    executable = join(homedir(), '.botmux/bin/botmux'), socketPath?: string, userGroups?: UserGroupOptions, readAccess: BotReadAccess[] = [], taskAccess: BotReadAccess[] = [], scheduledAccess: ScheduledReadAccess[] = []) {
    this.insights = new InsightService(memory, analyze);
    this.botmux = new BotmuxConnector(memory, executable, socketPath);
    this.knowledge = new KnowledgeService(memory);
    this.botMemory = new BotMemoryReader(() => this.knowledge, readAccess, scheduledAccess);
    this.tasks = new TaskService(memory);
    this.botTasks = new BotTasks(() => this.tasks, readAccess, taskAccess, scheduledAccess);
    this.agents = new AgentService(this.botmux, join(homedir(), '.dsh/context-memory/tasks'), undefined, undefined,
      (projectId, appId, task) => this.knowledge.contextAcross(this.botMemory.agentProjects(appId, projectId), task, 10000, this.controller.signal));
    this.sessions = new SessionImporter(memory);
    this.documents = new DocumentImporter(memory);
    this.reminders = new ReminderService(this.knowledge);
    this.userGroups = new LarkUserGroups(memory, userGroups);
    this.statistics = new InsightStatisticsService(memory);
  }
  reviewTasks(): void {
    if (Date.now() < this.nextTaskReview) return;
    this.nextTaskReview = Date.now() + 60000;
    for (const project of this.memory.store.projects()) this.track(this.tasks.reconcile(project.id, this.controller.signal).catch(() => undefined));
  }
  syncUserGroups(): Promise<void> {
    const work = this.userGroups.syncBatch(20, this.controller.signal);
    this.track(work); return work;
  }
  startInsight(projectId: string): void {
    this.memory.store.project(projectId);
    if (this.insightRunning.has(projectId)) return;
    this.insightRunning.add(projectId); this.insightErrors.delete(projectId);
    this.track(this.insights.generate(projectId, this.controller.signal).catch(() => {
      this.insightErrors.set(projectId, '洞察生成失败，资料已保留。请核对模型配置或稍后重试。');
    }).finally(() => this.insightRunning.delete(projectId)));
  }
  refresh(): void {
    if (this.refreshing) return;
    this.refreshing = true;
    this.track(this.botmux.refresh().finally(() => { this.refreshing = false; }));
  }
  private track(work: Promise<unknown>) { this.pending.add(work); void work.finally(() => this.pending.delete(work)); }
  async close() { this.controller.abort(); await Promise.allSettled([...this.pending]); await this.agents.drain(); }
}
