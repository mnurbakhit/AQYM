import type { PlanLimits, UsagePlanDefinition } from '../types/workflow.ts';
import type { PlanExchangeRate } from './planExchangeRate.ts';
import { convertUsdToMnt } from './planExchangeRate.ts';

export const GATEWAYS = ['stripe', 'paypal', 'qpay', 'hipay'] as const;
export type Gateway = typeof GATEWAYS[number];

export const WORKSPACE_GATEWAYS = ['stripe', 'paypal', 'qpay', 'hipay', 'custom'] as const;
export type WorkspaceGateway = typeof WORKSPACE_GATEWAYS[number];

export type PaymentMode = 'test' | 'live';
export function isLoopbackPaymentHost(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

export function isPublicPaymentOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !isLoopbackPaymentHost(url.hostname);
  } catch {
    return false;
  }
}

export type BillingCurrency = 'USD' | 'MNT';
export type SettlementCurrency = string;
export const GATEWAY_NAMES: Record<Gateway, string> = {
  stripe: 'Stripe',
  paypal: 'PayPal',
  qpay: 'QPay Merchant',
  hipay: 'Hipay',
};
export const WORKSPACE_GATEWAY_NAMES: Record<WorkspaceGateway, string> = {
  ...GATEWAY_NAMES,
  custom: 'Custom Payment Gateway',
};
export const GATEWAY_CURRENCIES: Record<Gateway, BillingCurrency> = {
  stripe: 'USD',
  paypal: 'USD',
  qpay: 'MNT',
  hipay: 'MNT',
};
export const ACCESS_DAYS = 30;
export const BILLING_PERIODS = ['monthly', 'yearly'] as const;
export type BillingPeriod = typeof BILLING_PERIODS[number];
export const BILLING_PERIOD_LABELS = { monthly: 'Monthly', yearly: 'Yearly' } as const;
export const BILLING_ACCESS_DAYS: Record<BillingPeriod, number> = { monthly: ACCESS_DAYS, yearly: 365 };
export const MAX_YEARLY_DISCOUNT = 99;

export function planPrice(
  plan: UsagePlanDefinition,
  period: BillingPeriod,
  currency: BillingCurrency,
  liveMntPerUsd?: number
): number {
  const scale = currency === 'MNT' ? 100 : 1;
  const resolvedMnt =
    plan.priceMnt && plan.priceMnt > 0
      ? plan.priceMnt
      : liveMntPerUsd && plan.monthlyPriceUsd > 0
      ? convertUsdToMnt(plan.monthlyPriceUsd, liveMntPerUsd)
      : 0;
  const monthly = currency === 'MNT' ? resolvedMnt : Math.round(plan.monthlyPriceUsd * 100);
  if (!monthly || period === 'monthly') return monthly * scale;
  if (plan.yearlyEnabled === false) return 0;
  return Math.max(1, Math.round(monthly * 12 * (100 - (plan.yearlyDiscountPercent ?? 0)) / 100)) * scale;
}

export const CHECKOUT_NODE_TYPES = {
  stripe: 'stripe_checkout',
  paypal: 'paypal_checkout',
  qpay: 'qpay_checkout',
  hipay: 'hipay_checkout',
} as const satisfies Record<Gateway, string>;
export type GatewayCheckoutNode = (typeof CHECKOUT_NODE_TYPES)[Gateway];

export const PAYMENT_NODE_TYPES = {
  stripe: 'stripe_payment',
  paypal: 'paypal_payment',
  qpay: 'qpay_payment',
  hipay: 'hipay_payment',
} as const satisfies Record<Gateway, string>;
export type StandalonePaymentNode = (typeof PAYMENT_NODE_TYPES)[Gateway] | 'custom_payment';

export function standaloneNodeGateway(nodeType: string): WorkspaceGateway | undefined {
  if (nodeType === 'custom_payment') return 'custom';
  return GATEWAYS.find((gateway) => PAYMENT_NODE_TYPES[gateway] === nodeType);
}

export function requiresPaymentWebhookSecret(nodes: ReadonlyArray<{ type: string; disabled?: boolean }>): boolean {
  return nodes.some((node) => !node.disabled && (Boolean(standaloneNodeGateway(node.type)) || node.type === 'verify_payment'));
}

export function paymentTriggerMode(nodeType: string): PaymentMode | undefined {
  if (nodeType === 'payment_received') return 'live';
  if (nodeType === 'test_payment_received') return 'test';
  return undefined;
}

export function checkoutNodeGateway(nodeType: string): Gateway | undefined {
  return GATEWAYS.find((gateway) => CHECKOUT_NODE_TYPES[gateway] === nodeType);
}

export interface PaymentCredentialFieldDef {
  key: string;
  label: string;
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
}

export function paymentCredentialFields(gateway: WorkspaceGateway, mode: PaymentMode): PaymentCredentialFieldDef[] {
  const prefix = `${gateway.toUpperCase()}_${mode.toUpperCase()}`;
  if (gateway === 'custom') {
    return [
      {
        key: `${prefix}_ENDPOINT_URL`,
        label: 'Checkout endpoint URL (HTTPS)',
        secret: false,
        placeholder: 'https://payments.example.com/api/checkout',
      },
      {
        key: `${prefix}_VERIFY_URL`,
        label: 'Verify status URL (optional HTTPS)',
        secret: false,
        optional: true,
        placeholder: 'https://payments.example.com/api/verify',
      },
      {
        key: `${prefix}_CURRENCY`,
        label: 'Settlement currency (All countries · ISO 4217)',
        secret: false,
        placeholder: 'USD',
      },
      {
        key: `${prefix}_AUTH_HEADER`,
        label: 'Auth header name (e.g. Authorization or X-API-Key)',
        secret: false,
        placeholder: 'Authorization',
      },
      {
        key: `${prefix}_API_KEY`,
        label: 'API secret / Bearer token',
        secret: true,
        placeholder: 'Live or sandbox token',
      },
    ];
  }
  const fields = {
    stripe: { SECRET_KEY: 'Secret key', WEBHOOK_SECRET: 'Webhook signing secret' },
    paypal: { CLIENT_ID: 'Client ID', CLIENT_SECRET: 'Client secret', WEBHOOK_ID: 'Webhook ID' },
    qpay: { CLIENT_ID: 'Client ID', CLIENT_SECRET: 'Client secret', INVOICE_CODE: 'Invoice code' },
    hipay: { CLIENT_ID: 'Client ID', CLIENT_SECRET: 'Client secret', ...(mode === 'live' ? { ORIGIN: 'Merchant API origin' } : {}) },
  };
  return Object.entries(fields[gateway]).map(([suffix, label]) => ({
    key: `${prefix}_${suffix}`,
    label,
    secret: true,
    optional: suffix.includes('WEBHOOK'),
  }));
}

export interface BillingSettings {
  siteOrigin: string;
  workflows: Record<Gateway, PaymentWorkflow>;
}

export const PAYMENT_MESSAGE_STEPS = ['checkout_notice', 'receipt_message'] as const;
export type PaymentMessageStep = typeof PAYMENT_MESSAGE_STEPS[number];
export const PAYMENT_MESSAGE_MAX_LENGTH = 240;

export interface PaymentWorkflow {
  enabled: boolean;
  standaloneEnabled?: boolean;
  mode: PaymentMode;
  label: string;
  instructions: string;
  displayOrder: number;
  autoCheck: boolean;
  messages?: Partial<Record<PaymentMessageStep, string>>;
}

export interface WorkspacePaymentConnection {
  id: string;
  name: string;
  gateway: WorkspaceGateway;
  mode: PaymentMode;
  configured: Record<string, boolean>;
  webhookUrl?: string;
  customMeta?: {
    currency: SettlementCurrency;
    endpointUrl?: string;
    verifyUrl?: string;
    authHeader?: string;
  };
}

export interface PaymentConnection {
  gateway: Gateway;
  mode: PaymentMode;
  checkoutReady: boolean;
  standaloneReady?: boolean;
  credentialsReady?: boolean;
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
  gateway: WorkspaceGateway;
  mode: PaymentMode;
  plan?: UsagePlanDefinition;
  period?: BillingPeriod;
  description?: string;
  reference?: string;
  pendingPaymentWorkflowIds?: string[];
  amountCents: number;
  currency?: SettlementCurrency;
  callbackToken?: string;
  connectionId?: string;
  qrImage?: string;
  origin: string;
  createdAt: string;
  providerId?: string;
  checkoutUrl?: string;
  paymentId?: string;
  receiptMessage?: string;
  accessStartsAt?: string;
  accessExpiresAt?: string;
  paidAt?: string;
}

export interface BillingReceipt {
  id: string;
  gateway: WorkspaceGateway;
  mode: PaymentMode;
  purpose: 'plan' | 'standalone';
  planName?: string;
  description?: string;
  period?: BillingPeriod;
  reference?: string;
  receiptMessage?: string;
  amountCents: number;
  currency: SettlementCurrency;
  createdAt: string;
  paidAt?: string;
  accessStartsAt?: string;
  accessExpiresAt?: string;
}

export interface LocalPlanPreview {
  plan: UsagePlanDefinition;
  limits: PlanLimits;
  testing: boolean;
}

export interface CheckoutSession {
  id: string;
  url?: string;
  qrImage?: string;
  period?: BillingPeriod;
  reference?: string;
  amountCents: number;
  currency: SettlementCurrency;
  mode: PaymentMode;
}

export interface BillingOffers {
  localPlanTesting: boolean;
  exchangeRate?: PlanExchangeRate;
  plans: UsagePlanDefinition[];
  gateways: {
    gateway: Gateway;
    mode: PaymentMode;
    label: string;
    instructions: string;
    checkoutNotice?: string;
    autoCheck: boolean;
    currency: BillingCurrency;
  }[];
}
