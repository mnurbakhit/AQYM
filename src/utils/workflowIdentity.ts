import type { Workflow } from '../types/workflow.ts';

type WorkflowSource = Pick<Workflow, 'name' | 'description' | 'flowType' | 'nodes' | 'edges' | 'groups'> & { id?: string };
type Owner = { id: string; name: string; email: string };

/** Workflow IDs are global; node and edge IDs are scoped to the workflow. */
export function instantiateWorkflow(source: WorkflowSource, owner: Owner, id = 'wf_' + crypto.randomUUID(), preserveWorkspaceLinks = false): Workflow {
  const now = new Date().toISOString();
  const copy = structuredClone(source);
  return {
    id, name: copy.name, description: copy.description, flowType: copy.flowType || 'standard',
    active: false, createdAt: now, updatedAt: now,
    createdByUserId: owner.id, createdByName: owner.name, createdByEmail: owner.email,
    groups: copy.groups || [], edges: copy.edges,
    nodes: copy.nodes.map(node => {
      const parameters = { ...node.parameters };
      if (node.type === 'webhook') {
        parameters.hookId = 'hook-' + id + '-' + node.id;
        delete parameters.webhookSecret;
        delete parameters.hookSecret;
        delete parameters.paymentWebhookSecret;
      }
      if (!preserveWorkspaceLinks) {
        if ('credentialId' in parameters) parameters.credentialId = '';
        if ('connectionId' in parameters) parameters.connectionId = '';
        if (node.type === 'sub_workflow') parameters.targetWorkflowId = '';
      } else if (node.type === 'sub_workflow' && parameters.targetWorkflowId === source.id) {
        parameters.targetWorkflowId = '';
      }
      return { ...node, parameters };
    }),
  };
}
