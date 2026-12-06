import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

export const BANNER_FILE_LIMIT = 2_000_000;

type Crop = { x: number; y: number; width: number };
const CORNERS = [
  { name: 'top left', x: -1, y: -1 },
  { name: 'top right', x: 1, y: -1 },
  { name: 'bottom left', x: -1, y: 1 },
  { name: 'bottom right', x: 1, y: 1 }
] as const;
type Corner = (typeof CORNERS)[number];

const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));
const cropWidth = (width: number, height: number, aspect: number) => Math.min(width, height * aspect);

function placeCrop(crop: Crop, width: number, height: number, aspect: number): Crop {
  return { ...crop, x: clamp(crop.x, width - crop.width), y: clamp(crop.y, height - crop.width / aspect) };
}

function resizeCrop(crop: Crop, corner: Corner, change: number, width: number, height: number, aspect: number): Crop {
  const anchorX = corner.x === 1 ? crop.x : crop.x + crop.width;
  const anchorY = corner.y === 1 ? crop.y : crop.y + crop.width / aspect;
  const roomX = corner.x === 1 ? width - anchorX : anchorX;
  const roomY = corner.y === 1 ? height - anchorY : anchorY;
  const max = cropWidth(roomX, roomY, aspect);
  const min = Math.min(max, cropWidth(width, height, aspect) / 5);
  const next = Math.max(min, Math.min(crop.width + change, max));
  return {
    x: corner.x === 1 ? anchorX : anchorX - next,
    y: corner.y === 1 ? anchorY : anchorY - next / aspect,
    width: next
  };
}

function drawImage(canvas: HTMLCanvasElement, image: HTMLImageElement, turns: number, width: number, height: number, crop: Crop, cropHeight: number) {
  const context = canvas.getContext('2d');
  if (!context) return;
  context.resetTransform();
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.scale(canvas.width / crop.width, canvas.height / cropHeight);
  context.translate(width / 2 - crop.x, height / 2 - crop.y);
  context.rotate(turns * Math.PI / 2);
  context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
}

type Drag = {
  id: number;
  x: number;
  y: number;
  crop: Crop;
  corner?: Corner;
};

export function BannerEditor({ source, newSelection, kind, onApply, onCancel }: {
  source: Blob;
  kind: 'banner' | 'thumbnail';
  newSelection: boolean;
  onApply: (file: File) => void;
  onCancel: () => void;
}) {
  const [unitWidth, unitHeight, maxWidth] = kind === 'thumbnail' ? [1, 1, 480] : [7, 3, 1600];
  const aspect = unitWidth / unitHeight;
  const titleId = useId();
  const guideId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [image, setImage] = useState<HTMLImageElement>();
  const [turns, setTurns] = useState(0);
  const [position, setPosition] = useState<Crop>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sideways = turns % 2 !== 0;
  const width = image ? (sideways ? image.naturalHeight : image.naturalWidth) : 1;
  const height = image ? (sideways ? image.naturalWidth : image.naturalHeight) : 1;
  const maxCrop = cropWidth(width, height, aspect);
  const crop = position ?? { x: (width - maxCrop) / 2, y: (height - maxCrop / aspect) / 2, width: maxCrop };
  const changed = turns !== 0 || width * unitHeight !== height * unitWidth || width - crop.width > 0.001;
  const previewScale = Math.min(1, 1000 / Math.max(width, height));
  const cropStyle = {
    left: `${crop.x / width * 100}%`,
    top: `${crop.y / height * 100}%`,
    width: `${crop.width / width * 100}%`,
    height: `${crop.width / aspect / height * 100}%`
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    let active = true;
    const url = URL.createObjectURL(source);
    const decoded = new Image();
    decoded.src = url;
    void decoded.decode().then(() => {
      if (active) setImage(decoded);
    }, () => {
      if (active) setError('This image could not be opened. Choose a different image.');
    });
    return () => {
      active = false;
      URL.revokeObjectURL(url);
    };
  }, [source]);

  useLayoutEffect(() => {
    if (canvasRef.current && image) {
      drawImage(canvasRef.current, image, turns, width, height, { x: 0, y: 0, width }, height);
    }
  }, [image, turns, width, height]);

  const rotate = (step: -1 | 1) => {
    const centerX = crop.x + crop.width / 2;
    const centerY = crop.y + crop.width / aspect / 2;
    const nextWidth = crop.width / maxCrop * cropWidth(height, width, aspect);
    const nextCenterX = step === 1 ? height - centerY : centerY;
    const nextCenterY = step === 1 ? centerX : width - centerX;
    setPosition(placeCrop({ x: nextCenterX - nextWidth / 2, y: nextCenterY - nextWidth / aspect / 2, width: nextWidth }, height, width, aspect));
    setTurns(previous => (previous + step + 4) % 4);
  };

  const startDrag = (event: PointerEvent<HTMLButtonElement>, corner?: Corner) => {
    if (busy || event.button !== 0 || dragRef.current) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, crop, corner };
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const dx = (event.clientX - drag.x) * width / bounds.width;
    const dy = (event.clientY - drag.y) * height / bounds.height;
    if (drag.corner) {
      // Project the drag onto the diagonal so the opposite corner stays anchored.
      const change = (dx * drag.corner.x + dy * drag.corner.y / aspect) / (1 + 1 / aspect ** 2);
      setPosition(resizeCrop(drag.crop, drag.corner, change, width, height, aspect));
    } else {
      setPosition(placeCrop({ ...drag.crop, x: drag.crop.x + dx, y: drag.crop.y + dy }, width, height, aspect));
    }
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.id === event.pointerId) dragRef.current = null;
  };

  const handleKey = (event: KeyboardEvent<HTMLButtonElement>, corner?: Corner) => {
    const step = Math.max(width, height) * (event.shiftKey ? 0.05 : 0.01);
    const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
    const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    setPosition(corner
      ? resizeCrop(crop, corner, dx * corner.x + dy * corner.y * aspect, width, height, aspect)
      : placeCrop({ ...crop, x: crop.x + dx, y: crop.y + dy }, width, height, aspect));
  };

  const apply = () => {
    if (!image) return;
    if (!changed) {
      if (newSelection && source instanceof File) onApply(source);
      else onCancel();
      return;
    }
    const canvas = document.createElement('canvas');
    // Use whole ratio units so the exported dimensions match the crop box.
    const units = Math.max(1, Math.floor(Math.min(crop.width, maxWidth) / unitWidth));
    canvas.width = units * unitWidth;
    canvas.height = units * unitHeight;
    drawImage(canvas, image, turns, width, height, crop, crop.width / aspect);
    setBusy(true);
    setError('');
    canvas.toBlob(blob => {
      if (!dialogRef.current?.open) return;
      setBusy(false);
      if (!blob || blob.size > BANNER_FILE_LIMIT) {
        setError('The edited image could not be saved under 2 MB. Try a smaller image.');
        return;
      }
      const extension = blob.type === 'image/webp' ? 'webp' : 'png';
      onApply(new File([blob], `${kind}.${extension}`, { type: blob.type }));
    }, 'image/webp', 0.92);
  };

  return (
    <dialog
      ref={dialogRef}
      className="banner-editor"
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <div className="stack">
        <h2 id={titleId}>Edit {kind}</h2>
        {image ? (
          <>
            <p className="small muted" id={guideId}>
              Drag the box to move it or drag a corner to resize it. You can also use the arrow keys.
            </p>
            <div
              className="banner-crop-stage"
              style={{ width: `min(100%, ${360 * width / height}px, ${46 * width / height}dvh)`, aspectRatio: width / height }}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onLostPointerCapture={endDrag}
            >
              <canvas ref={canvasRef} width={Math.max(1, Math.round(width * previewScale))} height={Math.max(1, Math.round(height * previewScale))} aria-hidden="true" />
              <div className="banner-crop-shade" aria-hidden="true"><span style={cropStyle} /></div>
              <div className="banner-crop-box" style={cropStyle}>
                <button
                  className="banner-crop-move"
                  type="button"
                  aria-label="Move crop box"
                  aria-describedby={guideId}
                  disabled={busy}
                  onPointerDown={startDrag}
                  onKeyDown={handleKey}
                />
                {CORNERS.map(corner => (
                  <button
                    className={`banner-crop-handle ${corner.name.replace(' ', '-')}`}
                    key={corner.name}
                    type="button"
                    aria-label={`Resize crop from ${corner.name}`}
                    aria-describedby={guideId}
                    disabled={busy}
                    onPointerDown={event => startDrag(event, corner)}
                    onKeyDown={event => handleKey(event, corner)}
                  />
                ))}
              </div>
            </div>
            <div className="row">
              <button className="btn btn-sm" type="button" disabled={busy} onClick={() => rotate(-1)}>Rotate left</button>
              <button className="btn btn-sm" type="button" disabled={busy} onClick={() => rotate(1)}>Rotate right</button>
            </div>
          </>
        ) : !error && <p role="status">Loading image…</p>}
        {error && <p className="err" role="alert">{error}</p>}
        <div className="row">
          <button className="btn btn-primary" type="button" disabled={!image || busy} onClick={apply}>
            {busy ? 'Applying…' : 'Apply changes'}
          </button>
          <button className="btn" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </dialog>
  );
}
