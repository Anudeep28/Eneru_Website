/**
 * Seed + default values for the CRM.
 * Catalogue entries are the 15 services Eneru offers out of the box.
 * `app_settings` rows start from these defaults and are editable in the UI.
 */

export const defaultCatalog = [
  { name: 'AI Strategy & Roadmap', category: 'AI Advisory', sort: 10 },
  { name: 'AI Readiness Audit', category: 'AI Advisory', sort: 20 },
  { name: 'Build vs Buy Advisory', category: 'AI Advisory', sort: 30 },
  { name: 'AI Chatbot', category: 'Conversational AI', sort: 40 },
  { name: 'WhatsApp / Voice Assistant', category: 'Conversational AI', sort: 50 },
  { name: 'RAG Knowledge Assistant', category: 'Knowledge & RAG', sort: 60 },
  { name: 'Document Processing', category: 'Knowledge & RAG', sort: 70 },
  { name: 'Model Fine-Tuning', category: 'Models', sort: 80 },
  { name: 'Dataset Curation & Labelling', category: 'Models', sort: 90 },
  { name: 'Model Evaluation & Guardrails', category: 'Models', sort: 100 },
  { name: 'AI Feature in Product', category: 'AI Engineering', sort: 110 },
  { name: 'AI Agents & Automation', category: 'AI Engineering', sort: 120 },
  { name: 'Custom AI API / Backend', category: 'AI Engineering', sort: 130 },
  { name: 'Website', category: 'Web & Product', sort: 140 },
  { name: 'Web App / Dashboard', category: 'Web & Product', sort: 150 }
];

export const serviceTypeLabels = {
  'one-time': 'One-time',
  daily: 'Daily',
  weekly: 'Weekly',
  'short-term': 'Short-term',
  'long-term': 'Long-term',
  monthly: 'Monthly retainer'
};

export const serviceStatusLabels = {
  open: 'Open',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled'
};

export const billingCycleLabels = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  'one-time': 'One-time'
};

export const priorityLabels = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent'
};

export const defaultSettings = {
  business: {
    name: 'Eneru',
    owner_name: 'Anudeep',
    tagline: 'AI Solutions & Software Studio',
    email: 'bhagyashree@eneruopc.in',
    phone: '',
    website: 'https://www.eneruopc.in',
    address: '',
    gstin: '',
    accent: '#8b5cf6',
    currency: 'INR'
  },
  quote: {
    prefix: 'EN',
    validity_days: 15,
    tax_percent: 0,
    tax_label: 'GST',
    intro:
      'Thank you for considering us. Below is the scope and investment for the work discussed. Amounts are in Indian Rupees.',
    terms:
      'Quotation valid for 15 days from the issue date. Work begins after written approval and the advance payment. Software subscriptions, ad spend and third-party charges are billed at actuals unless included above. Revisions beyond the agreed scope are quoted separately.',
    payment_terms: '50% advance to start, balance on delivery. Bank transfer / UPI details shared on approval.'
  },
  notifications: {
    welcome_email_subject: 'Welcome to {{company_name}} — your quotation {{quote_number}}',
    welcome_email_body: `Hi {{client_name}},

Thank you for choosing {{company_name}} for {{business_name}}. We are delighted to begin this journey with you.

Here is the work we discussed and the investment involved:

{{items_summary}}

Quotation {{quote_number}} · {{grand_total}} · valid until {{valid_until}}
You can view and download the full quotation here: {{quote_link}}

If anything needs adjusting, just reply to this email or message us on WhatsApp.

Warm regards,
{{owner_name}}
{{company_name}}
{{company_phone}}`,
    welcome_whatsapp: `Hi {{client_name}},

Thank you for choosing {{company_name}} for {{business_name}}.

Here is your quotation {{quote_number}} (valid till {{valid_until}}):
{{items_summary}}

Total: {{grand_total}}

View the full quotation: {{quote_link}}

We will keep you updated on every milestone here. — {{owner_name}}, {{company_name}}`,
    quote_update_email_subject: 'Updated quotation {{quote_number}} — {{company_name}}',
    quote_update_email_body: `Hi {{client_name}},

We have added some work to your project and your quotation {{quote_number}} has been updated.

Here is the current scope:

{{items_summary}}

Updated total: {{grand_total}}
View the updated quotation here: {{quote_link}}

The link above is the same one we shared earlier, so it now shows the latest version. If anything needs adjusting, just reply to this email or message us on WhatsApp.

Warm regards,
{{owner_name}}
{{company_name}}
{{company_phone}}`,
    quote_update_whatsapp: `Hi {{client_name}},

We have updated your quotation {{quote_number}} for {{business_name}}.

Current scope:
{{items_summary}}

Updated total: {{grand_total}}

View the updated quotation: {{quote_link}}
(The same link as before — it now shows the latest version.)

— {{owner_name}}, {{company_name}}`,
    completion_email_subject: '{{service_name}} is complete — {{business_name}}',
    completion_email_body: `Hi {{client_name}},

Good news — the {{service_name}} work for {{business_name}} is complete.

We hope you are happy with the result. If you would like any changes or a quick review call, simply reply to this email.

Thank you for working with {{company_name}}.

Warm regards,
{{owner_name}}
{{company_name}}
{{company_phone}}`,
    completion_whatsapp: `Hi {{client_name}},

Great news — your {{service_name}} work for {{business_name}} is complete.

Thank you for trusting {{company_name}}. Reply here if you would like any changes or the next steps. — {{owner_name}}`,
    thank_you_email_subject: 'A heartfelt thank you from {{company_name}}',
    thank_you_email_body: `Dear {{client_name}},

What a lovely journey it has been — all the work we planned for {{business_name}} is now complete, and we wanted to take a moment to say a wholehearted thank you.

Working with you on {{services_list}} has been a genuine pleasure. Thank you for trusting {{company_name}} with your brand, for the thoughtful feedback along the way, and for making this collaboration feel like a partnership rather than a project.

A few things before we sign off:

• Your feedback — reply to this email and tell us what worked and what we could do better. It genuinely shapes how we work.
• Your next chapter — whenever you are ready for the next campaign, launch or refresh, we are only a message away.
• A kind word — if you enjoyed working with us, a referral to another business means the world to a small studio like ours.

Your complete project record and quotation are always available here: {{quote_link}}

Thank you, once again, for choosing {{company_name}}. We are cheering for {{business_name}} and cannot wait to see where you go next.

With gratitude,
{{owner_name}}
{{company_name}}
{{company_phone}} · {{company_email}}`,
    thank_you_whatsapp: `Hi {{client_name}},

All the work we planned for {{business_name}} is now complete — and we wanted to say a heartfelt thank you.

It has been a genuine pleasure working with you on {{services_list}}. Thank you for trusting {{company_name}} with your brand and for being such a thoughtful collaborator.

Whenever you are ready for the next campaign, launch or refresh, we would love to work with you again. And if you have a moment, a quick note about your experience — or a referral — would mean the world to us.

Your complete project record: {{quote_link}}

With gratitude,
{{owner_name}}, {{company_name}}`,
    notify_welcome_on_create: true,
    notify_on_completion: true,
    notify_thank_you_on_completion: true,
    reminders_enabled: true,
    reminder_interval_days: 3,
    reminder_max_nudges: 5,
    reminder_hour: 10,
    reminder_utc_offset: 5.5,
    reminder_recipients: ['bhagyashree@eneruopc.in', 'patilanudeep28@gmail.com'],
    telegram_enabled: false,
    telegram_chat_ids: [],
    telegram_alert_enquiries: true,
    telegram_alert_lead_digest: true,
    telegram_alert_due_digest: true
  }
};

/** Deep merge plain objects (arrays are replaced, not merged). */
export function mergeDeep(base, patch) {
  if (Array.isArray(base) || Array.isArray(patch)) return patch ?? base;
  if (typeof base !== 'object' || base === null) return patch ?? base;
  if (typeof patch !== 'object' || patch === null) return patch ?? base;
  const out = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    out[key] = key in base ? mergeDeep(base[key], value) : value;
  }
  return out;
}
