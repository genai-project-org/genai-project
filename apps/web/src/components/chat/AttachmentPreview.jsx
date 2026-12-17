import { useState } from 'react';
import { FileText, X } from 'lucide-react';
import { cn } from '@/lib/utils';

// The card shown above the message box for each file you have attached and not yet sent.
// Documents show their type, size and the first lines of text; images show a small thumbnail.
export function fileLabel(att) {
  if (att.kind !== 'document') return 'Image';
  const ext = (att.filename || '').includes('.') ? att.filename.split('.').pop() : '';
  if (att.content_type === 'application/pdf' || ext.toLowerCase() === 'pdf') return 'PDF';
  return (ext || 'text').toUpperCase();
}

export default function AttachmentPreview({ attachment: att, onRemove }) {
  const [expanded, setExpanded] = useState(false);
  const isDoc = att.kind === 'document';
  return (
    <div data-testid="attachment-preview" className="w-60 rounded-lg border border-border bg-card p-2 text-xs">
      <div className="flex items-center gap-2">
        {isDoc ? (
          <FileText className="h-8 w-8 flex-shrink-0 rounded-md bg-primary/10 p-1.5 text-primary" />
        ) : (
          <img src={att.url} alt={att.filename} className="h-8 w-8 flex-shrink-0 rounded-md object-cover" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{att.filename}</div>
          <div className="text-muted-foreground">
            {fileLabel(att)}{isDoc && typeof att.chars === 'number' ? ` · ${att.chars.toLocaleString('en-US')} characters` : ''}
          </div>
        </div>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${att.filename}`}
          className="h-5 w-5 flex-shrink-0 rounded-full hover:bg-destructive/20 hover:text-destructive flex items-center justify-center"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      {isDoc && att.preview && (
        <>
          <pre className={cn(
            'mt-2 whitespace-pre-wrap break-words font-sans text-muted-foreground',
            expanded ? 'max-h-40 overflow-auto' : 'line-clamp-3',
          )}>{att.preview}</pre>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="mt-1 text-primary hover:underline"
          >
            {expanded ? 'Show less' : 'Show more'}
          </button>
        </>
      )}
      {isDoc && att.ocr_pictures > 0 && (
        <div className="mt-1 text-muted-foreground">
          {att.ocr_pictures === 1 ? 'Text read from 1 scanned page or picture.' : `Text read from ${att.ocr_pictures} scanned pages or pictures.`}
        </div>
      )}
      {isDoc && att.truncated && (
        <div className="mt-1 text-amber-500">Long file: only the first part will be used.</div>
      )}
    </div>
  );
}
