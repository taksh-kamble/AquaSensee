const { ERROR_CODES } = require('../config/constants');
const { AppError } = require('../utils/apiResponse');

const ALLOWED_CONFIDENCE = ['low', 'moderate', 'high', 'inconclusive'];

const PLACEHOLDER_API_KEYS = new Set([
  'your_gemini_api_key_here',
  'replace_with_your_gemini_api_key',
]);

const PLACEHOLDER_MODELS = new Set([
  'configure_gemini_model_id',
  'your_gemini_model',
]);

function getGeminiConfig() {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const model = String(process.env.GEMINI_MODEL || '').trim();

  if (!apiKey || PLACEHOLDER_API_KEYS.has(apiKey)) {
    throw new AppError(
      503,
      'Gemini AI service is not configured on the server (missing GEMINI_API_KEY).',
      ERROR_CODES.AI_UNAVAILABLE,
      { reason: 'MISSING_API_KEY' }
    );
  }

  if (!model || PLACEHOLDER_MODELS.has(model)) {
    throw new AppError(
      503,
      'Gemini AI model is not configured on the server (missing GEMINI_MODEL).',
      ERROR_CODES.AI_UNAVAILABLE,
      { reason: 'MISSING_MODEL' }
    );
  }

  return { apiKey, model };
}

function buildFishScreeningPrompt() {
  return [
    'You are an aquatic visual health-screening assistant for home aquariums.',
    'Examine the uploaded image carefully.',
    'Respond ONLY with a valid JSON object matching this exact schema:',
    '{',
    '  "possibleCondition": "short descriptive condition name or No Visible Condition or Inconclusive",',
    '  "matchPercentage": number between 0 and 100 or null when inconclusive/non-fish,',
    '  "confidence": "low" | "moderate" | "high" | "inconclusive",',
    '  "observations": ["concise visible observation 1", "concise observation 2"],',
    '  "aiAssessment": "concise preliminary assessment explaining visible signs or uncertainty; never claim confirmed diagnosis",',
    '  "suggestedNextSteps": ["Consult an aquatic veterinarian for confirmation.", "..."],',
    '  "uncertain": boolean',
    '}',
    'Rules:',
    '- If the image does not clearly show a fish, is too blurry, or symptoms are ambiguous, set "uncertain": true, "confidence": "inconclusive", and "matchPercentage": null.',
    '- Always treat findings as preliminary visual screening, never a confirmed veterinary diagnosis.',
    '- Always include consulting a qualified aquatic veterinarian in suggestedNextSteps.',
  ].join('\n');
}

function extractJsonText(rawText) {
  if (!rawText || typeof rawText !== 'string') return '';
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  return fencedMatch ? fencedMatch[1].trim() : trimmed;
}

function normalizeScreeningPayload(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError(
      502,
      'AI service returned an invalid response structure.',
      ERROR_CODES.UPSTREAM_ERROR
    );
  }

  const possibleCondition =
    typeof parsed.possibleCondition === 'string' && parsed.possibleCondition.trim()
      ? parsed.possibleCondition.trim()
      : null;
  const aiAssessment =
    typeof parsed.aiAssessment === 'string' && parsed.aiAssessment.trim()
      ? parsed.aiAssessment.trim()
      : null;

  if (!possibleCondition || !aiAssessment) {
    throw new AppError(
      502,
      'AI service response omitted required screening fields.',
      ERROR_CODES.UPSTREAM_ERROR
    );
  }

  const rawConfidence = String(parsed.confidence || 'inconclusive')
    .trim()
    .toLowerCase();
  const confidence = ALLOWED_CONFIDENCE.includes(rawConfidence)
    ? rawConfidence
    : 'inconclusive';

  let matchPercentage = null;
  if (
    parsed.matchPercentage !== null &&
    parsed.matchPercentage !== undefined &&
    Number.isFinite(Number(parsed.matchPercentage))
  ) {
    matchPercentage = Math.round(
      Math.max(0, Math.min(100, Number(parsed.matchPercentage)))
    );
  }

  const observations = Array.isArray(parsed.observations)
    ? parsed.observations
        .map((item) => String(item || '').trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];

  const suggestedNextSteps = Array.isArray(parsed.suggestedNextSteps)
    ? parsed.suggestedNextSteps
        .map((item) => String(item || '').trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];

  if (suggestedNextSteps.length === 0) {
    suggestedNextSteps.push(
      'Consult an aquatic veterinarian for a confirmed diagnosis.'
    );
  }

  const uncertain =
    typeof parsed.uncertain === 'boolean'
      ? parsed.uncertain
      : confidence === 'inconclusive' || matchPercentage === null;

  return {
    possibleCondition,
    matchPercentage: uncertain && confidence === 'inconclusive' ? null : matchPercentage,
    confidence,
    observations,
    aiAssessment,
    suggestedNextSteps,
    uncertain,
  };
}

async function analyzeFishImage({ buffer, mimeType }) {
  const { apiKey, model } = getGeminiConfig();

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const requestBody = {
    contents: [
      {
        parts: [
          { text: buildFishScreeningPrompt() },
          {
            inlineData: {
              mimeType,
              data: buffer.toString('base64'),
            },
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.2,
    },
  };

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(25000),
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new AppError(
        503,
        'AI screening timed out while contacting the Gemini service.',
        ERROR_CODES.AI_UNAVAILABLE
      );
    }
    throw new AppError(
      503,
      'Unable to reach the Gemini AI service right now.',
      ERROR_CODES.AI_UNAVAILABLE
    );
  }

  if (!response.ok) {
    if (response.status === 429) {
      throw new AppError(
        429,
        'Gemini AI quota or rate limit reached. Please retry later.',
        ERROR_CODES.RATE_LIMITED
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new AppError(
        503,
        'Gemini AI credentials were rejected. Verify backend GEMINI_API_KEY configuration.',
        ERROR_CODES.AI_UNAVAILABLE
      );
    }
    if (response.status === 400 || response.status === 404) {
      const errorJson = await response.json().catch(() => null);
      const upstreamMsg =
        errorJson && errorJson.error && errorJson.error.message
          ? String(errorJson.error.message)
          : '';
      if (/image|modality|mime|model|not found|unsupported/i.test(upstreamMsg)) {
        throw new AppError(
          503,
          `Configured Gemini model (${model}) does not support this request or was not found.`,
          ERROR_CODES.AI_UNAVAILABLE
        );
      }
      throw new AppError(
        502,
        'Gemini AI rejected the screening request.',
        ERROR_CODES.UPSTREAM_ERROR
      );
    }

    throw new AppError(
      503,
      'Gemini AI service is temporarily unavailable.',
      ERROR_CODES.AI_UNAVAILABLE
    );
  }

  const upstreamPayload = await response.json().catch(() => null);
  const candidate =
    upstreamPayload &&
    Array.isArray(upstreamPayload.candidates) &&
    upstreamPayload.candidates[0];

  const textPart =
    candidate &&
    candidate.content &&
    Array.isArray(candidate.content.parts) &&
    candidate.content.parts.find((p) => typeof p.text === 'string');

  if (!textPart || !textPart.text) {
    throw new AppError(
      502,
      'Gemini AI returned an empty or filtered screening result.',
      ERROR_CODES.UPSTREAM_ERROR
    );
  }

  let parsedJson;
  try {
    parsedJson = JSON.parse(extractJsonText(textPart.text));
  } catch {
    throw new AppError(
      502,
      'Gemini AI returned malformed JSON screening data.',
      ERROR_CODES.UPSTREAM_ERROR
    );
  }

  return normalizeScreeningPayload(parsedJson);
}

module.exports = {
  getGeminiConfig,
  normalizeScreeningPayload,
  analyzeFishImage,
};
