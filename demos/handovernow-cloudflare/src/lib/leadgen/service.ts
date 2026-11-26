import {
    LeadQualificationPolicy,
    LeadSubmissionError,
    LeadApplicationValidator,
    OwnerWhatsAppLinkFactory,
    SARJAPUR_LISTING,
} from "./core.js";
import type { LeadApplication, QualificationResult } from "./core.js";

export interface D1StatementLike {
    bind(...values: unknown[]): D1StatementLike;
    first<T>(): Promise<T | null>;
    run(): Promise<unknown>;
}

export interface D1DatabaseLike {
    prepare(sql: string): D1StatementLike;
}

export interface EmailSenderLike {
    send(message: {
        from: string;
        to: string;
        subject: string;
        text: string;
    }): Promise<unknown>;
}

export interface LeadRuntime {
    LEADGEN_DB?: D1DatabaseLike;
    LEAD_ALERT_EMAIL?: EmailSenderLike;
    HANDOVERNOW_LEAD_WHATSAPP_TO?: string;
}

export interface SavedLead {
    reference: string;
    created: boolean;
    application: LeadApplication;
    qualification: QualificationResult;
}

export interface LeadIntakeResponse {
    reference: string;
    duplicate: boolean;
    qualificationStatus: string;
    whatsappUrl: string | null;
}

export class LeadInquiryRepository {
    private readonly database: D1DatabaseLike;

    public constructor(database: D1DatabaseLike) {
        this.database = database;
    }

    public async enforceRateLimit(ipAddress: string): Promise<void> {
        const windowLengthMs = 10 * 60 * 1000;
        const windowNumber = Math.floor(Date.now() / windowLengthMs);
        const ipHash = await this.sha256(ipAddress);
        const windowKey = `${ipHash}:${windowNumber}`;

        const statement = this.database.prepare(
            "INSERT INTO lead_rate_limits (window_key, attempts, last_seen_at) " +
            "VALUES (?, 1, ?) " +
            "ON CONFLICT(window_key) DO UPDATE SET attempts = attempts + 1, last_seen_at = excluded.last_seen_at " +
            "RETURNING attempts",
        );
        const result = await statement.bind(windowKey, new Date().toISOString()).first<{ attempts: number }>();
        const attempts = result?.attempts ?? 0;
        if (attempts > 12) {
            throw new LeadSubmissionError(429, "RATE_LIMITED", "Too many attempts. Please try again later.");
        }

        // Occasional bounded housekeeping avoids a growing rate-limit table.
        if (Math.random() < 0.02) {
            const cutoff = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
            const cleanup = this.database.prepare("DELETE FROM lead_rate_limits WHERE last_seen_at < ?");
            try {
                await cleanup.bind(cutoff).run();
            } catch {
                // A cleanup failure must never discard a genuine enquiry.
            }
        }
    }

    public async save(application: LeadApplication, qualification: QualificationResult): Promise<SavedLead> {
        const now = new Date();
        const createdAt = now.toISOString();
        const day = createdAt.slice(0, 10);
        const dedupeMaterial = `${SARJAPUR_LISTING.key}|${application.whatsappPhone}|${day}`;
        const dedupeKey = await this.sha256(dedupeMaterial);
        const reference = `HN-${crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;

        const statement = this.database.prepare(
            "INSERT INTO lead_inquiries (reference, listing_key, full_name, whatsapp_phone, email, " +
            "employment_status, occupation, household_type, occupant_count, stay_months, move_in_date, " +
            "source, qualification_status, qualification_reasons, dedupe_key, created_at, consent_at, email_status) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending') " +
            "ON CONFLICT(dedupe_key) DO NOTHING RETURNING reference",
        );
        const inserted = await statement.bind(
            reference,
            SARJAPUR_LISTING.key,
            application.fullName,
            application.whatsappPhone,
            application.email,
            application.employmentStatus,
            application.occupation,
            application.householdType,
            application.occupantCount,
            application.stayMonths,
            application.moveInDate,
            application.source,
            qualification.status,
            JSON.stringify(qualification.reasons),
            dedupeKey,
            createdAt,
            createdAt,
        ).first<{ reference: string }>();

        if (inserted) {
            return {
                reference: inserted.reference,
                created: true,
                application,
                qualification,
            };
        }

        const existingStatement = this.database.prepare(
            "SELECT reference, qualification_status FROM lead_inquiries WHERE dedupe_key = ? LIMIT 1",
        );
        const existing = await existingStatement.bind(dedupeKey).first<{
            reference: string;
            qualification_status: string;
        }>();

        if (!existing) {
            throw new Error("D1 did not return the existing lead after a deduplicated insert.");
        }

        const previouslyQualified = existing.qualification_status === "priority";
        const storedQualification: QualificationResult = {
            status: previouslyQualified ? "priority" : "review",
            reasons: [],
            whatsappOffered: previouslyQualified,
        };

        return {
            reference: existing.reference,
            created: false,
            application,
            qualification: storedQualification,
        };
    }

    public async markEmail(reference: string, status: "sent" | "failed"): Promise<void> {
        const statement = this.database.prepare(
            "UPDATE lead_inquiries SET email_status = ? WHERE reference = ?",
        );
        await statement.bind(status, reference).run();
    }

    private async sha256(value: string): Promise<string> {
        const bytes = new TextEncoder().encode(value);
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        const pieces = Array.from(new Uint8Array(digest));
        return pieces.map((piece) => piece.toString(16).padStart(2, "0")).join("");
    }
}

export class LeadEmailNotificationService {
    private readonly sender: EmailSenderLike | undefined;
    private readonly destination = "shudh.datta@gmail.com";
    private readonly fromAddress = "leads@handovernow.com";

    public constructor(sender: EmailSenderLike | undefined) {
        this.sender = sender;
    }

    public async notify(lead: SavedLead): Promise<boolean> {
        if (!this.sender) {
            console.error("Lead email binding LEAD_ALERT_EMAIL is not configured.");
            return false;
        }

        const applicant = lead.application;
        const reasons = lead.qualification.reasons.length > 0
            ? lead.qualification.reasons.join("; ")
            : "Minimum stay and employment fast-track rules matched.";

        const lines = [
            "New Sarjapur Road Prime Flat enquiry",
            `Reference: ${lead.reference}`,
            `Received: ${new Date().toISOString()}`,
            `Source: ${applicant.source}`,
            `Name: ${applicant.fullName}`,
            `WhatsApp: ${applicant.whatsappPhone}`,
            `Email: ${applicant.email || "Not provided"}`,
            `Employment: ${applicant.employmentStatus}`,
            `Occupation/employer: ${applicant.occupation || "Not provided"}`,
            `Household: ${applicant.householdType}`,
            `Occupants: ${applicant.occupantCount}`,
            `Requested duration: ${applicant.stayMonths} months`,
            `Expected move-in: ${applicant.moveInDate}`,
            `Lead priority: ${lead.qualification.status}`,
            `Reason: ${reasons}`,
            "WhatsApp link offered does not prove that a WhatsApp message was sent.",
        ];
        const messageText = lines.join("\n");

        try {
            await this.sender.send({
                from: this.fromAddress,
                to: this.destination,
                subject: `Rental enquiry ${lead.reference} — ${lead.qualification.status}`,
                text: messageText,
            });
            return true;
        } catch (error) {
            const errorType = error instanceof Error ? error.name : "UnknownEmailFailure";
            console.error("Lead email notification failed:", errorType);
            return false;
        }
    }
}

export class LeadIntakeService {
    private readonly validator: LeadApplicationValidator;
    private readonly policy: LeadQualificationPolicy;
    private readonly repository: LeadInquiryRepository;
    private readonly notifier: LeadEmailNotificationService;
    private readonly whatsappFactory: OwnerWhatsAppLinkFactory;
    private readonly ownerWhatsapp: string;

    public constructor(environment: LeadRuntime) {
        const database = environment.LEADGEN_DB;
        if (!database || typeof database.prepare !== "function") {
            throw new Error("Missing LEADGEN_DB D1 binding.");
        }

        this.validator = new LeadApplicationValidator();
        this.policy = new LeadQualificationPolicy();
        this.repository = new LeadInquiryRepository(database);
        this.notifier = new LeadEmailNotificationService(environment.LEAD_ALERT_EMAIL);
        this.whatsappFactory = new OwnerWhatsAppLinkFactory();
        this.ownerWhatsapp = environment.HANDOVERNOW_LEAD_WHATSAPP_TO ?? "";
    }

    public async enforceRateLimit(ipAddress: string): Promise<void> {
        await this.repository.enforceRateLimit(ipAddress);
    }

    public async submit(body: unknown): Promise<LeadIntakeResponse> {
        const application = this.validator.validate(body);

        const qualification = this.policy.evaluate(application);
        const saved = await this.repository.save(application, qualification);

        if (saved.created) {
            const sent = await this.notifier.notify(saved);
            const emailStatus = sent ? "sent" : "failed";
            try {
                await this.repository.markEmail(saved.reference, emailStatus);
            } catch (error) {
                console.error("Unable to update email notification status for saved lead.");
            }
        }

        let whatsappUrl: string | null = null;
        if (saved.qualification.whatsappOffered) {
            whatsappUrl = this.whatsappFactory.create(this.ownerWhatsapp, saved.reference, application.fullName);
        }

        return {
            reference: saved.reference,
            duplicate: !saved.created,
            qualificationStatus: saved.qualification.status,
            whatsappUrl,
        };
    }
}
