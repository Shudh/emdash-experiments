import type { APIRoute } from "astro";
import { jsonError, withRentalMutationGuard } from "./_domain-route-utils.js";
import { validateSharedFormGuard } from "../../lib/wf1/security/form-guard.js";
import { getRuntimeEnvFromLocals } from "../../lib/wf1/security/runtime-env.js";
import { LeadIntakeService, type LeadRuntime } from "../../lib/leadgen/service.js";
import { LeadSubmissionError } from "../../lib/leadgen/core.js";
import { MAX_QUESTIONNAIRE_BYTES, QUESTIONNAIRE_VERSION } from "../../lib/leadgen/questionnaire.js";
import { QuestionnaireIntakeService } from "../../lib/leadgen/questionnaire-service.js";

export const prerender = false;

const MAX_REQUEST_BYTES = MAX_QUESTIONNAIRE_BYTES;
const MAX_LEGACY_REQUEST_BYTES = 8_192;
const EXPECTED_CONTENT_TYPE = "application/json";

function responseJson(status: number, body: unknown): Response {
    const payload = JSON.stringify(body);
    const headers = new Headers();
    headers.set("Content-Type", "application/json; charset=utf-8");
    headers.set("Cache-Control", "no-store");
    return new Response(payload, { status, headers });
}

function readClientIp(request: Request): string {
    const ipAddress = request.headers.get("CF-Connecting-IP") ?? "";
    const isValidIp = /^[0-9a-fA-F.:]+$/.test(ipAddress);
    if (!isValidIp || ipAddress.length > 60) {
        throw new LeadSubmissionError(503, "CLIENT_IP_MISSING", "Enquiries are temporarily unavailable. Please try again.");
    }
    return ipAddress;
}

async function readSafeJson(request: Request): Promise<Record<string, unknown>> {
    const contentType = request.headers.get("Content-Type") ?? "";
    const mediaType = contentType.split(";")[0]?.trim().toLowerCase();
    if (mediaType !== EXPECTED_CONTENT_TYPE) {
        throw new LeadSubmissionError(415, "CONTENT_TYPE", "Send a JSON form submission.");
    }

    const declaredLength = Number(request.headers.get("Content-Length") ?? 0);
    if (declaredLength > MAX_REQUEST_BYTES) {
        throw new LeadSubmissionError(413, "FORM_TOO_LARGE", "The form submission is too large.");
    }

    const bodyReader = request.body?.getReader();
    if (!bodyReader) {
        throw new LeadSubmissionError(400, "EMPTY_BODY", "The form submission is empty.");
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
        const chunk = await bodyReader.read();
        if (chunk.done) break;
        totalBytes += chunk.value.byteLength;
        if (totalBytes > MAX_REQUEST_BYTES) {
            await bodyReader.cancel();
            throw new LeadSubmissionError(413, "FORM_TOO_LARGE", "The form submission is too large.");
        }
        chunks.push(chunk.value);
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    const text = new TextDecoder().decode(bytes);

    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new LeadSubmissionError(400, "INVALID_JSON", "The form submission is invalid.");
    }

    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new LeadSubmissionError(400, "INVALID_BODY", "The form submission must be an object.");
    }

    const body = parsed as Record<string, unknown>;
    if (body.formVersion !== undefined && body.formVersion !== QUESTIONNAIRE_VERSION) {
        throw new LeadSubmissionError(422, "INVALID_FORM_VERSION", "Reload the enquiry form and try again.");
    }
    if (body.formVersion === undefined && totalBytes > MAX_LEGACY_REQUEST_BYTES) {
        throw new LeadSubmissionError(413, "FORM_TOO_LARGE", "The form submission is too large.");
    }
    return body;
}

export const POST: APIRoute = async (context) => {
    try {
        await withRentalMutationGuard(context, async () => undefined);

        const runtimeEnv = getRuntimeEnvFromLocals(context.locals);
        const environment = runtimeEnv as LeadRuntime;
        const service = new LeadIntakeService(environment);
        const clientIp = readClientIp(context.request);
        const body = await readSafeJson(context.request);

        await validateSharedFormGuard({
            request: context.request,
            body,
            env: runtimeEnv,
            action: "lead_prescreen",
            requirePhone: false,
            requireHumanCheck: false,
            requireTurnstile: true,
        });

        // Invalid or missing Turnstile tokens never consume D1 rate-counter writes.
        await service.enforceRateLimit(clientIp);

        const result = body.formVersion === QUESTIONNAIRE_VERSION
            ? await new QuestionnaireIntakeService(environment).submit(body)
            : await service.submit(body);
        return responseJson(201, { ok: true, data: result });
    } catch (error) {
        if (error instanceof LeadSubmissionError) {
            return responseJson(error.statusCode, {
                ok: false,
                error: { code: error.errorCode, message: error.message },
            });
        }

        // Reuse the existing DomainError-to-HTTP mapping for Turnstile, CSRF and timing failures.
        const response = jsonError(error);
        response.headers.set("Cache-Control", "no-store");
        return response;
    }
};
