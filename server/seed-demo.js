/**
 * seed-demo.js — rich, realistic demo data for the Eneru CRM.
 *
 *   npm run seed:demo        (node server/seed-demo.js)
 *
 * Only rows belonging to previous *sample* clients (clients.is_sample = true)
 * are removed; real clients are never touched. The new dataset is inserted in
 * a single transaction, so a failure leaves the database exactly as it was.
 *
 * Everything is relative to "today" in Asia/Kolkata, so the dashboard keeps
 * showing overdue work, upcoming deadlines and meetings no matter when the
 * seed is run. Running the script repeatedly replaces (never duplicates) the
 * sample data.
 *
 * It expects the database to be migrated and seeded by `npm run setup` (admin
 * account + the 15-service catalogue) and never modifies the schema.
 */
import crypto from 'node:crypto';
import config from './config.js';
import { pool, closePool } from './db.js';

const TZ = 'Asia/Kolkata';
const COMPANY = 'Eneru';
const COMPANY_PHONE = '+91 90000 00000';

/* ------------------------------------------------------------------------- */
/* Time helpers — every demo timestamp/due date is derived from IST "today".  */
/* ------------------------------------------------------------------------- */

/** Today in Asia/Kolkata as YYYY-MM-DD. */
const istToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());

const TODAY = istToday();
const QUOTE_YEAR = TODAY.slice(0, 4);

/** Shift a YYYY-MM-DD string by `days` (timezone-free calendar arithmetic). */
function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** A timestamptz string for `offset` days from today at `time` (HH:MM) IST. */
function dayAt(offset, time = '10:00') {
  return `${addDays(TODAY, offset)}T${time}:00+05:30`;
}

/** An ISO timestamp a few minutes ago (always in the past, even around midnight). */
function minutesAgo(minutes) {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

/** Add minutes to an ISO timestamp string. */
function plusMinutes(isoTimestamp, minutes) {
  return new Date(new Date(isoTimestamp).getTime() + minutes * 60_000).toISOString();
}

/** Human-friendly IST date, e.g. "04 Dec" / "17 Dec 2026". */
function prettyDay(isoDate, options = {}) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TZ,
    day: '2-digit',
    month: 'short',
    ...options
  }).format(new Date(`${isoDate}T12:00:00+05:30`));
}

/** Indian-grouped amount without the rupee glyph, e.g. 18,000. */
function fmtINR(amount) {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Number(amount) || 0);
}

/** Click-to-send WhatsApp link in the same format the app's link provider uses. */
function whatsappLink(mobile, text) {
  const digits = String(mobile ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** mailto: link for simulated email notifications (matches the app's payload). */
function mailtoLink(recipient, subject, body) {
  if (!recipient) return null;
  return `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(subject || '')}&body=${encodeURIComponent(body || '')}`;
}

/** Random 24-character base64url token for public quotation links. */
function randomQuoteToken() {
  return crypto.randomBytes(18).toString('base64url');
}

/**
 * A meeting "today" that is still in the future whenever possible:
 * 6:30 pm IST if it is earlier in the day, otherwise ~45 minutes from now.
 */
function todayMeetingAt() {
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(new Date());
  const [hour, minute] = clock.split(':').map(Number);
  const nowMinutes = hour * 60 + minute;
  const target = nowMinutes < 18 * 60 + 30 ? 18 * 60 + 30 : Math.min(nowMinutes + 45, 23 * 60 + 50);
  const hh = String(Math.floor(target / 60)).padStart(2, '0');
  const mm = String(target % 60).padStart(2, '0');
  return `${TODAY}T${hh}:${mm}:00+05:30`;
}

/* ------------------------------------------------------------------------- */
/* Demo dataset (pure data + relative offsets).                               */
/* ------------------------------------------------------------------------- */

function buildDemoData() {
  const meetingToday = todayMeetingAt();

  const clients = [
    {
      key: 'anand',
      name: 'Dr. Suresh Iyer',
      business: 'Anand Diagnostics & Imaging',
      mobile: '+91 98450 21873',
      email: 'suresh@ananddiagnostics.in',
      address: 'No. 14, 100 Feet Road, Indiranagar, Bengaluru 560038',
      notes:
        'Multi-centre diagnostic chain with three labs. 40 SOPs and six years of reports to index; the compliance officer must approve any patient-facing answer before release.',
      status: 'active',
      createdOffset: -52,
      createdTime: '10:15',
      welcomeOffset: -51,
      welcomeTime: '10:05',
      meetingAt: meetingToday,
      services: [
        {
          key: 'anand-rag',
          catalog: 'RAG Knowledge Assistant',
          name: 'RAG Knowledge Assistant',
          status: 'in_progress',
          priority: 'urgent',
          serviceType: 'long-term',
          dueOffset: -1,
          startOffset: -45,
          vendor: 'Arjun Menon (freelance ML engineer)',
          outsourced: 28000,
          my: 42000,
          notes:
            'Retrieval hit-rate at 71% on the 120-question golden set; chunking change to 512 tokens with 64 overlap under test.',
          software: [
            { name: 'OpenAI API', vendor: 'OpenAI', amount: 18000, cycle: 'monthly' },
            { name: 'Pinecone', vendor: 'Pinecone', amount: 7000, cycle: 'monthly' }
          ]
        },
        {
          key: 'anand-docproc',
          catalog: 'Document Processing',
          name: 'Document Processing',
          status: 'in_progress',
          priority: 'high',
          serviceType: 'short-term',
          dueOffset: 0,
          startOffset: -30,
          vendor: 'TagRight Data Services (labelling vendor)',
          outsourced: 16000,
          my: 20000,
          notes:
            'Report field extraction across 8 lab formats; 1,240 pages labelled and OCR table accuracy at 88%.'
        },
        {
          key: 'anand-api',
          catalog: 'Custom AI API / Backend',
          name: 'Custom AI API / Backend',
          status: 'open',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: 10,
          startOffset: -20,
          vendor: 'CloudKarma Solutions (cloud reseller)',
          outsourced: 9000,
          my: 26000,
          notes:
            'Node/Postgres service exposing /ask and /ingest with audit logging for clinician review.',
          software: [
            { name: 'Neon Postgres', vendor: 'Neon', amount: 7500, cycle: 'quarterly' }
          ]
        },
        {
          key: 'anand-audit',
          catalog: 'AI Readiness Audit',
          name: 'AI Readiness Audit',
          status: 'completed',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: -8,
          startOffset: -50,
          outsourced: 0,
          my: 18000,
          notes:
            'Data-readiness and DPDP compliance review across 3 labs; the report was accepted by the compliance officer.',
          completedOffset: -7,
          completedTime: '15:30',
          completionNotified: true
        }
      ]
    },
    {
      key: 'kesar',
      name: 'Priya Nair',
      business: 'Kesar & Co. Skincare',
      mobile: '+91 98190 44521',
      email: 'priya@kesarco.in',
      address: '204, Crescent Road, Bandra West, Mumbai 400050',
      notes:
        'D2C skincare brand handling about 600 support chats a day on WhatsApp. Wants order status, returns and routine advice with a clean handoff to the support team.',
      status: 'active',
      createdOffset: -21,
      createdTime: '11:20',
      welcomeOffset: -20,
      welcomeTime: '11:15',
      meetingAt: dayAt(2, '15:00'),
      services: [
        {
          key: 'kesar-wa',
          catalog: 'WhatsApp / Voice Assistant',
          name: 'WhatsApp / Voice Assistant',
          status: 'in_progress',
          priority: 'high',
          serviceType: 'monthly',
          dueOffset: 2,
          startOffset: -18,
          vendor: 'Tanvi Shah (freelance conversation designer)',
          outsourced: 15000,
          my: 34000,
          notes:
            'Order-status and returns flow live for 30% of traffic; 82% containment on the pilot and a 14% human-handoff rate.',
          software: [
            { name: 'OpenAI API', vendor: 'OpenAI', amount: 12000, cycle: 'monthly' },
            { name: 'Twilio WhatsApp', vendor: 'Twilio', amount: 4200, cycle: 'monthly' }
          ]
        },
        {
          key: 'kesar-chatbot',
          catalog: 'AI Chatbot',
          name: 'AI Chatbot',
          status: 'cancelled',
          priority: 'low',
          serviceType: 'one-time',
          dueOffset: null,
          startOffset: -21,
          outsourced: 0,
          my: 0,
          notes:
            'Website chat widget paused — the brand chose to go live on WhatsApp first and will revisit after the festive season.'
        },
        {
          key: 'kesar-eval',
          catalog: 'Model Evaluation & Guardrails',
          name: 'Model Evaluation & Guardrails',
          status: 'open',
          priority: 'normal',
          serviceType: 'short-term',
          dueOffset: 12,
          startOffset: -10,
          vendor: 'TagRight Data Services (labelling vendor)',
          outsourced: 6000,
          my: 14000,
          notes:
            'Red-team the assistant on 60 adversarial skincare and refund prompts; block unsafe medical claims before launch.'
        }
      ]
    },
    {
      key: 'transcargo',
      name: 'Rohit Malhotra',
      business: 'TransCargo Logistics',
      mobile: '+91 99100 78234',
      email: 'rohit@transcargologistics.in',
      address: 'Plot 31, Udyog Vihar Phase 2, Gurugram 122016',
      notes:
        'Fleet and freight-forwarding company. About 4,000 vendor invoices a month in PDF and scanned formats; the accounts team wants GL coding automated.',
      status: 'active',
      createdOffset: -34,
      createdTime: '09:45',
      welcomeOffset: -33,
      welcomeTime: '09:40',
      meetingAt: dayAt(6, '11:30'),
      services: [
        {
          key: 'transcargo-docproc',
          catalog: 'Document Processing',
          name: 'Document Processing',
          status: 'in_progress',
          priority: 'urgent',
          serviceType: 'long-term',
          dueOffset: 0,
          startOffset: -28,
          vendor: 'Arjun Menon (freelance ML engineer)',
          outsourced: 22000,
          my: 38000,
          notes:
            'Invoice extraction at 93% field accuracy across 12 vendor layouts; GSTIN and HSN validation rules being added.',
          software: [
            { name: 'OpenAI API', vendor: 'OpenAI', amount: 22000, cycle: 'monthly' },
            { name: 'Google Cloud Vision', vendor: 'Google', amount: 8400, cycle: 'monthly' }
          ]
        },
        {
          key: 'transcargo-api',
          catalog: 'Custom AI API / Backend',
          name: 'Custom AI API / Backend',
          status: 'open',
          priority: 'high',
          serviceType: 'short-term',
          dueOffset: 8,
          startOffset: -14,
          outsourced: 0,
          my: 24000,
          notes:
            'Queue-based ingestion API with retries and Tally ERP posting; idempotency keys are in place.'
        },
        {
          key: 'transcargo-agents',
          catalog: 'AI Agents & Automation',
          name: 'AI Agents & Automation',
          status: 'open',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: 21,
          startOffset: -5,
          vendor: 'CloudKarma Solutions (cloud reseller)',
          outsourced: 8000,
          my: 16000,
          notes:
            'Exception-handling agent that flags mismatched invoices to the accounts inbox with a reason trail.'
        }
      ]
    },
    {
      key: 'nimbus',
      name: 'Kavya Rao',
      business: 'NimbusPay',
      mobile: '+91 99020 55671',
      email: 'kavya@nimbuspay.in',
      address: '3rd Floor, Prestige Tech Park, Marathahalli, Bengaluru 560103',
      notes:
        'Lending and UPI payments platform with about 9,000 support tickets a month. Needs triage by product, intent and urgency with an audit trail. Welcome email bounced — access details were shared on WhatsApp.',
      status: 'active',
      createdOffset: -48,
      createdTime: '14:10',
      welcomeOffset: null,
      welcomeTime: null,
      meetingAt: null,
      services: [
        {
          key: 'nimbus-finetune',
          catalog: 'Model Fine-Tuning',
          name: 'Model Fine-Tuning',
          status: 'in_progress',
          priority: 'high',
          serviceType: 'short-term',
          dueOffset: 4,
          startOffset: -40,
          vendor: 'Arjun Menon (freelance ML engineer)',
          outsourced: 32000,
          my: 48000,
          notes:
            'Fine-tuned Llama-3.1-8B on 6,400 anonymised tickets; macro-F1 at 0.81 against a 0.72 rules baseline.',
          software: [
            { name: 'Hugging Face Inference Endpoints', vendor: 'Hugging Face', amount: 14000, cycle: 'monthly' },
            { name: 'RunPod GPU', vendor: 'RunPod', amount: 3200, cycle: 'weekly' }
          ]
        },
        {
          key: 'nimbus-dataset',
          catalog: 'Dataset Curation & Labelling',
          name: 'Dataset Curation & Labelling',
          status: 'completed',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: -10,
          startOffset: -46,
          vendor: 'TagRight Data Services (labelling vendor)',
          outsourced: 26000,
          my: 18000,
          notes:
            '6,400 tickets labelled across 14 intents with a three-annotator consensus pass; inter-annotator kappa 0.86.',
          completedOffset: -9,
          completedTime: '12:15'
        },
        {
          key: 'nimbus-eval',
          catalog: 'Model Evaluation & Guardrails',
          name: 'Model Evaluation & Guardrails',
          status: 'open',
          priority: 'high',
          serviceType: 'one-time',
          dueOffset: 15,
          startOffset: -12,
          outsourced: 0,
          my: 22000,
          notes:
            'Golden set of 300 tickets plus PII-redaction checks; false-negative review for the "account blocked" intent is pending.',
          software: [
            { name: 'Langfuse Cloud', vendor: 'Langfuse', amount: 3800, cycle: 'monthly' }
          ]
        },
        {
          key: 'nimbus-api',
          catalog: 'Custom AI API / Backend',
          name: 'Custom AI API / Backend',
          status: 'in_progress',
          priority: 'normal',
          serviceType: 'short-term',
          dueOffset: 19,
          startOffset: -18,
          vendor: 'CloudKarma Solutions (cloud reseller)',
          outsourced: 7000,
          my: 19000,
          notes:
            'FastAPI service behind the Zendesk webhook; p95 is 380 ms against a 300 ms target because batching is still off.'
        }
      ]
    },
    {
      key: 'sanjeevani',
      name: 'Dr. Meera Krishnan',
      business: 'Sanjeevani Multispeciality Hospital',
      mobile: '+91 99400 66218',
      email: 'meera@sanjeevanihospital.in',
      address: 'Gangapur Road, Nashik 422013',
      notes:
        '180-bed hospital. Patient intake runs on WhatsApp in Marathi and English; clinical questions must be refused politely and routed to hospital staff.',
      status: 'active',
      createdOffset: -62,
      createdTime: '11:05',
      welcomeOffset: -61,
      welcomeTime: '10:50',
      meetingAt: dayAt(9, '16:00'),
      services: [
        {
          key: 'sanjeevani-intake',
          catalog: 'AI Chatbot',
          name: 'AI Chatbot',
          status: 'in_progress',
          priority: 'urgent',
          serviceType: 'long-term',
          dueOffset: 1,
          startOffset: -55,
          vendor: 'Tanvi Shah (freelance conversation designer)',
          outsourced: 12000,
          my: 30000,
          notes:
            'Marathi/English intake flow collects symptom, department and insurance details; 3,100 sessions so far with 68% completing end to end.',
          software: [
            { name: 'OpenAI API', vendor: 'OpenAI', amount: 15000, cycle: 'monthly' }
          ]
        },
        {
          key: 'sanjeevani-guardrails',
          catalog: 'Model Evaluation & Guardrails',
          name: 'Model Evaluation & Guardrails',
          status: 'in_progress',
          priority: 'high',
          serviceType: 'short-term',
          dueOffset: 5,
          startOffset: -40,
          outsourced: 0,
          my: 26000,
          notes:
            '500-prompt clinical safety suite; refusal accuracy at 96%, with one hallucinated dosage case pending a system-prompt fix.'
        },
        {
          key: 'sanjeevani-strategy',
          catalog: 'AI Strategy & Roadmap',
          name: 'AI Strategy & Roadmap',
          status: 'completed',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: -14,
          startOffset: -58,
          outsourced: 0,
          my: 24000,
          notes:
            '12-month AI roadmap prioritising intake, discharge summaries and radiology triage; the board approved the first two phases.',
          completedOffset: -13,
          completedTime: '17:20',
          completionNotified: true
        }
      ]
    },
    {
      key: 'bharat',
      name: 'Amit Joshi',
      business: 'Bharat Auto Components',
      mobile: '+91 98230 91187',
      email: 'amit@bharatautocomp.in',
      address: 'Gat No. 210, Chakan MIDC, Pune 410501',
      notes:
        'Tier-2 auto components maker with 4,800 SKUs; service manuals exist in English and Marathi and supervisors need fast parts lookups on the shop floor.',
      status: 'active',
      createdOffset: -6,
      createdTime: '10:15',
      welcomeOffset: -6,
      welcomeTime: '10:20',
      meetingAt: null,
      services: [
        {
          key: 'bharat-rag',
          catalog: 'RAG Knowledge Assistant',
          name: 'RAG Knowledge Assistant',
          status: 'in_progress',
          priority: 'high',
          serviceType: 'long-term',
          dueOffset: 6,
          startOffset: -5,
          vendor: 'TagRight Data Services (labelling vendor)',
          outsourced: 14000,
          my: 36000,
          notes:
            '4,800 SKU pages indexed with fitment and torque specs; top-3 answer accuracy at 84% on 90 shop-floor questions.',
          software: [
            { name: 'Qdrant Cloud', vendor: 'Qdrant', amount: 6500, cycle: 'monthly' }
          ]
        },
        {
          key: 'bharat-dashboard',
          catalog: 'Web App / Dashboard',
          name: 'Web App / Dashboard',
          status: 'open',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: 24,
          startOffset: -3,
          vendor: 'Kavya Menon (freelance UI/UX designer)',
          outsourced: 9000,
          my: 28000,
          notes:
            'React dashboard for supervisors with search, drawing links and a low-confidence flag for the parts desk.',
          software: [
            { name: 'Vercel', vendor: 'Vercel', amount: 1700, cycle: 'monthly' },
            { name: 'Figma', vendor: 'Figma', amount: 3597, cycle: 'quarterly' }
          ]
        },
        {
          key: 'bharat-audit',
          catalog: 'AI Readiness Audit',
          name: 'AI Readiness Audit',
          status: 'completed',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: -3,
          startOffset: -6,
          outsourced: 0,
          my: 20000,
          notes:
            'Data and infrastructure audit across two plants; the parts knowledge base came out as the highest-ROI first use case.',
          completedOffset: -2,
          completedTime: '16:40',
          completionNotified: true
        }
      ]
    },
    {
      key: 'skillforge',
      name: 'Neha Kulkarni',
      business: 'SkillForge Academy',
      mobile: '+91 97400 33216',
      email: 'neha@skillforgeacademy.in',
      address: '5th Block, Koramangala, Bengaluru 560095',
      notes:
        'Upskilling institute with 22,000 learners. The copilot must answer only from course material and cite the lesson in every reply.',
      status: 'active',
      createdOffset: -70,
      createdTime: '09:20',
      welcomeOffset: -69,
      welcomeTime: '09:15',
      meetingAt: null,
      services: [
        {
          key: 'skillforge-copilot',
          catalog: 'AI Feature in Product',
          name: 'AI Feature in Product',
          status: 'in_progress',
          priority: 'high',
          serviceType: 'long-term',
          dueOffset: 7,
          startOffset: -65,
          vendor: 'Arjun Menon (freelance ML engineer)',
          outsourced: 26000,
          my: 48000,
          notes:
            'In-LMS copilot with lesson-level citations; 1,900 learners in the pilot, helpfulness at 4.3/5 and citation coverage at 91%.',
          software: [
            { name: 'OpenAI API', vendor: 'OpenAI', amount: 26000, cycle: 'monthly' }
          ]
        },
        {
          key: 'skillforge-agents',
          catalog: 'AI Agents & Automation',
          name: 'AI Agents & Automation',
          status: 'open',
          priority: 'normal',
          serviceType: 'short-term',
          dueOffset: 16,
          startOffset: -20,
          outsourced: 0,
          my: 22000,
          notes:
            'Assessment-review agent drafts feedback on project submissions; tutors currently edit about 60% of drafts before sending.',
          software: [
            { name: 'LangSmith', vendor: 'LangChain', amount: 6200, cycle: 'monthly' }
          ]
        },
        {
          key: 'skillforge-strategy',
          catalog: 'AI Strategy & Roadmap',
          name: 'AI Strategy & Roadmap',
          status: 'open',
          priority: 'low',
          serviceType: 'one-time',
          dueOffset: 30,
          startOffset: -15,
          outsourced: 0,
          my: 12000,
          notes:
            'Three-phase copilot roadmap covering cohorts, placements and content ops; phase two is pending sign-off.'
        },
        {
          key: 'skillforge-api',
          catalog: 'Custom AI API / Backend',
          name: 'Custom AI API / Backend',
          status: 'open',
          priority: 'normal',
          serviceType: 'short-term',
          dueOffset: 26,
          startOffset: -10,
          vendor: 'CloudKarma Solutions (cloud reseller)',
          outsourced: 5000,
          my: 15000,
          notes:
            'Single gateway for embeddings, model routing and per-org rate limits; caching cut token spend by 22% in the pilot.'
        }
      ]
    },
    {
      key: 'mehta',
      name: 'Rahul Mehta',
      business: 'Mehta & Sons Jewellers',
      mobile: '+91 98200 45678',
      email: 'rahul@mehtasons.in',
      address: 'Jewel Plaza, Zaveri Bazaar, Mumbai 400002',
      notes:
        'Family jewellery business; catalogue site and AI search delivered ahead of the wedding season.',
      status: 'completed',
      createdOffset: -130,
      createdTime: '11:40',
      welcomeOffset: -129,
      welcomeTime: '11:30',
      meetingAt: null,
      completedOffset: -21,
      completedTime: '17:10',
      services: [
        {
          key: 'mehta-website',
          catalog: 'Website',
          name: 'Website',
          status: 'completed',
          priority: 'high',
          serviceType: 'one-time',
          dueOffset: -28,
          startOffset: -125,
          vendor: 'Kavya Menon (freelance UI/UX designer)',
          outsourced: 24000,
          my: 46000,
          notes:
            '14-page catalogue with collection pages, store locator and WhatsApp enquiry; LCP at 1.8 s on 4G.',
          completedOffset: -26,
          completedTime: '15:30',
          completionNotified: true,
          software: [
            { name: 'Domain & Hosting', vendor: 'Hostinger', amount: 3499, cycle: 'yearly' }
          ]
        },
        {
          key: 'mehta-search',
          catalog: 'AI Feature in Product',
          name: 'AI Feature in Product',
          status: 'completed',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: -25,
          startOffset: -110,
          vendor: 'Arjun Menon (freelance ML engineer)',
          outsourced: 12000,
          my: 22000,
          notes:
            'Vector search over 3,200 SKUs with price and metal filters; zero-result rate down from 19% to 4%.',
          completedOffset: -23,
          completedTime: '16:45'
        },
        {
          key: 'mehta-chat',
          catalog: 'AI Chatbot',
          name: 'AI Chatbot',
          status: 'completed',
          priority: 'normal',
          serviceType: 'short-term',
          dueOffset: -22,
          startOffset: -60,
          outsourced: 0,
          my: 16000,
          notes:
            'Store FAQ bot for timings, hallmarking and custom orders; trained on 40 approved answers.',
          completedOffset: -21,
          completedTime: '12:20'
        }
      ]
    },
    {
      key: 'talentstack',
      name: 'Ankit Verma',
      business: 'TalentStack HR',
      mobile: '+91 99450 77821',
      email: 'ankit@talentstackhr.in',
      address: 'Plot 22, Hitech City, Hyderabad 500081',
      notes:
        'HR-tech SaaS; the AI screening summary shipped and was handed over to their in-house engineering team.',
      status: 'completed',
      createdOffset: -110,
      createdTime: '09:55',
      welcomeOffset: -109,
      welcomeTime: '09:30',
      meetingAt: null,
      completedOffset: -38,
      completedTime: '18:45',
      services: [
        {
          key: 'talentstack-feature',
          catalog: 'AI Feature in Product',
          name: 'AI Feature in Product',
          status: 'completed',
          priority: 'normal',
          serviceType: 'short-term',
          dueOffset: -44,
          startOffset: -105,
          vendor: 'Arjun Menon (freelance ML engineer)',
          outsourced: 28000,
          my: 44000,
          notes:
            'Resume-to-JD summary inside the recruiter view; p95 latency 1.9 s with 400 recruiters in the beta.',
          completedOffset: -40,
          completedTime: '17:30',
          completionNotified: true
        },
        {
          key: 'talentstack-eval',
          catalog: 'Model Evaluation & Guardrails',
          name: 'Model Evaluation & Guardrails',
          status: 'completed',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: -40,
          startOffset: -90,
          outsourced: 0,
          my: 24000,
          notes:
            'Bias and hallucination checks on 500 summaries; name and gender variants are now part of the regression suite.',
          completedOffset: -38,
          completedTime: '17:40'
        },
        {
          key: 'talentstack-strategy',
          catalog: 'Build vs Buy Advisory',
          name: 'Build vs Buy Advisory',
          status: 'completed',
          priority: 'normal',
          serviceType: 'one-time',
          dueOffset: -50,
          startOffset: -108,
          outsourced: 0,
          my: 18000,
          notes:
            '24-month build-vs-buy plan for screening, scheduling and candidate nudges; handed over with costed options.',
          completedOffset: -45,
          completedTime: '16:10'
        }
      ]
    },
    {
      key: 'kapoor',
      name: 'Adv. Vikram Kapoor',
      business: 'Kapoor Legal Associates',
      mobile: '+91 98110 66775',
      email: 'vikram@kapoorlegal.in',
      address: 'B-14, Sector 18, Noida 201301',
      notes:
        'Litigation firm; document Q&A delivered over 9,000 case files with partner-only access.',
      status: 'completed',
      createdOffset: -155,
      createdTime: '14:15',
      welcomeOffset: -154,
      welcomeTime: '09:35',
      meetingAt: null,
      completedOffset: -52,
      completedTime: '17:00',
      services: [
        {
          key: 'kapoor-rag',
          catalog: 'RAG Knowledge Assistant',
          name: 'RAG Knowledge Assistant',
          status: 'completed',
          priority: 'high',
          serviceType: 'one-time',
          dueOffset: -58,
          startOffset: -148,
          vendor: 'Arjun Menon (freelance ML engineer)',
          outsourced: 30000,
          my: 52000,
          notes:
            'Indexed 9,000 case files with matter-level access control; 88% of answers cite a retrievable paragraph.',
          completedOffset: -55,
          completedTime: '16:20',
          completionNotified: true,
          software: [
            { name: 'Anthropic API', vendor: 'Anthropic', amount: 9000, cycle: 'monthly' }
          ]
        },
        {
          key: 'kapoor-api',
          catalog: 'Custom AI API / Backend',
          name: 'Custom AI API / Backend',
          status: 'completed',
          priority: 'normal',
          serviceType: 'short-term',
          dueOffset: -56,
          startOffset: -120,
          outsourced: 0,
          my: 26000,
          notes:
            'On-prem-compatible API with audit logs and per-matter permissions; the partner access review was signed off.',
          completedOffset: -53,
          completedTime: '14:40'
        }
      ]
    }
  ];

  const activities = [
    {
      clientKey: 'skillforge',
      action: 'client.created',
      message: 'Client added — SkillForge Academy',
      meta: { source: 'manual' },
      at: dayAt(-70, '09:20')
    },
    {
      clientKey: 'bharat',
      action: 'client.created',
      message: 'Client added — Bharat Auto Components',
      meta: { source: 'manual' },
      at: dayAt(-6, '10:15')
    },
    {
      clientKey: 'bharat',
      action: 'welcome.queued',
      message: 'Welcome & quotation sent to Amit Joshi on WhatsApp',
      meta: { channel: 'whatsapp' },
      at: dayAt(-6, '10:20')
    },
    {
      clientKey: 'nimbus',
      serviceKey: 'nimbus-dataset',
      action: 'service.completed',
      message: 'Dataset Curation & Labelling completed for NimbusPay — 6,400 support tickets labelled',
      meta: { amount: 44000 },
      at: dayAt(-9, '12:20')
    },
    {
      clientKey: 'anand',
      serviceKey: 'anand-audit',
      action: 'service.completed',
      message: 'AI Readiness Audit completed for Anand Diagnostics & Imaging — DPDP review signed off',
      meta: { amount: 18000 },
      at: dayAt(-7, '15:35')
    },
    {
      clientKey: 'sanjeevani',
      serviceKey: 'sanjeevani-strategy',
      action: 'service.completed',
      message: 'AI Strategy & Roadmap completed for Sanjeevani Multispeciality Hospital',
      meta: { amount: 24000 },
      at: dayAt(-13, '17:25')
    },
    {
      clientKey: 'bharat',
      serviceKey: 'bharat-audit',
      action: 'service.completed',
      message: 'AI Readiness Audit completed for Bharat Auto Components — parts knowledge base picked as first use case',
      meta: { amount: 20000 },
      at: dayAt(-2, '16:45')
    },
    {
      clientKey: 'transcargo',
      action: 'client.meeting',
      message: `Meeting scheduled with Rohit Malhotra for ${prettyDay(addDays(TODAY, 6))} at 11:30 am`,
      meta: { scheduled_for: dayAt(6, '11:30') },
      at: dayAt(-7, '16:45')
    },
    {
      clientKey: 'sanjeevani',
      action: 'client.meeting',
      message: `Meeting scheduled with Dr. Meera Krishnan for ${prettyDay(addDays(TODAY, 9))} at 4:00 pm`,
      meta: { scheduled_for: dayAt(9, '16:00') },
      at: dayAt(-3, '17:25')
    },
    {
      clientKey: 'kesar',
      serviceKey: 'kesar-eval',
      action: 'service.added',
      message: 'Model Evaluation & Guardrails added to the Kesar & Co. engagement',
      meta: { service_type: 'short-term' },
      at: dayAt(-10, '10:05')
    },
    {
      clientKey: 'anand',
      serviceKey: 'anand-rag',
      action: 'service.updated',
      message: 'Retrieval benchmark shared with Anand Diagnostics & Imaging — hit-rate at 71% on the golden set',
      meta: { status: 'in_progress' },
      at: dayAt(-2, '09:50')
    },
    {
      clientKey: 'skillforge',
      serviceKey: 'skillforge-api',
      action: 'service.added',
      message: 'Custom AI API / Backend added for SkillForge Academy',
      meta: { service_type: 'short-term' },
      at: dayAt(-1, '14:15')
    },
    {
      clientKey: 'nimbus',
      serviceKey: 'nimbus-finetune',
      action: 'service.updated',
      message: 'NimbusPay fine-tune review — refund vs chargeback confusion still under test',
      meta: { priority: 'high' },
      at: dayAt(-1, '18:05')
    },
    {
      clientKey: 'anand',
      action: 'client.meeting',
      message: 'Reminder set — meeting with Dr. Suresh Iyer today',
      meta: { scheduled_for: meetingToday },
      at: minutesAgo(45)
    },
    {
      clientKey: 'transcargo',
      serviceKey: 'transcargo-docproc',
      action: 'service.updated',
      message: 'Invoice extraction report shared with TransCargo Logistics — submission due today',
      meta: { status: 'in_progress' },
      at: minutesAgo(20)
    }
  ];

  const notifications = [
    {
      clientKey: 'bharat',
      channel: 'whatsapp',
      kind: 'welcome',
      status: 'simulated',
      provider: 'whatsapp_link',
      createdAt: dayAt(-6, '10:20'),
      sentAfterMinutes: 2
    },
    {
      clientKey: 'bharat',
      channel: 'email',
      kind: 'welcome',
      status: 'simulated',
      provider: 'email_console',
      createdAt: dayAt(-6, '10:21'),
      sentAfterMinutes: 2
    },
    {
      clientKey: 'anand',
      channel: 'email',
      kind: 'welcome',
      status: 'simulated',
      provider: 'email_console',
      createdAt: dayAt(-51, '10:30'),
      sentAfterMinutes: 2
    },
    {
      clientKey: 'nimbus',
      channel: 'email',
      kind: 'welcome',
      status: 'failed',
      provider: 'email_console',
      createdAt: dayAt(-48, '14:20'),
      attempts: 3,
      error: 'Mailbox unavailable — 550 5.1.1 recipient address rejected'
    },
    {
      clientKey: 'anand',
      serviceKey: 'anand-audit',
      channel: 'email',
      kind: 'completion',
      status: 'simulated',
      provider: 'email_console',
      createdAt: dayAt(-7, '15:45'),
      sentAfterMinutes: 1
    },
    {
      clientKey: 'nimbus',
      serviceKey: 'nimbus-dataset',
      channel: 'whatsapp',
      kind: 'completion',
      status: 'simulated',
      provider: 'whatsapp_link',
      createdAt: dayAt(-9, '12:25'),
      sentAfterMinutes: 1
    },
    {
      clientKey: 'nimbus',
      serviceKey: 'nimbus-dataset',
      channel: 'email',
      kind: 'completion',
      status: 'simulated',
      provider: 'email_console',
      createdAt: dayAt(-9, '12:26'),
      sentAfterMinutes: 1
    },
    {
      clientKey: 'bharat',
      serviceKey: 'bharat-audit',
      channel: 'email',
      kind: 'completion',
      status: 'simulated',
      provider: 'email_console',
      createdAt: dayAt(-2, '16:45'),
      sentAfterMinutes: 1
    },
    {
      clientKey: 'sanjeevani',
      serviceKey: 'sanjeevani-strategy',
      channel: 'email',
      kind: 'completion',
      status: 'simulated',
      provider: 'email_console',
      createdAt: dayAt(-13, '17:30'),
      sentAfterMinutes: 1
    }
  ];

  return { clients, activities, notifications };
}

/* ------------------------------------------------------------------------- */
/* Copy for the welcome / completion notifications.                           */
/* ------------------------------------------------------------------------- */

function clientTotal(record) {
  return record.services.reduce(
    (sum, service) => sum + Number(service.outsourced ?? 0) + Number(service.my ?? 0),
    0
  );
}

function itemsSummary(record) {
  return record.services
    .map((service) => {
      const amount = Number(service.outsourced ?? 0) + Number(service.my ?? 0);
      return amount > 0 ? `• ${service.name} — INR ${fmtINR(amount)}` : null;
    })
    .filter(Boolean)
    .join('\n');
}

function welcomeBody(record, channel, adminName) {
  const total = clientTotal(record);
  const validUntil = prettyDay(addDays(record.quoteIssuedOn, 15), { year: 'numeric' });
  const link = `${config.appUrl}/q/${record.quoteToken}`;
  const items = itemsSummary(record);

  if (channel === 'whatsapp') {
    return [
      `Hi ${record.name},`,
      '',
      `Thank you for choosing ${COMPANY} for ${record.business}.`,
      '',
      `Here is your quotation ${record.quoteNumber} (valid till ${validUntil}):`,
      items,
      '',
      `Total: INR ${fmtINR(total)}`,
      '',
      `View the full quotation: ${link}`,
      '',
      `We will keep you updated on every milestone here. — ${adminName}, ${COMPANY}`
    ].join('\n');
  }

  return [
    `Hi ${record.name},`,
    '',
    `Thank you for choosing ${COMPANY} for ${record.business}. We are delighted to begin this journey with you.`,
    '',
    'Here is the work we discussed and the investment involved:',
    '',
    items,
    '',
    `Quotation ${record.quoteNumber} · INR ${fmtINR(total)} · valid until ${validUntil}`,
    `You can view and download the full quotation here: ${link}`,
    '',
    'If anything needs adjusting, just reply to this email or message us on WhatsApp.',
    '',
    'Warm regards,',
    adminName,
    COMPANY,
    COMPANY_PHONE
  ].join('\n');
}

function completionBody(record, service, channel, adminName) {
  if (channel === 'whatsapp') {
    return [
      `Hi ${record.name},`,
      '',
      `Great news — your ${service.name} work for ${record.business} is complete.`,
      '',
      `Thank you for trusting ${COMPANY}. Reply here if you would like any changes or the next steps. — ${adminName}`
    ].join('\n');
  }

  return [
    `Hi ${record.name},`,
    '',
    `Good news — the ${service.name} work for ${record.business} is complete.`,
    '',
    'We hope you are happy with the result. If you would like any changes or a quick review call, simply reply to this email.',
    '',
    `Thank you for working with ${COMPANY}.`,
    '',
    'Warm regards,',
    adminName,
    COMPANY,
    COMPANY_PHONE
  ].join('\n');
}

/* ------------------------------------------------------------------------- */
/* Database work.                                                             */
/* ------------------------------------------------------------------------- */

async function loadCatalogue() {
  const { rows } = await pool.query(
    'SELECT id, lower(name) AS key FROM services_catalog WHERE is_active = true'
  );
  return new Map(rows.map((row) => [row.key, row.id]));
}

/** Insert the full demo dataset on one transaction client; returns counts. */
async function insertDemoData(tx, admin, catalogue) {
  const data = buildDemoData();

  // When a completion notification is seeded for a service, its
  // completion_notified_at should line up with that notification.
  const notificationTimes = new Map(
    data.notifications
      .filter((notification) => notification.serviceKey)
      .map((notification) => [notification.serviceKey, notification.createdAt])
  );

  // 1. Remove previous sample data only. Notifications are ON DELETE SET NULL,
  //    so they are removed explicitly before the clients (services, software
  //    and activity rows cascade with the clients).
  const removedNotifications = await tx.query(
    'DELETE FROM notifications WHERE client_id IN (SELECT id FROM clients WHERE is_sample = true)'
  );
  const removedClients = await tx.query('DELETE FROM clients WHERE is_sample = true');

  // 2. Allocate quote numbers/tokens that are unique against every existing client.
  const { rows: existing } = await tx.query('SELECT quote_number, quote_token FROM clients');
  const usedNumbers = new Set(existing.map((row) => row.quote_number).filter(Boolean));
  const usedTokens = new Set(existing.map((row) => row.quote_token).filter(Boolean));
  const missingCatalog = new Set();

  const records = [];
  let quoteSequence = 1001;

  for (const spec of data.clients) {
    let quoteNumber;
    do {
      quoteNumber = `EN-${QUOTE_YEAR}-${quoteSequence}`;
      quoteSequence += 1;
    } while (usedNumbers.has(quoteNumber));
    usedNumbers.add(quoteNumber);

    let quoteToken;
    do {
      quoteToken = randomQuoteToken();
    } while (usedTokens.has(quoteToken));
    usedTokens.add(quoteToken);

    const createdAt = dayAt(spec.createdOffset, spec.createdTime);
    const quoteIssuedOn = addDays(TODAY, spec.createdOffset);
    const welcomeSentAt =
      spec.welcomeOffset == null ? null : dayAt(spec.welcomeOffset, spec.welcomeTime ?? '10:00');
    const completedAt =
      spec.completedAt ??
      (spec.completedOffset == null ? null : dayAt(spec.completedOffset, spec.completedTime ?? '16:30'));
    const updatedAt = completedAt ?? createdAt;

    const result = await tx.query(
      `INSERT INTO clients (
         name, business_name, mobile, email, address, notes, status, next_meeting_at,
         quote_token, quote_number, quote_issued_on, welcome_sent_at, completed_at,
         is_sample, created_by, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8,
         $9, $10, $11, $12, $13,
         true, $14, $15, $16
       )
       RETURNING id`,
      [
        spec.name,
        spec.business,
        spec.mobile,
        spec.email,
        spec.address,
        spec.notes,
        spec.status,
        spec.meetingAt,
        quoteToken,
        quoteNumber,
        quoteIssuedOn,
        welcomeSentAt,
        completedAt,
        admin.id,
        createdAt,
        updatedAt
      ]
    );

    records.push({
      ...spec,
      id: result.rows[0].id,
      quoteNumber,
      quoteToken,
      quoteIssuedOn,
      createdAt,
      completedAt,
      updatedAt
    });
  }

  // 3. Client services (+ their software subscriptions).
  const serviceIds = new Map();
  let serviceCount = 0;
  let softwareCount = 0;

  for (const record of records) {
    let sortOrder = 10;

    for (const service of record.services) {
      const dueDate = service.dueOffset == null ? null : addDays(TODAY, service.dueOffset);
      const startDate = service.startOffset == null ? null : addDays(TODAY, service.startOffset);
      const serviceCompletedAt =
        service.completedAt ??
        (service.completedOffset == null
          ? null
          : dayAt(service.completedOffset, service.completedTime ?? '16:30'));

      // Guard rails for the demo data itself.
      if (service.status === 'completed' && !serviceCompletedAt) {
        throw new Error(`Demo data error: "${service.key}" is completed but has no completion date.`);
      }
      if (dueDate && dueDate < record.quoteIssuedOn) {
        throw new Error(`Demo data error: "${service.key}" is due before its client was created.`);
      }
      if (startDate && startDate < record.quoteIssuedOn) {
        throw new Error(`Demo data error: "${service.key}" starts before its client was created.`);
      }

      let serviceId = null;
      if (service.catalog) {
        serviceId = catalogue.get(service.catalog.toLowerCase()) ?? null;
        if (!serviceId) missingCatalog.add(service.catalog);
      }

      const completionNotifiedAt =
        service.completionNotified && serviceCompletedAt
          ? notificationTimes.get(service.key) ?? plusMinutes(serviceCompletedAt, 10)
          : null;

      const inserted = await tx.query(
        `INSERT INTO client_services (
           client_id, service_id, service_name, status, priority, service_type,
           due_date, start_date, vendor_name, outsourced_amount, my_amount, notes,
           sort_order, completed_at, completion_notified_at, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10, $11, $12,
           $13, $14, $15, $16, $17
         )
         RETURNING id`,
        [
          record.id,
          serviceId,
          service.name,
          service.status,
          service.priority,
          service.serviceType,
          dueDate,
          startDate,
          service.vendor ?? null,
          service.outsourced ?? 0,
          service.my ?? 0,
          service.notes ?? null,
          sortOrder,
          serviceCompletedAt,
          completionNotifiedAt,
          record.createdAt,
          serviceCompletedAt ?? record.createdAt
        ]
      );
      sortOrder += 10;
      serviceCount += 1;
      serviceIds.set(service.key, inserted.rows[0].id);

      for (const software of service.software ?? []) {
        await tx.query(
          `INSERT INTO work_software (
             client_service_id, software_name, vendor_name, subscription_amount,
             billing_cycle, notes, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
          [
            inserted.rows[0].id,
            software.name,
            software.vendor ?? null,
            software.amount ?? 0,
            software.cycle ?? 'monthly',
            software.notes ?? null,
            record.createdAt
          ]
        );
        softwareCount += 1;
      }
    }
  }

  const recordByKey = new Map(records.map((record) => [record.key, record]));

  // 4. Activity timeline (last 10 days, tied to the sample clients).
  for (const entry of data.activities) {
    const record = recordByKey.get(entry.clientKey);
    if (!record) throw new Error(`Demo data error: unknown activity client "${entry.clientKey}".`);
    const serviceId = entry.serviceKey ? serviceIds.get(entry.serviceKey) ?? null : null;

    await tx.query(
      `INSERT INTO activity_log (actor_id, client_id, entity_type, entity_id, action, message, meta, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
      [
        admin.id,
        record.id,
        serviceId ? 'client_service' : 'client',
        serviceId ?? record.id,
        entry.action,
        entry.message,
        JSON.stringify(entry.meta ?? {}),
        entry.at
      ]
    );
  }

  // 5. Notification centre history.
  for (const notification of data.notifications) {
    const record = recordByKey.get(notification.clientKey);
    if (!record) throw new Error(`Demo data error: unknown notification client "${notification.clientKey}".`);
    const service = notification.serviceKey ? record.services.find((row) => row.key === notification.serviceKey) : null;
    const serviceId = notification.serviceKey ? serviceIds.get(notification.serviceKey) ?? null : null;
    if (notification.serviceKey && !serviceId) {
      throw new Error(`Demo data error: unknown notification service "${notification.serviceKey}".`);
    }

    const isEmail = notification.channel === 'email';
    const subject = isEmail
      ? notification.kind === 'welcome'
        ? `Welcome to ${COMPANY} — your quotation ${record.quoteNumber}`
        : `${service?.name ?? 'Your service'} is complete — ${record.business}`
      : null;
    const body =
      notification.kind === 'welcome'
        ? welcomeBody(record, notification.channel, admin.name)
        : completionBody(record, service, notification.channel, admin.name);
    const delivered = notification.status === 'sent' || notification.status === 'simulated';
    const sentAt = delivered
      ? plusMinutes(notification.createdAt, notification.sentAfterMinutes ?? 1)
      : null;
    const providerMessageId =
      notification.status === 'sent'
        ? isEmail
          ? `<demo.${crypto.randomBytes(8).toString('hex')}@eneruopc.in>`
          : `wamid.demo.${crypto.randomBytes(10).toString('hex')}`
        : null;
    const quoteShareUrl = `${config.appUrl}/q/${record.quoteToken}`;
    // Mirrors the payload fields the app itself stores on notification rows.
    const payload = {
      demo: true,
      template: `${notification.kind}_${notification.channel}`,
      ...(notification.kind === 'welcome'
        ? {
            quote_number: record.quoteNumber,
            quote_url: quoteShareUrl,
            quote_token: record.quoteToken,
            items_count: record.services.filter((row) => row.status !== 'cancelled').length,
            grand_total: clientTotal(record)
          }
        : {
            service_name: service?.name ?? null,
            quote_number: record.quoteNumber,
            quote_url: quoteShareUrl
          }),
      ...(isEmail
        ? notification.status === 'simulated'
          ? { mailto_link: mailtoLink(record.email, subject, body) }
          : {}
        : { whatsapp_link: whatsappLink(record.mobile, body) })
    };

    await tx.query(
      `INSERT INTO notifications (
         client_id, client_service_id, channel, kind, recipient, subject, body,
         status, provider, provider_message_id, error, attempts,
         next_attempt_at, payload, sent_at, created_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7,
         $8, $9, $10, $11, $12,
         $13, $14::jsonb, $15, $16
       )`,
      [
        record.id,
        serviceId,
        notification.channel,
        notification.kind,
        isEmail ? record.email : String(record.mobile).replace(/\D/g, ''),
        subject,
        body,
        notification.status,
        notification.provider ?? null,
        providerMessageId,
        notification.error ?? null,
        notification.attempts ?? 1,
        notification.createdAt,
        JSON.stringify(payload),
        sentAt,
        notification.createdAt
      ]
    );
  }

  return {
    removedClients: removedClients.rowCount,
    removedNotifications: removedNotifications.rowCount,
    activeClients: records.filter((record) => record.status === 'active').length,
    completedClients: records.filter((record) => record.status === 'completed').length,
    services: serviceCount,
    software: softwareCount,
    activities: data.activities.length,
    notifications: data.notifications.length,
    quoteFirst: records[0]?.quoteNumber ?? null,
    quoteLast: records.at(-1)?.quoteNumber ?? null,
    missingCatalog: [...missingCatalog]
  };
}

/* ------------------------------------------------------------------------- */
/* Entry point.                                                               */
/* ------------------------------------------------------------------------- */

async function main() {
  console.log('');
  console.log('  Eneru CRM — demo data seed');
  console.log('  -------------------------------------');

  const admins = await pool.query(
    `SELECT id, name FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1`
  );
  if (admins.rowCount === 0) {
    console.error('');
    console.error('! No admin account found.');
    console.error('  Run `npm run setup` first to create the admin account and seed the service catalogue.');
    return 1;
  }
  const admin = admins.rows[0];
  console.log(`  Admin: ${admin.name} (${admin.id})`);
  console.log(`  Today (Asia/Kolkata): ${TODAY}`);

  const catalogue = await loadCatalogue();
  if (catalogue.size === 0) {
    console.error('');
    console.error('! The service catalogue is empty — run `npm run setup` to restore the 15 default services.');
    return 1;
  }

  const tx = await pool.connect();
  let stats;
  try {
    await tx.query('BEGIN');
    stats = await insertDemoData(tx, admin, catalogue);
    await tx.query('COMMIT');
  } catch (error) {
    await tx.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    tx.release();
  }

  console.log('');
  if (stats.removedClients > 0) {
    console.log(
      `✓ Removed previous sample data (${stats.removedClients} clients, ${stats.removedNotifications} notifications).`
    );
  } else {
    console.log('✓ No previous sample data found.');
  }
  console.log(`✓ Quotations ${stats.quoteFirst} → ${stats.quoteLast} (unique numbers and public tokens).`);
  if (stats.missingCatalog.length > 0) {
    console.warn(`! Catalogue services not found (seeded as custom): ${stats.missingCatalog.join(', ')}`);
  }
  console.log('');
  console.log(
    `Sample data ready — ${stats.activeClients} active clients, ${stats.completedClients} completed clients, ` +
      `${stats.services} services, ${stats.software} software subscriptions, ` +
      `${stats.activities} activity entries, ${stats.notifications} notifications.`
  );
  console.log('');
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error('');
  console.error('Demo seed failed:', error.message);
  if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
    console.error('Start the local database first with:  npm run db:start');
    console.error('Or point DATABASE_URL in .env at your PostgreSQL server.');
  }
  if (['28P01', '28000'].includes(error.code)) {
    console.error('Database rejected the credentials in DATABASE_URL.');
  }
  if (error.code === '42P01') {
    console.error('The database is not migrated yet. Run `npm run setup` first.');
  }
  process.exitCode = 1;
} finally {
  await closePool().catch(() => {});
}
