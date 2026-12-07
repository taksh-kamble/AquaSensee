import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingSkeleton,
} from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useDevices } from '../context/DeviceContext';
import { aiApi } from '../services/api';
import { formatScheduleOrEventTime } from '../utils/formatters';

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_UPLOAD_MB = Number(import.meta.env.VITE_MAX_AI_UPLOAD_MB) || 5;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

const SIMULATED_UI_PREVIEW = Object.freeze({
  id: 'simulated-preview',
  possibleCondition: 'Sample Screening Preview (Freshwater Ich Pattern)',
  matchPercentage: 68,
  confidence: 'moderate',
  observations: [
    'Sample observation: scattered pinpoint white spots visible on body/fin margin.',
    'Note: Simulated UI preview only — no real Gemini inference ran on your photo.',
  ],
  aiAssessment:
    'Simulated UI preview displayed because the Gemini API service or key is not currently available on the server. Configure GEMINI_API_KEY and GEMINI_MODEL in server/.env for real fish screening.',
  suggestedNextSteps: [
    'Configure GEMINI_API_KEY and GEMINI_MODEL on the backend to enable live AI screening.',
    'Consult an aquatic veterinarian for confirmation of any visible fish symptoms.',
  ],
  uncertain: true,
  isSimulatedPreview: true,
  createdAt: null,
});

function getConfidenceBadge(confidence, uncertain) {
  const norm = String(confidence || 'inconclusive').toLowerCase();
  if (uncertain || norm === 'inconclusive') {
    return { tone: 'warning', label: 'Confidence: Inconclusive' };
  }
  if (norm === 'high') {
    return { tone: 'success', label: 'Confidence: High' };
  }
  if (norm === 'moderate') {
    return { tone: 'warning', label: 'Confidence: Moderate' };
  }
  return { tone: 'neutral', label: 'Confidence: Low' };
}

function getHistoryBadge(confidence, uncertain, condition) {
  const norm = String(confidence || '').toLowerCase();
  const condLower = String(condition || '').toLowerCase();
  if (!uncertain && (condLower.includes('no visible') || condLower.includes('healthy'))) {
    return { tone: 'success', label: 'Healthy' };
  }
  if (uncertain || norm === 'inconclusive') {
    return { tone: 'warning', label: 'Uncertain' };
  }
  if (norm === 'high') return { tone: 'error', label: 'High' };
  if (norm === 'moderate') return { tone: 'warning', label: 'Moderate' };
  return { tone: 'neutral', label: 'Low' };
}

export default function DiseaseDetection() {
  const { user } = useAuth();
  const {
    devices,
    activeDeviceId,
    activeDevice,
    devicesLoading,
    deviceError,
    refreshDevices,
  } = useDevices();

  const fileInputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [fileError, setFileError] = useState('');

  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState(null);
  const [activeResult, setActiveResult] = useState(null);

  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  const activeDeviceIdRef = useRef(activeDeviceId);
  const analyzeAbortRef = useRef(null);
  const analyzeRequestIdRef = useRef(0);

  useEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
  }, [activeDeviceId]);

  // Revoke transient object URLs whenever previewUrl changes or unmounts
  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // Abort in-flight requests on unmount
  useEffect(() => {
    return () => {
      analyzeRequestIdRef.current += 1;
      if (analyzeAbortRef.current) {
        analyzeAbortRef.current.abort();
        analyzeAbortRef.current = null;
      }
    };
  }, []);

  // Clear per-device state and cancel pending analysis when active aquarium switches
  useEffect(() => {
    analyzeRequestIdRef.current += 1;
    if (analyzeAbortRef.current) {
      analyzeAbortRef.current.abort();
      analyzeAbortRef.current = null;
    }
    setAnalyzing(false);
    setSelectedFile(null);
    setPreviewUrl('');
    setFileError('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setActiveResult(null);
    setAnalysisError(null);
    setHistory([]);
    setHistoryError('');
  }, [activeDeviceId]);

  const fetchHistory = useCallback(
    async (signal) => {
      if (!user || !activeDeviceId) return;
      const targetDeviceId = activeDeviceId;
      setHistoryLoading(true);
      setHistoryError('');
      try {
        const res = await aiApi.getHistory(targetDeviceId, 20, { signal });
        if (
          (signal && signal.aborted) ||
          activeDeviceIdRef.current !== targetDeviceId
        ) {
          return;
        }
        const list =
          res.data && Array.isArray(res.data.analyses)
            ? res.data.analyses
            : [];
        setHistory(list);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (activeDeviceIdRef.current !== targetDeviceId) return;
        setHistoryError(err.message || 'Failed to load AI analysis history.');
      } finally {
        if (
          (!signal || !signal.aborted) &&
          activeDeviceIdRef.current === targetDeviceId
        ) {
          setHistoryLoading(false);
        }
      }
    },
    [user, activeDeviceId]
  );

  useEffect(() => {
    if (!user || !activeDeviceId) return undefined;
    const controller = new AbortController();
    fetchHistory(controller.signal);
    return () => controller.abort();
  }, [user, activeDeviceId, fetchHistory]);

  function handleFileSelection(file) {
    setFileError('');
    setAnalysisError(null);
    if (!file) return;

    const mime = String(file.type || '').toLowerCase();
    if (!ALLOWED_IMAGE_TYPES.includes(mime)) {
      setFileError('Unsupported file type. Upload a JPG, JPEG, PNG, or WEBP fish photo.');
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setFileError(
        `Image size exceeds the ${MAX_UPLOAD_MB} MB upload limit (${(
          file.size /
          (1024 * 1024)
        ).toFixed(2)} MB selected).`
      );
      return;
    }

    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  }

  function handleRemoveFile() {
    setSelectedFile(null);
    setPreviewUrl('');
    setFileError('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  async function handleAnalyzeFish() {
    if (!activeDeviceId || !selectedFile || analyzing) return;

    const requestDeviceId = activeDeviceId;
    const requestId = ++analyzeRequestIdRef.current;
    if (analyzeAbortRef.current) {
      analyzeAbortRef.current.abort();
    }
    const controller = new AbortController();
    analyzeAbortRef.current = controller;

    setAnalyzing(true);
    setAnalysisError(null);
    setFileError('');
    try {
      const res = await aiApi.analyzeFish(requestDeviceId, selectedFile, {
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        requestId !== analyzeRequestIdRef.current ||
        activeDeviceIdRef.current !== requestDeviceId
      ) {
        return;
      }
      const created = res.data && res.data.analysis ? res.data.analysis : null;
      if (created) {
        setActiveResult({ ...created, isSimulatedPreview: false });
        await fetchHistory(controller.signal);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return;
      }
      if (
        requestId !== analyzeRequestIdRef.current ||
        activeDeviceIdRef.current !== requestDeviceId
      ) {
        return;
      }
      setAnalysisError({
        status: err && err.status,
        code: err && err.code,
        message:
          (err && err.message) ||
          'AI disease screening failed. Please try again.',
      });
    } finally {
      if (requestId === analyzeRequestIdRef.current) {
        analyzeAbortRef.current = null;
        setAnalyzing(false);
      }
    }
  }

  function handleShowSimulatedPreview() {
    setActiveResult({
      ...SIMULATED_UI_PREVIEW,
      createdAt: new Date().toISOString(),
    });
  }

  if (devicesLoading) {
    return (
      <div className="flex flex-col gap-6">
        <LoadingSkeleton rows={2} className="max-w-md" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-6 p-6">
            <LoadingSkeleton rows={5} />
          </Card>
          <Card className="lg:col-span-6 p-6">
            <LoadingSkeleton rows={5} />
          </Card>
        </div>
      </div>
    );
  }

  if (deviceError) {
    return (
      <AlertBanner
        tone="error"
        title="Unable to load aquariums"
        message={deviceError}
        action={
          <Button size="sm" variant="secondary" onClick={() => refreshDevices()}>
            Retry
          </Button>
        }
      />
    );
  }

  if (devices.length === 0 || !activeDevice) {
    return (
      <EmptyState
        icon="biotech"
        title="No aquarium device selected"
        description="Provision or select an aquarium device in Settings to screen fish images and store structured screening history."
        action={
          <Link to="/settings">
            <Button variant="primary" icon="settings">
              Open Settings
            </Button>
          </Link>
        }
      />
    );
  }

  const canOfferSimulatedPreview = Boolean(
    analysisError &&
      (analysisError.status === 503 ||
        analysisError.status === 429 ||
        analysisError.code === 'AI_UNAVAILABLE' ||
        analysisError.code === 'RATE_LIMITED')
  );

  const confBadge = activeResult
    ? getConfidenceBadge(activeResult.confidence, activeResult.uncertain)
    : null;

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <section className="flex flex-col gap-1">
        <h2 className="font-headline text-headline-lg text-light-on-surface">
          AI Fish Disease Detection
        </h2>
        <p className="font-body text-body-md text-light-on-surface-variant">
          Upload a fish image to screen for possible visible health conditions
          on {activeDevice.name}.
        </p>
      </section>

      {/* Main Upload & Analysis Result Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Upload & Preview Card (6 cols) */}
        <Card
          variant="action"
          className="lg:col-span-6 p-6 flex flex-col justify-between gap-5"
        >
          <div className="flex flex-col gap-4">
            <header className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-title text-title-lg text-light-on-surface">
                  Fish Image Screening
                </h3>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Supported formats: JPG, JPEG, PNG, WEBP (max {MAX_UPLOAD_MB}{' '}
                  MB)
                </p>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current && fileInputRef.current.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface text-label-md font-label text-light-on-surface hover:bg-light-surface-container-low shrink-0 cursor-pointer"
              >
                <span
                  className="material-symbols-outlined text-[16px]"
                  aria-hidden="true"
                >
                  upload_file
                </span>
                <span>Upload Image</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                aria-label="Upload fish image"
                className="sr-only"
                onChange={(e) =>
                  handleFileSelection(e.target.files && e.target.files[0])
                }
              />
            </header>

            {fileError ? (
              <AlertBanner
                tone="error"
                message={fileError}
                onDismiss={() => setFileError('')}
              />
            ) : null}

            {/* Drag & Drop / Active Image Preview */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const dropped =
                  e.dataTransfer &&
                  e.dataTransfer.files &&
                  e.dataTransfer.files[0];
                handleFileSelection(dropped);
              }}
              className={`border-2 border-dashed rounded-lg p-4 flex flex-col gap-4 transition-colors duration-state-change ${
                dragActive
                  ? 'border-aqua-blue bg-aqua-soft/30'
                  : 'border-aqua-blue/40 bg-light-surface'
              }`}
            >
              {previewUrl && selectedFile ? (
                <>
                  <div className="relative rounded-md overflow-hidden border border-light-outline-variant bg-light-surface-container-lowest">
                    <img
                      src={previewUrl}
                      alt="Uploaded fish preview for screening"
                      className="w-full h-56 object-contain bg-light-surface-container-low"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="font-mono text-mono-sm text-light-on-surface-variant truncate">
                      {selectedFile.name} ·{' '}
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={analyzing}
                        onClick={() =>
                          fileInputRef.current && fileInputRef.current.click()
                        }
                        className="px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-label-md font-label text-light-on-surface hover:bg-light-surface-container-low cursor-pointer disabled:opacity-50"
                      >
                        Replace Image
                      </button>
                      <button
                        type="button"
                        disabled={analyzing}
                        onClick={handleRemoveFile}
                        className="px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-label-md font-label text-error hover:bg-error-container/40 cursor-pointer disabled:opacity-50"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    fileInputRef.current && fileInputRef.current.click()
                  }
                  className="h-56 flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
                >
                  <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-aqua-soft text-aqua-blue">
                    <span
                      className="material-symbols-outlined text-[24px]"
                      aria-hidden="true"
                    >
                      add_photo_alternate
                    </span>
                  </span>
                  <span className="font-label text-label-lg text-light-on-surface">
                    Drop a fish photo here or click to browse
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant max-w-xs">
                    Images are validated in memory, screened once, and
                    immediately discarded in v1.
                  </span>
                </button>
              )}
            </div>

            {analysisError ? (
              <AlertBanner
                tone={canOfferSimulatedPreview ? 'warning' : 'error'}
                title={
                  canOfferSimulatedPreview
                    ? 'AI Screening Unavailable'
                    : 'Analysis Error'
                }
                message={analysisError.message}
                action={
                  canOfferSimulatedPreview ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={handleShowSimulatedPreview}
                    >
                      Preview Simulated UI
                    </Button>
                  ) : null
                }
              />
            ) : null}
          </div>

          <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-between gap-3">
            <span className="font-body text-body-sm text-light-on-surface-variant">
              Images are discarded after screening.
            </span>
            <Button
              variant="primary"
              size="lg"
              icon="biotech"
              disabled={!selectedFile || analyzing}
              loading={analyzing}
              onClick={handleAnalyzeFish}
              className="w-full sm:w-auto"
            >
              {analyzing ? 'Analyzing Fish...' : 'Analyze Fish'}
            </Button>
          </footer>
        </Card>

        {/* Structured AI Analysis Result Panel (6 cols) */}
        <Card className="lg:col-span-6 p-6 flex flex-col justify-between gap-5">
          {!activeResult ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-10">
              <span className="inline-flex items-center justify-center w-12 h-12 rounded-md bg-aqua-soft text-light-primary">
                <span
                  className="material-symbols-outlined text-[24px]"
                  aria-hidden="true"
                >
                  biotech
                </span>
              </span>
              <div className="max-w-sm flex flex-col gap-1">
                <h3 className="font-title text-title-md text-light-on-surface">
                  AI Screening Result
                </h3>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Upload a clear photo of your fish and click{' '}
                  <span className="font-label text-light-on-surface">
                    Analyze Fish
                  </span>{' '}
                  or select a past screening below to review observations.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              <header className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-light-outline-variant">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-aqua-soft text-light-primary shrink-0">
                    <span
                      className="material-symbols-outlined text-[20px]"
                      aria-hidden="true"
                    >
                      biotech
                    </span>
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-title text-title-lg text-light-on-surface">
                        AI Screening Result
                      </h3>
                      {activeResult.isSimulatedPreview ? (
                        <Badge tone="warning">
                          Simulated UI Preview (Not Saved)
                        </Badge>
                      ) : (
                        <Badge tone="aqua">Gemini AI Screening</Badge>
                      )}
                    </div>
                    <p className="font-body text-body-sm text-light-on-surface-variant">
                      {activeResult.createdAt
                        ? formatScheduleOrEventTime(activeResult.createdAt)
                        : 'Recent screening'}
                    </p>
                  </div>
                </div>
                {confBadge ? (
                  <Badge tone={confBadge.tone} className="shrink-0">
                    {confBadge.label}
                  </Badge>
                ) : null}
              </header>

              {activeResult.uncertain ? (
                <AlertBanner
                  tone="warning"
                  title="Preliminary / Uncertain Result"
                  message="Visible indicators may be inconclusive or ambiguous. Review image clarity and consult an aquatic veterinarian before starting treatment."
                />
              ) : null}

              <dl className="flex flex-col gap-4">
                <div className="p-4 rounded-md bg-aqua-soft/40 border border-aqua-soft flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <dt className="font-label text-label-md text-light-on-primary-container">
                      Possible Condition
                    </dt>
                    <dd className="font-title text-title-lg text-light-on-surface mt-0.5">
                      {activeResult.possibleCondition}
                    </dd>
                  </div>
                  <span className="font-label text-label-md px-2.5 py-1 rounded-full bg-light-surface-container-lowest text-light-primary border border-aqua-blue/30 shrink-0 tabular-nums">
                    {activeResult.matchPercentage !== null &&
                    activeResult.matchPercentage !== undefined
                      ? `${activeResult.matchPercentage}% match`
                      : 'Inconclusive'}
                  </span>
                </div>

                <div>
                  <dt className="font-title text-title-sm text-light-on-surface">
                    Visible Observations
                  </dt>
                  <dd className="mt-1.5">
                    {activeResult.observations &&
                    activeResult.observations.length > 0 ? (
                      <ul className="list-disc list-inside text-body-md font-body text-light-on-surface-variant space-y-1">
                        {activeResult.observations.map((obs, idx) => (
                          <li key={idx}>{obs}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="font-body text-body-sm text-light-on-surface-variant">
                        No specific visual markers recorded.
                      </p>
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="font-title text-title-sm text-light-on-surface">
                    AI Assessment
                  </dt>
                  <dd className="font-body text-body-md text-light-on-surface-variant mt-1">
                    {activeResult.aiAssessment}
                  </dd>
                </div>

                <div>
                  <dt className="font-title text-title-sm text-light-on-surface">
                    Suggested Next Steps
                  </dt>
                  <dd className="mt-1.5">
                    <ul className="list-disc list-inside text-body-md font-body text-light-on-surface-variant space-y-1">
                      {(activeResult.suggestedNextSteps || []).map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {/* Mandatory Veterinary Disclaimer */}
          <div
            role="note"
            className="p-3.5 rounded-md bg-light-surface-container-low border border-light-outline-variant flex items-start gap-2.5"
          >
            <span
              className="material-symbols-outlined text-[18px] text-light-outline shrink-0 mt-0.5"
              aria-hidden="true"
            >
              info
            </span>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              AI screening is preliminary and does not replace professional
              aquatic veterinary diagnosis. Results may be inconclusive.
            </p>
          </div>
        </Card>
      </section>

      {/* Recent Analysis History (Text-only summaries in v1 — uploaded images discarded) */}
      <Card as="section" className="p-6 flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-title text-title-lg text-light-on-surface">
              Recent Analysis History
            </h3>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Structured screening records saved for {activeDevice.name}{' '}
              (uploaded images are discarded after screening in v1)
            </p>
          </div>
          <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
            Showing {history.length} recent screenings
          </span>
        </header>

        {historyError ? (
          <AlertBanner
            tone="error"
            message={historyError}
            action={
              <Button
                size="sm"
                variant="secondary"
                onClick={() => fetchHistory()}
              >
                Retry
              </Button>
            }
          />
        ) : historyLoading ? (
          <LoadingSkeleton rows={3} />
        ) : history.length === 0 ? (
          <div className="p-6 rounded-md bg-light-surface border border-dashed border-light-outline-variant text-center">
            <p className="font-body text-body-sm text-light-on-surface-variant">
              No saved AI screenings for {activeDevice.name} yet.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {history.map((item) => {
              const badge = getHistoryBadge(
                item.confidence,
                item.uncertain,
                item.possibleCondition
              );
              const firstObs =
                item.observations && item.observations.length > 0
                  ? item.observations[0]
                  : item.aiAssessment;

              return (
                <button
                  key={item._id}
                  type="button"
                  onClick={() =>
                    setActiveResult({ ...item, isSimulatedPreview: false })
                  }
                  className="text-left flex items-start gap-3.5 p-4 rounded-md bg-light-surface border border-light-outline-variant hover:bg-light-surface-container-low transition-colors duration-state-change cursor-pointer"
                >
                  <span className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-aqua-soft text-light-primary shrink-0">
                    <span
                      className="material-symbols-outlined text-[20px]"
                      aria-hidden="true"
                    >
                      biotech
                    </span>
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-title text-title-sm text-light-on-surface truncate">
                        {item.possibleCondition}
                      </p>
                      <Badge tone={badge.tone} className="shrink-0">
                        {badge.label}
                      </Badge>
                    </div>
                    <p className="font-body text-body-sm text-light-on-surface-variant mt-0.5 line-clamp-2">
                      {firstObs}
                    </p>
                    <p className="font-mono text-mono-sm text-light-outline mt-1 tabular-nums">
                      {formatScheduleOrEventTime(item.createdAt)}
                      {item.matchPercentage !== null &&
                      item.matchPercentage !== undefined
                        ? ` · ${item.matchPercentage}% match`
                        : ''}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
