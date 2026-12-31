import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, CameraOff, SwitchCamera, Upload, AlertCircle, ShieldAlert } from 'lucide-react';

const READER_ELEMENT_ID = 'kc-qr-reader';

export default function QrScanner({ onDecode, disabled = false }) {
  const scannerRef = useRef(null);
  const fileInputRef = useRef(null);
  const processingRef = useRef(false);
  const lastDecodedRef = useRef({ text: '', at: 0 });

  const [isRunning, setIsRunning] = useState(false);
  const [facingMode, setFacingMode] = useState('environment'); // back camera default
  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [error, setError] = useState('');
  const [isInsecureOrigin, setIsInsecureOrigin] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const { protocol, hostname } = window.location;
      const local = hostname === 'localhost' || hostname === '127.0.0.1';
      if (protocol !== 'https:' && !local) {
        setIsInsecureOrigin(true);
      }
    }
    return () => {
      stopScanner();
    };
  }, []);

  async function ensureInstance() {
    if (!scannerRef.current) {
      scannerRef.current = new Html5Qrcode(READER_ELEMENT_ID, { verbose: false });
    }
    return scannerRef.current;
  }

  async function stopScanner() {
    const inst = scannerRef.current;
    if (inst && inst.isScanning) {
      try {
        await inst.stop();
      } catch {
        // ignore stop error
      }
    }
    setIsRunning(false);
  }

  async function startScanner(overrideCameraId = null, overrideFacing = null) {
    setError('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError(
          'Camera API is unavailable in this browser or origin. On mobile devices, open this app over HTTPS (or localhost) and grant camera permission.'
        );
        return;
      }

      const inst = await ensureInstance();
      if (inst.isScanning) {
        await inst.stop();
      }

      // Try enumerating webcams/mobile cameras for switching dropdown
      let list = cameras;
      try {
        list = await Html5Qrcode.getCameras();
        setCameras(list || []);
      } catch {
        // ignore enumeration failure before permission
      }

      const targetFacing = overrideFacing || facingMode;
      const cameraConfig = overrideCameraId
        ? { deviceId: { exact: overrideCameraId } }
        : { facingMode: targetFacing };

      const qrConfig = {
        fps: 12,
        qrbox: (viewW, viewH) => {
          const minEdge = Math.min(viewW, viewH);
          const size = Math.max(180, Math.min(280, Math.floor(minEdge * 0.72)));
          return { width: size, height: size };
        },
        aspectRatio: 1.0,
      };

      await inst.start(
        cameraConfig,
        qrConfig,
        async (decodedText) => {
          if (disabled || processingRef.current) return;
          const now = Date.now();
          if (decodedText === lastDecodedRef.current.text && now - lastDecodedRef.current.at < 1800) {
            return;
          }
          lastDecodedRef.current = { text: decodedText, at: now };
          processingRef.current = true;
          try {
            // Pause live feed so holding the card steady never triggers instant duplicate spam
            await stopScanner();
            await onDecode(decodedText, 'qr_scan');
          } finally {
            processingRef.current = false;
          }
        },
        () => {
          // ignore per-frame decode misses
        }
      );

      setIsRunning(true);
    } catch (err) {
      setIsRunning(false);
      const msg = String(err?.message || err || '');
      if (/NotAllowedError|Permission/i.test(msg)) {
        setError(
          'Camera permission was denied. Tap the lock/settings icon in your browser address bar, set Camera to "Allow", then click Start Camera Scanner again.'
        );
      } else if (/NotFoundError|no camera|Requested device not found/i.test(msg)) {
        setError('No camera was detected on this device. You can upload a QR image or use Manual Ticket ID search below.');
      } else if (/NotReadableError|in use|Could not start video source/i.test(msg)) {
        setError('Camera is currently in use by another app or browser tab. Close it and retry.');
      } else {
        setError(`Unable to start camera: ${msg || 'Unknown camera error'}`);
      }
    }
  }

  async function handleSwitchCamera() {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);

    if (cameras.length >= 2 && selectedCameraId) {
      const idx = cameras.findIndex((c) => c.id === selectedCameraId);
      const nextCam = cameras[(idx + 1) % cameras.length];
      setSelectedCameraId(nextCam.id);
      if (isRunning) await startScanner(nextCam.id, null);
      return;
    }

    setSelectedCameraId('');
    if (isRunning) await startScanner(null, nextFacing);
  }

  async function handleCameraSelectChange(e) {
    const camId = e.target.value;
    setSelectedCameraId(camId);
    if (isRunning) {
      await startScanner(camId || null, facingMode);
    }
  }

  async function handleImageUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      await stopScanner();
      const inst = await ensureInstance();
      const decodedText = await inst.scanFile(file, false);
      await onDecode(decodedText, 'qr_image');
    } catch {
      setError('Could not read a valid QR code from that image. Make sure the QR code is sharp, uncropped, and well-lit.');
    }
  }

  return (
    <div className="stack-sm">
      {isInsecureOrigin && (
        <div className="notice-banner">
          <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>HTTPS required for mobile cameras:</strong> Mobile browsers block camera access on plain HTTP LAN addresses. Open this app via <strong>HTTPS</strong> (e.g., Render URL or local tunnel) or use <strong>Upload QR Image</strong> / <strong>Manual Ticket ID</strong> below.
          </div>
        </div>
      )}

      <div className="scanner-viewport">
        <div id={READER_ELEMENT_ID} />
        {!isRunning && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center', gap: 10 }}>
            <div style={{ width: 64, height: 64, borderRadius: 18, display: 'grid', placeItems: 'center', background: 'rgba(212,175,55,0.12)', border: '1px solid rgba(212,175,55,0.35)' }}>
              <Camera size={30} color="#f4d67a" />
            </div>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#f8f7f4' }}>
              Ready to Scan Event Tickets
            </div>
            <div className="muted" style={{ maxWidth: 360 }}>
              Tap <strong>Start Camera Scanner</strong> to scan a customer&apos;s digital PDF or printed QR pass.
            </div>
          </div>
        )}
        {isRunning && (
          <div className="scanner-frame-overlay">
            <div className="scanner-reticle" />
          </div>
        )}
      </div>

      <div className="scanner-controls">
        {!isRunning ? (
          <button
            type="button"
            className="btn btn-gold btn-lg"
            style={{ flex: 1, minWidth: 190 }}
            onClick={() => startScanner(selectedCameraId || null, facingMode)}
            disabled={disabled}
          >
            <Camera size={20} /> Start Camera Scanner
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-danger btn-lg"
            style={{ flex: 1, minWidth: 190 }}
            onClick={stopScanner}
          >
            <CameraOff size={20} /> Stop Scanner
          </button>
        )}

        <button type="button" className="btn btn-outline btn-lg" onClick={handleSwitchCamera}>
          <SwitchCamera size={19} /> {facingMode === 'environment' ? 'Back Cam' : 'Front Cam'}
        </button>

        <button
          type="button"
          className="btn btn-ghost btn-lg"
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled}
          title="Decode QR from screenshot or image file"
        >
          <Upload size={19} /> Upload QR
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleImageUpload}
        />
      </div>

      {cameras.length > 1 && (
        <div className="field">
          <label>Select Camera / Webcam</label>
          <select className="select" value={selectedCameraId} onChange={handleCameraSelectChange}>
            <option value="">Auto ({facingMode === 'environment' ? 'Back Camera' : 'Front Camera'})</option>
            {cameras.map((cam, idx) => (
              <option key={cam.id} value={cam.id}>
                {cam.label || `Camera ${idx + 1}`}
              </option>
            ))}
          </select>
        </div>
      )}

      {error && (
        <div className="notice-banner error">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{error}</div>
        </div>
      )}

      <div className="muted" style={{ fontSize: '0.78rem', lineHeight: 1.45 }}>
        <strong>Camera Permission Help:</strong> Android Chrome → Lock icon → Permissions → Camera → Allow. iPhone Safari → Settings → Safari → Camera → Allow. Laptop Webcam → Allow camera popup when prompted.
      </div>
    </div>
  );
}
