import { describe, expect, it } from "vitest";
import {
    LeadApplicationValidator,
    LeadQualificationPolicy,
    LeadSubmissionError,
    OwnerWhatsAppLinkFactory,
} from "./core.js";

function validInput() {
    return {
        fullName: "Example Applicant",
        whatsappPhone: "9876543210",
        email: "Example@Example.com",
        employmentStatus: "salaried",
        occupation: "Software engineer",
        householdType: "individual",
        occupantCount: 1,
        stayMonths: 11,
        moveInDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        source: "reddit",
        consent: true,
    };
}

describe("LeadApplicationValidator", () => {
    const validator = new LeadApplicationValidator();

    it("normalizes a ten-digit Indian phone and email", () => {
        const result = validator.validate(validInput());
        expect(result.whatsappPhone).toBe("+919876543210");
        expect(result.email).toBe("example@example.com");
        expect(result.source).toBe("reddit");
    });

    it("accepts a four-month stay", () => {
        const input = validInput();
        input.stayMonths = 4;
        const result = validator.validate(input);
        expect(result.stayMonths).toBe(4);
    });

    it("rejects a malformed mobile number", () => {
        const input = validInput();
        input.whatsappPhone = "123";
        expect(() => validator.validate(input)).toThrow(LeadSubmissionError);
    });

    it("rejects impossible dates", () => {
        const input = validInput();
        input.moveInDate = "2026-02-30";
        expect(() => validator.validate(input)).toThrow(LeadSubmissionError);
    });

    it("rejects a past move-in date", () => {
        const input = validInput();
        input.moveInDate = "2020-01-01";
        expect(() => validator.validate(input)).toThrow(LeadSubmissionError);
    });

    it("rejects missing consent", () => {
        const input = validInput();
        input.consent = false;
        expect(() => validator.validate(input)).toThrow(LeadSubmissionError);
    });

    it("does not trust arbitrary traffic-source values", () => {
        const input = validInput();
        input.source = "unknown-advertiser";
        const result = validator.validate(input);
        expect(result.source).toBe("direct");
    });
});

describe("LeadQualificationPolicy", () => {
    const validator = new LeadApplicationValidator();
    const policy = new LeadQualificationPolicy();

    it("offers WhatsApp to a salaried applicant requesting eleven months", () => {
        const lead = validator.validate(validInput());
        const result = policy.evaluate(lead);
        expect(result.status).toBe("priority");
        expect(result.whatsappOffered).toBe(true);
    });

    it("holds a two-month request for manual review", () => {
        const input = validInput();
        input.stayMonths = 2;
        const lead = validator.validate(input);
        const result = policy.evaluate(lead);
        expect(result.status).toBe("review");
        expect(result.whatsappOffered).toBe(false);
    });

    it("still records a student instead of rejecting them", () => {
        const input = validInput();
        input.employmentStatus = "student";
        const lead = validator.validate(input);
        const result = policy.evaluate(lead);
        expect(result.status).toBe("review");
    });
});

describe("OwnerWhatsAppLinkFactory", () => {
    it("creates a safe user-initiated WhatsApp URL", () => {
        const factory = new OwnerWhatsAppLinkFactory();
        const url = factory.create("919900001234", "HN-ABC123", "Example Applicant");
        expect(url).toContain("https://wa.me/919900001234?text=");
        expect(url).toContain("HN-ABC123");
    });

    it("does not offer a link for a missing owner number", () => {
        const factory = new OwnerWhatsAppLinkFactory();
        expect(factory.create("", "HN-ABC123", "Example Applicant")).toBeNull();
    });
});
