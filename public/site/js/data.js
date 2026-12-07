/* ==========================================================================
   Eneru — content model
   Everything the interface and the 3D stage render comes from here.
   ========================================================================== */
window.ENERU_DATA = {
  capabilities: [
    {
      id: 'ai-solutions',
      num: '01',
      family: 'Advisory',
      short: 'AI solutions',
      name: 'AI Solutions & Strategy',
      claim: 'Decide what to build before you build it.',
      description:
        'We start with the business decision, not the model. A short discovery finds where AI genuinely changes the cost, speed or quality of a process — and where a rule, a better form or a person would be cheaper. You leave with a scoped plan, a build-or-buy call, and a definition of done that can be measured. Then we build it once, for you, and deploy it on your systems.',
      specs: [
        ['Typical engagement', '2–4 week discovery'],
        ['You get', 'Opportunity map, architecture, cost model'],
        ['Commercial model', 'Custom build, fixed quote — no subscription'],
        ['Done means', 'A written spec with success measures']
      ],
      applications: 'New AI products, internal automation portfolios, feasibility reviews before a budget is committed.',
      tags: ['Discovery', 'Roadmap', 'Architecture', 'ROI'],
      tone: '#8b5cf6'
    },
    {
      id: 'ai-in-software',
      num: '02',
      family: 'Engineering',
      short: 'AI in software',
      name: 'AI Inside Your Software',
      claim: 'The model is a feature, not the product.',
      description:
        'Intelligence embedded in an application you already run: a copilot in your dashboard, search over your own data, summaries where a user used to read, classification where a user used to type. We work in your codebase, behind your auth, and we deploy it into your environment — not into a subscription we charge you for.',
      specs: [
        ['Where it lives', 'Your app, your stack, your auth'],
        ['Interfaces', 'API, streaming UI, background jobs'],
        ['Engineering', 'Retries, fallbacks, rate limits, cost caps'],
        ['Ships with', 'Feature flags, evaluation harness, source code']
      ],
      applications: 'SaaS copilots, internal tools, client portals, workflow automation.',
      tags: ['API', 'Copilot', 'Streaming', 'Production'],
      tone: '#6366f1'
    },
    {
      id: 'fine-tuning',
      num: '03',
      family: 'Models',
      short: 'Fine-tuning',
      name: 'Model Fine-Tuning',
      claim: 'A general model is a stranger to your language.',
      description:
        'When prompting is not enough — domain vocabulary, a fixed output format, one narrow task at volume — we fine-tune. Open weights or provider fine-tuning, chosen for data sensitivity and cost. We handle dataset curation, training, evaluation and a rollback path, and we say so when fine-tuning is the wrong answer.',
      specs: [
        ['Methods', 'LoRA / QLoRA, full fine-tune, distillation'],
        ['Open models', 'Llama, Mistral, Qwen families'],
        ['Commercial', 'Provider fine-tuning APIs'],
        ['Ships with', 'Versioned adapters and an eval set']
      ],
      applications: 'Domain assistants, structured extraction, tone and format control, small fast task models.',
      tags: ['LoRA', 'Dataset', 'Evals', 'Open weights'],
      tone: '#a78bfa'
    },
    {
      id: 'rag',
      num: '04',
      family: 'Knowledge',
      short: 'RAG systems',
      name: 'RAG & Knowledge Systems',
      claim: 'An answer is only as good as what it can read.',
      description:
        'Retrieval-augmented generation turns your documents into an assistant that answers from source and shows its citations. We design ingestion, chunking, embeddings, hybrid search and permission filters — then test it on the questions your team actually asks, including the ones it must refuse.',
      specs: [
        ['Sources', 'PDF, docs, wikis, tickets, databases'],
        ['Retrieval', 'Hybrid keyword and vector search'],
        ['Trust', 'Citations, access control, freshness'],
        ['Ships with', 'Ingestion pipeline and evaluation questions']
      ],
      applications: 'Policy and SOP assistants, support knowledge, onboarding, research over manuals and contracts.',
      tags: ['Embeddings', 'Vector search', 'Citations', 'pgvector'],
      tone: '#22d3ee'
    },
    {
      id: 'chatbots',
      num: '05',
      family: 'Conversational',
      short: 'Chatbots',
      name: 'Chatbots & Assistants',
      claim: 'A conversation that ends in an answer, not a loop.',
      description:
        'Web, WhatsApp or voice. We build assistants that hold a real conversation, call tools, take an action, and hand over to a human at the right moment. Guardrails, escalation and a transcript you can actually read are part of the build, not a later patch.',
      specs: [
        ['Channels', 'Web widget, WhatsApp, voice, in-app'],
        ['Actions', 'Tool calls, booking, lookup, handoff'],
        ['Guardrails', 'Scope limits, refusal, PII handling'],
        ['Ships with', 'Transcript review and a tuning loop']
      ],
      applications: 'Customer support, lead qualification, appointment booking, internal helpdesk.',
      tags: ['WhatsApp', 'Tool calling', 'Handoff', 'Guardrails'],
      tone: '#3b82f6'
    },
    {
      id: 'web-engineering',
      num: '06',
      family: 'Product',
      short: 'Web & product',
      name: 'Websites & Product Engineering',
      claim: 'If it cannot be used, it does not exist.',
      description:
        'The interface around the intelligence. Marketing sites, dashboards, portals and internal tools — designed and built to load fast, work on a phone and stay maintainable, then deployed on your infrastructure. Often this is where an AI project finally becomes usable by someone who is not you.',
      specs: [
        ['Front end', 'Semantic HTML, CSS, modern JavaScript'],
        ['Back end', 'Node.js, Python, PostgreSQL'],
        ['Quality', 'Accessibility, performance, analytics'],
        ['Ships with', 'Deploy pipeline, handover notes, source code']
      ],
      applications: 'Company sites, product dashboards, client portals, internal operations tools.',
      tags: ['Design', 'Frontend', 'Node.js', 'Accessibility'],
      tone: '#2dd4bf'
    }
  ],

  stacks: [
    {
      id: 'pytorch',
      code: 'PyTorch',
      name: 'Training & inference',
      body:
        'Where custom models are trained and served. Scripts, not notebooks, for anything that has to keep running after the demo.',
      note: 'Fine-tuning, adapters, custom inference loops.',
      tone: '#8b5cf6'
    },
    {
      id: 'llm-apis',
      code: 'LLM APIs',
      name: 'OpenAI · Anthropic · Google · open weights',
      body:
        'Frontier and open models behind one internal interface, so replacing a model is a configuration change rather than a rewrite.',
      note: 'Commercial when quality wins, open when control or cost wins.',
      tone: '#a78bfa'
    },
    {
      id: 'langchain',
      code: 'LangChain · LlamaIndex',
      name: 'Orchestration',
      body:
        'Retrieval pipelines, tool use and agent loops. Used where the framework saves real work — plain code where it would hide the failure.',
      note: 'We keep orchestration readable and debuggable.',
      tone: '#22d3ee'
    },
    {
      id: 'vector-db',
      code: 'pgvector · Qdrant',
      name: 'Retrieval layer',
      body:
        'Embeddings and hybrid search. PostgreSQL when the data already lives there; a dedicated vector store when scale or metadata filtering demands it.',
      note: 'Permissions and freshness are part of retrieval, not an extra.',
      tone: '#38bdf8'
    },
    {
      id: 'python-node',
      code: 'Python · Node.js',
      name: 'Service layer',
      body:
        'Python for data and model work, Node for the product and API. Both deployed as containers with health checks and honest logs.',
      note: 'One language per job, not one language for everything.',
      tone: '#2dd4bf'
    },
    {
      id: 'nextjs',
      code: 'React · Next.js',
      name: 'Interface',
      body:
        'Fast, accessible interfaces for products and sites — including the site you are reading, which is hand-built HTML, CSS and JavaScript with no framework at all.',
      note: 'Progressively enhanced; usable on a mid-range phone.',
      tone: '#60a5fa'
    },
    {
      id: 'docker',
      code: 'Docker · Linux · CI',
      name: 'Deployment',
      body:
        'Reproducible environments, automated checks and a deploy that can be rolled back. The boring parts are what make an AI system stay up.',
      note: 'Staging, backups, monitoring, and a runbook.',
      tone: '#818cf8'
    },
    {
      id: 'evals',
      code: 'Evals & guardrails',
      name: 'Trust',
      body:
        'Golden question sets, regression runs, refusal tests and human spot checks. A model without a test set is an opinion with a latency problem.',
      note: 'Every build leaves with an evaluation suite you can re-run.',
      tone: '#f5b043'
    }
  ],

  sectors: [
    { id: 'support', name: 'Support & service', note: 'Answer from source, escalate with context, keep the transcript.' },
    { id: 'sales', name: 'Sales & follow-up', note: 'Qualify, summarise and draft the next message — with a person approving.' },
    { id: 'documents', name: 'Documents & back office', note: 'Extract, classify and reconcile the paperwork nobody wants to read.' },
    { id: 'knowledge', name: 'Internal knowledge', note: 'One assistant over SOPs, policies and past projects, with permissions.' },
    { id: 'content', name: 'Content & marketing', note: 'First drafts grounded in your brand and product facts, not generic filler.' },
    { id: 'product', name: 'Product & engineering', note: 'Copilots, search and automation inside the software you sell.' }
  ],

  process: [
    {
      num: '01',
      title: 'Frame',
      text: 'Pick one decision worth improving. Write down how it fails today and who feels it.'
    },
    {
      num: '02',
      title: 'Baseline',
      text: 'Measure the current way — hours, error rate, response time — so the result can be argued with.'
    },
    {
      num: '03',
      title: 'Prototype',
      text: 'A thin end-to-end slice on your data in weeks, not quarters. Ugly is allowed; working is required.'
    },
    {
      num: '04',
      title: 'Ground',
      text: 'Connect the knowledge: ingestion, permissions, citations and the questions that must be refused.'
    },
    {
      num: '05',
      title: 'Tune',
      text: 'Fine-tune or re-architect if it earns it, then evaluate against the baseline you wrote in step two.'
    },
    {
      num: '06',
      title: 'Ship',
      text: 'Deploy behind flags, monitor cost and quality, keep a human in the loop, and document the handover.'
    }
  ],

  quote: {
    line: 'All models are false, some are useful.',
    author: 'George E. P. Box',
    footnote:
      'The statistician’s warning is usually quoted as “all models are wrong, but some are useful”. The longer version is the useful one: every model is an approximation, so choose the approximation that is honest about where it fails.'
  },

  /* The worked example in chapter 2: twelve past builds, three candidate
     models, and the next build to estimate. Numbers are illustrative. */
  estimateExample: {
    projects: [4.2, 6.1, 5.3, 7.4, 9.2, 6.0, 8.1, 5.6, 7.0, 10.4, 6.2, 8.3],
    next: { label: 'Next build' },
    models: [
      {
        id: 'average',
        short: 'The average',
        name: 'The average',
        tone: '#f5b043',
        line: '“Every build takes seven weeks.”',
        prediction: 7.0,
        desc:
          'Wrong on almost every project in the chart — the four-week builds and the ten-week ones alike. It is not an estimate of this project; it is a summary of the past wearing a forecast’s clothes.',
        use:
          'Useful for: a first budget envelope, and for spotting anyone who promises a two-week custom build.'
      },
      {
        id: 'line-item',
        short: 'The line-item',
        name: 'The line-item estimate',
        tone: '#22d3ee',
        line: '“This scope is 6.6 weeks — call it five to eight.”',
        prediction: 6.6,
        range: [5.8, 7.4],
        offsets: [1.05, 0.97, 1.09, 0.94, 1.03, 1.08, 0.96, 1.02, 1.1, 0.95, 1.06, 0.98],
        desc:
          'Built from the actual scope: requirements, integrations, data work, testing. Wrong every single time, usually by less than a week. That is why it is the estimate we would put a date against.',
        use:
          'Useful for: the quote, the delivery plan, and the honest conversation about what to cut when the range matters.'
      },
      {
        id: 'memory',
        short: 'The memorised',
        name: 'The memorised history',
        tone: '#8b5cf6',
        line: '“Four weeks, two days — project six looked just like this.”',
        prediction: 4.3,
        desc:
          'Perfect on the twelve builds it has already seen, because it simply remembers them. Ask it about the thirteenth and it answers with the nearest memory. Precision is not accuracy, and a demo is not a delivery plan.',
        use:
          'Useful for: nothing we would promise a client. It is the estimate that looks best and fails first.'
      }
    ]
  },

  /* Homepage outcome lines — the visitor's questions answered in one scan. */
  outcomes: [
    'Answers from your own documents',
    'Automates the repetitive queue',
    'Ships inside your product'
  ],

  /* Proof band. Ships as evidence of method, not client claims — replace or
     extend with permissioned case studies when you have them. */
  proof: {
    kicker: 'Evidence, not adjectives',
    title: 'How we prove it works before you pay for it.',
    intro:
      'We do not publish client names without permission. What we can show is how a build is de-risked before you commit to one.',
    evidence: [
      {
        tag: '01 / Evaluation',
        title: 'A test set before a launch date',
        body:
          'A golden question set, regression runs and refusal tests. The evaluation report is handed over with the build, so “it works” is a number you can check.'
      },
      {
        tag: '02 / Grounding',
        title: 'Answers you can check',
        body:
          'Retrieval with permissions, citations and freshness checks — the model answers from your sources, not from its memory of the internet.'
      },
      {
        tag: '03 / Handover',
        title: 'Yours to run',
        body:
          'Source code, architecture notes, a deployment runbook and a handover session. It runs on your systems, in your accounts.'
      }
    ],
    deliverables: [
      'Source code',
      'Architecture notes',
      'Evaluation report',
      'Deployment runbook',
      'Handover session'
    ],
    cta: { label: 'Ask for the case pack', href: '#contact' }
  },

  /* Optional, permissioned client cases. Shape:
     { sector, problem, build, outcome, duration, permissioned: true }
     Leave empty to hide the grid. Never invent client names or numbers. */
  caseStudies: [],

  /* Commercial model band. Numbers stay hidden until you enable pricing. */
  engagement: {
    kicker: 'Commercial model',
    title: 'One build. One quote. Yours.',
    intro:
      'No subscription, no per-seat pricing, no “platform fee”. We scope the work, fix a price, build it and hand it over.',
    steps: [
      {
        n: '01',
        title: 'Scoping sprint',
        body:
          'A short, fixed-fee engagement. You get a written scope, an architecture, an estimate range and a fixed build quote before committing to a build.'
      },
      {
        n: '02',
        title: 'Fixed build quote',
        body:
          'Scope, milestones, dates and price agreed up front. If the scope changes, we re-quote before doing the work — not after.'
      },
      {
        n: '03',
        title: 'Build & handover',
        body:
          'Deployed on your systems, with source, documentation and a handover session. You keep what we build.'
      }
    ],
    included: [
      'Custom scope',
      'One fixed price',
      'Deployed on your infrastructure',
      'Source + documentation',
      'No subscription or per-seat pricing'
    ],
    pricing: {
      enabled: false,
      scoping: '',
      buildsFrom: '',
      note: ''
    }
  },

  faq: [
    {
      q: 'What does a custom build cost?',
      a: 'It depends on the scope, so we do not publish a price list. We start with a short scoping sprint at a fixed fee. From it you get a written scope, an architecture, an estimate range and a fixed build quote. You approve the quote before any build work starts.'
    },
    {
      q: 'How long does it take?',
      a: 'Most of our builds run four to ten weeks. Scoping is days, not months, and you see working software early — a thin end-to-end slice on your own data before the full build.'
    },
    {
      q: 'Where does our data live?',
      a: 'Wherever you need it: your cloud, your servers, or a dedicated environment we set up for you. We do not train shared models on your data, access is limited to the people doing the work, and anything sensitive is covered by an NDA.'
    },
    {
      q: 'What if the prototype does not work?',
      a: 'That is exactly what the scoping sprint and the evaluation set are for. If the numbers do not support the use case, we say so and you stop after the sprint — no build contract. Every engagement has a written definition of done and an evaluation before launch.'
    },
    {
      q: 'Who maintains it after launch?',
      a: 'You own the build: source code, architecture notes and a deployment runbook are handed over. A support window is agreed in the proposal. There is no subscription and no lock-in.'
    },
    {
      q: 'Can you work with our existing stack and team?',
      a: 'Yes. We work inside your codebase, behind your authentication and on your infrastructure. If you have an in-house team, we can pair with them during the build or hand over fully at the end.'
    }
  ],

  contact: {
    email: 'bhagyashree@eneruopc.in',
    site: 'eneruopc.in',
    siteUrl: 'https://www.eneruopc.in',
    phone: '',
    // Set to the published WhatsApp number in international format without
    // punctuation, e.g. '9198XXXXXXXX'. While empty, the primary CTA falls
    // back to the enquiry form (no broken wa.me link is ever rendered).
    whatsapp: '',
    location: 'India · replies within one working day'
  },

  disclosure:
    'No autonomous systems running unsupervised. No accuracy promise without a data set to measure it on. No AI where a rule, a form or a person would do the job cheaper. And no lock-in: the models are chosen per project and kept replaceable.'
};
