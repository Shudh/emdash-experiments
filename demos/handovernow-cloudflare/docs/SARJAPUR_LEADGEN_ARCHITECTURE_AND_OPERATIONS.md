# HandoverNow — Sarjapur Road Prime Flat Lead Generation

## Architecture, source-code walkthrough, security model, deployment history, production operations, and developer handover

**Status:** Deployed and manually smoke-tested in production on 26 November 2026  
**Repository:** [`Shudh/emdash-experiments`](https://github.com/Shudh/emdash-experiments)  
**Working branch:** [`feat/wf1-chatbotify-test-corridor`](https://github.com/Shudh/emdash-experiments/tree/feat/wf1-chatbotify-test-corridor) — deliberately **not** `main`  
**Application directory, relative to repository root:** `demos/handovernow-cloudflare/`  
**Developer's Ubuntu directory:** `~/PycharmProjects/emdash-experiments/demos/handovernow-cloudflare/`  
**Cloudflare Worker:** `handovernow-cms`  
**Production Worker version reported by Wrangler:** `85fcbabc-db79-40b4-b2cf-a2dd62670161`  
**Public form:** <https://www.handovernow.com/r/furnished-flat>  
**POST endpoint:** `https://www.handovernow.com/api/lead-inquiries`  
**Deployment status:** Actual production submission, management email delivery, and conditional WhatsApp handoff were observed working. This is **not** a claim of full adversarial security testing.

> **Source-of-truth note:** The source-code explanations here were checked against the exact files on the branch above as of 26 November 2026. The six leadgen source/SQL files in the reviewed release ZIP matched GitHub blob hashes exactly. The operational history comes from the observed terminal outputs and production screenshots during this deployment. The GitHub branch is the authoritative source for subsequent edits. No private API tokens, Turnstile secret values, or the owner's real WhatsApp number belong in this document.
>
> **Documentation placement:** Commit this Markdown file as `demos/handovernow-cloudflare/docs/SARJAPUR_LEADGEN_ARCHITECTURE_AND_OPERATIONS.md` on the **same feature branch**. It does not need to be deployed to Cloudflare merely to exist in Git.

### Git blob fingerprints of the inspected release source

These Git object hashes identify the exact file contents inspected for this handbook. If a future branch revision differs, re-audit the corresponding section instead of assuming the implementation is unchanged.

| Relative source path | Git blob SHA-1 |
|---|---|
| `src/lib/leadgen/core.ts` | `9ed40f4e60ddf31d37941f54d6de1cbfd3481205` |
| `src/lib/leadgen/service.ts` | `29f10755f6568fe41160b495f7633324b99c71cd` |
| `src/lib/leadgen/core.test.ts` | `42fa060beecd0bda64ac76b51b5ec1764be180ed` |
| `src/pages/api/lead-inquiries.ts` | `908187f411bc851b4fa29880876cbe79beeff669` |
| `src/pages/r/furnished-flat.astro` | `dc9b8fa9847315f2347cc6ea42ed41f9bf207c86` |
| `migrations/leadgen/0001_create_lead_inquiries.sql` | `a5da67491968e2e5115da21feeaf6c2b66a35404` |
| `wrangler.jsonc` | `e4b716fc0a5a5f31b7f9e3d7d93955bab70b4cbc` |

The photographed JPEG is intentionally not duplicated into this handbook. Its location is `public/images/sarjapur-road-prime-flat.jpg` in the repository.

---

## 1. Why the feature exists

The immediate commercial need was to collect **direct rental enquiries for one furnished flat** promoted through Reddit, Facebook, and Instagram, with minimal friction and minimal operating cost. A prospective renter needs a mobile-friendly page where they can supply their name, WhatsApp number, optional email, employment and occupation, household/occupants, intended duration, expected move-in date, and permission to be contacted. The owner wants a structured notification immediately, a record in a database under their control, and an optional direct WhatsApp conversation with qualifying applicants.

This is intentionally **not** a full rental marketplace and **not** the WF1 rental workflow. Applicants do not sign in, become EmDash users, create WF1 interests, receive workflow cards, or trigger the existing tenancy state machine. The initial release is one listing with one public form, one POST API, one isolated D1 database, one management email destination, and one optional applicant-initiated WhatsApp handoff. The design optimizes launch speed, transparency, isolation of applicant information, and the ability to expand later without contaminating existing CMS collections.

### In-scope behavior

- Public landing page with actual property photograph, four-month minimum stay disclosure, mobile layout, accessibility labels, and social Open Graph preview tags.
- A `source` query parameter normalized to `reddit`, `facebook`, `instagram`, or `direct`.
- Server-side CSRF/origin protections, streaming JSON body cap, Cloudflare IP extraction, D1-backed rate limiting, honeypot, form-time gate, and Cloudflare Turnstile verification.
- Input validation, qualification into `priority` or `review`, deduplicated storage, notification email to the fixed owner destination, and reference-based acknowledgement.
- A `wa.me` link **only for priority leads**, using a phone number held in a Cloudflare Worker secret.

### Explicitly out of scope

- Applicant accounts, identity verification, rental payment, tenancy booking, an applicant dashboard, an owner CRUD dashboard, workflow creation, WF1 state transitions, CMS collections, automatic WhatsApp sends, and native Facebook/Instagram lead ads.
- No guarantee of applicant phone ownership; a WhatsApp URL merely allows the user to initiate a conversation.
- No automatic email retries or sophisticated analytics warehouse.
- No server-side capacity/availability decision or posted rent/deposit figure.

### Non-goals imposed by the production environment

**Do not create another Worker or domain** for this initial feature. **Do not touch `main`.** Do not alter `src/worker.ts`, `astro.config.mjs`, `package.json`, `seed/seed.json`, existing `src/pages/wf1/` and `src/pages/test-corridor/`, EmDash collections, or the real `handovernow_cms` schema. This was an additive feature on the existing `handovernow-cms` Worker.

---

## 2. Whole-system architecture

```mermaid
flowchart TB
    R[Reddit post or rental thread]
    F[Facebook post or rental group]
    I[Instagram Story link or profile link]
    R --> P
    F --> P
    I --> P
    P[Public GET /r/furnished-flat]
    P --> B[Browser form and Turnstile widget]
    B -->|POST JSON and X-EmDash-Request| A[POST /api/lead-inquiries]
    A --> C[Existing mutation guard and shared form guard]
    C -->|Verify token| T[Cloudflare Turnstile siteverify]
    C -->|Enforce IP rate| L[(handovernow_leads D1)]
    C --> S[LeadIntakeService]
    S --> V[Validator and qualification policy]
    V --> L
    S --> E[Cloudflare Email Sending]
    E --> M[Verified management Gmail]
    S -->|Priority response only| W[Browser displays wa.me link]
    W -->|Applicant clicks and presses Send| WA[WhatsApp conversation]
    W -.->|No automatic send| WA
    X[(Original handovernow_cms D1)]
    Y[(Original R2 media)]
    K[(Existing SESSION KV)]
    O[Existing EmDash and WF1 routes]
    O --- X
    O --- Y
    O --- K
```

**Important nuance:** The new API and the existing EmDash/WF1 routes share one deployed Worker and its infrastructure account. They do **not** share the same applicant data tables. This is database/binding isolation, **not** process-level or account-level isolation. Because it is one Worker, the entire Worker build must be regression-tested whenever the leadgen application is deployed.

### Resource inventory — identifiers that matter

| Purpose | Binding or setting | Actual resource/configuration |
|---|---|---|
| Existing app Worker | `name` | `handovernow-cms` |
| Original CMS D1 | `handovernow_cms` | Database `handovernow_cms`; UUID `0fd136d2-d98f-4ea2-be6a-600b300d1b6f` |
| Dedicated lead D1 | `LEADGEN_DB` | Database `handovernow_leads`; UUID `2d9734c7-2ae1-497a-9d86-f5daf5620b41` |
| Existing sessions KV | `SESSION` | Namespace ID `f49ee7cc085044918109bfce353698d0` |
| Original media R2 | `handovernow_cms_media` | Bucket `handovernow-cms-media` |
| Sending email | `LEAD_ALERT_EMAIL` | Fixed `leads@handovernow.com` → verified `shudh.datta@gmail.com` |
| Owner WhatsApp | `HANDOVERNOW_LEAD_WHATSAPP_TO` | **Dashboard-managed encrypted Worker secret**, never in source control |
| Turnstile public site key | environment key, see Section 10 | Displayed in browser and allowed for target hostname |
| Turnstile server secret | environment key, see Section 10 | Dashboard/Worker secret; not in Git |
| Static assets | `ASSETS` | Astro Cloudflare generated asset binding |

Routes from the successful deployment output: `handovernow.com`, `www.handovernow.com`, and `cms.handovernow.com`, plus the Worker development hostname `handovernow-cms.shudh-datta.workers.dev`. The deployment did **not** register a new domain.

---

## 3. Repository layout and developer reading order

All relative paths below are relative to **`demos/handovernow-cloudflare/`**.

```text
.
├── astro.config.mjs                         [existing, unchanged]
├── package.json                             [existing, unchanged]
├── wrangler.jsonc                           [existing, edited manually]
├── src/
│   ├── worker.ts                            [existing, unchanged]
│   ├── pages/
│   │   ├── r/
│   │   │   └── furnished-flat.astro          [new public page]
│   │   └── api/
│   │       ├── lead-inquiries.ts             [new public POST API]
│   │       └── _domain-route-utils.ts       [existing shared mutation guard]
│   └── lib/
│       ├── leadgen/
│       │   ├── core.ts                       [new pure business rules]
│       │   ├── core.test.ts                  [new unit tests]
│       │   └── service.ts                    [new D1/email orchestration]
│       └── wf1/security/
│           ├── form-guard.ts                 [existing reused guard]
│           ├── turnstile.ts                  [existing Turnstile helper]
│           ├── runtime-env.ts                [existing Worker environment helper]
│           └── rate-limit.ts                 [existing IP utility]
├── migrations/leadgen/
│   └── 0001_create_lead_inquiries.sql       [new schema for new D1]
├── public/images/
│   └── sarjapur-road-prime-flat.jpg         [new real property image]
└── docs/
    └── SARJAPUR_LEADGEN_ARCHITECTURE_AND_OPERATIONS.md [this handover]
```

**Read in this order:** `core.ts` → `service.ts` → `lead-inquiries.ts` → `furnished-flat.astro` → SQL migration → `wrangler.jsonc` → the four reused security utilities → this document's incident/deployment record.

### Tracked changes deliberately limited

Eight new/modified feature assets were committed in the original feature commit: the public JPEG, `wrangler.jsonc`, SQL migration, `core.test.ts`, `core.ts`, `service.ts`, `lead-inquiries.ts`, and `furnished-flat.astro`. Before committing, three obsolete bootstrap artifacts were deliberately **deleted without versioning**:

- `README-DEPLOY.md` — contained an outdated secrets-file deployment route.
- `scripts/leadgen/configure-production-bindings.mjs` — an unnecessary interactive config-modification helper.
- `public/images/PUT_REAL_JPEG_HERE.txt` — a placeholder after the actual image was supplied.

Do not resurrect those files as prerequisites. The final production method is **manual `wrangler.jsonc` configuration + dashboard-managed WhatsApp secret + normal Astro build and Wrangler deploy**.

---

## 4. File: `src/lib/leadgen/core.ts` — domain rules

**Role:** Pure TypeScript logic. No database connection, HTTP requests, browser access, or Cloudflare imports. This file is reusable outside Workers and intentionally easy to unit-test.

[Open committed `core.ts`](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/lib/leadgen/core.ts)

### `SARJAPUR_LISTING`

An `as const` descriptor sets the one-listing contract: key `sarjapur-road-prime-flat`, title `Sarjapur Road Prime Flat`, location `Sarjapur Road, Bengaluru`, `minimumMonths = 4`, and `maximumFormOccupants = 8`. It is intentionally not an inventory model: it carries no rent, deposit, exact unit number, or availability calendar. The minimum-four-month value is a **qualification threshold**, not an absolute rejection of shorter applications (see below).

### Literal unions and interfaces

| Definition | Allowed values / contract | Use |
|---|---|---|
| `EmploymentStatus` | `salaried`, `self_employed`, `student`, `between_jobs`, `retired`, `other` | Normalized applicant category |
| `HouseholdType` | `individual`, `couple`, `family`, `sharing`, `other` | Occupancy context |
| `LeadSource` | `reddit`, `facebook`, `instagram`, `direct` | Attribution; unknown values become `direct` |
| `QualificationStatus` | `priority`, `review` | Fast-track vs manual follow-up |
| `LeadApplication` | Name, phone, email, employment, occupation, household, occupants, stay months, move-in date, source, consent | Normalized validated input |
| `QualificationResult` | `status`, `reasons[]`, `whatsappOffered` | Lead policy decision |

### `LeadSubmissionError`

A typed error containing HTTP `statusCode`, machine-readable `errorCode`, and user-facing `message`. The API maps it to JSON without showing internal SQL or Worker exceptions. This class is **not** a logging framework; error persistence is not implemented.

### `LeadApplicationValidator.validate(payload)`

The single entry point for business validation. It rejects anything other than a non-null plain JSON object and then reads/normalizes every field. The private helpers have deliberately narrow responsibilities:

| Function | Input rule | Normalized result / failure |
|---|---|---|
| `readText(fields,key,min,max)` | Must be a string unless optional-and-missing; trim and collapse whitespace | Name: 2–90 chars; occupation: 0–100 chars; otherwise `INVALID_FIELD` |
| `normalizePhone(raw)` | Ten Indian digits; `91` + ten digits; or `+` + 8–15 international digits after permitted formatting cleanup | Canonical `+91...` or `+...`; invalid → `INVALID_PHONE` |
| `normalizeEmail(raw)` | Optional; email-like regex and ≤254 chars | Lowercase, trimmed; missing → empty string; invalid → `INVALID_EMAIL` |
| `readEmploymentStatus` | Strict enumeration | Invalid → `INVALID_EMPLOYMENT` |
| `readHouseholdType` | Strict enumeration | Invalid → `INVALID_HOUSEHOLD` |
| `readSource` | `reddit`, `facebook`, `instagram` allowed | Any other input → `direct` |
| `readInteger` | Finite whole-number, inclusive bounds | Occupants 1–8; stay 1–60 months; invalid → `INVALID_NUMBER` |
| `readMoveInDate` | Exact `YYYY-MM-DD`, real calendar date, not before current **UTC** calendar day | Invalid → `INVALID_DATE`; past → `PAST_MOVE_IN_DATE` |
| `consent` | Must be literal boolean `true` | Missing/false → `CONSENT_REQUIRED` |
| Conditional occupation requirement | Required when `salaried` or `self_employed` | At least two characters, otherwise `OCCUPATION_REQUIRED` |

**Implementation nuance:** Date validation compares with **UTC's current date**, not Bengaluru local midnight. Near the UTC/IST date boundary, local-day expectations can differ. A future change should decide whether move-in dates use property-local calendar semantics and add timezone tests. This is not a claim that today's production submission failed—it succeeded.

**Implementation nuance:** A `stayMonths` value of `1`, `2`, or `3` is **valid input**, not an automatic 422. It is accepted and sent for review. The browser's help text says the minimum is generally four months, and the priority policy separately decides whether to offer WhatsApp.

### `LeadQualificationPolicy.evaluate(lead)`

A deterministic rule applied **after** validation, before persistence:

| Employment | Stay months | Result | Offer owner WhatsApp? |
|---|---:|---|---|
| Salaried | ≥4 | `priority` | Yes |
| Self-employed | ≥4 | `priority` | Yes |
| Salaried/self-employed | <4 | `review` | No |
| Student, retired, between jobs, other | Any allowed duration | `review` | No |

For a short stay, it adds a duration reason; for non-priority employment, it adds an individual-follow-up reason. All leads can still be recorded. This policy is a **marketing triage rule**, not a creditworthiness assessment and not a guarantee of eligibility or availability.

```mermaid
flowchart TD
    A[Validated lead] --> B{Stay at least 4 months?}
    B -->|No| R[Review]
    B -->|Yes| C{Salaried or self-employed?}
    C -->|No| R
    C -->|Yes| P[Priority]
    R --> D[Save and notify owner]
    P --> D
    D --> E{Priority and valid owner phone secret?}
    E -->|Yes| W[Include wa.me link in response]
    E -->|No| N[Saved acknowledgement without link]
```

### `OwnerWhatsAppLinkFactory.create(ownerPhone, reference, applicantName)`

- Removes non-digits from the configured owner number and accepts only 8–15 digits beginning with a nonzero digit.
- Builds `https://wa.me/<owner-number>?text=<URL-encoded-message>`.
- Current message contains the listing title, unique `HN-...` reference, and applicant name.
- Returns `null` if the secret is absent/invalid.

This code **does not send WhatsApp messages**. The browser opens the URL only after an applicant clicks; the applicant must still press **Send**. The website never verifies control of the applicant's WhatsApp account. The current WhatsApp message is intentionally shorter than the structured management email; enriching it is future work, not part of the production-tested baseline.

---

## 5. File: `src/lib/leadgen/service.ts` — persistence and side effects

**Role:** Implements D1 access, notification delivery, and submission orchestration without coupling the pure domain rules to a specific SDK. The small structural interfaces (`D1StatementLike`, `D1DatabaseLike`, `EmailSenderLike`) are the dependency-injection seam for tests and future portability.

[Open committed `service.ts`](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/lib/leadgen/service.ts)

### Interfaces and objects

| Name | Purpose |
|---|---|
| `D1StatementLike` | Minimal prepared-statement contract: `bind`, `first`, `run` |
| `D1DatabaseLike` | Minimal D1 contract: `prepare(sql)` |
| `EmailSenderLike` | Minimal email contract: `send({from,to,subject,text})` |
| `LeadRuntime` | Optional binding references: `LEADGEN_DB`, `LEAD_ALERT_EMAIL`, `HANDOVERNOW_LEAD_WHATSAPP_TO` |
| `SavedLead` | Reference, whether newly created, normalized application, qualification |
| `LeadIntakeResponse` | Reference, duplicate flag, qualification status, nullable WhatsApp URL |

These interfaces are **not** a replacement for the Cloudflare runtime; they describe the subset that the feature calls.

### `LeadInquiryRepository.enforceRateLimit(ipAddress)`

1. Compute `floor(Date.now() / 600000)` — a fixed ten-minute UTC/epoch bucket.
2. Compute SHA-256 of the client IP; build a key `<ip-hash>:<bucket-number>`.
3. Execute an atomic D1 upsert in `lead_rate_limits` with `RETURNING attempts`.
4. Allow attempts 1–12 inclusive; attempt 13+ yields HTTP 429 `RATE_LIMITED`.
5. With a 2% probability, best-effort delete entries whose `last_seen_at` is older than two days. Cleanup errors are swallowed, so genuine applications are not discarded due to housekeeping.

**Important:** This rate counter runs **before** Turnstile validation, so malformed/bot submissions count too. Multiple legitimate users sharing the same public IP can consume one another's allowance. The limit is per **IP and bucket**, not per person, email or device, and a new bucket resets the count. It is not a complete defense against distributed IP attacks.

### `LeadInquiryRepository.save(application, qualification)`

1. Generate an ISO UTC timestamp; take its `YYYY-MM-DD` portion as the deduplication day.
2. Hash `<listing-key>|<normalized-whatsapp-phone>|<UTC-day>` with SHA-256 to form the unique `dedupe_key`.
3. Generate a human-facing reference of the form `HN-` plus ten uppercase hexadecimal characters from `crypto.randomUUID()`.
4. Attempt a parameter-bound `INSERT ... ON CONFLICT(dedupe_key) DO NOTHING RETURNING reference`.
5. If newly inserted: return `created: true` with the just-validated lead and qualification.
6. Otherwise: query existing reference/status by `dedupe_key`, return `created: false`, and reconstruct eligibility from the **stored** qualification status.

**Precise dedupe semantics:** Same normalized phone + same listing + same UTC day yields one row. The second submission does **not** update the stored employment, contact details, source, move-in date, or consent timestamp. It does **not** trigger another notification email. It returns the original reference and old priority/review status. If it is priority, the WhatsApp greeting can use the **current request's name**, even if the stored row's name differs. This is a known design tradeoff, not a statement that the database has been updated on retry.

**Uniqueness:** The SQL `UNIQUE(dedupe_key)` constraint enforces dedupe even during concurrent submissions. There is no special recovery for an extremely unlikely primary-key collision in the generated reference. The dedupe key hashes a phone number but is **not keyed/HMACed**; anyone with privileged access to the database already has the raw contact field. Hashing is used for deterministic indexing, not as a standalone anonymization guarantee.

### `LeadInquiryRepository.markEmail(reference, status)`

Updates `email_status` to `sent` or `failed` after the notification attempt. The schema initializes it as `pending`. An update failure is logged and does not retroactively invalidate a successfully persisted lead. This is not an email outbox or delivery-tracking service.

### `LeadEmailNotificationService.notify(savedLead)`

Fixed sender: `leads@handovernow.com`. Fixed destination: `shudh.datta@gmail.com`. Subject: `Rental enquiry <reference> — <priority|review>`.

The plain-text body includes: reference, receipt timestamp, source, name, WhatsApp number, optional email, employment, occupation/employer, household type, occupant count, requested months, expected move-in date, qualification, reason, and a warning that offering a WhatsApp link does not mean a message was sent.

If the email binding is missing, `notify()` logs and returns `false`. On provider exception, it logs the exception **type**, not the complete applicant details, and returns `false`. The intake request can still succeed after email failure because database persistence is treated as the primary success criterion. `sent` means **the send API resolved successfully**, not proof that Gmail put the message in the inbox; the live test did additionally observe actual inbox delivery.

### `LeadIntakeService`

Constructor checks that `LEADGEN_DB` is bound and usable, then instantiates validator, policy, repository, notifier, and WhatsApp factory. It reads the owner number from `environment.HANDOVERNOW_LEAD_WHATSAPP_TO`; no filesystem reads and no per-request Cloudflare secret API calls occur.

`enforceRateLimit(ip)` delegates to the repository. `submit(body)` validates, evaluates qualification, saves, **notifies only if the row is new**, marks send status best-effort, computes the conditional WhatsApp URL, and returns a compact response. The returned JSON deliberately excludes the applicant's full contact record.

```mermaid
sequenceDiagram
    autonumber
    participant A as API route
    participant S as LeadIntakeService
    participant V as Validator
    participant Q as Qualification policy
    participant D as LeadInquiryRepository
    participant DB as handovernow_leads D1
    participant E as Email Sending
    participant W as WhatsApp link factory
    A->>S: submit(validated-guard JSON)
    S->>V: validate(body)
    V-->>S: normalized LeadApplication
    S->>Q: evaluate(application)
    Q-->>S: priority or review
    S->>D: save(application, decision)
    D->>DB: INSERT with unique dedupe_key
    alt First submission today
        DB-->>D: new reference
        D-->>S: created = true
        S->>E: notify details to fixed Gmail
        E-->>S: accepted or error
        S->>D: markEmail(sent or failed)
        D->>DB: UPDATE email_status
    else Same listing + phone + UTC day
        DB-->>D: conflict; retrieve stored record
        D-->>S: created = false, original reference/status
        Note over S,E: No second notification email
    end
    opt Priority and owner number valid
        S->>W: create wa.me URL
        W-->>S: optional chat URL
    end
    S-->>A: reference, duplicate, qualificationStatus, whatsappUrl
```

---

## 6. File: `src/pages/api/lead-inquiries.ts` — HTTP boundary

**Route:** Astro filesystem route for `POST /api/lead-inquiries`, with `export const prerender = false`.

[Open committed API source](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/pages/api/lead-inquiries.ts)

### Exact middleware/processing order

1. `withRentalMutationGuard(context, async () => undefined)` — reuses the existing EmDash/WF1 mutation header and same-origin policy.
2. `getRuntimeEnvFromLocals(context.locals)` — obtains Cloudflare Worker environment bindings.
3. `new LeadIntakeService(environment)` — ensures the lead D1 binding is present.
4. `readClientIp(request)` — requires a syntactically valid `CF-Connecting-IP` value; otherwise 503, without falling back to untrusted arbitrary client-supplied headers.
5. `readSafeJson(request)` — requires `application/json`, rejects a declared excessive Content-Length, **streams** body to cap actual bytes at 8192, decodes and parses JSON, requires an object rather than array/null.
6. `service.enforceRateLimit(clientIp)` — D1 upsert and per-IP/ten-minute check.
7. `validateSharedFormGuard(...)` — honeypot, form-time gate (8 seconds by default), and mandatory server-side Turnstile. `requirePhone: false` means the shared guard does not impose its legacy `phone` field; `LeadApplicationValidator` separately requires `whatsappPhone`.
8. `service.submit(body)` — normalize, qualify, persist, notify, and prepare optional WhatsApp link.
9. Return HTTP 201 JSON with `Cache-Control: no-store`.
10. Map `LeadSubmissionError` explicitly; map legacy `DomainError` and other failures through shared `jsonError()` with `no-store` added.

### What each boundary helper actually does

| Helper | Input | Output/behavior |
|---|---|---|
| `responseJson(status,body)` | Status and JSON-serializable object | `application/json; charset=utf-8`, `Cache-Control: no-store` |
| `readClientIp(request)` | Cloudflare `CF-Connecting-IP` | IP string, or 503 `CLIENT_IP_MISSING` |
| `readSafeJson(request)` | HTTP request stream | Plain object; 413 over 8192 bytes, 415 wrong media type, 400 empty/malformed/non-object |
| `POST(context)` | Astro API context | Full guarded flow, 201 success or typed error JSON |

### Example success response (illustrative values, not a live secret)

```json
{
  "ok": true,
  "data": {
    "reference": "HN-ABC1234567",
    "duplicate": false,
    "qualificationStatus": "priority",
    "whatsappUrl": "https://wa.me/919900001234?text=Hello%2C%20I%20submitted%20a%20rental%20enquiry%20for%20Sarjapur%20Road%20Prime%20Flat.%20Reference%3A%20HN-ABC1234567.%20My%20name%20is%20Example%20Applicant."
  }
}
```

The sample number above is fictitious. In real responses, the owner's configured WhatsApp number becomes visible to **priority** applicants through the handoff URL. Treat it as a business contact number, not an indefinitely secret credential.

### Error shapes and security meaning

| Condition | Expected HTTP status / code | Where enforced |
|---|---|---|
| Missing `X-EmDash-Request: 1` | 403 / `CSRF_REJECTED` | `_domain-route-utils.ts` |
| Explicit cross-origin `Origin` | 403 / `CSRF_REJECTED` | `_domain-route-utils.ts` |
| Missing/malformed Cloudflare client IP | 503 / `CLIENT_IP_MISSING` | API |
| Wrong Content-Type | 415 / `CONTENT_TYPE` | API |
| Body >8192 bytes | 413 / `FORM_TOO_LARGE` | API |
| Missing JSON body | 400 / `EMPTY_BODY` | API |
| Invalid JSON | 400 / `INVALID_JSON` | API |
| JSON not an object | 400 / `INVALID_BODY` | API |
| Over 12 hits in 10-minute IP bucket | 429 / `RATE_LIMITED` | `service.ts` |
| Honeypot populated | 403 / `FORM_SPAM_REJECTED` | Shared WF1 guard |
| Missing timing field | 422 / `FORM_TIME_REQUIRED` | Shared WF1 guard |
| Submission under 8 seconds according to submitted timestamp | 429 / `FORM_TOO_FAST` | Shared WF1 guard |
| Missing Turnstile token | 403 / `TURNSTILE_REQUIRED` | Shared WF1 guard |
| Turnstile verification rejected | 403 / `TURNSTILE_FAILED` | Shared WF1 guard |
| Missing Turnstile server secret | 500 / `TURNSTILE_NOT_CONFIGURED` | Shared WF1 guard |
| Invalid applicant field/consent | 422 / field-specific code | `core.ts` |
| Unexpected exception | 500 / `INTERNAL_ERROR` | Shared API error mapper |

**CSRF nuance:** `X-EmDash-Request` is a simple fixed header, **not** a cryptographic anti-CSRF token; the request Origin comparison helps when the browser provides Origin. Missing Origin is permitted by the shared utility. The key independent anti-bot gate is **server-validated Turnstile**, plus throttling and validation. Do not advertise this as a mathematically unforgeable anti-abuse system.

**Exception nuance:** The server-side `LeadIntakeService` constructor happens before `readSafeJson()` and rate-limit validation. If the D1 binding is missing, requests fail early with generic 500 and will not proceed to email or validation.

```mermaid
sequenceDiagram
    autonumber
    participant U as Browser
    participant CF as Cloudflare Worker/Astro API
    participant G as Existing WF1 guards
    participant D1 as Lead D1
    participant TV as Turnstile siteverify
    participant INT as LeadIntakeService
    participant EM as Email Sending
    U->>CF: POST /api/lead-inquiries (JSON + custom header)
    CF->>G: Validate header and Origin
    G-->>CF: Accepted or 403
    CF->>CF: Resolve bindings, IP, and bounded JSON
    CF->>D1: Increment IP rate bucket
    D1-->>CF: attempts 1..12 or 429
    CF->>G: Honeypot and elapsed-time checks
    G->>TV: Verify submitted Turnstile token
    TV-->>G: success or failure
    alt Guard failure
        G-->>CF: DomainError
        CF-->>U: Error JSON; no lead inserted
    else Guards passed
        CF->>INT: submit(body)
        INT->>D1: INSERT or deduplicate
        opt New row
            INT->>EM: Management notification
            INT->>D1: Update email_status
        end
        INT-->>CF: reference and optional WhatsApp URL
        CF-->>U: HTTP 201; ok true
    end
```

---

## 7. File: `src/pages/r/furnished-flat.astro` — public page and browser code

**Route:** `GET /r/furnished-flat` on any configured production hostname. The marketing canonical is `https://www.handovernow.com/r/furnished-flat`.

[Open committed Astro page](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/pages/r/furnished-flat.astro)

### Astro frontmatter

- Imports `SARJAPUR_LISTING`, existing `getRuntimeEnvFromLocals`, and Turnstile public key lookup.
- Sets `prerender = false`, making this a server-rendered endpoint.
- Adds `Cache-Control: no-store` to the page response.
- Displays the form only when a Turnstile **site key** is configured. If it is absent, the page displays a temporary-unavailability notice rather than an unprotected form.

### Social metadata and image

- `<title>` uses the listing title + HandoverNow.
- Canonical URL and `og:url` omit campaign attribution query parameters.
- `og:title`/`og:description` describe the rental enquiry, not a guaranteed tenancy booking.
- `og:image` points to the real image at `/images/sarjapur-road-prime-flat.jpg` on `www.handovernow.com`.
- `twitter:card=summary_large_image` requests a large-image card where supported.
- The photograph is served as a regular static asset from `public/images` through Astro/Cloudflare assets, **not** from the CMS's R2 bucket.

### Form fields and hidden controls

| Browser field | Name sent in JSON | Notes |
|---|---|---|
| Full name | `fullName` | Required; 2–90 chars after server normalization |
| WhatsApp | `whatsappPhone` | Required; normalized to E.164-like string |
| Email | `email` | Optional |
| Employment | `employmentStatus` | Required enum |
| Occupation/employer | `occupation` | Required by server for salaried/self-employed |
| Household | `householdType` | Required enum |
| Occupant count | `occupantCount` | Integer 1–8 |
| Expected duration | `stayMonths` | Integer 1–60; below four is still recorded for review |
| Move-in date | `moveInDate` | `YYYY-MM-DD` |
| Contact permission | `consent` | Must be checked |
| Source | `source` | Determined from `?source=...`, allowlisted |
| Honeypot | `companyWebsite` | Hidden from ordinary visitors; must stay empty |
| Form start time | `formStartedAt` | JS sets ISO timestamp at page initialization |
| Turnstile token | `turnstileToken` | Extracted from Turnstile field |

### JavaScript functions and event contract

- `getField(formData,name)` returns a trimmed string or empty string.
- `determineSource()` reads URL search parameter `source` and returns an allowlisted value, defaulting to `direct`. It **does not** infer `utm_source` by itself. Campaign URLs should therefore explicitly include `?source=reddit`, `?source=facebook`, or `?source=instagram`.
- `main()` obtains DOM elements, writes the form start time, sets source, and registers the `submit` handler. It does not run a background timer or submit automatically.
- `submitLead(form,button,status)` uses native HTML validity checks, requires a Turnstile token, converts occupants/months to numbers, adds the `X-EmDash-Request: 1` header, and POSTs JSON with same-origin credentials.
- While waiting, it disables the button and announces “Saving your enquiry…” through an ARIA status region.
- On success, it fills the reference, hides the form, reveals a dedicated thank-you panel, and conditionally reveals the WhatsApp link only if it has a URL beginning with `https://wa.me/`.
- On failure, it displays the error message, re-enables submission, and attempts a Turnstile reset.

**No JS:** The page renders a `noscript` message, but the HTML form still has a native `method="post"` and `action` pointing to the API. Without its JavaScript interception that would submit `application/x-www-form-urlencoded`, which the API rejects with 415. The implementation therefore requires JavaScript for successful submissions. This is documented so future maintainers do not mistake the HTML `action` for a fully implemented no-JS fallback.

**Privacy:** The form does not require an identity document, payment, applicant account, or bank details. It explicitly states that an enquiry is **not a booking**. The data submitted still constitutes personal information and requires appropriate operational access control and retention policy.

### Browser state transitions

```mermaid
stateDiagram-v2
    [*] --> Viewing
    Viewing --> Editing: Page loaded and form enabled
    Viewing --> Unavailable: Turnstile public site key absent
    Editing --> ClientValidationError: Invalid required field or missing token
    ClientValidationError --> Editing: User corrects or verifies
    Editing --> Submitting: Submit and token available
    Submitting --> Error: Network/API failure
    Error --> Editing: Button enabled; Turnstile reset
    Submitting --> SavedReview: Successful review lead
    Submitting --> SavedPriority: Successful priority lead
    SavedReview --> [*]
    SavedPriority --> WhatsAppAvailable: Valid owner secret and URL
    SavedPriority --> [*]: No valid URL
    WhatsAppAvailable --> [*]: Applicant may click and press Send
    Unavailable --> [*]
```

### Campaign URL patterns

| Channel | Link |
|---|---|
| Reddit | `https://www.handovernow.com/r/furnished-flat?source=reddit` |
| Facebook | `https://www.handovernow.com/r/furnished-flat?source=facebook` |
| Instagram | `https://www.handovernow.com/r/furnished-flat?source=instagram` |
| Direct/unknown | `https://www.handovernow.com/r/furnished-flat` |

Native Facebook or Instagram Instant Forms are a different product and not used. Ordinary organic posts link outward; they cannot embed this custom interactive HTML form directly into a social feed. Any social-platform preview is not evidence of a working API—production form submission is the relevant verification.

---

## 8. SQL file: `migrations/leadgen/0001_create_lead_inquiries.sql`

[Open committed migration SQL](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/migrations/leadgen/0001_create_lead_inquiries.sql)

The word **migration** here means a versioned database **schema change**, not movement of customer data from one system to another. `0001` is the first schema version. The migration's target is the new D1 database `handovernow_leads`; the old EmDash D1 has no role in this SQL.

### Exact SQL in the deployed migration

```sql
CREATE TABLE IF NOT EXISTS lead_inquiries (
    reference TEXT PRIMARY KEY NOT NULL,
    listing_key TEXT NOT NULL,
    full_name TEXT NOT NULL,
    whatsapp_phone TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    employment_status TEXT NOT NULL,
    occupation TEXT NOT NULL DEFAULT '',
    household_type TEXT NOT NULL,
    occupant_count INTEGER NOT NULL,
    stay_months INTEGER NOT NULL,
    move_in_date TEXT NOT NULL,
    source TEXT NOT NULL,
    qualification_status TEXT NOT NULL CHECK (qualification_status IN ('priority', 'review')),
    qualification_reasons TEXT NOT NULL DEFAULT '[]',
    dedupe_key TEXT NOT NULL UNIQUE,
    email_status TEXT NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'failed')),
    created_at TEXT NOT NULL,
    consent_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lead_inquiries_created_at
    ON lead_inquiries (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_lead_inquiries_listing_key
    ON lead_inquiries (listing_key, created_at DESC);

CREATE TABLE IF NOT EXISTS lead_rate_limits (
    window_key TEXT PRIMARY KEY NOT NULL,
    attempts INTEGER NOT NULL,
    last_seen_at TEXT NOT NULL
);
```

### Storage semantics

| Table / index | Grain | Purpose |
|---|---|---|
| `lead_inquiries` | One row per listing+phone+UTC day, subject to uniqueness | Persist normalized lead and notification status |
| `lead_inquiries.reference` | One unique public reference | Reference in UI, email, WhatsApp, diagnostics |
| `lead_inquiries.dedupe_key` | Unique SHA-256 hash | Suppress repeat submissions |
| `idx_lead_inquiries_created_at` | Ordered index | Newest-first operations queries |
| `idx_lead_inquiries_listing_key` | Composite index | Per-listing history |
| `lead_rate_limits` | One row per hashed IP / fixed 10-minute bucket | Abuse throttle counter |
| `leadgen_schema_migrations` | Wrangler-managed version log | Tracks which SQL migration filenames have been applied |

`qualification_reasons` is a JSON-encoded **text** field, not a relational child table. `created_at` and `consent_at` are UTC ISO strings. `email_status` is an application-level notification-attempt state; it is not a Gmail delivery receipt. There is no foreign key tying this database to `handovernow_cms`.

```mermaid
classDiagram
    class lead_inquiries {
        TEXT reference PK
        TEXT listing_key
        TEXT full_name
        TEXT whatsapp_phone
        TEXT email
        TEXT employment_status
        TEXT occupation
        TEXT household_type
        INTEGER occupant_count
        INTEGER stay_months
        TEXT move_in_date
        TEXT source
        TEXT qualification_status
        TEXT qualification_reasons
        TEXT dedupe_key UNIQUE
        TEXT email_status
        TEXT created_at
        TEXT consent_at
    }
    class lead_rate_limits {
        TEXT window_key PK
        INTEGER attempts
        TEXT last_seen_at
    }
    class leadgen_schema_migrations {
        TEXT migration_name
        TEXT applied_timestamp
    }
    note for lead_inquiries "Stored in separate D1; no foreign key to EmDash CMS"
```

The migration log's class diagram is **conceptual**; its literal column names are managed by Wrangler and are not specified by this application's SQL.

### D1 configuration linking SQL to the right resource

The relevant committed `wrangler.jsonc` entry is:

```json
{
  "binding": "LEADGEN_DB",
  "database_name": "handovernow_leads",
  "database_id": "2d9734c7-2ae1-497a-9d86-f5daf5620b41",
  "remote": true,
  "migrations_dir": "migrations/leadgen",
  "migrations_table": "leadgen_schema_migrations"
}
```

This is one entry within `d1_databases`, **alongside** the original `handovernow_cms` entry; it is not a second independent root JSON document. `migrations_dir` means *local path of SQL files*; `migrations_table` means *remote database table of migration history*. Both conventions are Cloudflare D1/Wrangler configuration, not application inventions.

---

## 9. File: `src/lib/leadgen/core.test.ts` — tests and gaps

[Open committed tests](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/lib/leadgen/core.test.ts)

The 12 passing Vitest cases are split into validator (7), qualification (3), and link-factory (2). They cover Indian phone normalization, minimum-four-month acceptance, invalid phone and impossible/past dates, consent, source allowlisting, priority salaried duration, short-stay review, student review, valid WhatsApp URL, and missing owner number.

| Test group | Input example | Expected behavior |
|---|---|---|
| Validator | `9876543210` | `+919876543210` |
| Validator | `Example@Example.com` | `example@example.com` |
| Validator | Stay `4` | Accepted as valid |
| Validator | `123` mobile | Throws `LeadSubmissionError` |
| Validator | `2026-02-30` | Throws invalid-date error |
| Validator | `2020-01-01` | Throws past-date error |
| Validator | `consent = false` | Rejects |
| Validator | `source = unknown-advertiser` | Stored as `direct` |
| Policy | Salaried and 11 months | Priority, WhatsApp offered |
| Policy | Salaried and 2 months | Review, no WhatsApp |
| Policy | Student | Review, still saveable |
| WhatsApp factory | Valid owner number/ref/name | URL contains `wa.me` and reference |
| WhatsApp factory | Missing owner number | Returns `null` |

The first phone/email normalization is **one** test asserting multiple fields, hence 12 tests overall, not 13.

**Not fully covered by this test file:** an end-to-end isolated API test for streaming byte limits, D1 concurrent upserts, Turnstile failure, browser accessibility, destination email acceptance, rate-limit boundary, exact notification failure recovery, and deployment regressions. Some storage/email behavior was tested with mocks when the initial ZIP was reviewed, but those ad hoc checks are **not part of the committed automated test suite**. The live submission provides smoke evidence, not a complete integration test suite.

### Existing unrelated WF1 Vitest issue

At the 26 November predeployment check:

- `pnpm exec vitest run src/lib/leadgen/core.test.ts` → **12/12 passed**.
- `pnpm exec vitest run tests/wf1` → **6 suites passed, 13 tests passed; 1 suite failed to load with 0 tests executed**.
- The failing file was `tests/wf1/api-routes.test.ts`, importing `src/lib/wf1/security/runtime-env.ts`, which itself imports the runtime-only module `cloudflare:workers`. Plain Node Vitest could not resolve that module.
- Git history shows the runtime import existed months before this leadgen release; the code was deliberately left alone.

This is a **test-harness compatibility gap**, not proof of a production failure. Nonetheless, the existing API suite did **not** pass and must not be represented as passing in release reports. If upgraded later, test it using a proper Cloudflare Workers/Vitest environment or a deliberate mock, without casually rewriting stable production security code.

---

## 10. Reused WF1 infrastructure: exact dependencies and security ordering

The feature **reuses** existing code but does **not** create an existing WF1 rental workflow. These are different forms of coupling:

- **Code reuse:** API imports `_domain-route-utils.ts`, `wf1/security/form-guard.ts`, `wf1/security/runtime-env.ts`, and `wf1/security/turnstile.ts`.
- **Data isolation:** API uses `LEADGEN_DB` alone for lead records; no writes to `wf_assets`, `wf_asset_interests`, `wf_workflow_instances`, or CMS tables.

### `src/pages/api/_domain-route-utils.ts`

`withRentalMutationGuard()` checks `X-EmDash-Request === "1"` on mutations, then checks that a provided `Origin` matches the request origin. It never calls `getUser()` for this public form; login is unnecessary. It also supplies `jsonError()` for consistent `DomainError` mapping and a generic 500 fallback.

### `src/lib/wf1/security/form-guard.ts`

`validateSharedFormGuard()` applies, in order: hidden honeypot, optional legacy phone check (disabled here), required client-submitted `formStartedAt` elapsed time, optional arithmetic challenge (disabled here), required Turnstile. Current default minimum is **eight seconds**. The client-supplied timestamp can be fabricated by a determined attacker; it is a nuisance check, not a trusted clock attestation.

### `src/lib/wf1/security/turnstile.ts`

The server resolves its secret from the first available nonempty key in:

1. `HANDOVERNOW_TURNSTILE_SECRET_KEY`
2. `TURNSTILE_SECRET_KEY`
3. `CF_TURNSTILE_SECRET_KEY`

The browser resolves the public site key similarly from:

1. `HANDOVERNOW_TURNSTILE_SITE_KEY`
2. `TURNSTILE_SITE_KEY`
3. `CF_TURNSTILE_SITE_KEY`

`verifyTurnstile()` POSTs to `https://challenges.cloudflare.com/turnstile/v0/siteverify` with `secret`, `response`, optional `remoteip`, and a generated idempotency key. Verification must return `success: true`; a green browser widget alone is insufficient.

### `src/lib/wf1/security/runtime-env.ts`

Provides `getRuntimeEnvFromLocals` and fallback to `env` from `cloudflare:workers`. This is why the Worker deployment environment is different from plain Node tests and why the old WF1 API test could fail to import when run outside the proper runtime.

### `src/lib/wf1/security/rate-limit.ts`

The new leadgen repository owns **its own** D1 rate-limit table. It imports the existing `getWf1ClientIp()` only for the optional IP passed to Turnstile verification in the shared guard. The lead API's own `readClientIp()` independently requires `CF-Connecting-IP` for the rate counter. Do not confuse the WF1 `_emdash_rate_limits` table in the original CMS D1 with the new `lead_rate_limits` table in the dedicated leads D1.

### Defense in depth: what is effective versus bypassable

| Protection | What it does | Limitations |
|---|---|---|
| Cloudflare HTTPS and Worker infrastructure | Serves the form over TLS | Does not validate applicants |
| Browser built-in HTML validation | Reduces accidental bad input | Attackers can bypass browser entirely |
| `X-EmDash-Request` header + Origin comparison | Makes ordinary cross-origin form posts more difficult | Fixed header is not authentication; missing Origin is permitted |
| `CF-Connecting-IP` requirement | Allows bounded IP-based throttling on normal Cloudflare ingress | Shared NAT/IP collateral effects; not rate control against many IPs |
| 8192-byte streamed cap | Limits request body allocation | Not a universal traffic or request-rate limit |
| Honeypot | Detects naive auto-fill bots | Easy for targeted bots to leave empty |
| Eight-second form time | Rejects implausibly fast submissions | Value is client-submitted and forgeable |
| Turnstile server siteverify | Checks provider-issued challenge token | Must be monitored; does not prove true intent or phone ownership |
| D1 rate limit 12/10 min/IP | Throttles repeated hits on a single IP | Not a botnet defense; consumes D1 writes on each attempt |
| Server-side validators | Reject malformed fields and unapproved enum values | Cannot establish identity, creditworthiness, or truthfulness |
| Unique dedupe key | Prevents same-day duplicate lead records | A new day or another phone creates a new lead |
| Fixed email destination allowlist | Prevents user-chosen recipient addresses | Cloudflare account compromise/owner mailbox compromise remain possible |

**Operational caution:** A denial-of-service flood can still consume Worker invocations and D1 rate-limit writes; adding Cloudflare edge controls may be useful if abuse develops. Edge WAF rules should specifically protect `POST /api/lead-inquiries`, not indiscriminately block the whole domain or legitimate apartment prospects. This is a possible future safeguard, not part of the currently shipped feature.

---

## 11. `wrangler.jsonc` — final production configuration and secrets

[Open committed `wrangler.jsonc`](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/wrangler.jsonc)

The full Worker name, compatibility date, assets configuration, three domain routes, original CMS D1 binding, original R2 bucket, and observability remain intact. The additions are the new D1 binding, the fixed-destination Email Sending binding, and preservation of an existing `SESSION` KV namespace that was previously known only to the remote dashboard/generated Astro configuration.

**Final required binding IDs/names:**

```json
{
  "kv_namespaces": [
    {
      "binding": "SESSION",
      "id": "f49ee7cc085044918109bfce353698d0"
    }
  ],
  "send_email": [
    {
      "name": "LEAD_ALERT_EMAIL",
      "destination_address": "shudh.datta@gmail.com",
      "allowed_sender_addresses": [
        "leads@handovernow.com"
      ],
      "remote": true
    }
  ]
}
```

The above is an **illustration of two sections** of `wrangler.jsonc`, not a replacement for the file's complete contents. Keep both original D1 and R2 entries and all routes. The new D1 entry is shown in Section 8.

### Security classification

- `wrangler.jsonc` contains resource identifiers and allowlists: **not** Cloudflare API bearer tokens.
- Owner WhatsApp number: encrypted Dashboard Worker secret `HANDOVERNOW_LEAD_WHATSAPP_TO`. Actual value must not be committed or put in a Markdown example.
- Turnstile secret: Worker secret using one of the accepted keys above; never commit its value.
- Public Turnstile site key is not itself a credential; it can appear in rendered HTML.
- Applicant records reside in `handovernow_leads` D1, not a local JSON secret file. They are personal data and should not be committed, exported to public artifacts, or pasted into public logs.
- `tmp/` is ignored by `.gitignore`. **The final setup does not require a `tmp/leadgen-secrets.json` file.**

### Email Sending console setup actually used

Cloudflare dashboard has two relevant but distinct areas:

1. **Email Service → Email Routing → Destination addresses:** register and verify `shudh.datta@gmail.com` via its verification email. This does **not** require enabling incoming Email Routing rules for `handovernow.com`.
2. **Email Service → Email Sending:** onboard sending domain `handovernow.com` and confirm proposed outbound DNS authentication/bounce records (DKIM/SPF/DMARC/bounce MX as applicable in Cloudflare's interface).

The `leads@handovernow.com` sender is an outbound identity, not an independently provisioned Gmail/Workspace mailbox. The configured binding only permits the intended sender and recipient. The successful notification confirmed that Cloudflare's sending configuration worked at least for the test message. The application does not dynamically choose a different recipient from user input.

### Cloudflare binding injection

On the Worker, `env.LEADGEN_DB` resolves to the newly provisioned D1 resource and `env.LEAD_ALERT_EMAIL` resolves to the Email Sending binding. `env.HANDOVERNOW_LEAD_WHATSAPP_TO` resolves to the secret. The code reads these at runtime; it never authenticates using the D1 UUID or an email password embedded in source.

---

## 12. Request sequences including failures and duplicates

### 12.1 Full first-time successful application

```mermaid
sequenceDiagram
    autonumber
    actor Visitor
    participant Browser as Page JavaScript
    participant Edge as Existing Cloudflare Worker
    participant Guard as Shared form guard
    participant TS as Cloudflare Turnstile
    participant DB as handovernow_leads D1
    participant Mail as Cloudflare Email Sending
    participant Inbox as Management Gmail
    Visitor->>Browser: Open campaign link, fill form and consent
    Browser->>Browser: Validate HTML fields and obtain Turnstile token
    Visitor->>Browser: Submit enquiry
    Browser->>Edge: POST /api/lead-inquiries with JSON and mutation header
    Edge->>Edge: Check header/origin, Cloudflare IP and 8 KB cap
    Edge->>DB: Increment IP window counter
    DB-->>Edge: Allowed
    Edge->>Guard: Honeypot and time checks
    Guard->>TS: Siteverify token using server-side secret
    TS-->>Guard: success
    Edge->>DB: Insert normalized lead; unique key
    DB-->>Edge: New HN reference
    Edge->>Mail: Send full owner notification
    Mail-->>Edge: API call succeeded
    Mail->>Inbox: Deliver message
    Edge->>DB: Set email_status to sent
    Edge-->>Browser: 201; reference; priority; wa.me URL
    Browser-->>Visitor: Thank you and Continue on WhatsApp
    Visitor->>Browser: Click WhatsApp button
    Browser-->>Visitor: WhatsApp opens; visitor presses Send manually
```

### 12.2 Repeated application, same phone and UTC day

```mermaid
sequenceDiagram
    autonumber
    actor Visitor
    participant API as Lead API
    participant TS as Turnstile
    participant D1 as Leads D1
    participant Email as Email Sending
    Visitor->>API: Repeat completed form with fresh Turnstile token
    API->>D1: Increment IP rate bucket
    API->>TS: Verify new token
    TS-->>API: success
    API->>D1: INSERT with existing dedupe_key
    D1-->>API: Conflict; no new row
    API->>D1: SELECT original reference and stored qualification
    D1-->>API: Original HN reference
    Note over API,Email: No resend; no applicant row update
    API-->>Visitor: 201; duplicate true; original reference
```

### 12.3 Email provider failure after a successful database save

```mermaid
sequenceDiagram
    autonumber
    actor Visitor
    participant API as LeadIntakeService
    participant D1 as Leads D1
    participant Email as Email Sending
    Visitor->>API: Valid guarded submission
    API->>D1: INSERT lead with email_status pending
    D1-->>API: Saved
    API->>Email: Send owner notification
    Email--xAPI: Error or missing binding
    API->>D1: Best-effort UPDATE email_status failed
    API-->>Visitor: Saved reference and conditional WhatsApp
    Note over API,D1: No automatic email retry exists
```

### 12.4 Security rejection before persistence

```mermaid
sequenceDiagram
    actor Caller
    participant API as POST /api/lead-inquiries
    participant D1 as Leads D1
    participant Guard as Shared guard
    participant TV as Turnstile
    Caller->>API: JSON request
    API->>API: Header, origin, bounded body and IP checks
    API->>D1: Increment rate-limit attempt
    D1-->>API: Under limit
    API->>Guard: Check honeypot and form time
    Guard->>TV: Verify token
    TV-->>Guard: failure
    Guard-->>API: TURNSTILE_FAILED
    API-->>Caller: 403 JSON; no lead row inserted
    Note over API,D1: Rate-limit attempt was still counted
```

---

## 13. Historical deployment — 26 November 2026, actual steps and mistakes

**This is a forensic account of what happened**, not merely the ideal workflow. It is especially valuable because a generic Wrangler command using the wrong configuration path can fail with misleading Astro errors, and a routine dashboard/local config difference initially threatened an existing KV binding.

### A. Correct local branch and directory

The development and production deployment were intentionally performed from the same feature branch, **not** `main`:

```bash
cd ~/PycharmProjects/emdash-experiments/demos/handovernow-cloudflare
pwd
git branch --show-current
git status -sb
```

Expected directory: `/home/shudh/PycharmProjects/emdash-experiments/demos/handovernow-cloudflare`. Expected branch: `feat/wf1-chatbotify-test-corridor`.

The original application playbook is in `docs/test-corridor-developer-playbook.md`; package-level scripts are in the application's `package.json`. The root monorepo exists at `~/PycharmProjects/emdash-experiments`, but **the application build and Wrangler deploy commands run from `demos/handovernow-cloudflare`**.

### B. Dedicated database creation

A new **remote Cloudflare D1** database, `handovernow_leads`, was created. UUID: `2d9734c7-2ae1-497a-9d86-f5daf5620b41`. The original `handovernow_cms` UUID was left untouched. The initial migration SQL was applied to **the new D1 only**.

For future database inspection, the explicit resource names in commands matter:

```bash
pnpm exec wrangler d1 info handovernow_leads
pnpm exec wrangler d1 migrations list handovernow_leads --remote
pnpm exec wrangler d1 execute handovernow_leads --remote --command "PRAGMA table_info(lead_inquiries);"
```

The one-time initial schema application used:

```bash
pnpm exec wrangler d1 migrations apply handovernow_leads --remote
```

**Do not reapply or delete the database casually.** On a fresh environment, migrations are version tracked; on the already deployed production D1 the initial schema is present, proven by the real successful enquiry.

### C. Email domain and verified destination

The owner's Gmail destination was verified in Cloudflare **Destination addresses**, and the sending domain was onboarded in **Email Sending**. This setup is not the same as enabling inbound Email Routing for the domain. The resulting `LEAD_ALERT_EMAIL` binding was added to `wrangler.jsonc` manually.

### D. Dashboard-managed owner WhatsApp secret

The key `HANDOVERNOW_LEAD_WHATSAPP_TO` was entered in **Workers & Pages → handovernow-cms → Settings → Variables and Secrets**, type **Secret**. Saving it through the dashboard **deployed a new Worker version** at that point. No Python generator or `tmp/leadgen-secrets.json` was retained. Neither the `--secrets-file` flag nor the unused local helper was part of the final production deployment.

### E. Manual Wrangler configuration

`wrangler.jsonc` was edited in PyCharm to add `LEADGEN_DB` and `LEAD_ALERT_EMAIL` while preserving original D1, R2, domains and Worker name. A local backup was made in Git-ignored `tmp/` before editing. After the first aborted deployment, an existing remote KV resource was also explicitly declared as:

```json
{
  "kv_namespaces": [
    {
      "binding": "SESSION",
      "id": "f49ee7cc085044918109bfce353698d0"
    }
  ]
}
```

This JSON object is a **fragment illustrating the `kv_namespaces` property**; it is not a replacement for the full `wrangler.jsonc`.

### F. Tests and Astro build

Successful commands from the **application directory**:

```bash
pnpm exec vitest run src/lib/leadgen/core.test.ts
pnpm run typecheck:d1-cloud
pnpm run build:d1-cloud
```

All 12 new core tests passed; Astro typecheck and build passed. The pre-existing WF1 API test import limitation is recorded separately in Section 9; it was deliberately not changed for this launch.

### G. First mistake: forcing a source config through Wrangler dry-run

A previously proposed command was tried:

```bash
pnpm exec wrangler deploy \
  --dry-run \
  --config wrangler.jsonc \
  --keep-vars \
  --strict
```

**It failed at build**, with unresolved Astro-generated virtual imports such as `virtual:astro-cloudflare:config`, `astro:static-paths`, and `virtual:astro:app`. The problem was not evidence that the leadgen code failed its Astro build. Specifying the original source `wrangler.jsonc` caused Wrangler to bypass Astro's build-generated/redirected deployment configuration, which is the application-specific path expected by the original playbook.

**Developer rule for this repository:** Run `pnpm run build:d1-cloud` first, then plain `pnpm exec wrangler deploy` from the application root. Avoid forcing `--config wrangler.jsonc` for deploy unless the Astro/Wrangler integration is deliberately redesigned and tested.

### H. Correct deploy command exposed a dashboard/local config difference

`pnpm exec wrangler deploy` correctly reported:

```text
Using redirected Wrangler configuration.
Configuration being used: "dist/server/wrangler.json"
Original user's configuration: "wrangler.jsonc"
Deploy configuration file: ".wrangler/deploy/config.json"
```

The initial dashboard-versus-local warning showed a remote existing KV namespace with ID `f49ee7cc085044918109bfce353698d0` being removed from the effective configuration. **Deployment was aborted** with `n`; the follow-up prompt to overwrite local configuration from remote values was also answered `n`.

Inspection of the generated Astro file found `"kv_namespaces":[{"binding":"SESSION"}]` — **the name existed but the ID was missing**. Adding the exact existing ID to local `wrangler.jsonc`, rebuilding and checking the generated file solved the issue:

```bash
pnpm run build:d1-cloud
grep -o '"kv_namespaces":\[[^]]*\]' dist/server/wrangler.json
```

The expected result contained both `"binding":"SESSION"` and `"id":"f49ee7cc085044918109bfce353698d0"`. The warning after this correction no longer showed removal of the KV namespace. It still showed the intended lead D1 addition and some order/metadata differences for domain routes and observability. The existing Worker, CMS D1, R2, and KV bindings were preserved.

### I. Final successful production deployment

The successful command was the **original playbook command**:

```bash
pnpm exec wrangler deploy
```

Observed output:

```text
Total Upload: 7692.44 KiB / gzip: 1690.55 KiB
Worker Startup Time: 31 ms
Binding env.SESSION -> KV Namespace f49ee7cc085044918109bfce353698d0
Binding env.LEAD_ALERT_EMAIL -> Send Email to shudh.datta@gmail.com, sender leads@handovernow.com
Binding env.handovernow_cms -> D1 handovernow_cms
Binding env.LEADGEN_DB -> D1 handovernow_leads
Binding env.handovernow_cms_media -> R2 handovernow-cms-media
Binding env.ASSETS -> Assets
Uploaded handovernow-cms
Deployed handovernow-cms triggers
Production version: 85fcbabc-db79-40b4-b2cf-a2dd62670161
```

Three custom domains were reported live: `handovernow.com`, `www.handovernow.com`, and `cms.handovernow.com`. The above reproduces the important values of the terminal output, not the exact decorative layout.

### J. Production smoke test

The browser screenshots showed the real flat photo and rendered form. A completed application using **salaried/employed**, **engineer**, one family-household occupant, **five months**, and a 29 November 2026 expected move-in date displayed the Turnstile success state, then a saved acknowledgement with reference `HN-4CC6E03D5F`, then a **Continue on WhatsApp** button. The owner separately confirmed that the management email arrived. This independently confirms the main browser/API/D1/email flow, though the exact D1 row content was not shown in a separate SQL output in the conversation.

The visible WhatsApp greeting included the listing title, reference and test applicant name, but not every field in the email. That difference is by design in the current `OwnerWhatsAppLinkFactory` implementation.

### K. Git checkpoint and source control

The feature code was subsequently committed/pushed to `feat/wf1-chatbotify-test-corridor`; the user's `git status -sb` later showed the branch tracking `origin/feat/wf1-chatbotify-test-corridor` with no modified/untracked files after deleting three obsolete bootstrap artifacts. No merge into `main` was performed. This handover document should be its **own documentation-only commit** on the same branch.

```mermaid
flowchart TD
    A[Feature branch in PyCharm] --> B[Create new leads D1 and email resources]
    B --> C[Manual wrangler.jsonc bindings and dashboard secret]
    C --> D[Apply migration to new D1]
    D --> E[Astro typecheck and build]
    E --> F[Normal Wrangler deploy]
    F --> G{Dashboard warning removes old KV?}
    G -->|Yes| H[Cancel deploy and local overwrite]
    H --> I[Preserve existing SESSION KV ID in config]
    I --> E
    G -->|No| J[Review changes and approve]
    J --> K[New Worker version on three domains]
    K --> L[Real browser submission and Gmail check]
    L --> M[Commit feature to same branch]
    M --> N[Commit this developer handover separately]
```

---

## 14. Current release status: verified, inferred, and unverified

To avoid confusing optimistic descriptions with evidence, use the following labels when handing the system to a new maintainer:

| Claim | Status on 26 Nov 2026 | Evidence |
|---|---|---|
| Public listing URL renders | **Observed** | Chrome production screenshot |
| Real flat photograph renders | **Observed** | Chrome screenshot |
| Browser Turnstile completed | **Observed** | Green widget in screenshot |
| Server accepted guarded submission | **Observed** | Success acknowledgement with reference |
| D1 can persist lead | **Strongly supported by live workflow** | Success response follows successful repository save; no independent SQL query pasted |
| Management notification reached Gmail | **Observed** | Owner confirmed email receipt |
| Priority lead receives WhatsApp button | **Observed** | Success screenshot |
| Applicant actually sent WhatsApp message | **Not established** | Button/display does not send a message |
| Non-priority lead stored with no WhatsApp | **Unit-tested policy** | No independent live screenshot supplied |
| Exact 13th-request rate-limit behavior | **Implemented but not live-tested** | `service.ts` plus SQL |
| Missing/invalid Turnstile rejected in production | **Implemented but not adversarially live-tested** | Shared guard source |
| Email failure recovery | **Implemented as save-first, no retry** | `service.ts` |
| Social-media link preview correctness | **Metadata implemented; platform cache not verified** | Astro head tags |
| Existing WF1 API Vitest passes | **No** | Known `cloudflare:workers` import failure |
| Astro typecheck and build | **Passed** | User's terminal report |
| Production deployment | **Observed successful** | Wrangler upload/triggers/version output |

This table should be updated when real integration or abuse tests are performed.

---

## 15. Repeatable local validation (no new programs or helper scripts)

All commands below run in:

```bash
cd ~/PycharmProjects/emdash-experiments/demos/handovernow-cloudflare
```

### Git/branch safety

```bash
pwd
git branch --show-current
git status -sb
git diff --check
```

### Unit checks and build

```bash
pnpm exec vitest run src/lib/leadgen/core.test.ts
pnpm run typecheck:d1-cloud
pnpm run build:d1-cloud
```

Optional existing WF1 regression suite; note the known Node/Vitest import failure from Section 9:

```bash
pnpm exec vitest run tests/wf1
```

### Inspect the generated deployment configuration, not just source config

```bash
cat wrangler.jsonc
grep -o '"kv_namespaces":\[[^]]*\]' dist/server/wrangler.json
grep -o '"send_email":\[[^]]*\]' dist/server/wrangler.json
```

**Inspect before deploy:** `SESSION` existing KV ID, original CMS D1, new leads D1, `LEAD_ALERT_EMAIL` fixed recipient/sender, original R2 binding, and all domain routes. Do not put runtime secrets in source configuration or paste live lead records into Git.

### Correct deploy command

```bash
pnpm exec wrangler deploy
```

This is a **real production deploy**, not a read-only validation. The deployment updates the whole existing Worker at all three custom hostnames. Never deploy just to add this Markdown file; this is documentation only.

### Inspect live lead records (read-only SQL)

```bash
pnpm exec wrangler d1 execute handovernow_leads --remote --command "SELECT reference, source, qualification_status, email_status, created_at FROM lead_inquiries ORDER BY created_at DESC LIMIT 10;"
```

Do not use production `db:reset:remote`, do not apply migrations to `handovernow_cms`, and do not run a broad `DELETE` to clean test leads without a specific reviewed retention plan.

---

## 16. Production monitoring and response handbook

### A. Successful submission but no email

1. Inspect the lead's `email_status` in the dedicated D1 using the read-only query in Section 15.
2. If `failed`, verify the `LEAD_ALERT_EMAIL` binding in the current Worker deployment, the verified destination address, Email Sending domain configuration, and account send limits/status.
3. Check Worker logs for an email-notification error *type*. The implementation intentionally does not log the submitted applicant details in the notification catch block.
4. Do **not** resubmit repeatedly expecting duplicate notifications: same phone/listing/UTC day is deduped and only new inserts attempt email.
5. If durable retries are required later, introduce a separate outbox/retry model deliberately. Do not silently add it to this release documentation as though it already exists.

### B. Saved submission but no WhatsApp button

Check `qualification_status` first. Only `priority` leads qualify. Then check the presence and format of dashboard secret `HANDOVERNOW_LEAD_WHATSAPP_TO`. An unset/invalid number produces a null URL even for priority leads. The absence of a WhatsApp button does not by itself mean the lead was lost.

### C. Form unavailable / Turnstile does not appear

The Astro page hides the form if the **public site key** is missing. If the widget loads but submits fail, check the **server secret** and Turnstile permitted hostname, then distinguish `TURNSTILE_NOT_CONFIGURED`, `TURNSTILE_REQUIRED`, and `TURNSTILE_FAILED`. Never paste the actual server secret into troubleshooting screenshots or GitHub issues.

### D. Users report `RATE_LIMITED`

Rate limit is **12 attempts per ten-minute fixed bucket per Cloudflare-reported IP**, including failures that happen after the counter step. Shared workplace/hostel/mobile NAT users can be affected. Check Cloudflare analytics and whether suspicious traffic is concentrated by IP before changing the threshold. Do not relax the guard solely to make a test pass.

### E. New build deploy warning threatens existing bindings

Stop. A successful Astro build does not guarantee configuration parity. Compare the generated `dist/server/wrangler.json` and remote Dashboard Worker bindings. The 26 November issue was preserving KV `SESSION` ID; other applications could have different dashboard-only resources. Never approve removal of an unknown binding just because the code under review appears unrelated.

### F. Original CMS or WF1 routes regress

The leadgen feature shares the whole Worker runtime, so deploy rollback can restore a known-good Worker version using Cloudflare's **Versions/Deployments** interface. Confirm hostnames, CMS D1, R2, and KV bindings after rollback. Restoring a Worker version does not inherently roll back D1 SQL/data; the dedicated leads D1 should remain intact. Do not delete the database as a rollback mechanism.

### G. Bot traffic or abuse develops

Review Turnstile analytics and Worker request/error activity; compare the lead rate-limit table only if necessary. Consider an additional **Cloudflare edge rule** scoped to POST `/api/lead-inquiries` if supported on the account, so excess traffic is rejected *before* D1 writes. Confirm legitimate mobile clients are not blocked. The current rule is implemented **inside** the Worker, not as a pre-Worker WAF rule.

### H. Privacy and data retention

The release stores name, phone, optional email and employment/household information and sends it in plaintext email to the verified owner mailbox. D1 records do **not** have automatic expiry in the committed implementation. There is no self-service deletion/export endpoint. Define and document a lawful retention window, access review, deletion workflow, and storage/backups policy before scaling beyond the small controlled rollout. Avoid keeping test applicants indefinitely or copying production records into public bug reports.

---

## 17. Forward changes, properly separated from shipped behavior

These are **proposals**, not deployed features:

1. **More informative WhatsApp greeting.** Add selected requested duration/move-in/occupation fields only if applicants are comfortable transmitting those details into a chat. Reference already ties the conversation to the full Gmail notification and D1 record.
2. **Read-only owner administration.** Build authenticated, authorized lead-review/search pages instead of relying only on email and SQL inspections. Must not expose public GET listing of applicants.
3. **Robust email delivery/retry.** Introduce an outbox with attempt count, timestamps, retry policy, and dead-letter handling; consider privacy-preserving failure logs.
4. **Timezones and date inputs.** Use property-local date semantics and test boundary times. Revisit client-submitted form-start time if a meaningful anti-bot timing guarantee is needed.
5. **Rate limiting and monitoring.** Add focused integration tests and an optional edge throttle; account for shared-IP users.
6. **Consent retention/deletion.** Define data retention policy and owner process for contact removal.
7. **Real multi-listing support.** Move the listing descriptor, media and terms into a properly modeled inventory; do not add more listing strings throughout the current code.
8. **Campaign analytics.** Measure views, start/submit conversions and validated leads while preserving privacy. The current `source` field tracks submissions, **not impressions or clicks**.
9. **Regression CI.** Run a Cloudflare-compatible API/security integration suite; repair the old unrelated Vitest import incompatibility as a separate tracked issue.
10. **Operational separation if scale demands it.** A separate Worker would reduce full-CMS deployment coupling; it is not warranted as a prerequisite to this initial live leadgen form.

---

## 18. Useful source links and external reference points

### Repository files

- [Feature branch](https://github.com/Shudh/emdash-experiments/tree/feat/wf1-chatbotify-test-corridor)
- [Public Astro page](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/pages/r/furnished-flat.astro)
- [Lead POST API](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/pages/api/lead-inquiries.ts)
- [Domain core](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/lib/leadgen/core.ts)
- [D1 and email service](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/lib/leadgen/service.ts)
- [12 Vitest cases](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/lib/leadgen/core.test.ts)
- [Initial lead D1 SQL](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/migrations/leadgen/0001_create_lead_inquiries.sql)
- [Final Wrangler config](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/wrangler.jsonc)
- [Existing reusable form security](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/lib/wf1/security/form-guard.ts)
- [Existing request/origin guards](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/src/pages/api/_domain-route-utils.ts)
- [Existing developer playbook](https://github.com/Shudh/emdash-experiments/blob/feat/wf1-chatbotify-test-corridor/demos/handovernow-cloudflare/docs/test-corridor-developer-playbook.md)

### Cloudflare concepts to consult when changing infrastructure

- [Workers Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)
- [Cloudflare D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)
- [Cloudflare Email Sending bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/)
- [Cloudflare Turnstile server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Astro Cloudflare adapter](https://docs.astro.build/en/guides/integrations-guide/cloudflare/)

---

## 19. Maintainer checklist: one-minute orientation

1. Confirm you are on `feat/wf1-chatbotify-test-corridor`, inside `demos/handovernow-cloudflare`.
2. Remember this is **one existing Worker** with **one new dedicated D1** and **one fixed sender/recipient email binding**.
3. Read `core.ts` for business rules; `service.ts` for D1/email; `lead-inquiries.ts` for security order; `.astro` for user interaction.
4. Do not add a login or WF1 workflow creation without an explicit product decision.
5. Protect `SESSION` KV, original `handovernow_cms` D1, original R2, and all three custom domains when editing Wrangler.
6. Treat dashboard Worker secrets as separate from tracked configuration. Do not use the discarded local-secret-file helper.
7. Compile via `pnpm run typecheck:d1-cloud` and `pnpm run build:d1-cloud`; deploy via **plain** `pnpm exec wrangler deploy` from this application root.
8. Treat any Wrangler dashboard/local mismatch as something to inspect, not automatically approve.
9. Use the reference number as the join key between user confirmation, management email, WhatsApp greeting, and D1 record.
10. A successfully saved lead is not a guaranteed delivered email or sent WhatsApp message; test each independently.

**Document version:** 1.0 — written after the first successful production launch and owner smoke test, 26 November 2026. Update this guide when source, security configuration, resource bindings, or deployment procedure changes.
