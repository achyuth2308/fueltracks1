import React, { useEffect, useState } from 'react';
import { Download, Film, Image as ImageIcon, X } from 'lucide-react';
import axiosInstance from '../../api/axios';

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AuthenticatedAttachment({ att, onOpenImage }) {
  const [blobUrl, setBlobUrl] = useState('');
  const [error, setError] = useState(false);
  const isVideo = att.file_type === 'video' || (att.mime_type || '').startsWith('video/');

  useEffect(() => {
    let active = true;
    let objectUrl = '';

    axiosInstance
      .get(`/api/tickets/${att.ticket_id}/attachments/${att.id}`, {
        responseType: 'blob',
        timeout: 120000,
      })
      .then((res) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(res.data);
        setBlobUrl(objectUrl);
      })
      .catch(() => {
        if (active) setError(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [att.id, att.ticket_id]);

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
      {error ? (
        <div className="h-32 flex items-center justify-center text-xs text-slate-400">
          Failed to load attachment
        </div>
      ) : !blobUrl ? (
        <div className="h-32 flex items-center justify-center text-xs text-slate-400">
          Loading media...
        </div>
      ) : isVideo ? (
        <video
          src={blobUrl}
          controls
          preload="metadata"
          className="w-full max-h-56 bg-black object-contain"
        />
      ) : (
        <button
          type="button"
          onClick={() => onOpenImage({ url: blobUrl, name: att.file_name })}
          className="w-full block focus:outline-none"
        >
          <img
            src={blobUrl}
            alt={att.file_name}
            className="w-full h-40 object-cover hover:opacity-95 transition-opacity"
          />
        </button>
      )}

      <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-slate-600 bg-white border-t border-slate-100">
        <div className="flex items-center gap-1.5 min-w-0">
          {isVideo ? (
            <Film className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          ) : (
            <ImageIcon className="w-3.5 h-3.5 text-sky-600 shrink-0" />
          )}
          <span className="truncate font-medium">{att.file_name}</span>
          <span className="text-slate-400 shrink-0">({formatBytes(att.file_size)})</span>
        </div>
        {blobUrl && (
          <a
            href={blobUrl}
            download={att.file_name}
            className="text-slate-500 hover:text-slate-800 shrink-0"
            title="Download"
          >
            <Download className="w-3.5 h-3.5" />
          </a>
        )}
      </div>
    </div>
  );
}

export default function TicketMediaViewer({ attachments = [] }) {
  const [previewImage, setPreviewImage] = useState(null);

  if (!attachments || attachments.length === 0) return null;

  return (
    <>
      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
        {attachments.map((att) => (
          <AuthenticatedAttachment
            key={att.id}
            att={att}
            onOpenImage={setPreviewImage}
          />
        ))}
      </div>

      {previewImage && (
        <div
          className="fixed inset-0 z-[10000] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewImage(null)}
              className="absolute -top-10 right-0 text-white hover:text-slate-300 p-1"
            >
              <X className="w-6 h-6" />
            </button>
            <img
              src={previewImage.url}
              alt={previewImage.name}
              className="max-h-[85vh] max-w-full rounded-lg object-contain"
            />
            <div className="mt-2 text-xs text-slate-300">{previewImage.name}</div>
          </div>
        </div>
      )}
    </>
  );
}
