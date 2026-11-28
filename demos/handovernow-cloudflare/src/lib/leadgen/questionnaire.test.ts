import { describe, expect, it } from "vitest";
import { LeadSubmissionError } from "./core.js";
import { QuestionnaireHandoffPolicy, QuestionnaireParser, normalizeQuestionnairePhone } from "./questionnaire.js";
import { displayAnswer, optionsFor } from "./questionnaire-options.js";
import { QuestionnaireIntakeService } from "./questionnaire-service.js";
import type { D1DatabaseLike, D1StatementLike } from "./service.js";

function input() {
    return {
        formVersion: 2, questionnaireRevision: 1, submissionId: "a1234567-1234-4234-8234-123456789abc", fullName: "Example Applicant",
        whatsappPhone: "9876543210", source: "reddit", consent: true,
        answers: {
            current_city: "Bengaluru", occupation: "permanent_employee", anticipated_stay: "5_6_months",
            occupant_count: 2, move_reasons: ["greater_privacy", "cooking_facilities"], relationships: ["husband_wife"],
            current_expense: "inr_20000_29999", residence_since: "2024-01",
        },
    };
}

type Row = { reference: string; qualification_status: string; answers_json: string; email_status: string };
class FakeD1 implements D1DatabaseLike {
    public rows = new Map<string, Row>();
    public writes = 0;
    public prepare(sql: string): D1StatementLike {
        let bound: unknown[] = [];
        const statement: D1StatementLike = {
            bind: (...values: unknown[]) => { bound = values; return statement; },
            first: async <T>(): Promise<T | null> => {
                const reference = String(bound[0]);
                if (sql.startsWith("INSERT INTO lead_inquiries_v2")) {
                    if (this.rows.has(reference)) return null;
                    this.rows.set(reference, { reference, answers_json: String(bound[7]), qualification_status: String(bound[8]), email_status: "pending" });
                    this.writes++;
                    return { reference } as T;
                }
                if (sql.startsWith("SELECT reference, qualification_status")) return (this.rows.get(reference) ?? null) as T | null;
                throw new Error(`Unexpected SQL: ${sql}`);
            },
            run: async () => {
                const row = this.rows.get(String(bound[1]));
                if (!sql.startsWith("UPDATE lead_inquiries_v2") || !row) throw new Error(`Unexpected SQL: ${sql}`);
                row.email_status = String(bound[0]); this.writes++;
                return {};
            },
        };
        return statement;
    }
}

const parser = new QuestionnaireParser();
const policy = new QuestionnaireHandoffPolicy();

describe("Questionnaire input", () => {
    it("normalizes phone and preserves coded ranges, typed count and arrays", () => {
        const raw = input(); const result = parser.parse(raw);
        expect(result.whatsappPhone).toBe("+919876543210");
        expect({ ...result.answers }).toEqual(raw.answers);
    });
    it("accepts a new ordinary field without server mapping changes", () => {
        const raw = input(); expect(parser.parse({ ...raw, answers: { ...raw.answers, parking_needed: "Yes" } }).answers.parking_needed).toBe("Yes");
    });
    it("keeps the required WhatsApp number independent of the optional SMS number", () => {
        const raw = input();
        const v2 = { ...raw, questionnaireRevision: 2 };
        const withBackup = parser.parse({ ...v2, answers: { ...raw.answers, non_whatsapp_phone: "98765-43211" } });
        expect(withBackup.whatsappPhone).toBe("+919876543210");
        expect(withBackup.answers.non_whatsapp_phone).toBe("+919876543211");
        expect(parser.parse({ ...v2, answers: { ...raw.answers, non_whatsapp_phone: null } }).answers.non_whatsapp_phone).toBeNull();
        expect(parser.parse(raw).answers.non_whatsapp_phone).toBeUndefined();
        for (const invalid of ["123", 9876543211, ["9876543211"]]) {
            expect(() => parser.parse({ ...v2, answers: { ...raw.answers, non_whatsapp_phone: invalid } })).toThrow(LeadSubmissionError);
        }
        expect(() => parser.parse({ ...v2, whatsappPhone: "", answers: { ...raw.answers, non_whatsapp_phone: "9876543211" } })).toThrow(LeadSubmissionError);
    });
    it("preserves explicit unanswered applicable fields", () => {
        const raw = input();
        const result = parser.parse({ ...raw, answers: { ...raw.answers, contract_end: null } });
        expect(result.answers.contract_end).toBeNull();
        expect(Object.hasOwn(result.answers, "course_end")).toBe(false);
    });
    it("uses readable labels without storing them as category identifiers", () => {
        expect(displayAnswer("current_expense", "inr_20000_29999")).toBe("₹20,000–29,999");
        expect(optionsFor("occupation").permanent_employee).toBe("Permanent employee");
        expect(displayAnswer("occupant_count", 2)).toBe("2");
    });
    it("preserves uncertainty; does not invent duration", () => {
        const raw = input(); const result = parser.parse({ ...raw, answers: { ...raw.answers, anticipated_stay: "not_yet_determined" } });
        expect(result.answers.anticipated_stay).toBe("not_yet_determined"); expect(policy.evaluate(result.answers)).toBe("review");
    });
    it("rejects bad contact, version, consent and submission ID", () => {
        for (const invalid of [{consent:false}, {whatsappPhone:"123"}, {submissionId:"abc"}, {formVersion:99}, {questionnaireRevision:99}]) {
            expect(() => parser.parse({ ...input(), ...invalid })).toThrow(LeadSubmissionError);
        }
    });
    it("rejects nested values, oversized text, duplicates and unknown known-field codes", () => {
        for (const answers of [{ x: { nested:true } }, { x:"a".repeat(501) }, { move_reasons:["greater_privacy","greater_privacy"] }, { occupation:"arbitrary" }, { x: true }]) {
            expect(() => parser.parse({ ...input(), answers })).toThrow(LeadSubmissionError);
        }
    });
    it("normalizes international and Indian phone forms", () => {
        expect(normalizeQuestionnairePhone("0091 98765-43210")).toBe("+919876543210");
        expect(normalizeQuestionnairePhone("123")).toBeNull();
    });
    it("keeps existing fast-track policy, treats ambiguous ranges conservatively", () => {
        const a = parser.parse(input()).answers;
        expect(policy.evaluate(a)).toBe("priority");
        expect(policy.evaluate({ ...a, anticipated_stay:"3_4_months" })).toBe("review");
        expect(policy.evaluate({ ...a, occupation:"student" })).toBe("review");
    });
});

describe("Questionnaire persistence", () => {
    it("saves first, notifies once, and returns same reference on network retry", async () => {
        const db = new FakeD1(); const sent: string[] = [];
        const service = new QuestionnaireIntakeService({ LEADGEN_DB:db, LEAD_ALERT_EMAIL:{ async send(m) { sent.push(m.text); } }, HANDOVERNOW_LEAD_WHATSAPP_TO:"919900001234" });
        const first = await service.submit(input()); const retry = await service.submit(input());
        expect(retry.reference).toBe(first.reference); expect(retry.duplicate).toBe(true); expect(db.writes).toBe(2); expect(sent.length).toBe(1);
        expect(sent[0]).toContain("₹20,000–29,999"); expect(first.whatsappUrl).toContain("wa.me/");
        expect(db.rows.get(first.reference)?.email_status).toBe("sent");
    });
    it("sends every applicable answer in a safe HTML table with plain-text fallback", async () => {
        const db = new FakeD1();
        const sent: { text: string; html?: string }[] = [];
        const service = new QuestionnaireIntakeService({ LEADGEN_DB: db, LEAD_ALERT_EMAIL: { async send(message) { sent.push(message); } }, HANDOVERNOW_LEAD_WHATSAPP_TO: "919900001234" });
        const raw = input();
        const saved = await service.submit({ ...raw, fullName: "A <B> & C", answers: { ...raw.answers, contract_end: null, extra_note: '<img src=x onerror="alert(1)">', free_text: "First line\nSecond line" } });
        const message = sent[0]!;
        expect(message.text).toContain("Permanent employee");
        expect(message.html).toContain("<table");
        expect(message.html).toContain("₹20,000–29,999");
        expect(message.html).toContain("Greater privacy; Cooking facilities");
        expect(message.html).toContain("A &lt;B&gt; &amp; C");
        expect(message.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
        expect(message.html).toContain("First line<br>Second line");
        expect(message.html).toContain("Not provided");
        expect(message.html?.includes("Course end")).toBe(false);
        expect(message.html).toContain("https://wa.me/919876543210");
        expect(saved.whatsappUrl?.includes("extra_note")).toBe(false);
        expect(saved.whatsappUrl?.includes("%E2%82%B9")).toBe(false);
        expect(db.writes).toBe(2);
    });
    it("saves and emails both contact numbers for review applicants without revealing the owner's WhatsApp", async () => {
        const db = new FakeD1();
        const sent: { text: string; html?: string }[] = [];
        const service = new QuestionnaireIntakeService({ LEADGEN_DB: db, LEAD_ALERT_EMAIL: { async send(message) { sent.push(message); } }, HANDOVERNOW_LEAD_WHATSAPP_TO: "919900001234" });
        const raw = input();
        const saved = await service.submit({ ...raw, questionnaireRevision: 2, answers: { ...raw.answers, occupation: "student", non_whatsapp_phone: "9876543211" } });
        expect(saved.qualificationStatus).toBe("review");
        expect(saved.whatsappUrl).toBeNull();
        expect(JSON.parse(db.rows.get(saved.reference)!.answers_json).non_whatsapp_phone).toBe("+919876543211");
        expect(sent[0]?.text).toContain("WhatsApp: +919876543210");
        expect(sent[0]?.text).toContain("Non-WhatsApp mobile (SMS fallback): +919876543211");
        expect(sent[0]?.html).toContain("+919876543211");
        expect(sent[0]?.text).toContain("WhatsApp or SMS fallback");
        expect(db.writes).toBe(2);
    });
    it("keeps deliberate same-day corrections as new submissions", async () => {
        const db = new FakeD1(); const service = new QuestionnaireIntakeService({ LEADGEN_DB:db, LEAD_ALERT_EMAIL:{ async send() {} } });
        await service.submit(input()); await service.submit({ ...input(), submissionId:"b1234567-1234-4234-8234-123456789abc" });
        expect(db.rows.size).toBe(2);
    });
    it("saves a valid request when email fails, and records the failed status", async () => {
        const db = new FakeD1(); const service = new QuestionnaireIntakeService({ LEADGEN_DB:db, LEAD_ALERT_EMAIL:{ async send() { throw new Error("Test failure"); } } });
        const saved = await service.submit(input()); expect(db.rows.get(saved.reference)?.email_status).toBe("failed");
    });
});
