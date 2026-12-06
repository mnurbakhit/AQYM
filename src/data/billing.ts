import type { UsagePlanDefinition } from '../types/workflow';

export type Gateway = 'stripe' | 'paypal';
export type PaymentMode = 'test' | 'live';
export const GATEWAY_NAMES: Record<Gateway, string> = { stripe: 'Stripe', paypal: 'PayPal' };
export const ACCESS_DAYS = 30;

export interface BillingSettings {
  siteOrigin: string;
  stripe: { enabled: boolean; mode: PaymentMode };
  paypal: { enabled: boolean; mode: PaymentMode };
}

export interface GatewayStatus {
  gateway: Gateway;
  enabled: boolean;
  mode: PaymentMode;
  ready: boolean;
  credentialsReady: boolean;
  webhookReady: boolean;
}

export interface BillingOrder {
  id: string;
  userId: string;
  gateway: Gateway;
  mode: PaymentMode;
  plan: UsagePlanDefinition;
  amountCents: number;
  origin: string;
  createdAt: string;
  providerId?: string;
  checkoutUrl?: string;
  paymentId?: string;
  accessStartsAt?: string;
  accessExpiresAt?: string;
  paidAt?: string;
}

export interface BillingReceipt {
  id: string;
  gateway: Gateway;
  planName: string;
  amountCents: number;
  createdAt: string;
  paidAt?: string;
  accessStartsAt?: string;
  accessExpiresAt?: string;
}

export interface BillingOffers {
  plans: UsagePlanDefinition[];
  gateways: Pick<GatewayStatus, 'gateway' | 'mode'>[];
}
