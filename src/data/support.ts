import type { SupportTier } from '../types/workflow.ts';

export type TicketStatus = 'open' | 'resolved';

export interface TicketMessage {
  id: string;
  author: string;
  fromSupport: boolean;
  text: string;
  createdAt: string;
}

export interface SupportTicketSummary {
  id: string;
  ownerId: string;
  requester: string;
  subject: string;
  status: TicketStatus;
  priority: Exclude<SupportTier, 'none'>;
  isNew?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupportTicket extends SupportTicketSummary {
  messages: TicketMessage[];
}

export const SUPPORT_TIER_LABELS: Record<SupportTier, string> = {
  none: 'Ticket support excluded',
  standard: 'Standard ticket support',
  priority: 'Priority ticket support',
};
