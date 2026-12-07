import { checkoutNodeGateway, paymentTriggerMode, standaloneNodeGateway } from '../data/billing';
import { NODE_CATALOG_MAP } from '../data/nodeCatalog';
import {
  AiFixResult,
  NodeExecutionResult,
  NodeTypeId,
  Workflow,
  WorkflowIssue,
  WorkflowNode,
} from '../types/workflow';

export function validateWorkflowIssues(
  workflow: Workflow,
  allWorkflows: Workflow[] = [],
  nodeResults: Record<string, NodeExecutionResult> = {}
): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  const activeNodes = workflow.nodes.filter((n) => n.type !== 'sticky_note');

  if (activeNodes.length === 0) {
    issues.push({
      id: 'issue_empty_workflow',
      severity: 'error',
      source: 'validation',
      message: 'Workflow has no executable nodes yet. Add at least one trigger and action node.',
    });
    return issues;
  }

  const triggers = activeNodes.filter((n) => NODE_CATALOG_MAP[n.type]?.isTrigger && !n.disabled);
  if (triggers.length === 0) {
    issues.push({
      id: 'issue_no_trigger',
      severity: 'error',
      source: 'validation',
      message: 'Missing an active trigger node.',
    });
  }

  for (const node of activeNodes) {
    if (node.disabled) continue;
    const def = NODE_CATALOG_MAP[node.type];
    const params = node.parameters || {};
    const runtimeRes = nodeResults[node.id];

    if (runtimeRes?.status === 'error') {
      issues.push({
        id: `runtime_${node.id}`,
        severity: 'error',
        source: 'runtime',
        nodeId: node.id,
        nodeName: node.name,
        message: runtimeRes.error || 'Execution failed on last test run.',
      });
    }

    if (def && !def.isTrigger) {
      const hasIncoming = workflow.edges.some((e) => e.target === node.id);
      if (!hasIncoming) {
        issues.push({
          id: `unconnected_${node.id}`,
          severity: 'warning',
          source: 'validation',
          nodeId: node.id,
          nodeName: node.name,
          message: `"${node.name}" has no incoming connection and will not run.`,
        });
      }
    }

    if (node.type === 'payment_checkout' || checkoutNodeGateway(node.type)) {
      const message = !String(params.planId || '').trim() || (node.type === 'payment_checkout' && !params.gateway)
        ? 'Payment Checkout requires a paid plan ID and payment gateway.'
        : triggers.some((trigger) => trigger.type === 'schedule' || trigger.type === 'webhook' || paymentTriggerMode(trigger.type))
          ? 'Run Payment Checkout manually in a workflow with a Manual Trigger.'
          : '';
      if (message) issues.push({
        id: `payment_checkout_${node.id}`,
        severity: 'error',
        source: 'validation',
        nodeId: node.id,
        nodeName: node.name,
        message,
      });
    }

    const standalone = standaloneNodeGateway(node.type);
    if (standalone || node.type === 'verify_payment') {
      const message = standalone && ['amount', 'description', 'reference'].some((field) => !String(params[field] ?? '').trim())
        ? 'Standalone payments require an amount, description, and unique reference.'
        : triggers.some((trigger) => trigger.type === 'schedule' || trigger.type === 'webhook' || paymentTriggerMode(trigger.type))
          ? `Run ${node.name} manually in a workflow with a Manual Trigger.`
          : '';
      if (message) issues.push({ id: `standalone_${node.id}`, severity: 'error', source: 'validation', nodeId: node.id, nodeName: node.name, message });
    }

    if ((node.type === 'payment_status' || node.type === 'verify_payment') && !String(params.orderId || '').trim()) {
      issues.push({
        id: `payment_status_${node.id}`,
        severity: 'error',
        source: 'validation',
        nodeId: node.id,
        nodeName: node.name,
        message: 'Payment Status requires a checkout order ID.',
      });
    }

    if (node.type === 'http_request') {
      const url = String(params.url || '').trim();
      if (!url) {
        issues.push({
          id: `http_url_${node.id}`,
          severity: 'error',
          source: 'validation',
          nodeId: node.id,
          nodeName: node.name,
          message: `"${node.name}" is missing a target URL.`,
        });
      } else if (!url.includes('{{') && !/^https?:\/\//i.test(url)) {
        issues.push({
          id: `http_proto_${node.id}`,
          severity: 'error',
          source: 'validation',
          nodeId: node.id,
          nodeName: node.name,
          message: `"${node.name}" URL must start with http:// or https://.`,
        });
      }
    }

    if (node.type === 'webhook') {
      const hookId = String(params.hookId || '').trim();
      if (!hookId) {
        issues.push({
          id: `webhook_id_${node.id}`,
          severity: 'error',
          source: 'validation',
          nodeId: node.id,
          nodeName: node.name,
          message: `"${node.name}" needs a webhook path ID.`,
        });
      }
    }

    if (node.type === 'code') {
      const jsCode = String(params.jsCode || '').trim();
      if (!jsCode) {
        issues.push({
          id: `code_empty_${node.id}`,
          severity: 'error',
          source: 'validation',
          nodeId: node.id,
          nodeName: node.name,
          message: `"${node.name}" has empty JavaScript code.`,
        });
      } else {
        try {
          // Validate syntax cleanly without executing
          new Function('items', '$input', '$json', jsCode);
        } catch (err) {
          issues.push({
            id: `code_syntax_${node.id}`,
            severity: 'error',
            source: 'validation',
            nodeId: node.id,
            nodeName: node.name,
            message: `JavaScript syntax error in "${node.name}": ${
              err instanceof Error ? err.message : 'Invalid syntax'
            }`,
          });
        }
      }
    }

    if (node.type === 'ai_text' && !String(params.prompt || '').trim()) {
      issues.push({
        id: `ai_prompt_${node.id}`,
        severity: 'error',
        source: 'validation',
        nodeId: node.id,
        nodeName: node.name,
        message: `"${node.name}" requires a prompt.`,
      });
    }

    if (node.type === 'sub_workflow') {
      const targetId = String(params.targetWorkflowId || '').trim();
      if (!targetId) {
        issues.push({
          id: `subwf_missing_${node.id}`,
          severity: 'error',
          source: 'validation',
          nodeId: node.id,
          nodeName: node.name,
          message: `"${node.name}" does not have a target workflow selected.`,
        });
      } else if (targetId === workflow.id) {
        issues.push({
          id: `subwf_self_${node.id}`,
          severity: 'error',
          source: 'validation',
          nodeId: node.id,
          nodeName: node.name,
          message: `"${node.name}" cannot call itself recursively.`,
        });
      } else if (allWorkflows.length > 0 && !allWorkflows.some((w) => w.id === targetId)) {
        issues.push({
          id: `subwf_notfound_${node.id}`,
          severity: 'error',
          source: 'validation',
          nodeId: node.id,
          nodeName: node.name,
          message: `"${node.name}" references a workflow that no longer exists.`,
        });
      }
    }

    if (node.type === 'slack_webhook' || node.type === 'discord') {
      if (!String(params.webhookUrl || '').trim() && !String(params.credentialId || '').trim()) {
        issues.push({
          id: `hook_url_${node.id}`,
          severity: 'warning',
          source: 'validation',
          nodeId: node.id,
          nodeName: node.name,
          message: `"${node.name}" has no webhook URL configured.`,
        });
      }
    }
  }

  return issues;
}

export function applyAiFixToWorkflow(workflow: Workflow, fix: AiFixResult): Workflow {
  let nextNodes = workflow.nodes.map((node) => {
    const patch = fix.nodeFixes.find((f) => f.nodeId === node.id);
    if (!patch) return node;
    return {
      ...node,
      ...(patch.newName ? { name: patch.newName } : {}),
      ...(typeof patch.disabled === 'boolean' ? { disabled: patch.disabled } : {}),
      parameters: {
        ...node.parameters,
        ...patch.parametersPatch,
      },
    };
  });

  let nextEdges = [...workflow.edges];

  if (
    fix.addTriggerType &&
    ['manual_trigger', 'webhook', 'schedule'].includes(fix.addTriggerType)
  ) {
    const trigType = fix.addTriggerType as NodeTypeId;
    const def = NODE_CATALOG_MAP[trigType];
    if (def) {
      const trigId = `node_trig_${Date.now()}`;
      const existingNonNotes = nextNodes.filter((n) => n.type !== 'sticky_note');
      const minX =
        existingNonNotes.length > 0
          ? Math.min(...existingNonNotes.map((n) => n.position.x))
          : 400;
      const avgY =
        existingNonNotes.length > 0
          ? existingNonNotes[0].position.y
          : 220;

      const trigNode: WorkflowNode = {
        id: trigId,
        type: trigType,
        name: def.name,
        position: { x: minX - 280, y: avgY },
        parameters: JSON.parse(JSON.stringify(def.defaultParams)),
      };
      nextNodes = [trigNode, ...nextNodes];

      const firstOrphan = existingNonNotes.find(
        (n) => !nextEdges.some((e) => e.target === n.id)
      );
      if (firstOrphan && def.outputs[0]) {
        nextEdges.push({
          id: `edge_${Date.now()}_trig`,
          source: trigId,
          sourceHandle: def.outputs[0].id,
          target: firstOrphan.id,
          targetHandle: NODE_CATALOG_MAP[firstOrphan.type]?.inputs[0]?.id || 'main',
        });
      }
    }
  }

  if (
    fix.connectEdge?.sourceId &&
    fix.connectEdge?.targetId &&
    nextNodes.some((n) => n.id === fix.connectEdge?.sourceId) &&
    nextNodes.some((n) => n.id === fix.connectEdge?.targetId)
  ) {
    const src = fix.connectEdge.sourceId;
    const tgt = fix.connectEdge.targetId;
    const srcH = fix.connectEdge.sourceHandle || 'main';
    const tgtH = fix.connectEdge.targetHandle || 'main';
    const exists = nextEdges.some(
      (e) =>
        e.source === src &&
        e.target === tgt &&
        e.sourceHandle === srcH &&
        e.targetHandle === tgtH
    );
    if (!exists && src !== tgt) {
      nextEdges.push({
        id: `edge_${Date.now()}_fix`,
        source: src,
        sourceHandle: srcH,
        target: tgt,
        targetHandle: tgtH,
      });
    }
  }

  return {
    ...workflow,
    nodes: nextNodes,
    edges: nextEdges,
  };
}
