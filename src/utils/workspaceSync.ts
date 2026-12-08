import type { Workflow } from '../types/workflow.ts';

function content(w: Workflow): string {
  return JSON.stringify([w.name, w.description, w.flowType, w.active, w.publishedVersion, w.publishedAt, w.groups || [], w.nodes, w.edges]);
}

/** One tracker per authenticated session. Never adopt versions for unsent records. */
export function createWorkflowSyncTracker(initial: Workflow[] = []) {
  const committed = new Map(initial.map(w => [w.id, { version: w.version, content: content(w) }]));
  const removed = new Set<string>();
  return {
    prepare(workflows: Workflow[]): Workflow[] {
      return workflows.filter(w => !removed.has(w.id) && committed.get(w.id)?.content !== content(w)).map(w => {
        const known = committed.get(w.id);
        return { ...w, version: known ? known.version : w.version };
      });
    },
    acknowledge(sent: Workflow[], returned: Workflow[]): Map<string, number> {
      const byId = new Map(returned.map(w => [w.id, w]));
      const versions = new Map<string, number>();
      for (const w of sent) {
        const saved = byId.get(w.id);
        if (!saved || saved.version !== (w.version ?? 0) + 1 || saved.active !== w.active) {
          throw new Error('Workspace save could not be confirmed. Reload before retrying.');
        }
        versions.set(w.id, saved.version);
      }
      for (const w of sent) committed.set(w.id, { version: versions.get(w.id), content: content(w) });
      return versions;
    },
    remove(id: string) { removed.add(id); },
    undoRemove(id: string) { removed.delete(id); },
  };
}
