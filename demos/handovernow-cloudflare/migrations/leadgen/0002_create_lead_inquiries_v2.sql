-- Additive migration: preserve all legacy enquiries and existing rate-limit storage.
CREATE TABLE IF NOT EXISTS lead_inquiries_v2 (
    reference TEXT PRIMARY KEY NOT NULL,
    listing_key TEXT NOT NULL,
    form_version INTEGER NOT NULL,
    questionnaire_revision INTEGER NOT NULL,
    full_name TEXT NOT NULL,
    whatsapp_phone TEXT NOT NULL,
    source TEXT NOT NULL,
    answers_json TEXT NOT NULL CHECK (json_valid(answers_json) AND json_type(answers_json) = 'object'),
    qualification_status TEXT NOT NULL CHECK (qualification_status IN ('priority', 'review')),
    email_status TEXT NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'failed')),
    created_at TEXT NOT NULL,
    consent_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lead_inquiries_v2_listing_key ON lead_inquiries_v2 (listing_key, created_at DESC, reference DESC);
