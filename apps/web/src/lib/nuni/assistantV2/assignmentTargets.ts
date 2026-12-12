import { parseAssistantAssignmentTarget, type AssistantAssignmentTargetRead } from '@campus/shared/src/assistantAssignmentTargets';
import type { Adapter, Binding } from './contracts';

/** Fixed-school student sources only; selections are re-read again at preview. */
export async function readAssignmentSubmissionTargets(adapter: Adapter, binding: Binding,
  signal: AbortSignal): Promise<AssistantAssignmentTargetRead> {
  signal.throwIfAborted();
  const catalog = await adapter.courses({ purpose: 'coursework' });
  const read: AssistantAssignmentTargetRead = { version: 1, schoolId: binding.schoolId,
    accountId: binding.account, targets: [], partial: catalog.partial };
  for (const course of catalog.courses) {
    signal.throwIfAborted();
    try {
      const tasks = await adapter.work(course.id);
      for (const task of tasks) {
        if (task.kind !== 'assignment' || task.submitted || task.state !== 'open') continue;
        if (task.courseId !== course.id) { read.partial = true; continue; }
        try {
          const target = parseAssistantAssignmentTarget({ workspaceId: course.id, assignmentId: task.id,
            courseTitle: course.title, assignmentTitle: task.title,
            dueAt: task.dueAt ? new Date(task.dueAt).toISOString() : null });
          if (read.targets.some(t => t.workspaceId === target.workspaceId && t.assignmentId === target.assignmentId))
            read.partial = true;
          else if (read.targets.length < 20) read.targets.push(target);
          else read.partial = true;
        } catch { read.partial = true; }
      }
    } catch (error) {
      signal.throwIfAborted();
      if ((error as { status?: number })?.status === 401 || (error as { status?: number })?.status === 403) throw error;
      read.partial = true;
    }
  }
  signal.throwIfAborted();
  return read;
}
