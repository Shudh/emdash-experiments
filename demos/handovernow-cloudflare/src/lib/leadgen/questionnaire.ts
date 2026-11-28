import { QUESTION_OPTIONS, QUESTIONNAIRE_REVISION } from "./questionnaire-options.js";
import { LeadSubmissionError, SARJAPUR_LISTING } from "./core.js";
import type { LeadSource, QualificationStatus } from "./core.js";

export const QUESTIONNAIRE_VERSION = 2;
export const MAX_QUESTIONNAIRE_BYTES = 32_768;
export const MAX_ANSWER_LENGTH = 500;
export const MAX_ANSWER_FIELDS = 80;
export const MAX_CHOICES = 16;

export type Answer = string | number | string[] | null;
export type Answers = Record<string, Answer>;

export interface QuestionnaireApplication {
    fullName: string;
    whatsappPhone: string;
    submissionId: string;
    questionnaireRevision: number;
    source: LeadSource;
    answers: Answers;
    consent: true;
}

export function normalizeQuestionnairePhone(raw: string): string | null {
    const value = raw.replace(/[\s()\-]/g, "").replace(/^00/, "+");
    if (/^\d{10}$/.test(value)) return `+91${value}`;
    if (/^91\d{10}$/.test(value)) return `+${value}`;
    return /^\+[1-9]\d{7,14}$/.test(value) ? value : null;
}

export function questionnaireSource(value: unknown): LeadSource {
    return value === "reddit" || value === "facebook" || value === "instagram" ? value : "direct";
}

export function answerLabel(key: string): string {
    if (key === "non_whatsapp_phone") return "Non-WhatsApp mobile (SMS fallback)";
    return key.replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
}

function invalid(message: string): never {
    throw new LeadSubmissionError(422, "INVALID_QUESTIONNAIRE", message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Structural checks only. Business questions, options and applicability live in the UI. */
export class QuestionnaireParser {
    public parse(body: unknown): QuestionnaireApplication {
        if (!isRecord(body) || body.formVersion !== QUESTIONNAIRE_VERSION) {
            return invalid("Unsupported enquiry form version.");
        }
        const name = typeof body.fullName === "string" ? body.fullName.trim().replace(/\s+/g, " ") : "";
        if (name.length < 2 || name.length > 90) return invalid("Enter your full name.");
        const phone = typeof body.whatsappPhone === "string" ? normalizeQuestionnairePhone(body.whatsappPhone) : null;
        if (!phone) return invalid("Enter a valid WhatsApp number with country code.");
        if (typeof body.submissionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.submissionId)) {
            return invalid("Invalid submission identifier. Please reopen the form.");
        }
        if (typeof body.questionnaireRevision !== "number" || !Number.isInteger(body.questionnaireRevision) || body.questionnaireRevision < 1 || body.questionnaireRevision > QUESTIONNAIRE_REVISION) {
            return invalid("Unsupported questionnaire revision. Reload the form.");
        }
        if (body.consent !== true) return invalid("Consent to contact you is required.");
        return {
            fullName: name,
            whatsappPhone: phone,
            submissionId: body.submissionId.toLowerCase(),
            questionnaireRevision: body.questionnaireRevision,
            source: questionnaireSource(body.source),
            answers: this.parseAnswers(body.answers),
            consent: true,
        };
    }

    private parseAnswers(value: unknown): Answers {
        if (!isRecord(value)) return invalid("The enquiry answers are missing.");
        const entries = Object.entries(value);
        if (entries.length === 0 || entries.length > MAX_ANSWER_FIELDS) return invalid("Check the enquiry answers.");
        const answers: Answers = Object.create(null) as Answers;
        for (const [key, raw] of entries) {
            if (!/^[a-z][a-z0-9_]{0,63}$/.test(key) || ["constructor", "prototype", "full_name", "mobile", "email"].includes(key)) {
                return invalid("An enquiry field is invalid.");
            }
            if (key === "non_whatsapp_phone") {
                if (raw === null || (typeof raw === "string" && !raw.trim())) {
                    answers[key] = null;
                    continue;
                }
                const backup = typeof raw === "string" ? normalizeQuestionnairePhone(raw) : null;
                if (!backup) return invalid("Enter a valid backup mobile number with country code, or leave it blank.");
                answers[key] = backup;
                continue;
            }
            if (raw === null) { answers[key] = null; continue; }
            const choices = Object.hasOwn(QUESTION_OPTIONS, key) ? QUESTION_OPTIONS[key] : undefined;
            if (choices && (Array.isArray(raw) ? raw.some(item => typeof item !== "string" || !Object.hasOwn(choices, item)) : typeof raw !== "string" || !Object.hasOwn(choices, raw))) {
                return invalid("An enquiry selection is invalid. Reload the form and try again.");
            }
            if (typeof raw === "number" && Number.isSafeInteger(raw) && Math.abs(raw) <= 1_000_000_000) {
                answers[key] = raw;
            } else if (typeof raw === "string") {
                const answer = this.readAnswer(raw);
                if (answer) answers[key] = answer;
            } else if (Array.isArray(raw) && raw.length <= MAX_CHOICES) {
                const choices = raw.map(item => this.readAnswer(item));
                if (choices.some(item => !item) || new Set(choices).size !== choices.length) {
                    return invalid("An enquiry selection is invalid.");
                }
                if (choices.length) answers[key] = choices;
            } else {
                return invalid("An enquiry answer has an unsupported format.");
            }
        }
        if (Object.keys(answers).length === 0) return invalid("The enquiry answers are missing.");
        return answers;
    }

    private readAnswer(value: unknown): string {
        if (typeof value !== "string" || value.length > MAX_ANSWER_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
            return invalid("An enquiry answer is too long or invalid.");
        }
        return value.trim();
    }
}

/** Preserve only the existing WhatsApp fast-track rule; no applicant scoring or inference. */
export class QuestionnaireHandoffPolicy {
    public evaluate(answers: Answers): QualificationStatus {
        const employment = answers.occupation;
        const stay = answers.anticipated_stay;
        const employed = employment === "permanent_employee" || employment === "contractual_employee" || employment === "self_employed_business";
        const lowerBounds: Record<string, number> = {
            "less_than_3_months": 0,
            "3_4_months": 3,
            "5_6_months": 5,
            "7_9_months": 7,
            "10_12_months": 10,
            "1_2_years": 12,
            "more_than_2_years": 24,
        };
        const lowerBound = typeof stay === "string" ? lowerBounds[stay] : undefined;
        return employed && typeof lowerBound === "number" && lowerBound >= SARJAPUR_LISTING.minimumMonths ? "priority" : "review";
    }
}
