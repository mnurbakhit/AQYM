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
        bg: 'bg-[#2563EB]/12 dark:bg-[#3B82F6]/18',
        text: 'text-[#2563EB] dark:text-[#60A5FA]',
        border: 'border-[#2563EB]/30 dark:border-[#3B82F6]/35',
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
    case 'bluesky':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}>
          <path d="M12 10.5C10.1 6.7 5.5 3.6 3.5 5.1c-1.8 1.3-.9 6.6.4 8.4 1.3 1.8 4.4 2.1 6.5 1.1-2.5.9-4.5 3.1-2.6 5.1 1.7 1.7 3.8-.3 4.2-2.7.4 2.4 2.5 4.4 4.2 2.7 1.9-2-.1-4.2-2.6-5.1 2.1 1 5.2.7 6.5-1.1 1.3-1.8 2.2-7.1.4-8.4-2-1.5-6.6 1.6-8.5 5.4Z" />
        </svg>
      );
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}>
          <rect x="2.5" y="5.5" width="19" height="13" rx="3.5" />
          <polygon points="10,9.5 15.5,12 10,14.5" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}>
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.2" cy="6.8" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}>
          <rect x="3" y="3" width="18" height="18" rx="4" />
          <path d="M15 8h-1.8A2.2 2.2 0 0 0 11 10.2V21" />
          <path d="M9 13.5h5.5" />
        </svg>
      );
    case 'threads':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}>
          <path d="M19 12a7 7 0 1 0-2.6 5.4" />
          <path d="M15.5 12c0-2.3-1.4-3.7-3.4-3.7-1.9 0-3.3 1.3-3.3 3.2 0 1.8 1.3 3 3.1 3 1.6 0 2.7-.9 3.1-2.5.4-1.7.2-4-1.3-5.2" />
        </svg>
      );
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}>
          <path d="M14 4v10.5a3.5 3.5 0 1 1-3.5-3.5c.4 0 .8.06 1.15.18" />
          <path d="M14 4c.8 2.4 2.7 4 5 4.3" />
        </svg>
      );
    case 'linkedin':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}>
          <rect x="3" y="3" width="18" height="18" rx="3.5" />
          <path d="M8 10.5V16" />
          <circle cx="8" cy="7.5" r="0.9" fill="currentColor" stroke="none" />
          <path d="M11.5 16v-3.2a2.3 2.3 0 0 1 4.5 0V16" />
        </svg>
      );
    case 'x_twitter':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}>
          <path d="M4 4l16 16" />
          <path d="M20 4L4 20" />
        </svg>
      );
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
