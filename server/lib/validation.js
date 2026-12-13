import { z } from 'zod';
import { unprocessable } from './http.js';
import { isEmail, toAmount } from './util.js';

const amount = z.preprocess((value) => toAmount(value), z.number().min(0).max(1_000_000_000));

const text = (max, message) => z.string({ required_error: message }).trim().max(max, `Please keep this under ${max} characters.`);
const optionalText = (max) =>
  z
    .union([z.string(), z.null(), z.undefined()])
    .transform((value) => {
      const trimmed = String(value ?? '').trim();
      return trimmed === '' ? null : trimmed;
    })
    .refine((value) => value === null || value.length <= max, `Please keep this under ${max} characters.`);

const emailField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((value) => String(value ?? '').trim())
  .refine((value) => value === '' || isEmail(value), 'Please enter a valid email address.');

const dateField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((value) => {
    const trimmed = String(value ?? '').trim();
    return trimmed === '' ? null : trimmed.slice(0, 10);
  })
  .refine((value) => value === null || /^\d{4}-\d{2}-\d{2}$/.test(value), 'Please use a valid date (YYYY-MM-DD).');

const meetingField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((value) => {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) return null;
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? 'invalid' : parsed.toISOString();
  })
  .refine((value) => value !== 'invalid', 'Please enter a valid date and time.');

const serviceType = z.enum(['one-time', 'daily', 'weekly', 'short-term', 'long-term', 'monthly']);
const serviceStatus = z.enum(['open', 'in_progress', 'completed', 'cancelled']);
const priority = z.enum(['low', 'normal', 'high', 'urgent']);
const billingCycle = z.enum(['weekly', 'monthly', 'quarterly', 'yearly', 'one-time']);
const billingMode = z.enum(['subscription', 'usage', 'both']);

export const phoneField = text(25, 'Mobile number is required.').refine(
  (value) => value.replace(/\D/g, '').length >= 6,
  'Please enter a valid mobile number.'
);

export const softwareInputSchema = z.object({
  id: z.string().uuid().optional(),
  software_name: text(120, 'Software name is required.').min(1, 'Software name is required.'),
  vendor_name: optionalText(160),
  subscription_amount: amount.default(0),
  billing_cycle: billingCycle.default('monthly'),
  billing_mode: billingMode.default('subscription'),
  notes: optionalText(1000)
});

// Ad-hoc usage purchase against a software line. INTERNAL COST TRACKING ONLY —
// never rendered on the client quotation, PDF or any email.
export const purchaseInputSchema = z.object({
  software_id: z.string().uuid('Pick the software this purchase belongs to.'),
  description: text(160, 'Describe the purchase.').min(1, 'Describe the purchase.'),
  amount: amount.default(0),
  purchased_at: dateField,
  notes: optionalText(500)
});

export const purchaseUpdateSchema = z.object({
  description: text(160, 'Describe the purchase.').min(1, 'Describe the purchase.').optional(),
  amount: amount.optional(),
  purchased_at: dateField.optional(),
  notes: optionalText(500)
});

export const taskInputSchema = z.object({
  client_service_id: z.string().uuid('Pick the work item this task belongs to.'),
  title: text(200, 'Task title is required.').min(1, 'Task title is required.'),
  done: z.boolean().default(false),
  due_date: dateField
});

export const taskUpdateSchema = z.object({
  title: text(200, 'Task title is required.').min(1, 'Task title is required.').optional(),
  done: z.boolean().optional(),
  due_date: dateField
});

/* Internal work journal — operator-only running notes per service.
   Never rendered on a quote, invoice, PDF or email. */
export const journalInputSchema = z.object({
  client_service_id: z.string().uuid('Pick the work item this note belongs to.'),
  body: text(5000, 'Write something before saving.').min(1, 'Write something before saving.')
});

export const journalUpdateSchema = z.object({
  body: text(5000, 'Write something before saving.').min(1, 'Write something before saving.').optional()
});

export const serviceInputSchema = z.object({
  id: z.string().uuid().optional(),
  service_id: z.union([z.string().uuid(), z.null(), z.undefined()]).transform((v) => v ?? null),
  service_name: text(120, 'Service name is required.').min(1, 'Service name is required.'),
  short_name: optionalText(40),
  service_type: serviceType.default('one-time'),
  status: serviceStatus.default('open'),
  priority: priority.default('normal'),
  due_date: dateField,
  start_date: dateField,
  vendor_name: optionalText(160),
  outsourced_amount: amount.default(0),
  my_amount: amount.default(0),
  notes: optionalText(2000),
  software: z.array(softwareInputSchema).max(30).default([])
});

export const clientCreateSchema = z
  .object({
    name: text(120, 'Client name is required.').min(2, 'Please enter the client name.'),
    business_name: optionalText(160),
    mobile: phoneField,
    email: emailField,
    address: optionalText(500),
    notes: optionalText(2000),
    next_meeting_at: meetingField,
    status: z.enum(['lead', 'active']).default('active'),
    lead_source: optionalText(120),
    next_follow_up_at: meetingField,
    services: z.array(serviceInputSchema).max(40).default([]),
    send_welcome: z.boolean().default(true)
  })
  .superRefine((value, ctx) => {
    // A confirmed client needs at least one priced service to quote. A lead in
    // discussion may be saved with no scope yet.
    if (value.status === 'active' && value.services.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['services'],
        message: 'Add at least one service to quote.'
      });
    }
    if (value.status === 'lead' && value.services.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['services'],
        message: 'Leads cannot carry a quotation yet — confirm the lead to add work.'
      });
    }
  });

export const clientUpdateSchema = z.object({
  name: text(120).min(2).optional(),
  business_name: optionalText(160).optional(),
  mobile: phoneField.optional(),
  email: emailField.optional(),
  address: optionalText(500).optional(),
  notes: optionalText(2000).optional(),
  next_meeting_at: meetingField.optional(),
  lead_source: optionalText(120).optional(),
  next_follow_up_at: meetingField.optional()
});

export const serviceUpdateSchema = z.object({
  service_id: z.union([z.string().uuid(), z.null()]).optional(),
  service_name: text(120).min(1).optional(),
  service_type: serviceType.optional(),
  status: serviceStatus.optional(),
  priority: priority.optional(),
  due_date: dateField.optional(),
  start_date: dateField.optional(),
  vendor_name: optionalText(160).optional(),
  outsourced_amount: amount.optional(),
  my_amount: amount.optional(),
  notes: optionalText(2000).optional()
});

export const softwareUpdateSchema = z.object({
  software_name: text(120).min(1).optional(),
  vendor_name: optionalText(160).optional(),
  subscription_amount: amount.optional(),
  billing_cycle: billingCycle.optional(),
  billing_mode: billingMode.optional(),
  notes: optionalText(1000).optional()
});

export const catalogCreateSchema = z.object({
  name: text(120, 'Service name is required.').min(1, 'Service name is required.'),
  category: optionalText(60),
  description: optionalText(300)
});

export const catalogUpdateSchema = z.object({
  name: text(120).min(1).optional(),
  category: optionalText(60).optional(),
  description: optionalText(300).optional(),
  is_active: z.boolean().optional()
});

export const loginSchema = z.object({
  email: z.string().trim().min(1, 'Email is required.').max(200).transform((v) => v.toLowerCase()),
  password: z.string().min(1, 'Password is required.').max(200)
});

export const signupSchema = z.object({
  name: text(120, 'Your name is required.').min(2, 'Please enter your name.'),
  email: z.string().trim().toLowerCase().refine(isEmail, 'Please enter a valid email address.'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(200)
    .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), 'Use at least one letter and one number.')
});

export const passwordChangeSchema = z.object({
  current_password: z.string().min(1, 'Current password is required.'),
  new_password: z
    .string()
    .min(8, 'New password must be at least 8 characters.')
    .max(200)
    .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), 'Use at least one letter and one number.')
});

export const profileUpdateSchema = z.object({
  name: text(120).min(2).optional(),
  email: z.string().trim().toLowerCase().refine(isEmail, 'Please enter a valid email address.').optional()
});

export const settingsSchema = z.object({
  business: z
    .object({
      name: text(120).min(1).optional(),
      owner_name: text(120).optional(),
      tagline: optionalText(160).optional(),
      email: emailField.optional(),
      phone: optionalText(40).optional(),
      website: optionalText(200).optional(),
      address: optionalText(400).optional(),
      gstin: optionalText(40).optional(),
      accent: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/, 'Accent colour must be a hex value like #7c3aed.')
        .optional(),
      currency: z.string().length(3).optional()
    })
    .optional(),
  quote: z
    .object({
      prefix: text(8).min(1).optional(),
      validity_days: z.coerce.number().int().min(1).max(180).optional(),
      tax_percent: z.coerce.number().min(0).max(100).optional(),
      tax_label: optionalText(20).optional(),
      intro: optionalText(1200).optional(),
      terms: optionalText(3000).optional(),
      payment_terms: optionalText(1200).optional()
    })
    .optional(),
  notifications: z
    .object({
      welcome_email_subject: text(240).optional(),
      welcome_email_body: text(6000).optional(),
      welcome_whatsapp: text(4000).optional(),
      completion_email_subject: text(240).optional(),
      completion_email_body: text(6000).optional(),
      completion_whatsapp: text(4000).optional(),
      thank_you_email_subject: text(240).optional(),
      thank_you_email_body: text(8000).optional(),
      thank_you_whatsapp: text(4000).optional(),
      notify_welcome_on_create: z.boolean().optional(),
      notify_on_completion: z.boolean().optional(),
      notify_thank_you_on_completion: z.boolean().optional(),
      telegram_enabled: z.boolean().optional(),
      telegram_chat_ids: z
        .array(
          z
            .string()
            .trim()
            .regex(/^-?\d{3,24}$/, 'Telegram chat IDs are numeric, e.g. 123456789 or -1001234567890.')
        )
        .max(20)
        .optional(),
      telegram_alert_enquiries: z.boolean().optional(),
      telegram_alert_lead_digest: z.boolean().optional(),
      telegram_alert_due_digest: z.boolean().optional()
    })
    .optional()
});

export const notificationTestSchema = z.object({
  channel: z.enum(['email', 'whatsapp']),
  recipient: z.string().trim().min(3, 'Recipient is required.').max(200)
});

/**
 * Public website enquiry. Intentionally separate from clientCreateSchema:
 * the website collects a person + a problem, not services, status or pricing.
 * Mobile is required so the enquiry can become a follow-up-able lead.
 */
export const websiteEnquirySchema = z.object({
  name: text(120, 'Please tell us your name.').min(2, 'Please tell us your name.'),
  business: optionalText(160),
  mobile: phoneField,
  email: z
    .string({ required_error: 'Email is required.' })
    .trim()
    .min(1, 'Email is required.')
    .refine((value) => isEmail(value), 'Please enter a valid email address.'),
  interest: optionalText(120),
  data_place: optionalText(120),
  message: text(2000, 'Tell us a little about the problem.').min(5, 'Tell us a little about the problem.'),
  // Honeypot: humans never see or fill this. Validated leniently so the route
  // can answer 200 (and teach a bot nothing) instead of exposing a 422 trap.
  website: z.string().max(500).optional().default(''),
  // Milliseconds between form mount and submit; forms filled in under 1.2s are bots.
  elapsed_ms: z.coerce.number().int().min(0).max(600000).optional().default(0)
});

/** Validate data and throw a friendly 422 with field-level details. */
export function parse(schema, data) {
  const result = schema.safeParse(data ?? {});
  if (result.success) return result.data;
  const details = result.error.issues.map((issue) => ({
    field: issue.path.join('.') || 'form',
    message: issue.message
  }));
  throw unprocessable(details[0]?.message ?? 'Please check the form.', details);
}
