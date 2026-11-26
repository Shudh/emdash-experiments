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
