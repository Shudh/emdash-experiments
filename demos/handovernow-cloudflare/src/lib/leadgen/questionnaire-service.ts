import { displayAnswer } from "./questionnaire-options.js";
import { SARJAPUR_LISTING } from "./core.js";
import type { QualificationStatus } from "./core.js";
import type { D1DatabaseLike, EmailSenderLike, LeadIntakeResponse, LeadRuntime } from "./service.js";
import { answerLabel, QUESTIONNAIRE_VERSION, QuestionnaireHandoffPolicy, QuestionnaireParser } from "./questionnaire.js";
import type { QuestionnaireApplication } from "./questionnaire.js";

interface SavedQuestionnaire {
    reference: string;
    created: boolean;
    qualificationStatus: QualificationStatus;
}

export class QuestionnaireRepository {
    public constructor(private readonly database: D1DatabaseLike) {}

    public async save(application: QuestionnaireApplication, qualificationStatus: QualificationStatus): Promise<SavedQuestionnaire> {
        const createdAt = new Date().toISOString();
        // Same submission UUID + contact + listing gives the same reference across network retries.
        // A deliberate new submission receives a new UUID, even on the same day.
        const material = `${SARJAPUR_LISTING.key}|${application.whatsappPhone}|${application.submissionId}`;
        const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
        const reference = `HN-${Array.from(new Uint8Array(bytes).slice(0, 12), byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
        const inserted = await this.database.prepare(
            "INSERT INTO lead_inquiries_v2 (reference, listing_key, form_version, questionnaire_revision, full_name, whatsapp_phone, source, answers_json, qualification_status, created_at, consent_at) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(reference) DO NOTHING RETURNING reference",
        ).bind(reference, SARJAPUR_LISTING.key, QUESTIONNAIRE_VERSION, application.questionnaireRevision, application.fullName, application.whatsappPhone,
            application.source, JSON.stringify(application.answers), qualificationStatus, createdAt, createdAt).first<{ reference: string }>();
        if (inserted) return { reference: inserted.reference, created: true, qualificationStatus };
        const existing = await this.database.prepare("SELECT reference, qualification_status FROM lead_inquiries_v2 WHERE reference = ? LIMIT 1")
            .bind(reference).first<{ reference: string; qualification_status: QualificationStatus }>();
        if (!existing) throw new Error("D1 did not return the deduplicated questionnaire.");
        return { reference: existing.reference, created: false, qualificationStatus: existing.qualification_status };
    }

    public async markEmail(reference: string, status: "sent" | "failed"): Promise<void> {
        await this.database.prepare("UPDATE lead_inquiries_v2 SET email_status = ? WHERE reference = ?").bind(status, reference).run();
    }
}

export class QuestionnaireEmailNotifier {
    public constructor(private readonly sender: EmailSenderLike | undefined) {}

    public async notify(application: QuestionnaireApplication, saved: SavedQuestionnaire): Promise<boolean> {
        if (!this.sender) {
            console.error("Lead email binding LEAD_ALERT_EMAIL is not configured.");
            return false;
        }
        const lines = [
            `New ${SARJAPUR_LISTING.title} visit request`,
            `Reference: ${saved.reference}`,
            `Form version: ${QUESTIONNAIRE_VERSION} / questionnaire revision: ${application.questionnaireRevision}`,
            `Received: ${new Date().toISOString()}`,
            `Source: ${application.source}`,
            `Name: ${application.fullName}`,
            `WhatsApp: ${application.whatsappPhone}`,
            "Applicant contact: WhatsApp only",
            "Contact consent: Yes",
            "",
            "Applicant answers:",
            ...Object.entries(application.answers).map(([key, value]) => `${answerLabel(key)}: ${Array.isArray(value) ? value.map(item => displayAnswer(key, item)).join("; ") : displayAnswer(key, value)}`),
            "",
            `WhatsApp handoff: ${saved.qualificationStatus}`,
            "WhatsApp link offered does not prove a message was sent.",
        ];
        try {
            await this.sender.send({
                from: "leads@handovernow.com",
                to: "shudh.datta@gmail.com",
                subject: `Flat visit request ${saved.reference} — ${saved.qualificationStatus}`,
                text: lines.join("\n"),
            });
            return true;
        } catch (error) {
            console.error("Lead questionnaire email failed:", error instanceof Error ? error.name : "UnknownEmailFailure");
            return false;
        }
    }
}

export class QuestionnaireIntakeService {
    private readonly repository: QuestionnaireRepository;
    private readonly notifier: QuestionnaireEmailNotifier;
    private readonly parser = new QuestionnaireParser();
    private readonly policy = new QuestionnaireHandoffPolicy();
    private readonly ownerPhone: string;

    public constructor(environment: LeadRuntime) {
        if (!environment.LEADGEN_DB || typeof environment.LEADGEN_DB.prepare !== "function") throw new Error("Missing LEADGEN_DB D1 binding.");
        this.repository = new QuestionnaireRepository(environment.LEADGEN_DB);
        this.notifier = new QuestionnaireEmailNotifier(environment.LEAD_ALERT_EMAIL);
        this.ownerPhone = environment.HANDOVERNOW_LEAD_WHATSAPP_TO ?? "";
    }

    public async submit(body: unknown): Promise<LeadIntakeResponse> {
        const application = this.parser.parse(body);
        const saved = await this.repository.save(application, this.policy.evaluate(application.answers));
        if (saved.created) {
            const sent = await this.notifier.notify(application, saved);
            try {
                await this.repository.markEmail(saved.reference, sent ? "sent" : "failed");
            } catch {
                console.error("Unable to update questionnaire email notification status.");
            }
        }
        return {
            reference: saved.reference,
            duplicate: !saved.created,
            qualificationStatus: saved.qualificationStatus,
            whatsappUrl: saved.qualificationStatus === "priority" ? createVisitLink(this.ownerPhone, saved.reference) : null,
        };
    }
}

function createVisitLink(ownerPhone: string, reference: string): string | null {
    const digits = ownerPhone.replace(/\D/g, "");
    if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
    return `https://wa.me/${digits}?text=${encodeURIComponent(`Hello, I would like to arrange a visit to ${SARJAPUR_LISTING.title}. My request reference is ${reference}.`)}`;
}
