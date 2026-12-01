import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ExternalLink } from 'lucide-react';
import { getElectronBridge } from '../services/storage';

interface ImageLightboxProps {
  filePath: string;
  fileName: string;
  fallbackUrl: string;
  onClose: () => void;
  onOpenExternal?: () => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  filePath,
  fileName,
  fallbackUrl,
  onClose,
  onOpenExternal,
}) => {
  const [loadedFull, setLoadedFull] = useState<{ path: string; url: string } | null>(null);
  const [fullImgFailed, setFullImgFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const electronApi = getElectronBridge();

    const loadFullImage = async () => {
      if (!filePath || !electronApi?.fileReadImage) return;
      const fullDataUrl = await electronApi.fileReadImage(filePath);
      if (!cancelled && fullDataUrl) {
        setLoadedFull({ path: filePath, url: fullDataUrl });
      }
    };

    void loadFullImage();

    return () => {
      cancelled = true;
    };
  }, [filePath]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  const activeSrc =
    !fullImgFailed && loadedFull && loadedFull.path === filePath
      ? loadedFull.url
      : fallbackUrl;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={fileName || 'Image Preview'}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[100] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
    >
      {/* Top bar controls */}
      <div className="fixed top-4 right-4 z-[101] flex items-center gap-2">
        {onOpenExternal && (
          <button
            type="button"
            onClick={onOpenExternal}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 text-slate-100 border border-white/15 text-xs font-semibold shadow-lg transition"
            title="Open in default app"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open File
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-xl bg-slate-900/80 hover:bg-slate-800 text-slate-100 border border-white/15 shadow-lg transition"
          title="Close (Esc)"
          aria-label="Close image preview"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {fileName && (
        <div className="fixed top-4 left-4 z-[101] max-w-[60vw] px-3 py-1.5 rounded-xl bg-slate-900/80 text-slate-100 border border-white/15 text-xs font-semibold truncate shadow-lg">
          {fileName}
        </div>
      )}

      {/* Centered image up to 90vw / 90vh; clicks on surrounding flex space close */}
      <img
        src={activeSrc}
        alt={fileName || 'Full size preview'}
        draggable={false}
        onClick={(e) => e.stopPropagation()}
        onError={() => {
          if (activeSrc !== fallbackUrl) {
            setFullImgFailed(true);
          }
        }}
        className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl select-none"
      />
    </div>,
    document.body
  );
};
