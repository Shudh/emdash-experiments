import { optionsFor, displayAnswer, QUESTIONNAIRE_REVISION } from "./questionnaire-options.js";
import { answerLabel, MAX_ANSWER_LENGTH, MAX_QUESTIONNAIRE_BYTES, normalizeQuestionnairePhone, QUESTIONNAIRE_VERSION, questionnaireSource } from "./questionnaire.js";
import type { Answers } from "./questionnaire.js";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Turnstile = {
    render(element: HTMLElement, options: { sitekey: string; theme: "light" }): string;
    getResponse(id: string): string | undefined;
    reset(id: string): void;
};
type SubmissionResponse = { ok?: boolean; data?: { reference?: string; whatsappUrl?: string | null }; error?: { message?: string } };
const turnstileWindow = window as Window & { turnstile?: Turnstile };

class EnquiryWizard {
    private readonly pages: HTMLFieldSetElement[];
    private readonly reviewForm: HTMLFormElement;
    private readonly next: HTMLButtonElement;
    private readonly back: HTMLButtonElement;
    private readonly send: HTMLButtonElement;
    private readonly edit: HTMLButtonElement;
    private readonly status: HTMLElement;
    private readonly today = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) + "T00:00:00");
    private readonly monthNow: string;
    private step = 0;
    private widgetId: string | null = null;
    private verificationLoad: Promise<void> | null = null;
    private sending = false;
    private readonly startedAt = new Date().toISOString();
    private payload: Record<string, unknown> = {};
    private readonly rules: Record<string, () => boolean>;

    public constructor(private readonly form: HTMLFormElement) {
        this.pages = Array.from(form.querySelectorAll<HTMLFieldSetElement>("fieldset.page"));
        this.reviewForm = this.element<HTMLFormElement>("review-form");
        this.next = this.element<HTMLButtonElement>("next");
        this.back = this.element<HTMLButtonElement>("back");
        this.send = this.element<HTMLButtonElement>("send");
        this.edit = this.element<HTMLButtonElement>("edit");
        this.status = this.element("submission-status");
        this.monthNow = `${this.today.getFullYear()}-${String(this.today.getMonth() + 1).padStart(2, "0")}`;
        const val = (name: string) => this.val(name);
        const has = (name: string, value: string) => this.selected(name).includes(value);
        this.rules = {
            previous_city: () => !!val("bangalore_duration") && val("bangalore_duration") !== "since_birth",
            accommodation_detail: () => ["other", "other_relatives_residence"].includes(val("accommodation_type")),
            recent_residence: () => this.recentMonth(val("residence_since")),
            hotel: () => val("accommodation_type") === "hotel_airbnb_serviced_apartment",
            previous_tenancy: () => !!val("previous_tenancy_duration") && val("previous_tenancy_duration") !== "no_previous_completed_tenancy",
            previous_other: () => val("previous_leaving_reason") === "other",
            frequent_moves: () => val("tenancies_3y") === "four_or_more",
            move_other: () => has("move_reasons", "other"),
            lease_ending: () => has("move_reasons", "existing_agreement_ending"),
            assignment: () => has("move_reasons", "temporary_assignment_training"),
            waiting: () => has("move_reasons", "waiting_for_another_property"),
            visitor_reason: () => has("move_reasons", "visitor_arrangements"),
            occupation_other: () => val("occupation") === "other",
            organisation: () => !!val("occupation") && !["retired", "currently_not_employed", "other"].includes(val("occupation")),
            contract: () => val("occupation") === "contractual_employee",
            consultant: () => val("occupation") === "independent_consultant",
            consultant_end: () => val("occupation") === "independent_consultant" && val("consultant_time_limited") === "yes",
            student: () => ["student", "intern_trainee"].includes(val("occupation")),
            multiple_occupants: () => Number(val("occupant_count")) > 1,
            relationship_other: () => has("relationships", "other") || has("relationships", "other_relative"),
            new_household: () => ["no_this_is_a_new_arrangement", "only_some_occupants_live_together"].includes(val("household_continuity")),
            shared_rent: () => val("rent_payer").startsWith("shared_"),
            sponsored_rent: () => ["parent_family_sponsor", "employer_company"].includes(val("rent_payer")),
            other_payer: () => val("rent_payer") === "other",
            company_payer: () => val("rent_payer") === "employer_company",
            company_end: () => val("rent_payer") === "employer_company" && val("company_assignment") === "yes",
            relocating: () => val("bangalore_duration") === "not_yet_relocated_to_bangalore",
            dependent_stay: () => val("anticipated_stay") === "dependent_on_completion_of_work_course",
        };
    }

    public start(): void {
        for (const select of this.form.querySelectorAll<HTMLSelectElement>("select[data-options]")) {
            select.replaceChildren(new Option("Select an option", ""));
            for (const [value, label] of Object.entries(optionsFor(select.dataset.options ?? ""))) select.add(new Option(label, value));
        }
        for (const group of this.form.querySelectorAll<HTMLElement>("[data-checkboxes]")) {
            for (const [value, text] of Object.entries(optionsFor(group.dataset.options ?? ""))) {
                const label = document.createElement("label");
                const input = document.createElement("input");
                input.type = "checkbox";
                input.name = group.dataset.checkboxes ?? "";
                input.value = value;
                label.append(input, document.createTextNode(text));
                group.append(label);
            }
        }
        for (const input of this.form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type]), input[type="text"], textarea')) {
            if (input.maxLength < 0 && input.name !== "companyWebsite") input.maxLength = MAX_ANSWER_LENGTH;
        }
        this.control<HTMLInputElement>("formStartedAt").value = this.startedAt;
        this.control<HTMLInputElement>("residence_since").max = this.monthNow;
        const today = `${this.monthNow}-${String(this.today.getDate()).padStart(2, "0")}`;
        this.control<HTMLInputElement>("move_in").min = today;
        this.control<HTMLInputElement>("bangalore_relocation_date").min = today;
        this.form.addEventListener("input", event => {
            const input = event.target;
            if (input instanceof HTMLInputElement && input.name === "move_reasons" && this.selected("move_reasons").length > 3) input.checked = false;
            this.refresh();
            this.updateValidity();
        });
        this.form.addEventListener("change", () => { this.refresh(); this.updateValidity(); });
        this.back.addEventListener("click", () => this.showPage(this.step - 1));
        this.form.addEventListener("submit", event => {
            event.preventDefault();
            this.refresh();
            this.updateValidity();
            if (!this.form.reportValidity()) return;
            if (this.step < this.pages.length - 1) this.showPage(this.step + 1);
            else this.showReview();
        });
        this.edit.addEventListener("click", () => {
            this.element("review").hidden = true;
            this.form.hidden = false;
            this.showPage(0);
        });
        this.element<HTMLButtonElement>("copy-whatsapp-answers").addEventListener("click", () => { void this.copyWhatsAppAnswers(); });
        this.reviewForm.addEventListener("submit", event => { event.preventDefault(); void this.submit(); });
        this.showPage(0, false);
        this.form.hidden = false;
        this.next.disabled = false;
    }

    private element<T extends HTMLElement = HTMLElement>(id: string): T {
        const node = document.getElementById(id);
        if (!node) throw new Error(`Missing enquiry element: ${id}`);
        return node as T;
    }

    private control<T extends Control = Control>(name: string): T {
        const node = this.form.elements.namedItem(name);
        if (!(node instanceof HTMLElement)) throw new Error(`Missing enquiry control: ${name}`);
        return node as T;
    }

    private val(name: string): string {
        const node = this.form.elements.namedItem(name);
        return node && "value" in node ? String(node.value) : "";
    }

    private selected(name: string): string[] {
        return Array.from(this.form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`), node => node.value);
    }

    private recentMonth(value: string): boolean {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return false;
        const [year, month] = value.split("-").map(Number);
        const elapsed = (this.today.getFullYear() - year!) * 12 + this.today.getMonth() + 1 - month!;
        return elapsed >= 0 && elapsed < 3;
    }

    private refresh(): void {
        for (const node of this.form.querySelectorAll<HTMLElement>("[data-show]")) {
            const rule = this.rules[node.dataset.show ?? ""];
            if (!rule) throw new Error(`Missing visibility rule: ${node.dataset.show}`);
            node.hidden = !rule();
        }
        for (const node of this.form.querySelectorAll<Control>("input, select, textarea")) node.disabled = !!node.closest("[data-show][hidden]");
        this.control<HTMLInputElement>("organisation_since").max = this.val("occupation") === "joining_new_employment_shortly" ? "" : this.monthNow;
        this.element("reason-count").textContent = `${this.selected("move_reasons").length} of 3 selected`;
    }

    private updateValidity(): void {
        for (const [name, required, maximum] of [["move_reasons", true, 3], ["relationships", Number(this.val("occupant_count")) > 1, Infinity]] as const) {
            const boxes = Array.from(this.form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`));
            const count = boxes.filter(box => box.checked).length;
            boxes[0]?.setCustomValidity(required && count === 0 ? "Please select at least one option." : count > maximum ? `Select at most ${maximum} options.` : "");
        }
        for (const control of this.form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type]), input[type="text"], textarea')) {
            control.setCustomValidity(control.required && !control.value.trim() ? "Please enter an answer." : "");
        }
        const name = this.control<HTMLInputElement>("full_name");
        name.setCustomValidity(name.value.trim().length < 2 ? "Enter your full name." : "");
        const mobile = this.control<HTMLInputElement>("mobile");
        mobile.setCustomValidity(normalizeQuestionnairePhone(mobile.value) ? "" : "Enter a valid WhatsApp number with country code.");
        const backup = this.control<HTMLInputElement>("non_whatsapp_phone");
        backup.setCustomValidity(!backup.value.trim() || normalizeQuestionnairePhone(backup.value) ? "" : "Enter a valid backup mobile number with country code, or leave it blank.");
    }

    private showPage(index: number, focus = true): void {
        this.step = index;
        this.pages.forEach((page, i) => { page.hidden = i !== index; page.disabled = i !== index; });
        document.querySelectorAll<HTMLElement>(".steps span").forEach((node, i) => {
            node.className = i === index ? "active" : i < index ? "done" : "";
            if (i === index) node.setAttribute("aria-current", "step"); else node.removeAttribute("aria-current");
        });
        this.element("progress").textContent = `Step ${index + 1} of ${this.pages.length}`;
        this.back.hidden = index === 0;
        this.next.textContent = index === this.pages.length - 1 ? "Review enquiry →" : "Continue →";
        this.refresh();
        this.updateValidity();
        if (focus) { this.pages[index]?.querySelector<HTMLElement>("h2")?.focus(); window.scrollTo(0, 0); }
    }

    private readAnswers(): Answers {
        const answers: Answers = Object.create(null) as Answers;
        this.pages.forEach(page => { page.disabled = false; });
        try {
            const data = new FormData(this.form);
            for (const [key, raw] of data.entries()) {
                if (typeof raw !== "string" || ["full_name", "mobile", "email", "formStartedAt", "companyWebsite"].includes(key)) continue;
                const value = raw.trim();
                if (!value) { answers[key] = null; continue; }
                if (key === "non_whatsapp_phone") { answers[key] = normalizeQuestionnairePhone(value); continue; }
                if (this.form.querySelector(`[data-checkboxes="${key}"]`)) {
                    const previous = answers[key];
                    answers[key] = Array.isArray(previous) ? [...previous, value] : [value];
                } else {
                    const control = this.form.elements.namedItem(key);
                    answers[key] = control instanceof HTMLInputElement && control.type === "number" ? Number(value) : value;
                }
            }
        } finally {
            this.pages.forEach((page, i) => { page.disabled = i !== this.step; });
        }
        return answers;
    }

    private labelFor(key: string): string {
        const group = this.form.querySelector<HTMLElement>(`[data-checkboxes="${key}"]`);
        if (group) return group.closest("fieldset")?.querySelector("legend")?.textContent?.trim() || answerLabel(key);
        const control = this.form.querySelector<Control>(`[name="${key}"]`);
        const label = control?.closest("label");
        if (!label) return answerLabel(key);
        return Array.from(label.childNodes).filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent?.trim() ?? "").join(" ").trim() || answerLabel(key);
    }

    private showReview(): void {
        // Back/forward navigation can change applicability; validate every page again.
        for (let i = 0; i < this.pages.length; i++) {
            this.showPage(i, false);
            if (!this.form.checkValidity()) { this.showPage(i); this.form.reportValidity(); return; }
        }
        const answers = this.readAnswers();
        this.payload = {
            formVersion: QUESTIONNAIRE_VERSION,
            questionnaireRevision: QUESTIONNAIRE_REVISION,
            fullName: this.val("full_name").trim(),
            whatsappPhone: this.val("mobile").trim(),
            submissionId: crypto.randomUUID(),
            source: questionnaireSource(new URL(window.location.href).searchParams.get("source")),
            answers,
            formStartedAt: this.startedAt,
            companyWebsite: this.val("companyWebsite"),
        };
        const list = this.element("answers");
        list.replaceChildren();
        for (const [key, value] of Object.entries({ full_name: this.val("full_name"), mobile: this.val("mobile"), ...answers })) {
            if (value === "") continue;
            const dt = document.createElement("dt");
            const dd = document.createElement("dd");
            dt.textContent = this.labelFor(key);
            dd.textContent = Array.isArray(value) ? value.map(item => displayAnswer(key, item)).join(", ") : displayAnswer(key, value);
            list.append(dt, dd);
        }
        this.form.hidden = true;
        this.element("review").hidden = false;
        this.element("progress").textContent = "Review";
        this.element("review").querySelector<HTMLElement>("h2")?.focus();
        window.scrollTo(0, 0);
        this.status.textContent = "";
        if (this.widgetId !== null) this.resetVerification();
        void this.ensureVerification().catch(() => { this.status.textContent = "Spam verification could not load. Retry Request my visit."; });
    }

    private ensureVerification(): Promise<void> {
        if (this.widgetId !== null) return Promise.resolve();
        if (this.verificationLoad) return this.verificationLoad;
        this.verificationLoad = (async () => {
            if (!turnstileWindow.turnstile) {
                await new Promise<void>((resolve, reject) => {
                    const script = document.createElement("script");
                    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
                    script.async = true;
                    const timeout = window.setTimeout(() => { script.remove(); reject(new Error("Spam verification timed out.")); }, 15000);
                    script.onload = () => { window.clearTimeout(timeout); resolve(); };
                    script.onerror = () => { window.clearTimeout(timeout); script.remove(); reject(new Error("Spam verification failed to load.")); };
                    document.head.append(script);
                });
            }
            const api = turnstileWindow.turnstile;
            const widget = this.element("verification");
            const sitekey = widget.dataset.sitekey;
            if (!api || !sitekey) throw new Error("Spam verification is unavailable.");
            this.widgetId = api.render(widget, { sitekey, theme: "light" });
        })().finally(() => { this.verificationLoad = null; });
        return this.verificationLoad;
    }

    private resetVerification(): void {
        try { if (this.widgetId !== null) turnstileWindow.turnstile?.reset(this.widgetId); } catch { /* Retry can request verification again. */ }
    }

    private async copyWhatsAppAnswers(): Promise<void> {
        // The reviewed DOM contains only applicable answers, already rendered with readable labels.
        const lines = Array.from(this.element("answers").querySelectorAll("dt"), label => {
            const value = label.nextElementSibling?.textContent ?? "";
            return `*${label.textContent ?? ""}:* ${value.replace(/\r\n?|\n/g, "\n  ")}`;
        });
        const text = ["*Flat visit request*", `Reference: ${this.element("saved-reference").textContent ?? ""}`, "", ...lines].join("\n");
        const status = this.element("copy-whatsapp-status");
        const fallback = this.element<HTMLTextAreaElement>("whatsapp-answers-fallback");
        try {
            await navigator.clipboard.writeText(text);
            fallback.hidden = true;
            status.textContent = "Copied. Open WhatsApp, replace the prefilled message with these details, and send.";
        } catch {
            fallback.value = text;
            fallback.hidden = false;
            fallback.focus();
            fallback.select();
            status.textContent = "Copy the selected text manually, then open WhatsApp and paste it.";
        }
    }

    private async submit(): Promise<void> {
        if (this.sending || !this.reviewForm.reportValidity()) return;
        this.sending = true;
        this.send.disabled = true;
        this.edit.disabled = true;
        try {
            await this.ensureVerification();
            const token = this.widgetId === null ? "" : turnstileWindow.turnstile?.getResponse(this.widgetId) ?? "";
            if (!token) { this.status.textContent = "Please complete spam verification before submitting."; return; }
            const body = JSON.stringify({ ...this.payload, consent: true, turnstileToken: token });
            if (new TextEncoder().encode(body).length > MAX_QUESTIONNAIRE_BYTES) {
                this.status.textContent = "The enquiry is too long. Please shorten your free-text answers.";
                return;
            }
            this.status.textContent = "Saving your enquiry…";
            const response = await fetch("/api/lead-inquiries", {
                method: "POST", credentials: "same-origin",
                headers: { "Content-Type": "application/json", "X-EmDash-Request": "1" }, body,
            });
            const result = await response.json() as SubmissionResponse;
            if (!response.ok || !result.ok || !result.data?.reference) throw new Error(result.error?.message ?? "The enquiry could not be submitted.");
            this.element("saved-reference").textContent = result.data.reference;
            const link = this.element<HTMLAnchorElement>("whatsapp-link");
            const url = result.data.whatsappUrl;
            if (url && url.startsWith("https://wa.me/")) {
                link.href = url;
                link.hidden = false;
                this.element("whatsapp-copy").hidden = false;
            }
            this.element("saved-message").textContent = !link.hidden ? "Your request is saved. You can message the owner on WhatsApp now, or close this page if WhatsApp is unavailable. The owner can contact you using the numbers you provided. Your gate pass will be arranged after confirmation." : "Your request is saved. You do not need to open WhatsApp. The owner will review your request and message you if a visit can be arranged.";
            this.element("review").hidden = true;
            this.element("saved").hidden = false;
            this.element("progress").textContent = "Enquiry saved";
            this.element("saved").querySelector<HTMLElement>("h2")?.focus();
            window.scrollTo(0, 0);
        } catch (error) {
            this.status.textContent = error instanceof Error ? error.message : "Submission failed. Please retry.";
            this.resetVerification();
        } finally {
            this.sending = false;
            this.send.disabled = false;
            this.edit.disabled = false;
        }
    }
}

export function main(): void {
    const form = document.querySelector<HTMLFormElement>("#enquiry");
    if (form) new EnquiryWizard(form).start();
}
