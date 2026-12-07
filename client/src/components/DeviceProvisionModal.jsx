import { useEffect, useState } from 'react';
import { INITIAL_DEVICE_ID } from '../config/constants';
import { useDevices } from '../context/DeviceContext';
import { AlertBanner, Button, InputField, Modal } from './ui';

export default function DeviceProvisionModal({
  open,
  mode = 'create',
  targetDevice = null,
  onClose,
}) {
  const { createDevice, rotateDeviceToken } = useDevices();

  const [deviceId, setDeviceId] = useState(INITIAL_DEVICE_ID);
  const [name, setName] = useState('Aquarium 01');
  const [capacityLiters, setCapacityLiters] = useState('120');
  const [minSafeLevelPercent, setMinSafeLevelPercent] = useState('50');
  const [minTempThreshold, setMinTempThreshold] = useState('24.0');
  const [maxTempThreshold, setMaxTempThreshold] = useState('29.0');
  const [controllerModel, setControllerModel] = useState('ESP32-WROOM-32');

  const [fieldErrors, setFieldErrors] = useState({});
  const [apiError, setApiError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // One-time provisioned token kept strictly in temporary local modal state only
  const [oneTimeToken, setOneTimeToken] = useState('');
  const [tokenDeviceId, setTokenDeviceId] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setOneTimeToken('');
      setTokenDeviceId('');
      setCopied(false);
      setApiError('');
      setFieldErrors({});
      return;
    }

    if (mode === 'create') {
      setDeviceId(INITIAL_DEVICE_ID);
      setName('Aquarium 01');
      setCapacityLiters('120');
      setMinSafeLevelPercent('50');
      setMinTempThreshold('24.0');
      setMaxTempThreshold('29.0');
      setControllerModel('ESP32-WROOM-32');
    }
    setApiError('');
    setFieldErrors({});
    setOneTimeToken('');
    setTokenDeviceId('');
    setCopied(false);
  }, [open, mode]);

  function handleClose() {
    if (submitting) return;
    setOneTimeToken('');
    setTokenDeviceId('');
    setCopied(false);
    setApiError('');
    setFieldErrors({});
    onClose();
  }

  function validateCreate() {
    const errors = {};
    const cleanId = deviceId.trim().toUpperCase();
    if (cleanId && !/^[A-Z0-9_-]{3,40}$/.test(cleanId)) {
      errors.deviceId =
        'Use 3–40 uppercase letters, numbers, hyphens, or underscores.';
    }
    if (!name.trim()) {
      errors.name = 'Aquarium name is required.';
    }
    const cap = Number(capacityLiters);
    if (!Number.isFinite(cap) || cap < 1 || cap > 50000) {
      errors.capacityLiters = 'Capacity must be between 1 and 50,000 liters.';
    }
    const safeLvl = Number(minSafeLevelPercent);
    if (!Number.isFinite(safeLvl) || safeLvl < 10 || safeLvl > 90) {
      errors.minSafeLevelPercent = 'Minimum safe level must be 10% to 90%.';
    }
    const minT = Number(minTempThreshold);
    const maxT = Number(maxTempThreshold);
    if (!Number.isFinite(minT) || minT < 0 || minT > 45) {
      errors.minTempThreshold = 'Min temperature must be 0°C to 45°C.';
    }
    if (!Number.isFinite(maxT) || maxT < 0 || maxT > 45) {
      errors.maxTempThreshold = 'Max temperature must be 0°C to 45°C.';
    }
    if (Number.isFinite(minT) && Number.isFinite(maxT) && minT >= maxT) {
      errors.maxTempThreshold =
        'Max temperature must be greater than min temperature.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleCreateSubmit(event) {
    event.preventDefault();
    setApiError('');
    if (!validateCreate()) return;

    setSubmitting(true);
    try {
      const { device, provisionedToken } = await createDevice({
        deviceId: deviceId.trim().toUpperCase() || undefined,
        name: name.trim(),
        capacityLiters: Number(capacityLiters),
        minSafeLevelPercent: Number(minSafeLevelPercent),
        minTempThreshold: Number(minTempThreshold),
        maxTempThreshold: Number(maxTempThreshold),
        controllerModel: controllerModel.trim() || 'ESP32-WROOM-32',
      });
      setTokenDeviceId(device ? device.deviceId : deviceId.trim().toUpperCase());
      setOneTimeToken(provisionedToken || '');
    } catch (err) {
      setApiError(err.message || 'Failed to provision aquarium device.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRotateConfirm() {
    if (!targetDevice) return;
    setApiError('');
    setSubmitting(true);
    try {
      const result = await rotateDeviceToken(targetDevice.deviceId);
      setTokenDeviceId(result.deviceId || targetDevice.deviceId);
      setOneTimeToken(result.provisionedToken || '');
    } catch (err) {
      setApiError(err.message || 'Failed to rotate device token.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyToken() {
    if (!oneTimeToken || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(oneTimeToken);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (oneTimeToken) {
    return (
      <Modal
        open={open}
        onClose={handleClose}
        title="Save Device Authentication Token"
        subtitle={`Provisioned for ${tokenDeviceId}`}
        icon="key"
        iconTone="warning"
        maxWidthClass="max-w-lg"
        footer={
          <Button variant="primary" onClick={handleClose}>
            I Have Saved This Token
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <AlertBanner
            tone="warning"
            title="Shown Once Only"
            message="Store this secret token securely in your ESP32 firmware NVS/config or local mock environment. AquaSense never stores raw tokens and will not display this token again after you close this dialog."
          />

          <div className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">
              x-device-token Secret
            </span>
            <div className="flex items-center gap-2 p-3 rounded bg-light-surface-container-low border border-light-outline-variant">
              <code className="font-mono text-mono-sm text-light-on-surface break-all flex-1 select-all">
                {oneTimeToken}
              </code>
              <Button
                size="sm"
                variant="secondary"
                icon={copied ? 'check' : 'content_copy'}
                onClick={handleCopyToken}
              >
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </div>

          <div className="p-3.5 rounded-md bg-light-surface border border-light-outline-variant flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface">
              Future ESP32 Setup Notes
            </span>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Include <code className="font-mono text-mono-sm">x-device-token</code>{' '}
              header on all controller requests to{' '}
              <code className="font-mono text-mono-sm">/api/sensors</code>,{' '}
              <code className="font-mono text-mono-sm">
                /api/device/{tokenDeviceId}/commands
              </code>
              , and{' '}
              <code className="font-mono text-mono-sm">/api/water-change/status</code>.
            </p>
          </div>
        </div>
      </Modal>
    );
  }

  if (mode === 'rotate') {
    return (
      <Modal
        open={open}
        onClose={handleClose}
        title="Rotate Device Token?"
        subtitle={
          targetDevice ? `${targetDevice.name} (${targetDevice.deviceId})` : ''
        }
        variant="alert"
        icon="key"
        iconTone="warning"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={handleClose}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={submitting}
              onClick={handleRotateConfirm}
            >
              Rotate Token
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <AlertBanner tone="error" message={apiError} />
          <p className="font-body text-body-md text-light-on-surface-variant">
            Rotating the token immediately invalidates the current{' '}
            <code className="font-mono text-mono-sm">x-device-token</code> used
            by your ESP32 or mock script. You will need to flash or update the
            new secret token shown next.
          </p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Provision New Aquarium"
      subtitle="Register an ESP32 controller and generate its x-device-token"
      maxWidthClass="max-w-lg"
      footer={
        <>
          <Button
            variant="secondary"
            disabled={submitting}
            onClick={handleClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="device-provision-form"
            variant="primary"
            loading={submitting}
          >
            Provision Aquarium
          </Button>
        </>
      }
    >
      <form
        id="device-provision-form"
        onSubmit={handleCreateSubmit}
        noValidate
        className="grid grid-cols-1 sm:grid-cols-2 gap-4"
      >
        <div className="sm:col-span-2">
          <AlertBanner tone="error" message={apiError} />
        </div>

        <InputField
          label="Device ID"
          type="text"
          placeholder="AQUA-01-ESP32"
          value={deviceId}
          onChange={(e) => {
            setDeviceId(e.target.value.toUpperCase());
            if (fieldErrors.deviceId) {
              setFieldErrors((p) => ({ ...p, deviceId: '' }));
            }
          }}
          error={fieldErrors.deviceId}
          helperText="Uppercase letters, digits, hyphens, underscores."
        />

        <InputField
          label="Controller Model"
          type="text"
          value={controllerModel}
          onChange={(e) => setControllerModel(e.target.value)}
        />

        <div className="sm:col-span-2">
          <InputField
            label="Aquarium Name"
            type="text"
            required
            placeholder="e.g. Living Room Reef"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) {
                setFieldErrors((p) => ({ ...p, name: '' }));
              }
            }}
            error={fieldErrors.name}
          />
        </div>

        <InputField
          label="Capacity (Liters)"
          type="number"
          min="1"
          max="50000"
          required
          value={capacityLiters}
          onChange={(e) => {
            setCapacityLiters(e.target.value);
            if (fieldErrors.capacityLiters) {
              setFieldErrors((p) => ({ ...p, capacityLiters: '' }));
            }
          }}
          error={fieldErrors.capacityLiters}
        />

        <InputField
          label="Min Safe Level (%)"
          type="number"
          min="10"
          max="90"
          required
          value={minSafeLevelPercent}
          onChange={(e) => {
            setMinSafeLevelPercent(e.target.value);
            if (fieldErrors.minSafeLevelPercent) {
              setFieldErrors((p) => ({ ...p, minSafeLevelPercent: '' }));
            }
          }}
          error={fieldErrors.minSafeLevelPercent}
        />

        <InputField
          label="Min Temp Alert (°C)"
          type="number"
          min="0"
          max="45"
          step="0.5"
          required
          value={minTempThreshold}
          onChange={(e) => {
            setMinTempThreshold(e.target.value);
            if (fieldErrors.minTempThreshold) {
              setFieldErrors((p) => ({ ...p, minTempThreshold: '' }));
            }
          }}
          error={fieldErrors.minTempThreshold}
        />

        <InputField
          label="Max Temp Alert (°C)"
          type="number"
          min="0"
          max="45"
          step="0.5"
          required
          value={maxTempThreshold}
          onChange={(e) => {
            setMaxTempThreshold(e.target.value);
            if (fieldErrors.maxTempThreshold) {
              setFieldErrors((p) => ({ ...p, maxTempThreshold: '' }));
            }
          }}
          error={fieldErrors.maxTempThreshold}
        />
      </form>
    </Modal>
  );
}
