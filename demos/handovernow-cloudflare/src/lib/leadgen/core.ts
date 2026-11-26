/** Pure domain code. No Cloudflare imports, database calls, or browser APIs. */
export const SARJAPUR_LISTING = {
    key: "sarjapur-road-prime-flat",
    title: "Sarjapur Road Prime Flat",
    location: "Sarjapur Road, Bengaluru",
    minimumMonths: 4,
    maximumFormOccupants: 8,
} as const;

export type EmploymentStatus =
    | "salaried"
    | "self_employed"
    | "student"
    | "between_jobs"
    | "retired"
    | "other";

export type HouseholdType = "individual" | "couple" | "family" | "sharing" | "other";
export type LeadSource = "reddit" | "facebook" | "instagram" | "direct";
export type QualificationStatus = "priority" | "review";

export interface LeadApplication {
    fullName: string;
    whatsappPhone: string;
    email: string;
    employmentStatus: EmploymentStatus;
    occupation: string;
    householdType: HouseholdType;
    occupantCount: number;
    stayMonths: number;
    moveInDate: string;
    source: LeadSource;
    consent: boolean;
}

export interface QualificationResult {
    status: QualificationStatus;
    reasons: string[];
    whatsappOffered: boolean;
}

export class LeadSubmissionError extends Error {
    public readonly statusCode: number;
    public readonly errorCode: string;

    public constructor(statusCode: number, errorCode: string, message: string) {
        super(message);
        this.name = "LeadSubmissionError";
        this.statusCode = statusCode;
        this.errorCode = errorCode;
    }
}

export class LeadApplicationValidator {
    public validate(payload: unknown): LeadApplication {
        if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
            throw new LeadSubmissionError(400, "INVALID_BODY", "The form must contain an object.");
        }

        const fields = payload as Record<string, unknown>;
        const fullName = this.readText(fields, "fullName", 2, 90);
        const whatsappPhone = this.normalizePhone(fields.whatsappPhone);
        const email = this.normalizeEmail(fields.email);
        const employmentStatus = this.readEmploymentStatus(fields.employmentStatus);
        const occupation = this.readText(fields, "occupation", 0, 100);
        const householdType = this.readHouseholdType(fields.householdType);
        const occupantCount = this.readInteger(fields.occupantCount, 1, SARJAPUR_LISTING.maximumFormOccupants);
        const stayMonths = this.readInteger(fields.stayMonths, 1, 60);
        const moveInDate = this.readMoveInDate(fields.moveInDate);
        const source = this.readSource(fields.source);
        const consent = fields.consent === true;

        if (!consent) {
            throw new LeadSubmissionError(422, "CONSENT_REQUIRED", "Consent to contact you is required.");
        }

        const requiresOccupation = employmentStatus === "salaried" || employmentStatus === "self_employed";
        if (requiresOccupation && occupation.length < 2) {
            throw new LeadSubmissionError(422, "OCCUPATION_REQUIRED", "Please enter your occupation or employer.");
        }

        return {
            fullName,
            whatsappPhone,
            email,
            employmentStatus,
            occupation,
            householdType,
            occupantCount,
            stayMonths,
            moveInDate,
            source,
            consent,
        };
    }

    private readText(fields: Record<string, unknown>, key: string, min: number, max: number): string {
        const rawValue = fields[key];
        if (min === 0 && (rawValue === undefined || rawValue === null)) {
            return "";
        }
        if (typeof rawValue !== "string") {
            throw new LeadSubmissionError(422, "INVALID_FIELD", `Please check ${key}.`);
        }

        const value = rawValue.trim().replace(/\s+/g, " ");
        if (value.length < min || value.length > max) {
            throw new LeadSubmissionError(422, "INVALID_FIELD", `Please check ${key}.`);
        }
        return value;
    }

    private normalizePhone(rawValue: unknown): string {
        if (typeof rawValue !== "string") {
            throw new LeadSubmissionError(422, "INVALID_PHONE", "Enter your WhatsApp number.");
        }

        const normalized = rawValue.replace(/[\s()\-]/g, "").replace(/^00/, "+");
        const isTenDigitIndian = /^\d{10}$/.test(normalized);
        const isIndianCountryCode = /^91\d{10}$/.test(normalized);
        const isInternational = /^\+[1-9]\d{7,14}$/.test(normalized);

        if (isTenDigitIndian) {
            return `+91${normalized}`;
        }
        if (isIndianCountryCode) {
            return `+${normalized}`;
        }
        if (isInternational) {
            return normalized;
        }
        throw new LeadSubmissionError(422, "INVALID_PHONE", "Enter a valid WhatsApp number with country code.");
    }

    private normalizeEmail(rawValue: unknown): string {
        if (rawValue === undefined || rawValue === null || rawValue === "") {
            return "";
        }
        if (typeof rawValue !== "string") {
            throw new LeadSubmissionError(422, "INVALID_EMAIL", "Enter a valid email address.");
        }
        const value = rawValue.trim().toLowerCase();
        if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
            throw new LeadSubmissionError(422, "INVALID_EMAIL", "Enter a valid email address.");
        }
        return value;
    }

    private readEmploymentStatus(value: unknown): EmploymentStatus {
        const choices: EmploymentStatus[] = ["salaried", "self_employed", "student", "between_jobs", "retired", "other"];
        if (typeof value === "string" && choices.includes(value as EmploymentStatus)) {
            return value as EmploymentStatus;
        }
        throw new LeadSubmissionError(422, "INVALID_EMPLOYMENT", "Choose your employment status.");
    }

    private readHouseholdType(value: unknown): HouseholdType {
        const choices: HouseholdType[] = ["individual", "couple", "family", "sharing", "other"];
        if (typeof value === "string" && choices.includes(value as HouseholdType)) {
            return value as HouseholdType;
        }
        throw new LeadSubmissionError(422, "INVALID_HOUSEHOLD", "Choose who will occupy the flat.");
    }

    private readSource(value: unknown): LeadSource {
        if (value === "reddit" || value === "facebook" || value === "instagram") {
            return value;
        }
        return "direct";
    }

    private readInteger(value: unknown, minimum: number, maximum: number): number {
        const numericValue = typeof value === "number" ? value : Number(value);
        const isValid = Number.isInteger(numericValue) && numericValue >= minimum && numericValue <= maximum;
        if (!isValid) {
            throw new LeadSubmissionError(422, "INVALID_NUMBER", `Enter a whole number between ${minimum} and ${maximum}.`);
        }
        return numericValue;
    }

    private readMoveInDate(value: unknown): string {
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            throw new LeadSubmissionError(422, "INVALID_DATE", "Select an expected move-in date.");
        }
        const date = new Date(`${value}T00:00:00.000Z`);
        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
            throw new LeadSubmissionError(422, "INVALID_DATE", "Select a valid move-in date.");
        }

        const todayUtc = new Date().toISOString().slice(0, 10);
        if (value < todayUtc) {
            throw new LeadSubmissionError(422, "PAST_MOVE_IN_DATE", "Choose today or a future move-in date.");
        }
        return value;
    }
}

export class LeadQualificationPolicy {
    public evaluate(lead: LeadApplication): QualificationResult {
        const reasons: string[] = [];
        if (lead.stayMonths < SARJAPUR_LISTING.minimumMonths) {
            reasons.push("Requested stay is shorter than the four-month minimum.");
        }

        const hasEmployment = lead.employmentStatus === "salaried" || lead.employmentStatus === "self_employed";
        if (!hasEmployment) {
            reasons.push("An individual follow-up is needed to discuss occupation and payment arrangements.");
        }

        const priority = reasons.length === 0;
        return {
            status: priority ? "priority" : "review",
            reasons,
            whatsappOffered: priority,
        };
    }
}

export class OwnerWhatsAppLinkFactory {
    public create(ownerPhone: string, reference: string, applicantName: string): string | null {
        const phoneDigits = ownerPhone.replace(/\D/g, "");
        if (!/^[1-9]\d{7,14}$/.test(phoneDigits)) {
            return null;
        }

        const message = `Hello, I submitted a rental enquiry for Sarjapur Road Prime Flat. Reference: ${reference}. My name is ${applicantName}.`;
        const messageQuery = encodeURIComponent(message);
        return `https://wa.me/${phoneDigits}?text=${messageQuery}`;
    }
}
