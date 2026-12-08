import React from 'react';
import {
  Bell,
  Bot,
  Braces,
  CheckSquare,
  Clock,
  Code2,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Filter,
  GitBranch,
  GitFork,
  GitMerge,
  Globe,
  Hash,
  Hourglass,
  Layers,
  LayoutGrid,
  LifeBuoy,
  ListTodo,
  Mail,
  MessageCircle,
  MessageSquare,
  MousePointerClick,
  PenLine,
  Repeat,
  Send,
  ShieldAlert,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Split,
  StickyNote,
  Table2,
  Users,
  Waypoints,
  Webhook,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import { NodeCategory, NodeTypeId } from '../types/workflow';

export function getCategoryAccent(category: NodeCategory): {
  bg: string;
  text: string;
  border: string;
} {
  switch (category) {
    case 'trigger':
      return {
        bg: 'bg-[#EA4B2B]/12 dark:bg-[#EA4B2B]/18',
        text: 'text-[#EA4B2B]',
        border: 'border-[#EA4B2B]/30',
      };
    case 'ai':
      return {
        bg: 'bg-violet-500/12 dark:bg-violet-400/15',
        text: 'text-violet-600 dark:text-violet-400',
        border: 'border-violet-500/30',
      };
    case 'integration':
      return {
        bg: 'bg-blue-500/12 dark:bg-blue-400/15',
        text: 'text-blue-600 dark:text-blue-400',
        border: 'border-blue-500/30',
      };
    case 'network':
      return {
        bg: 'bg-sky-500/12 dark:bg-sky-400/15',
        text: 'text-sky-600 dark:text-sky-400',
        border: 'border-sky-500/30',
      };
    case 'transform':
      return {
        bg: 'bg-indigo-500/12 dark:bg-indigo-400/15',
        text: 'text-indigo-600 dark:text-indigo-400',
        border: 'border-indigo-500/30',
      };
    case 'flow':
      return {
        bg: 'bg-emerald-600/12 dark:bg-emerald-400/15',
        text: 'text-emerald-700 dark:text-emerald-400',
        border: 'border-emerald-500/30',
      };
    case 'utility':
    default:
      return {
        bg: 'bg-amber-500/12 dark:bg-amber-400/15',
        text: 'text-amber-600 dark:text-amber-400',
        border: 'border-amber-500/30',
      };
  }
}

export const NodeIcon: React.FC<{
  type: NodeTypeId;
  className?: string;
}> = ({ type, className = 'w-5 h-5' }) => {
  switch (type) {
    case 'manual_trigger':
      return <MousePointerClick className={className} />;
    case 'webhook':
      return <Webhook className={className} />;
    case 'schedule':
      return <Clock className={className} />;
    case 'ai_text':
      return <Sparkles className={className} />;
    case 'ai_classifier':
      return <Bot className={className} />;
    case 'ai_extractor':
      return <Braces className={className} />;
    case 'github':
      return <Code2 className={className} />;
    case 'slack':
      return <Hash className={className} />;
    case 'discord':
      return <MessageSquare className={className} />;
    case 'notion':
      return <FileText className={className} />;
    case 'airtable':
      return <Table2 className={className} />;
    case 'stripe_payment':
    case 'paypal_payment':
    case 'qpay_payment':
    case 'hipay_payment':
    case 'custom_payment':
    case 'stripe_checkout':
    case 'paypal_checkout':
    case 'qpay_checkout':
    case 'hipay_checkout':
    case 'payment_checkout':
    case 'stripe':
      return <CreditCard className={className} />;
    case 'payment_received':
    case 'test_payment_received':
      return <Bell className={className} />;
    case 'verify_payment':
    case 'payment_status':
      return <CheckSquare className={className} />;
    case 'hubspot':
      return <Users className={className} />;
    case 'linear':
      return <CheckSquare className={className} />;
    case 'telegram':
      return <Send className={className} />;
    case 'whatsapp':
      return <MessageCircle className={className} />;
    case 'microsoft_teams':
      return <Users className={className} />;
    case 'sendgrid':
    case 'resend':
      return <Mail className={className} />;
    case 'twilio':
      return <Smartphone className={className} />;
    case 'gitlab':
      return <Code2 className={className} />;
    case 'jira':
    case 'asana':
      return <ListTodo className={className} />;
    case 'trello':
      return <LayoutGrid className={className} />;
    case 'zendesk':
      return <LifeBuoy className={className} />;
    case 'google_sheets':
      return <FileSpreadsheet className={className} />;
    case 'shopify':
      return <ShoppingBag className={className} />;
    case 'http_request':
      return <Globe className={className} />;
    case 'slack_webhook':
      return <Bell className={className} />;
    case 'set_fields':
      return <PenLine className={className} />;
    case 'code':
      return <Code2 className={className} />;
    case 'split_out':
      return <Split className={className} />;
    case 'aggregate':
      return <Layers className={className} />;
    case 'if':
      return <GitBranch className={className} />;
    case 'switch':
      return <Waypoints className={className} />;
    case 'filter':
      return <Filter className={className} />;
    case 'merge':
      return <GitMerge className={className} />;
    case 'wait':
      return <Hourglass className={className} />;
    case 'loop_batches':
      return <Repeat className={className} />;
    case 'parallel_fork':
      return <GitFork className={className} />;
    case 'error_branch':
      return <ShieldAlert className={className} />;
    case 'sub_workflow':
      return <WorkflowIcon className={className} />;
    case 'sticky_note':
      return <StickyNote className={className} />;
    default:
      return <Globe className={className} />;
  }
};
