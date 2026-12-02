import { pinCode, TIMEOUT_MS } from "./config.js";
import { buildManifestForm } from "./shipment.js";
import { delhiveryRequest, pickMessage, sanitize } from "./http.js";

const serviceabilityCache = new Map();
const SERVICEABILITY_TTL_MS = 15 * 60 * 1000;
const SERVICEABILITY_MAX = 400;

function cacheGet(key) {
  const hit = serviceabilityCache.get(key);

  if (!hit || hit.exp < Date.now()) {
    if (hit) serviceabilityCache.delete(key);
    return null;
  }

  return hit.value;
}

function cacheSet(key, value) {
  if (serviceabilityCache.size >= SERVICEABILITY_MAX) {
    serviceabilityCache.delete(serviceabilityCache.keys().next().value);
  }

  serviceabilityCache.set(key, {
    value,
    exp: Date.now() + SERVICEABILITY_TTL_MS,
  });
}

function firstRow(data) {
  const root =
    data?.data && typeof data.data === "object"
      ? data.data
      : data;

  const list =
    root?.pincode_serviceability_data ||
    root?.pincode_data ||
    root?.result;

  if (Array.isArray(list) && list[0]) {
    return list[0];
  }

  return root || {};
}

function isYes(value) {
  return (
    value === true ||
    value === "Y" ||
    value === "y" ||
    String(value).toLowerCase() === "true"
  );
}

function isNo(value) {
  return value === false || value === "N" || value === "n";
}

/**
 * Delhivery answers an unserviceable pin with HTTP 400
 * `"pin: 999999 is not serviceable."` - the same status it uses for
 * request validation errors - so the message is the only discriminator.
 */
const UNSERVICEABLE_RE = /\b(?:not|non)[\s-]?serviceable\b|\bunserviceable\b/i;

/**
 * GET /pincode-service validates `weight` as a positive integer and rejects
 * fractional values (HTTP 400 "weight: value is not a valid integer").
 * Round up so the check is never made for less than the real weight.
 */
function serviceabilityWeight(weightKg) {
  const kg = Number(weightKg);

  return Number.isFinite(kg) && kg > 0
    ? Math.max(1, Math.ceil(kg))
    : 1;
}

function serviceabilityResult(pincode, status, extra = {}) {
  return {
    status,
    serviceable: status === "serviceable",
    pincode: String(pincode),
    city: "",
    state: "",
    oda: false,
    ...extra,
  };
}

/**
 * Classify a /pincode-service response.
 *
 *   "serviceable"   Delhivery confirmed the pin.
 *   "unserviceable" Delhivery explicitly rejected the pin.
 *   "error"         Anything else (validation, auth, 5xx, unknown shape).
 *                   This is NOT a verdict on the pin; callers decide.
 */
function parseServiceability(result, pincode) {
  const data = result?.data;

  if (!result?.ok || data?.success === false) {
    const message =
      sanitize(pickMessage(data)) ||
      `Serviceability check failed (HTTP ${result?.status || "unknown"})`;

    return serviceabilityResult(
      pincode,
      UNSERVICEABLE_RE.test(message) ? "unserviceable" : "error",
      { error: message, http_status: result?.status },
    );
  }

  const row = firstRow(data);

  const flag =
    row.lm_serviceable ??
    row.serviceable ??
    row.prepaid ??
    row.fm_serviceable;

  const status = isNo(flag)
    ? "unserviceable"
    : isYes(flag) || data?.success === true
      ? "serviceable"
      : "error";

  return serviceabilityResult(pincode, status, {
    pincode: String(row.pincode || pincode),
    city: row.city || "",
    state: row.state || "",
    oda: Boolean(row.oda),
    ...(status === "error" && {
      error: "Unrecognised serviceability response",
      http_status: result.status,
    }),
  });
}

/**
 * Convert nested manifest fields to multipart form fields.
 *
 * IMPORTANT:
 * Delhivery /manifest expects the nested values to be supplied
 * as JSON values inside multipart/form-data.
 *
 * Do NOT wrap JSON values in Blob(application/json).
 * Blob can make the multipart part behave like a file/upload
 * instead of the expected form value.
 */
function toForm(fields) {
  const form = new FormData();

  for (const [key, value] of Object.entries(fields || {})) {
    if (value == null || value === "") {
      continue;
    }

    if (typeof value === "object") {
      form.append(key, JSON.stringify(value));
    } else {
      form.append(key, String(value));
    }
  }

  return form;
}

/**
 * GET /pincode-service/{pincode}?weight=<whole kg>
 *
 * Never throws for upstream/network failures (only when Delhivery is not
 * configured): those come back as status "error" so a flaky pre-check
 * cannot masquerade as an unserviceable pincode. Definitive answers are
 * cached; errors are not.
 */
export async function checkServiceability(
  pincode,
  weightKg = 1,
) {
  const pin = pinCode(pincode);
  const weight = serviceabilityWeight(weightKg);
  const key = `${pin}:${weight}`;

  const cached = cacheGet(key);

  if (cached) {
    return { ...cached, cached: true };
  }

  let result;

  try {
    result = await delhiveryRequest(
      "GET",
      `/pincode-service/${pin}`,
      {
        query: { weight },
        timeout: TIMEOUT_MS.serviceability,
      },
    );
  } catch (err) {
    if (err?.notConfigured) throw err;

    return serviceabilityResult(pin, "error", {
      error: sanitize(err?.message) || "Serviceability request failed",
      http_status: err?.status,
    });
  }

  const parsed = parseServiceability(result, pin);

  if (parsed.status !== "error") {
    cacheSet(key, parsed);
  }

  return parsed;
}

/** POST /freight/estimate */
export function getFreightQuote(payload) {
  return delhiveryRequest(
    "POST",
    "/freight/estimate",
    {
      json: payload,
      timeout: TIMEOUT_MS.quote,
    },
  );
}

/** POST /client-warehouse/create/ */
export function createWarehouse(payload) {
  return delhiveryRequest(
    "POST",
    "/client-warehouse/create/",
    {
      json: payload,
      timeout: TIMEOUT_MS.manifest,
    },
  );
}

/**
 * POST /manifest
 *
 * Delhivery B2B manifest is multipart/form-data.
 */
export function manifestShipment(payload) {
  return delhiveryRequest(
    "POST",
    "/manifest",
    {
      form: buildManifestForm(payload),
      timeout: TIMEOUT_MS.manifest,
    },
  );
}

/** GET /manifest?job_id= */
export function fetchManifestJob(jobId) {
  return delhiveryRequest(
    "GET",
    "/manifest",
    {
      query: { job_id: jobId },
      timeout: TIMEOUT_MS.manifest,
    },
  );
}

/** GET /label/get_urls/<size>/<lrn> */
export function fetchPackingSlip(lrn) {
  return delhiveryRequest(
    "GET",
    `/label/get_urls/std/${encodeURIComponent(lrn)}`,
  );
}

/** POST /pickup_requests/ */
export function requestPickup(payload) {
  return delhiveryRequest(
    "POST",
    "/pickup_requests/",
    {
      json: payload,
    },
  );
}

/** DELETE /lrn/cancel/<lrn> */
export function cancelLrn(lrn) {
  return delhiveryRequest(
    "DELETE",
    `/lrn/cancel/${encodeURIComponent(lrn)}`,
  );
}

/** GET /lrn/track?lrnum= */
export function trackShipment(lrn) {
  return delhiveryRequest(
    "GET",
    "/lrn/track",
    {
      query: { lrnum: lrn },
    },
  );
}

/** GET /document/download?lrn=&doc_type=LM_POD */
export function fetchPod(lrn) {
  return delhiveryRequest(
    "GET",
    "/document/download",
    {
      query: {
        lrn,
        doc_type: "LM_POD",
        version: "latest",
      },
    },
  );
}